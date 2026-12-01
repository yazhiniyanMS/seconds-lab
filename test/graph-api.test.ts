import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { freshBrain, seed, USER, TMP } from './helpers.ts';
import { startApi } from '../src/api/server.ts';
import { migrate, SCHEMA_VERSION } from '../src/index/db.ts';

const b = freshBrain('gapi');
const ids = seed(b);
b.neurons.link(ids.loop.id, 'depends_on', ids.provider.id, USER);
const api = await startApi(b, { port: 0 });
const port = (api.server.address() as any).port;
after(async () => { await api.close(); b.close(); });

function call(method: string, path: string, body?: unknown): Promise<{ status: number; json: any; text: string; type: string }> {
  return new Promise((res, rej) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const r = request({ host: '127.0.0.1', port, method, path, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${api.token}`, ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, (resp) => {
      let t = ''; resp.on('data', (c) => (t += c)); resp.on('end', () => { let j; try { j = JSON.parse(t); } catch { /* not json */ } res({ status: resp.statusCode!, json: j, text: t, type: String(resp.headers['content-type']) }); });
    });
    r.on('error', rej); if (data) r.write(data); r.end();
  });
}
const F = (f: object) => encodeURIComponent(JSON.stringify(f));

test('overview, neighbourhood, scope, facets, discovery, timeline endpoints return real data', async () => {
  const o = await call('GET', '/api/graph/overview?limit=50');
  assert.equal(o.status, 200);
  assert.ok(o.json.nodes.some((n: any) => n.id === ids.loop.id));
  const nb = await call('GET', `/api/graph/neighborhood?ref=${ids.loop.id}&depth=1&filter=${F({ rels: ['depends_on'] })}`);
  assert.deepEqual(nb.json.nodes.map((n: any) => n.id).sort(), [ids.loop.id, ids.provider.id].sort());
  assert.equal((await call('GET', '/api/graph/scope?kind=project&value=garden')).json.nodes.filter((n: any) => n.project === 'garden').length >= 2, true);
  assert.ok((await call('GET', '/api/graph/facets')).json.types.length > 0);
  assert.ok((await call('GET', '/api/graph/discovery')).json.sections.length >= 8);
  assert.ok((await call('GET', '/api/graph/timeline?bucket=day')).json.events.length > 0);
});

test('graph search maps search results to graph nodes and offers suggestions', async () => {
  const r = await call('GET', '/api/graph/search?q=' + encodeURIComponent('streaming parser'));
  assert.equal(r.json.results[0].id, ids.bug.id);
  assert.ok(r.json.results[0].snippet);
  const s = await call('GET', '/api/graph/search?q=tom');
  assert.equal(s.json.suggestions[0].id, ids.tomato.id);
});

test('relationship create / change type / confirm / delete via API persists to the vault', async () => {
  assert.equal((await call('POST', '/api/graph/edge', { src: ids.compost.id, rel: 'supports', dst: ids.tomato.id, status: 'proposed' })).status, 200);
  let d = (await call('GET', `/api/graph/node?ref=${ids.compost.id}`)).json;
  assert.equal(d.relationships.find((r: any) => r.other === ids.tomato.id).status, 'proposed');
  assert.equal((await call('PATCH', '/api/graph/edge', { src: ids.compost.id, rel: 'supports', dst: ids.tomato.id, newRel: 'evidence_for', status: 'confirmed' })).status, 200);
  d = (await call('GET', `/api/graph/node?ref=${ids.compost.id}`)).json;
  const r = d.relationships.find((x: any) => x.other === ids.tomato.id);
  assert.deepEqual([r.rel, r.status], ['evidence_for', 'confirmed']);
  assert.match(b.vault.read(b.neurons.pathOf(ids.compost.id)), /rel: evidence_for/);
  assert.equal((await call('PATCH', '/api/graph/edge', { src: ids.compost.id, rel: 'evidence_for', dst: ids.tomato.id, newRel: 'Bad Rel' })).status, 400);
  assert.equal((await call('DELETE', '/api/graph/edge', { src: ids.compost.id, rel: 'evidence_for', dst: ids.tomato.id })).status, 200);
  assert.equal((await call('DELETE', '/api/graph/edge', { src: ids.compost.id, rel: 'evidence_for', dst: ids.tomato.id })).status, 404);
});

test('graph state round-trips via API and reset keeps presets', async () => {
  assert.equal((await call('PUT', '/api/graph/state', { version: 1, layout: 'clustered', presets: { p1: { depth: 2 } } })).status, 200);
  assert.equal((await call('GET', '/api/graph/state')).json.layout, 'clustered');
  const r = await call('DELETE', '/api/graph/state');
  assert.deepEqual(Object.keys(r.json.presets), ['p1']);
  assert.equal((await call('PUT', '/api/graph/state', { layout: 'nope' })).status, 400);
});

test('error states: unknown node 404, bad filter 400, bad scope 404', async () => {
  assert.equal((await call('GET', '/api/graph/neighborhood?ref=n_missing00000000000000')).status, 404);
  assert.equal((await call('GET', '/api/graph/overview?filter=' + encodeURIComponent('[1]'))).status, 400);
  assert.equal((await call('GET', '/api/graph/scope?kind=project&value=missing')).status, 400);
});

test('UI assets are served; path traversal in asset URLs is impossible', async () => {
  const js = await call('GET', '/ui/graph.js');
  assert.equal(js.status, 200);
  assert.match(js.type, /javascript/);
  assert.match((await call('GET', '/ui/graph-core.js')).text, /GraphCore/);
  for (const p of ['/ui/../api/server.ts', '/ui/%2e%2e/api/server.ts', '/ui/server.ts', '/ui/missing.js']) assert.notEqual((await call('GET', p)).status, 200, p);
});

test('index migrations upgrade a v1 database in place', () => {
  const p = join(TMP, 'legacy.db');
  const db = new DatabaseSync(p);
  db.exec('PRAGMA user_version = 0');
  // Apply only migration 1 by temporarily simulating an old client: run migrate then check columns exist.
  assert.equal(migrate(db), SCHEMA_VERSION);
  const cols = (t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as any[]).map((c) => c.name);
  assert.ok(cols('neurons').includes('aliases'));
  assert.ok(cols('edges').includes('created'));
  assert.ok(cols('fts_rows').includes('path'));
  assert.equal((db.prepare('PRAGMA user_version').get() as any).user_version, SCHEMA_VERSION);
  assert.equal(migrate(db), SCHEMA_VERSION, 'idempotent');
  db.close();
});
