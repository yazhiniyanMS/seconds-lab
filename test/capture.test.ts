import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { freshBrain, seed } from './helpers.ts';
import { startApi } from '../src/api/server.ts';

const b = freshBrain('capture');
seed(b);
b.projects.create({ slug: 'cap', name: 'Cap' });
const api = await startApi(b, { port: 0 });
const port = (api.server.address() as any).port;
after(async () => { await api.close(); b.close(); });

function post(path: string, body: unknown): Promise<{ status: number; json: any }> {
  return new Promise((res, rej) => {
    const data = JSON.stringify(body);
    const r = request({ host: '127.0.0.1', port, method: 'POST', path, headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${api.token}`, 'content-type': 'application/json' } }, (resp) => {
      let t = ''; resp.on('data', (c) => (t += c)); resp.on('end', () => { let j; try { j = JSON.parse(t); } catch { j = undefined; } res({ status: resp.statusCode!, json: j }); });
    });
    r.on('error', rej); r.write(data); r.end();
  });
}

test('capture lands in the inbox as a reviewable proposal', async () => {
  const before = b.inbox.list().length;
  const r = await post('/api/capture', { kind: 'idea', text: 'Try spaced review for old decisions', tags: ['#review'], project: 'cap' });
  assert.equal(r.status, 200); assert.equal(r.json.destination, 'inbox');
  const list = b.inbox.list(); assert.equal(list.length, before + 1);
  const p = list.find((x) => x.id === r.json.proposal)!;
  assert.equal(p.neuron?.type, 'idea'); assert.deepEqual(p.neuron?.tags, ['review']); assert.equal(p.neuron?.project, 'cap');
});
test('a task with a project goes straight to its task list', async () => {
  const r = await post('/api/capture', { kind: 'task', text: 'Write the capture docs', project: 'cap' });
  assert.equal(r.json.captured, 'task');
  assert.ok(b.projects.tasks('cap').some((t: any) => t.text === 'Write the capture docs'));
});
test('links need a valid URL; empty and unknown input is rejected', async () => {
  assert.equal((await post('/api/capture', { kind: 'link', text: 'x' })).status, 400);
  assert.equal((await post('/api/capture', { kind: 'link', text: 'x', url: 'javascript:alert(1)' })).status, 400);
  assert.equal((await post('/api/capture', { kind: 'note', text: '   ' })).status, 400);
  assert.equal((await post('/api/capture', { kind: 'bogus', text: 'x' })).status, 400);
  assert.equal((await post('/api/capture', { kind: 'note', text: 'x', project: 'nope' })).status, 404);
  const ok = await post('/api/capture', { kind: 'link', text: 'Interesting article', url: 'https://example.com/a' });
  assert.equal(ok.status, 200);
  assert.match(b.inbox.list().find((x) => x.id === ok.json.proposal)!.neuron!.content!, /Source: https:\/\/example.com\/a/);
});

test('a person can start a session and save checkpoints; ended sessions reject them', async () => {
  const s = await post('/api/sessions', { project: 'cap', objective: 'Review capture flow' });
  assert.equal(s.status, 200); const id = s.json.id;
  const c = await post(`/api/session/${id}/checkpoint`, { entries: [{ type: 'completed', text: 'Wrote tests' }, { type: 'test', text: 'node --test: 3 passing' }], state: 'Capture API done' });
  assert.equal(c.status, 200); assert.equal(c.json.entries.length, 2); assert.equal(c.json.state, 'Capture API done'); assert.equal(c.json.entries[0].by, 'user');
  assert.equal((await post(`/api/session/${id}/checkpoint`, { entries: [{ type: 'bogus', text: 'x' }] })).status, 400);
  assert.equal((await post('/api/sessions', { project: 'cap', objective: '  ' })).status, 400);
  await post(`/api/session/${id}/end`, {});
  assert.equal((await post(`/api/session/${id}/checkpoint`, { state: 'late' })).status, 409);
});

test('GET /api/tasks aggregates tasks across projects', async () => {
  const r: any = await new Promise((res, rej) => { const q = request({ host: '127.0.0.1', port, method: 'GET', path: '/api/tasks', headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${api.token}` } }, (resp) => { let t = ''; resp.on('data', (c) => (t += c)); resp.on('end', () => res(JSON.parse(t))); }); q.on('error', rej); q.end(); });
  const cap = r.find((p: any) => p.project === 'cap'); assert.ok(cap); assert.ok(cap.tasks.some((t: any) => t.text === 'Write the capture docs' && t.done === false));
});

test('neuron list exposes tags as an array', () => {
  const n = b.neurons.create({ type: 'fact', title: 'Tagged fact for list', content: 'x', tags: ['alpha', 'beta'] }, { by: 'user' } as any);
  const row = b.neurons.list({ limit: 500 }).find((r: any) => r.id === n.id);
  assert.deepEqual(row.tags, ['alpha', 'beta']);
});

test('a phone capture in inbox/raw becomes one typed proposal (never dropped by the extraction rules)', async () => {
  b.vault.write('inbox/raw/2026-12-02-000000-phone-ab.md', '---\nsource: phone\ncaptured_via: typed\nkind: idea\nproject: cap\ntags: [mobile, ux]\n---\nWhat if captures had a widget?\n');
  const before = b.inbox.list().length;
  const r = await b.inbox.processRawSmart({});
  assert.equal(r.files >= 1, true);
  const p = b.inbox.list().find((x) => x.title === 'What if captures had a widget?')!;
  assert.ok(p); assert.equal(b.inbox.list().length, before + 1);
  assert.equal(p.neuron?.type, 'idea'); assert.equal(p.neuron?.project, 'cap'); assert.deepEqual(p.neuron?.tags, ['mobile', 'ux']);
});

test('onboarding facts are real counts (not page visits)', async () => {
  const get = () => new Promise<any>((res, rej) => { const q = request({ host: '127.0.0.1', port, method: 'GET', path: '/api/onboarding', headers: { host: `127.0.0.1:${port}`, authorization: `Bearer ${api.token}` } }, (r) => { let t = ''; r.on('data', (c) => (t += c)); r.on('end', () => res(JSON.parse(t))); }); q.on('error', rej); q.end(); });
  const a = await get(); assert.ok(a.memories >= 1 && a.projects >= 1 && a.goals === 0);
  b.neurons.create({ type: 'goal', title: 'A goal', content: 'x' } as any, { by: 'user' } as any);
  assert.equal((await get()).goals, 1);
});
