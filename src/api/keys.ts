import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { secretFile } from '../vault/home.ts';
import { err } from '../core/errors.ts';
import { nowIso } from '../core/ids.ts';
import { normalizeAgent, type Capability, type WriteMode } from '../security/permissions.ts';
import { createMcpServer } from '../mcp/server.ts';
import type { Brain } from '../brain.ts';

/**
 * Scoped API keys for integrations (docs/INTEGRATIONS.md). A key acts as one named agent with its own capability:
 * read / sensitive / write mode (none|propose|direct) / writable projects / readable projects, optional expiry.
 * Only a SHA-256 of each key is stored (~/.brainos/secrets/api-keys.json, 0600); the key is shown once.
 * Calls go through the same tool layer as MCP, so permissions, attribution and the audit log are identical.
 */
export interface ApiKeyRecord { id: string; name: string; agent: string; hash: string; capability: Capability; created: string; expires?: string; last_used?: string; ephemeral?: boolean }

const file = () => secretFile('api-keys.json');
const load = (): ApiKeyRecord[] => existsSync(file()) ? JSON.parse(readFileSync(file(), 'utf8')) : [];
const save = (ks: ApiKeyRecord[]) => { writeFileSync(file(), JSON.stringify(ks, null, 1), { mode: 0o600 }); chmodSync(file(), 0o600); };
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export interface KeyScope { write?: WriteMode; projects?: string[]; read_projects?: string[]; sensitive?: boolean; read?: boolean; days?: number; ephemeral?: boolean }

export function createKey(name: string, scope: KeyScope = {}): { key: string; record: Omit<ApiKeyRecord, 'hash'> } {
  if (!/^[\w.-]{1,40}$/.test(name)) throw err('VALIDATION', 'Key name: letters, digits, . _ - (max 40)');
  const ks = load();
  if (ks.some((k) => k.name === name && !k.ephemeral)) throw err('EXISTS', `A key named "${name}" exists; revoke it first`);
  const id = `key_${randomBytes(6).toString('hex')}`;
  const key = `brk_${randomBytes(32).toString('base64url')}`;
  const capability: Capability = { read: scope.read ?? true, include_sensitive: !!scope.sensitive, write: scope.write ?? 'propose', delete: false,
    projects: scope.projects?.length ? scope.projects : ['*'], ...(scope.read_projects?.length ? { read_projects: scope.read_projects } : {}) };
  if (!['none', 'propose', 'direct'].includes(capability.write)) throw err('VALIDATION', 'write must be none, propose or direct');
  const rec: ApiKeyRecord = { id, name, agent: normalizeAgent(`api-${name}`), hash: sha(key), capability, created: nowIso(),
    ...(scope.days ? { expires: new Date(Date.now() + scope.days * 864e5).toISOString() } : {}), ...(scope.ephemeral ? { ephemeral: true } : {}) };
  save([...ks.filter((k) => !(k.ephemeral && k.expires && Date.parse(k.expires) < Date.now())), rec]);
  const { hash, ...pub } = rec;
  return { key, record: pub };
}

export function listKeys() { return load().filter((k) => !k.ephemeral).map(({ hash, ...k }) => k); }

export function revokeKey(idOrName: string): boolean {
  const ks = load(), next = ks.filter((k) => k.id !== idOrName && k.name !== idOrName);
  save(next); return next.length !== ks.length;
}

export function findKey(given: string | undefined): ApiKeyRecord | null {
  if (!given?.startsWith('brk_')) return null;
  const h = Buffer.from(sha(given));
  const ks = load();
  const k = ks.find((x) => { const b = Buffer.from(x.hash); return b.length === h.length && timingSafeEqual(b, h); });
  if (!k || (k.expires && Date.parse(k.expires) < Date.now())) return null;
  if (!k.ephemeral && (!k.last_used || Date.now() - Date.parse(k.last_used) > 60_000)) { k.last_used = nowIso(); save(ks); }
  return k;
}

/** An MCP client connected in-process to a server bound to this key's agent and capability. Cached per key. */
const clients = new Map<string, Promise<Client>>();
export function toolClient(brain: Brain, k: ApiKeyRecord): Promise<Client> {
  const cacheKey = `${k.id}:${JSON.stringify(k.capability)}`;
  let c = clients.get(cacheKey);
  if (!c) {
    c = (async () => {
      const [a, b] = InMemoryTransport.createLinkedPair();
      const server = createMcpServer(brain, { agent: k.agent, capability: k.capability });
      await server.connect(a);
      const client = new Client({ name: k.agent, version: '1' });
      await client.connect(b);
      return client;
    })();
    clients.set(cacheKey, c);
  }
  return c;
}

/** REST call → tool call. Returns the parsed result or throws a BrainError with the tool's error code. */
export async function callTool(brain: Brain, k: ApiKeyRecord, name: string, args: unknown) {
  const c = await toolClient(brain, k);
  const r: any = await c.callTool({ name, arguments: (args ?? {}) as Record<string, unknown> });
  const text = r.content?.[0]?.text ?? '';
  let parsed: any; try { parsed = JSON.parse(text); } catch { parsed = text; }
  if (r.isError) {
    const code = parsed?.error ?? (/not found/i.test(text) ? 'NOT_FOUND' : /Input validation|invalid/i.test(text) ? 'VALIDATION' : 'TOOL_ERROR');
    throw err(code, parsed?.message ?? text);
  }
  return parsed;
}
