/**
 * Generates docs/openapi.json (OpenAPI 3.1) for the integration API from the live tool registry, so it can never
 * drift from the implementation. Usage: node scripts/gen-openapi.ts
 */
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const TMP = mkdtempSync(join(tmpdir(), 'brainos-openapi-'));
process.env.BRAINOS_HOME = join(TMP, 'home');
const { Vault } = await import('../src/vault/vault.ts');
const { Brain } = await import('../src/brain.ts');
const { createKey, toolClient, findKey } = await import('../src/api/keys.ts');
const { VERSION } = await import('../src/version.ts');
Vault.create(join(TMP, 'v'), 'openapi'); const b = Brain.open(join(TMP, 'v'));
const k = findKey(createKey('gen').key)!;
const tools = (await (await toolClient(b, k)).listTools()).tools;
const err = { description: 'Error', content: { 'application/json': { schema: { type: 'object', properties: { error: { type: 'string' }, message: { type: 'string' } }, required: ['error'] } } } };
const doc = {
  openapi: '3.1.0',
  info: { title: 'BrainOS integration API', version: 'v1', description: `Local, loopback-only API (default http://127.0.0.1:7878). Scoped keys: \`brain token create <name>\`. Same tools, permissions, attribution and audit as MCP. Generated from BrainOS ${VERSION}; see docs/COMPATIBILITY.md.` },
  servers: [{ url: 'http://127.0.0.1:7878' }],
  security: [{ scopedKey: [] }],
  components: { securitySchemes: { scopedKey: { type: 'http', scheme: 'bearer', description: 'A key starting with brk_' } } },
  paths: {
    '/v1/whoami': { get: { operationId: 'whoami', summary: 'The key\'s agent, capability and expiry', responses: { 200: { description: 'OK' }, 401: err } } },
    '/v1/tools': { get: { operationId: 'listTools', summary: 'List tools with JSON schemas', responses: { 200: { description: 'OK' }, 401: err } } },
    ...Object.fromEntries(tools.map((t) => [`/v1/tools/${t.name}`, { post: {
      operationId: t.name, summary: (t.description ?? '').split('. ')[0].slice(0, 120), description: t.description, tags: [t.annotations?.readOnlyHint ? 'read' : 'write'],
      requestBody: { required: true, content: { 'application/json': { schema: t.inputSchema } } },
      responses: { 200: { description: 'Tool result', content: { 'application/json': { schema: { type: 'object', properties: { result: {} }, required: ['result'] } } } }, 400: err, 401: err, 403: err, 404: err },
    } }])),
  },
};
writeFileSync('docs/openapi.json', JSON.stringify(doc, null, 1) + '\n');
console.log(`openapi.json: ${tools.length} tool operations`);
b.close(); rmSync(TMP, { recursive: true, force: true });
