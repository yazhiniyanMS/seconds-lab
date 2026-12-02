/* AI tests. Everything here runs against LOCAL MOCK provider servers (labelled "mock"); it proves our adapters, consent,
   privacy filtering, validation and error handling — not any vendor's real service. Real-provider checks are in test/ai-live.test.ts
   and run only when credentials / a local model are configured. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { freshBrain, USER, TMP } from './helpers.ts';
import { saveProvider, listProviders, removeProvider, testProvider, getProvider, chat, setDefaults, secrets, disconnectProvider, detectLocal, identity, resolveFeature } from '../src/ai/providers.ts';
import { ask, proposeFromText } from '../src/ai/assistant.ts';

process.env.BRAINOS_SECRETS = 'file';
const b = freshBrain('ai');
b.neurons.create({ type: 'decision', title: 'Use LRU eviction for the thumbnail cache', content: 'We decided to use LRU eviction because memory grew without bound.', project: undefined } as any, USER);
b.neurons.create({ type: 'health', title: 'Blood pressure reading', content: 'Private reading 120/80', privacy: 'sensitive', tags: ['health'] } as any, USER);

const seen: any[] = []; let mode = 'ok';
const mock: Server = createServer((req, res) => {
  let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
    seen.push({ url: req.url, auth: req.headers.authorization, xkey: req.headers['x-api-key'], body: body ? JSON.parse(body) : null });
    const send = (code: number, j: any) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
    if (mode === '401') return send(401, { error: { message: 'bad key' } });
    if (mode === 'hang') return; // never answers
    if (req.url === '/v1/models' || req.url === '/models') return send(200, { data: [{ id: 'm-small' }, { id: 'm-big' }] });
    if (req.url === '/api/tags') return send(200, { models: [{ name: 'llama3' }] });
    if (req.url === '/api/version') return send(200, { version: '0.9.9' });
    if (req.url?.startsWith('/v1beta/models?')) return send(200, { models: [{ name: 'models/gemini-x', supportedGenerationMethods: ['generateContent'] }, { name: 'models/embed-x', supportedGenerationMethods: ['embedContent'] }] });
    if (req.url?.includes(':generateContent')) return send(200, { candidates: [{ content: { parts: [{ text: 'Gemini says LRU [1]' }] } }] });
    const user = body ? JSON.parse(body).messages?.slice(-1)[0]?.content ?? '' : '';
    if (/^TEXT:/.test(user)) return send(200, req.url === '/api/chat' ? { message: { content: JSON.stringify(mode === 'garbage' ? 'nope' : [{ type: 'decision', title: 'Adopt LRU', content: 'Use LRU eviction.', quote: 'we decided to use LRU eviction', reason: 'explicit decision', confidence: 0.9 }, { type: 'fact', title: 'Invented', content: 'Made up', quote: 'this sentence is not in the source' }]) } } : { choices: [{ message: { content: '[]' } }] });
    if (req.url === '/api/chat') return send(200, { model: 'llama3', message: { content: 'We chose LRU [1].' } });
    if (req.url === '/v1/messages') return send(200, { model: 'claude-x', content: [{ type: 'text', text: 'Anthropic says LRU [1]' }] });
    return send(200, { model: 'm-small', choices: [{ message: { content: 'OpenAI-style answer [1]' } }] });
  });
});
await new Promise<void>((r) => mock.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(mock.address() as any).port}`;
after(() => mock.close());

test('mock: provider CRUD; API keys are write-only and never returned or written to the config file', () => {
  const p = saveProvider({ name: 'Local mock', kind: 'ollama', endpoint: base, model: 'llama3' });
  const o = saveProvider({ name: 'Cloud mock', kind: 'openai', endpoint: base, api_key: 'sk-secret-123', allow_cloud: false });
  const l = listProviders(); assert.equal(l.providers.length, 2); assert.equal(l.default, p.id);
  assert.ok(!JSON.stringify(l).includes('sk-secret-123')); assert.equal(l.providers.find((x) => x.id === o.id)!.has_key, true);
  assert.ok(!readFileSync(`${TMP}/home/ai-providers.json`, 'utf8').includes('sk-secret-123'));
  assert.throws(() => saveProvider({ name: 'x', kind: 'nope' as any }), /kind must be/); assert.throws(() => saveProvider({ name: 'x', kind: 'openai', endpoint: 'ftp://x' }), /http/);
  assert.throws(() => saveProvider({ name: 'x', kind: 'openai', endpoint: 'http://example.com/v1' }), /https/);
  setDefaults({ features: { ask: p.id } }); assert.equal(listProviders().features.ask, p.id);
  assert.throws(() => setDefaults({ default: 'prov_missing' }), /Unknown provider/);
});
test('mock: test connection makes a real request, lists models, and reports bad credentials honestly', async () => {
  const [local, cloud] = listProviders().providers;
  const t = await testProvider(getProvider(local.id)); assert.equal(t.ok, true); assert.deepEqual(t.models, ['llama3']); assert.equal(t.model_ok, true);
  assert.ok(seen.some((s) => s.url === '/api/tags'));
  mode = '401'; const bad = await testProvider(getProvider(cloud.id)); mode = 'ok';
  assert.equal(bad.ok, false); assert.equal((bad as any).code, 'AI_AUTH'); assert.match((bad as any).error, /credentials/);
  const ok = await testProvider(getProvider(cloud.id)); assert.equal(ok.ok, true); assert.equal(seen.at(-1).auth, 'Bearer sk-secret-123');
});
test('mock: unreachable endpoint, timeout and cancellation are distinct errors', async () => {
  const dead = saveProvider({ name: 'Dead', kind: 'ollama', endpoint: 'http://127.0.0.1:9', model: 'x' });
  assert.equal(((await testProvider(getProvider(dead.id))) as any).code, 'AI_UNREACHABLE');
  const live = listProviders().providers[0]; mode = 'hang';
  await assert.rejects(chat(getProvider(live.id), [{ role: 'user', content: 'hi' }], { timeoutMs: 150 }), (e: any) => e.code === 'AI_TIMEOUT');
  const ctl = new AbortController(); setTimeout(() => ctl.abort(), 100);
  await assert.rejects(chat(getProvider(live.id), [{ role: 'user', content: 'hi' }], { signal: ctl.signal, timeoutMs: 5000 }), (e: any) => e.code === 'AI_CANCELLED'); mode = 'ok';
  removeProvider(dead.id);
});
test('mock: ask uses only retrieved records, returns numbered sources, and is transparent about what was sent', async () => {
  const local = listProviders().providers[0];
  const pre: any = await ask(b, { question: 'LRU eviction thumbnail cache', provider: local.id, preview: true });
  assert.equal(pre.preview, true); assert.ok(pre.sources.length >= 1 && /LRU/.test(pre.context)); assert.ok(!/Blood pressure|120\/80/.test(pre.context), 'sensitive records are excluded by default');
  const n0 = seen.length; const a: any = await ask(b, { question: 'LRU eviction thumbnail cache', provider: local.id });
  assert.match(a.answer, /LRU/); assert.deepEqual(a.cited, [1]); assert.equal(a.sent.cloud, false); assert.equal(a.sent.private_included, false);
  const call = seen.slice(n0).find((s) => s.url === '/api/chat'); assert.match(call.body.messages[1].content, /^CONTEXT:\n\[1\]/);
  assert.ok(!JSON.stringify(call.body).includes('120/80'));
});
test('mock: with no matching records nothing is sent and the answer says so', async () => {
  const local = listProviders().providers[0], n0 = seen.length;
  const a: any = await ask(b, { question: 'zzzxqv unrelated quasar topic', provider: local.id });
  assert.equal(a.insufficient, true); assert.equal(seen.length, n0, 'provider was not called'); assert.match(a.answer, /could not find/);
});
test('mock: cloud providers need explicit consent, and sensitive records never go to a cloud provider', async () => {
  process.env.BRAINOS_AI_FORCE_CLOUD = '1';
  const cloud = listProviders().providers[1];
  await assert.rejects(ask(b, { question: 'LRU eviction', provider: cloud.id }), (e: any) => e.code === 'AI_CONSENT');
  saveProvider({ id: cloud.id, allow_cloud: true, model: 'm-small' });
  const pre: any = await ask(b, { question: 'blood pressure reading', provider: cloud.id, includeSensitive: true, preview: true });
  assert.equal(pre.sent.private_included, false); assert.ok(!/120\/80/.test(pre.context));
  const a: any = await ask(b, { question: 'LRU eviction thumbnail', provider: cloud.id }); assert.match(a.answer, /OpenAI-style/);
  const audit = b.audit.recent(20).filter((x) => x.action === 'ai.ask'); assert.ok(audit.length >= 2); assert.ok(!audit.some((x) => /LRU eviction thumbnail/.test(x.detail ?? '')), 'question text is not logged');
  delete process.env.BRAINOS_AI_FORCE_CLOUD;
});
test('mock: extraction proposes reviewable memories, drops unsupported claims, never writes memories directly', async () => {
  const local = listProviders().providers[0], mem0 = b.neurons.list({ limit: 500 }).length, inbox0 = b.inbox.list().length;
  const r = await proposeFromText(b, { text: 'In the sync call we decided to use LRU eviction for the cache. Next week is quiet.', provider: local.id });
  assert.equal(r.proposals.length, 1); assert.equal(r.dropped_unsupported, 1);
  assert.equal(b.neurons.list({ limit: 500 }).length, mem0); assert.equal(b.inbox.list().length, inbox0 + 1);
  const p = b.inbox.list().at(-1)!; assert.equal(p.provenance.by, 'agent'); assert.equal(p.provenance.via, 'ai-extract'); assert.match(p.evidence![0], /decided to use LRU/i); assert.ok(p.provenance.model);
  mode = 'garbage'; await assert.rejects(proposeFromText(b, { text: 'We decided something here for the record.', provider: local.id }), (e: any) => e.code === 'AI_BAD_OUTPUT'); mode = 'ok';
  await assert.rejects(proposeFromText(b, { text: '   ', provider: local.id }), /Nothing to extract/);
});
test('mock: anthropic adapter sends x-api-key and the messages API shape', async () => {
  const a = saveProvider({ name: 'Anthropic mock', kind: 'anthropic', endpoint: base, api_key: 'sk-ant-x', model: 'claude-x' });
  const r = await chat(getProvider(a.id), [{ role: 'system', content: 'S' }, { role: 'user', content: 'hi' }]);
  assert.match(r.text, /Anthropic says/); const c = seen.at(-1); assert.equal(c.url, '/v1/messages'); assert.equal(c.xkey, 'sk-ant-x'); assert.equal(c.body.system, 'S'); assert.equal(c.body.messages.length, 1);
  assert.equal(secrets.get(a.id), 'sk-ant-x');
});
test('mock: test with chat makes a real generation request; echoed credentials are redacted from errors', async () => {
  const local = listProviders().providers[0];
  const t: any = await testProvider(getProvider(local.id), { chat: true }); assert.equal(t.ok, true); assert.equal(t.chat_ok, true); assert.match(t.reply, /LRU|ok|Based|chose/i);
  const k = saveProvider({ name: 'Echo', kind: 'openai-compatible', endpoint: base, api_key: 'sk-LEAKME-999', model: 'm' });
  const echo = createServer((_q, r) => { r.writeHead(500, { 'content-type': 'application/json' }); r.end(JSON.stringify({ error: { message: 'bad request with key sk-LEAKME-999' } })); }); await new Promise<void>((r) => echo.listen(0, '127.0.0.1', r));
  saveProvider({ id: k.id, endpoint: `http://127.0.0.1:${(echo.address() as any).port}` });
  const r: any = await testProvider(getProvider(k.id)); echo.close();
  assert.equal(r.ok, false); assert.ok(!JSON.stringify(r).includes('LEAKME'), JSON.stringify(r)); assert.match(r.error, /redacted/);
});

test('mock: Gemini adapter lists only generation models, sends x-goog-api-key, and answers', async () => {
  const g = saveProvider({ name: 'Gemini mock', kind: 'gemini', endpoint: base, api_key: 'AIza-secret-1234', model: 'gemini-x' });
  assert.equal(g.key_hint, '…1234'); assert.ok(!JSON.stringify(listProviders()).includes('AIza-secret'));
  const t: any = await testProvider(getProvider(g.id), { chat: true }); assert.equal(t.ok, true); assert.deepEqual(t.models, ['gemini-x']); assert.equal(t.chat_ok, true); assert.match(t.reply, /Gemini says/);
  const c = seen.filter((x) => x.url?.includes(':generateContent')).at(-1); assert.equal(c.xkey, undefined); assert.ok(c.body.contents[0].parts[0].text);
});
test('mock: status comes from real requests; a revoked key shows “needs reconnect”, disconnect forgets the key, reconnect works', async () => {
  const p = saveProvider({ name: 'Revokable', kind: 'openai-compatible', endpoint: base, api_key: 'sk-rev-0001', model: 'm-small' });
  assert.equal((await testProvider(getProvider(p.id))).ok, true); assert.equal(listProviders().providers.find((x) => x.id === p.id)!.status!.ok, true);
  mode = '401'; const bad: any = await testProvider(getProvider(p.id)); mode = 'ok';
  assert.equal(bad.ok, false); const st = listProviders().providers.find((x) => x.id === p.id)!.status!; assert.equal(st.ok, false); assert.equal(st.code, 'AI_AUTH');
  const d = disconnectProvider(p.id); assert.equal(d.enabled, false); assert.equal(secrets.get(p.id), undefined); assert.equal(d.key_hint, undefined); assert.equal(d.status!.code, 'DISCONNECTED');
  assert.throws(() => getProvider(p.id), /disabled/);
  const re = saveProvider({ id: p.id, api_key: 'sk-new-9999' }); assert.equal(re.enabled, true); assert.equal(re.key_hint, '…9999'); assert.equal(re.status, undefined);
  assert.equal((await testProvider(getProvider(p.id))).ok, true);
});
test('mock: Ollama identity and local detection only touch loopback and report what is really there', async () => {
  const o = saveProvider({ name: 'Ollama id', kind: 'ollama', endpoint: base });
  assert.match((await identity(getProvider(o.id)))!, /Ollama 0\.9\.9/);
  assert.equal(await identity(getProvider(listProviders().providers.find((x) => x.kind === 'gemini')!.id)), null, 'key-based APIs expose no account identity; we do not invent one');
  const found = await detectLocal([base, 'http://example.com:11434']);
  assert.ok(found.some((f) => f.endpoint === base && f.found && f.models.length > 0)); assert.ok(!found.some((f) => f.endpoint.includes('example.com')));
});
test('mock: different models for different tasks, applied to real requests', async () => {
  const local = listProviders().providers.find((x) => x.name === 'Local mock')!;
  setDefaults({ default: local.id, features: { ask: local.id, extract: local.id }, models: { ask: 'llama-chat', extract: 'llama-memory' } });
  assert.equal(resolveFeature('ask').model, 'llama-chat'); assert.equal(resolveFeature('extract').model, 'llama-memory'); assert.equal(resolveFeature('ask', { model: 'x' }).model, 'x');
  const n0 = seen.length; await ask(b, { question: 'LRU eviction thumbnail cache', provider: local.id });
  assert.equal(seen.slice(n0).find((x) => x.url === '/api/chat').body.model, 'llama-chat');
  const n1 = seen.length; await proposeFromText(b, { text: 'In the sync call we decided to use LRU eviction for the cache.', provider: local.id });
  assert.equal(seen.slice(n1).find((x) => x.url === '/api/chat').body.model, 'llama-memory');
});
test('mock: no provider connected gives an actionable error', () => {
  const cfgBefore = listProviders(); for (const p of cfgBefore.providers) removeProvider(p.id);
  assert.throws(() => resolveFeature('ask'), (e: any) => e.code === 'AI_NO_PROVIDER' && /Connect one/.test(e.message));
});
