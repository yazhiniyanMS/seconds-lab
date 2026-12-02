import { existsSync, readFileSync, writeFileSync, readdirSync, mkdirSync, appendFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { parse } from 'yaml';
import { appHome, secretFile } from '../vault/home.ts';
import { err } from '../core/errors.ts';
import { nowIso } from '../core/ids.ts';
import { createKey, revokeKey, type KeyScope } from '../api/keys.ts';
import { backup } from '../backup/backup.ts';
import { doctor } from '../health/doctor.ts';
import type { Brain } from '../brain.ts';

/**
 * Plugins and automations (docs/INTEGRATIONS.md).
 *
 * Plugin = a folder in ~/.brainos/plugins/<name>/ with plugin.yaml: { name, description, command: [exe, ...args],
 * events?, timeout_s?, permissions: { write, projects, read_projects, sensitive } }. Plugins are local code: they are
 * never synced, run only after `brain plugin enable <name>`, and enabling pins a hash of the manifest and the entry
 * file, so a changed plugin must be re-enabled. Each run gets a 10-minute API key limited to the declared permissions,
 * the event as JSON on stdin, BRAINOS_API / BRAINOS_KEY in the environment, a timeout and an output cap.
 *
 * Automations = system/automations.yaml in the vault (synced): [{ name, every: 15m|1h|24h | at: "HH:MM" | on: event,
 * run: action, enabled? }]. Actions: inbox.process, inbox.suggest, inbox.consolidate, backup, doctor, sync, review.weekly,
 * plugin:<name>. Run state is per device.
 */
export interface PluginManifest { name: string; description?: string; command: string[]; events?: string[]; timeout_s?: number; permissions?: KeyScope }
export interface Automation { name: string; every?: string; at?: string; on?: string; run: string; enabled?: boolean }
export interface RunResult { automation?: string; action: string; ok: boolean; at: string; ms: number; detail: unknown }

export const EVENTS = ['inbox.raw', 'note.changed', 'proposal.created', 'sync.done', 'capture'] as const;
export const ACTIONS = ['inbox.process', 'inbox.suggest', 'inbox.consolidate', 'backup', 'doctor', 'sync', 'review.weekly'];

export const pluginsDir = () => { const d = join(appHome(), 'plugins'); mkdirSync(d, { recursive: true }); return d; };
const enabledFile = () => secretFile('plugins-enabled.json');
const enabledMap = (): Record<string, string> => existsSync(enabledFile()) ? JSON.parse(readFileSync(enabledFile(), 'utf8')) : {};

export function readPlugin(name: string): { dir: string; manifest: PluginManifest } {
  if (!/^[\w.-]{1,40}$/.test(name)) throw err('VALIDATION', 'bad plugin name');
  const dir = join(pluginsDir(), name), mf = join(dir, 'plugin.yaml');
  if (!existsSync(mf)) throw err('NOT_FOUND', `No plugin "${name}" (expected ${mf})`);
  const m = parse(readFileSync(mf, 'utf8')) as PluginManifest;
  if (!m || m.name !== name || !Array.isArray(m.command) || !m.command.length || !m.command.every((x) => typeof x === 'string')) throw err('VALIDATION', `${mf}: needs name: ${name} and command: [program, args…]`);
  return { dir, manifest: m };
}

/** Hash of the manifest plus every file the command names inside the plugin folder (the code that will run). */
function pluginHash(name: string): string {
  const { dir, manifest } = readPlugin(name);
  const h = createHash('sha256').update(readFileSync(join(dir, 'plugin.yaml')));
  for (const part of manifest.command) { const f = resolve(dir, part); if (f.startsWith(dir) && existsSync(f) && statSync(f).isFile()) h.update(part).update(readFileSync(f)); }
  return h.digest('hex');
}

export function listPlugins() {
  const en = enabledMap();
  return readdirSync(pluginsDir()).filter((n) => existsSync(join(pluginsDir(), n, 'plugin.yaml'))).map((n) => {
    try { const { manifest } = readPlugin(n); const h = pluginHash(n); return { name: n, description: manifest.description ?? '', events: manifest.events ?? [], permissions: manifest.permissions ?? {}, enabled: en[n] === h, changed_since_enabled: !!en[n] && en[n] !== h }; }
    catch (e) { return { name: n, error: (e as Error).message, enabled: false }; }
  });
}

export function enablePlugin(name: string, on = true) {
  const en = enabledMap();
  if (on) en[name] = pluginHash(name); else delete en[name];
  writeFileSync(enabledFile(), JSON.stringify(en, null, 1), { mode: 0o600 });
}

/** Run a plugin once. `apiUrl` is a running local API server (the plugin talks to /v1 with its temporary key). */
export async function runPlugin(name: string, event: Record<string, unknown>, apiUrl: string, opts: { skipEnableCheck?: boolean } = {}): Promise<{ ok: boolean; code: number | null; stdout: string; stderr: string; ms: number }> {
  const { dir, manifest } = readPlugin(name);
  if (!opts.skipEnableCheck && enabledMap()[name] !== pluginHash(name)) throw err('PERMISSION_DENIED', `Plugin "${name}" is not enabled${enabledMap()[name] ? ' (it changed since it was enabled; review it, then brain plugin enable ' + name + ')' : ` (brain plugin enable ${name})`}`);
  const { key, record } = createKey(`plugin-${name}-${Date.now().toString(36)}`, { write: 'propose', ...(manifest.permissions ?? {}), days: 10 / 1440, ephemeral: true });
  const t0 = Date.now();
  try {
    return await new Promise((res) => {
      const [cmd, ...args] = manifest.command;
      const p = spawn(cmd, args, { cwd: dir, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', LANG: process.env.LANG ?? 'C.UTF-8', BRAINOS_API: apiUrl, BRAINOS_KEY: key, BRAINOS_EVENT: String(event.type ?? 'manual') }, stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '', errOut = '';
      const cap = (s: string, d: Buffer) => (s.length < 65536 ? s + d.toString() : s);
      p.stdout.on('data', (d) => (out = cap(out, d))); p.stderr.on('data', (d) => (errOut = cap(errOut, d)));
      const timer = setTimeout(() => p.kill('SIGKILL'), (manifest.timeout_s ?? 60) * 1000);
      p.on('error', (e) => { clearTimeout(timer); res({ ok: false, code: null, stdout: out, stderr: `${errOut}${e.message}`, ms: Date.now() - t0 }); });
      p.on('close', (code) => { clearTimeout(timer); res({ ok: code === 0, code, stdout: out.slice(0, 65536), stderr: errOut.slice(0, 65536), ms: Date.now() - t0 }); });
      p.stdin.end(JSON.stringify(event));
    });
  } finally { revokeKey(record.id); }
}

// ---------------------------------------------------------------- automations
export function loadAutomations(brain: Brain): { automations: Automation[]; errors: string[] } {
  const p = 'system/automations.yaml';
  if (!brain.vault.exists(p)) return { automations: [], errors: [] };
  const errors: string[] = [];
  let raw: any;
  try { raw = parse(brain.vault.read(p)); } catch (e) { return { automations: [], errors: [`${p}: ${(e as Error).message}`] }; }
  const list: Automation[] = [];
  for (const a of (raw?.automations ?? []) as any[]) {
    const where = `${p} → ${a?.name ?? '?'}`;
    if (!a?.name || !a?.run) { errors.push(`${where}: needs name and run`); continue; }
    const triggers = [a.every, a.at, a.on].filter(Boolean).length;
    if (triggers !== 1) { errors.push(`${where}: exactly one of every / at / on`); continue; }
    if (a.every && !/^\d+(m|h|d)$/.test(a.every)) { errors.push(`${where}: every must look like 15m, 2h or 1d`); continue; }
    if (a.at && !/^([01]\d|2[0-3]):[0-5]\d$/.test(a.at)) { errors.push(`${where}: at must be HH:MM`); continue; }
    if (a.on && !(EVENTS as readonly string[]).includes(a.on)) { errors.push(`${where}: unknown event ${a.on} (${EVENTS.join(', ')})`); continue; }
    if (!ACTIONS.includes(a.run) && !/^plugin:[\w.-]+$/.test(a.run)) { errors.push(`${where}: unknown action ${a.run} (${ACTIONS.join(', ')}, plugin:<name>)`); continue; }
    list.push({ name: String(a.name), every: a.every, at: a.at, on: a.on, run: a.run, enabled: a.enabled !== false });
  }
  return { automations: list, errors };
}

const everyMs = (s: string) => Number(s.slice(0, -1)) * ({ m: 60_000, h: 3_600_000, d: 86_400_000 } as any)[s.slice(-1)];

export class AutomationRunner {
  brain: Brain;
  apiUrl: () => string | undefined;
  hooks: Partial<Record<string, () => Promise<unknown>>>;
  timer?: NodeJS.Timeout;
  history: RunResult[] = [];
  private running = new Set<string>();
  constructor(brain: Brain, apiUrl: () => string | undefined, hooks: Partial<Record<string, () => Promise<unknown>>> = {}) { this.brain = brain; this.apiUrl = apiUrl; this.hooks = hooks; }

  private stateFile() { return join(appHome(), 'indexes', this.brain.vault.meta.vault_id, 'automations.json'); }
  private state(): Record<string, string> { try { return JSON.parse(readFileSync(this.stateFile(), 'utf8')); } catch { return {}; } }
  private setLast(name: string, at: string) { const s = this.state(); s[name] = at; writeFileSync(this.stateFile(), JSON.stringify(s)); }

  /** Run one action now (also used by `brain automation run`). Never throws: failures are recorded. */
  async runAction(action: string, event: Record<string, unknown> = { type: 'manual' }, automation?: string): Promise<RunResult> {
    const t0 = Date.now();
    let ok = true, detail: unknown;
    try {
      if (action === 'inbox.process') detail = await this.brain.inbox.processRawSmart({ llm: this.brain.device.extractor?.provider === 'ollama' ? this.brain.device.extractor : undefined });
      else if (action === 'inbox.suggest') { const { suggestLinks, suggestSupersessions } = await import('../memory/suggest.ts'); detail = { links: suggestLinks(this.brain), contradictions: suggestSupersessions(this.brain) }; }
      else if (action === 'inbox.consolidate') detail = { merges: this.brain.inbox.suggestConsolidation() };
      else if (action === 'backup') detail = backup(this.brain.vault, join(appHome(), 'backups'));
      else if (action === 'doctor') { const r = doctor(this.brain, { fix: false }); ok = r.ok; detail = r.checks.filter((c) => c.status !== 'ok'); }
      else if (action === 'sync' || action === 'review.weekly') { const h = this.hooks[action]; if (!h) throw err('UNAVAILABLE', `${action} is not available in this process`); detail = await h(); }
      else if (action.startsWith('plugin:')) {
        const url = this.apiUrl(); if (!url) throw err('UNAVAILABLE', 'Plugins need the local API server (brain ui)');
        const r = await runPlugin(action.slice(7), event, url); ok = r.ok; detail = r;
      } else throw err('VALIDATION', `unknown action ${action}`);
    } catch (e) { ok = false; detail = { error: (e as Error).message }; }
    const res: RunResult = { automation, action, ok, at: nowIso(), ms: Date.now() - t0, detail };
    this.history = [res, ...this.history].slice(0, 50);
    try { appendFileSync(join(appHome(), 'automations.log'), JSON.stringify({ ...res, vault: this.brain.vault.meta.vault_id, detail: ok ? undefined : detail }) + '\n'); } catch { /* logging is best effort */ }
    return res;
  }

  /** Scheduled automations that are due at `now` (every: since last run; at: once per day after HH:MM). */
  due(now = new Date()): Automation[] {
    const st = this.state();
    return loadAutomations(this.brain).automations.filter((a) => {
      if (!a.enabled || a.on) return false;
      const last = st[a.name] ? Date.parse(st[a.name]) : 0;
      if (a.every) return now.getTime() - last >= everyMs(a.every);
      const [h, m] = a.at!.split(':').map(Number);
      const today = new Date(now); today.setHours(h, m, 0, 0);
      return now >= today && last < today.getTime();
    });
  }

  async tick(now = new Date()) {
    for (const a of this.due(now)) await this.fire(a, { type: 'schedule', at: now.toISOString() }, now.toISOString());
  }

  async emit(event: string, payload: Record<string, unknown> = {}) {
    for (const a of loadAutomations(this.brain).automations.filter((x) => x.enabled && x.on === event)) await this.fire(a, { type: event, ...payload });
  }

  private async fire(a: Automation, event: Record<string, unknown>, at = nowIso()) {
    if (this.running.has(a.name)) return; // no overlapping runs of the same automation
    this.running.add(a.name);
    try { this.setLast(a.name, at); await this.runAction(a.run, event, a.name); } finally { this.running.delete(a.name); }
  }

  start(intervalMs = 60_000) { this.stop(); this.timer = setInterval(() => void this.tick(), intervalMs); this.timer.unref?.(); void this.tick(); }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = undefined; }
}

/**
 * Plugin test harness (`brain plugin test <name>`): validates the manifest against the published schema, then runs the
 * plugin once per declared event (or `manual`) against a throwaway example vault with its declared permissions, and
 * reports exit status, output, what it proposed, and any permission denials. Never touches your real vault.
 */
export async function testPlugin(name: string) {
  const { PluginManifest } = await import('../schemas/formats.ts');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { Vault } = await import('../vault/vault.ts');
  const { Brain: B } = await import('../brain.ts');
  const { seedExample } = await import('../examples/demo.ts');
  const { startApi } = await import('../api/server.ts');
  const { manifest } = readPlugin(name);
  const parsed = PluginManifest.safeParse(manifest);
  const problems = parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join('.') || 'manifest'}: ${i.message}`);
  if (problems.length) return { name, manifest_ok: false, problems, results: [] as any[], proposals: 0, denied: 0 };
  const tmp = mkdtempSync(join(tmpdir(), 'brainos-plugin-test-'));
  Vault.create(join(tmp, 'vault'), 'Plugin test vault');
  const b = new B(Vault.open(join(tmp, 'vault')));
  seedExample(b);
  const s = await startApi(b, { port: 0 });
  try {
    const results = [];
    for (const ev of manifest.events?.length ? manifest.events : ['manual']) {
      const before = b.inbox.list().length;
      const r = await runPlugin(name, { type: ev, test: true }, s.base, { skipEnableCheck: true });
      results.push({ event: ev, ok: r.ok, code: r.code, ms: r.ms, stdout: r.stdout.slice(0, 2000), stderr: r.stderr.slice(0, 2000), proposals_created: b.inbox.list().length - before });
    }
    const audit = b.audit.recent(500).filter((x) => x.actor.startsWith('api-plugin-'));
    return { name, manifest_ok: true, problems, results, proposals: b.inbox.list().length, denied: audit.filter((x) => x.outcome === 'denied').length, calls: audit.length };
  } finally { await s.close(); b.close(); rmSync(tmp, { recursive: true, force: true }); }
}
