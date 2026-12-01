import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { freshBrain, seed } from './helpers.ts';
import { startApi } from '../src/api/server.ts';

const b = freshBrain('api');
const ids = seed(b);
const api = await startApi(b, { port: 0 });
const port = (api.server.address() as any).port;
after(async () => { await api.close(); b.close(); });

function req(method: string, path: string, opts: { body?: unknown; token?: string | null; host?: string; origin?: string } = {}): Promise<{ status: number; json: any; text: string }> {
  return new Promise((res, rej) => {
    const body = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const r = request({ host: '127.0.0.1', port, method, path, headers: { host: opts.host ?? `127.0.0.1:${port}`, ...(opts.token !== null ? { authorization: `Bearer ${opts.token ?? api.token}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}), ...(opts.origin ? { origin: opts.origin } : {}) } }, (resp) => {
      let t = ''; resp.on('data', (c) => (t += c)); resp.on('end', () => { let j; try { j = JSON.parse(t); } catch { j = undefined; } res({ status: resp.statusCode!, json: j, text: t }); });
    });
    r.on('error', rej); if (body) r.write(body); r.end();
  });
}

test('binds loopback only', () => { assert.equal((api.server.address() as any).address, '127.0.0.1'); });
test('requires the bearer token', async () => {
  assert.equal((await req('GET', '/api/status', { token: null })).status, 401);
  assert.equal((await req('GET', '/api/status', { token: 'wrong' })).status, 401);
  assert.equal((await req('GET', '/api/status')).status, 200);
});
test('rejects DNS-rebinding hosts and foreign origins', async () => {
  assert.equal((await req('GET', '/api/status', { host: 'evil.example:80' })).status, 421);
  assert.equal((await req('GET', '/api/status', { origin: 'https://evil.example' })).status, 403);
});
test('serves the UI without the token, but the UI contains no secret', async () => {
  const r = await req('GET', '/', { token: null });
  assert.equal(r.status, 200);
  assert.match(r.text, /<title>BrainOS<\/title>/);
  assert.ok(!r.text.includes(api.token));
});
test('search and context endpoints', async () => {
  const s = await req('GET', '/api/search?q=' + encodeURIComponent('streaming parser'));
  assert.equal(s.json.hits[0].ref, ids.bug.id);
  const c = await req('POST', '/api/context', { body: { task: 'tool calling', project: 'nexus', preset: 'minimal' } });
  assert.ok(c.json.used <= c.json.budget);
});
test('file API is confined to the vault and to text files', async () => {
  assert.equal((await req('GET', '/api/file?path=' + encodeURIComponent('../../../etc/passwd'))).status, 400);
  assert.equal((await req('PUT', '/api/file', { body: { path: '../x.md', text: 'x' } })).status, 400);
  assert.equal((await req('PUT', '/api/file', { body: { path: 'knowledge/x.sh', text: 'x' } })).status, 400);
  assert.equal((await req('PUT', '/api/file', { body: { path: 'system/vault.yaml', text: 'x' } })).status, 400);
  const ok = await req('PUT', '/api/file', { body: { path: 'knowledge/note.md', text: '# Note\nNarwhal tusks are teeth.' } });
  assert.equal(ok.status, 200);
  assert.equal((await req('GET', '/api/search?q=narwhal')).json.hits.length, 1);
  const stale = await req('PUT', '/api/file', { body: { path: 'knowledge/note.md', text: 'B', expected: 'not what is on disk' } });
  assert.equal(stale.status, 409);
});
test('neuron edit through API keeps history; bad JSON is a 400', async () => {
  const r = await req('PATCH', `/api/neuron/${ids.tomato.id}`, { body: { patch: { content: 'Tomatoes need 6-8 hours of sun.' } } });
  assert.equal(r.status, 200);
  assert.equal((await req('GET', `/api/neuron/${ids.tomato.id}`)).json.history.length, 1);
  const bad = await new Promise<number>((res) => { const x = request({ host: '127.0.0.1', port, method: 'POST', path: '/api/context', headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${api.token}`, 'content-type': 'application/json' } }, (r2) => { r2.resume(); res(r2.statusCode!); }); x.end('{nope'); });
  assert.equal(bad, 400);
});
test('every UI screen endpoint responds', async () => {
  for (const p of ['/api/overview', '/api/projects', '/api/project/nexus', '/api/people', '/api/goals', '/api/manuals', '/api/inbox', '/api/health', '/api/sync', '/api/mcp', '/api/settings', '/api/files', '/api/graph/seeds', `/api/graph?ref=${ids.alice.id}`])
    assert.equal((await req('GET', p)).status, 200, p);
});
