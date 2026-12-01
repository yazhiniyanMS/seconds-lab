import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshBrain, USER } from './helpers.ts';
import { extractWithLlm, locateQuote, chunkLines } from '../src/memory/llm-extract.ts';
import { computeLinkSuggestions, suggestLinks, suggestSupersessions } from '../src/memory/suggest.ts';

/** Fake Ollama /api/chat that returns the given memories JSON for every chunk. */
const fakeOllama = (memories: unknown[], status = 200): typeof fetch => (async (_u: any, init: any) => {
  const body = JSON.parse(init.body);
  assert.equal(body.stream, false); assert.ok(body.format, 'structured output schema is sent');
  return new Response(JSON.stringify({ message: { content: JSON.stringify({ memories }) } }), { status });
}) as any;

const NOTE = ['# Weekly sync', '', 'We talked about many things.', 'After the outage we agreed that every deploy needs a rollback plan.', 'Priya prefers async standups over meetings.', 'Maybe we should try Rust someday?'].join('\n');

test('quote location is whitespace/case-insensitive, spans lines, rejects short quotes', () => {
  assert.equal(locateQuote(NOTE, 'every deploy needs a ROLLBACK plan'), 4);
  assert.equal(locateQuote('alpha beta\ngamma delta epsilon', 'beta gamma delta'), 1);
  assert.equal(locateQuote(NOTE, 'deploy'), 0);
  assert.equal(locateQuote(NOTE, 'We decided to rewrite everything in Go'), 0);
  const ch = chunkLines(Array.from({ length: 100 }, (_, i) => `line ${i} ${'x'.repeat(90)}`).join('\n'), 2000);
  assert.ok(ch.length > 4); assert.equal(ch[0].line, 1); assert.ok(ch[1].line > 1);
});

test('LLM extraction keeps only memories whose quote is in the source', async () => {
  const r = await extractWithLlm(NOTE, { provider: 'ollama', model: 'fake' }, { fetchImpl: fakeOllama([
    { type: 'decision', title: 'Deploys need a rollback plan', content: 'Every deploy needs a rollback plan.', quote: 'every deploy needs a rollback plan' },
    { type: 'preference', title: 'Priya prefers async standups', content: 'Priya prefers async standups over meetings.', quote: 'Priya prefers async standups over meetings.' },
    { type: 'decision', title: 'Rewrite in Rust', content: 'The team decided to rewrite in Rust.', quote: 'We decided to rewrite the backend in Rust' }, // invented
    { type: 'gossip', title: 'x', content: 'Something long enough', quote: 'We talked about many things.' },             // bad type
  ]) });
  assert.deepEqual(r.candidates.map((c) => [c.type, c.line, c.rule]), [['decision', 4, 'llm:fake'], ['preference', 5, 'llm:fake']]);
  assert.equal(r.dropped_unsupported, 2);
  assert.ok(r.candidates.every((c) => c.confidence < 0.7), 'model output gets modest confidence');
  await assert.rejects(extractWithLlm(NOTE, { provider: 'none' }), /No local extraction model/);
});

test('smart ingest merges rule and model candidates, and rules still run when the model fails', async () => {
  const b = freshBrain();
  const text = 'Decision: every deploy needs a rollback plan\nPriya prefers async standups over meetings.';
  const orig = globalThis.fetch;
  try {
    globalThis.fetch = fakeOllama([
      { type: 'decision', title: 'Rollback plan', content: 'Every deploy needs a rollback plan', quote: 'every deploy needs a rollback plan' }, // restates the rule hit
      { type: 'preference', title: 'Priya prefers async standups', content: 'Priya prefers async standups over meetings.', quote: 'Priya prefers async standups over meetings.' },
    ]);
    const r = await b.inbox.ingestTextSmart(text, 'notes/w1.md', undefined, { provider: 'ollama', model: 'fake' });
    assert.equal(r.proposals, 2); assert.equal(r.llm!.proposed, 1);
    const llmP = b.inbox.list().find((p) => p.provenance.agent === 'extract:fake')!;
    assert.equal(llmP.provenance.origin, 'inferred'); assert.match(llmP.reason!, /quote verified/); assert.equal(llmP.neuron!.source_ref, 'notes/w1.md:2');
    globalThis.fetch = (async () => { throw new Error('connect ECONNREFUSED'); }) as any;
    const r2 = await b.inbox.ingestTextSmart('Goal: reach 100 beta users', 'notes/w2.md', undefined, { provider: 'ollama', model: 'fake' });
    assert.equal(r2.proposals, 1); assert.match(r2.llm_error!, /ECONNREFUSED/);
  } finally { globalThis.fetch = orig; b.close(); }
});

test('link suggestions: mentions become proposals once; linked, pending and rejected pairs are not re-proposed', () => {
  const b = freshBrain();
  const priya = b.neurons.create({ type: 'person', title: 'Priya Raman', content: 'Platform lead', aliases: ['PR'] }, USER);
  const d = b.neurons.create({ type: 'decision', title: 'Adopt async standups', content: 'Priya Raman proposed async standups for the platform team.' }, USER);
  const other = b.neurons.create({ type: 'fact', title: 'Office moved', content: 'The office moved to the 4th floor.' }, USER);
  const r = computeLinkSuggestions(b);
  const s = r.suggestions.find((x) => x.src === d.id && x.dst === priya.id)!;
  assert.equal(s.rel, 'references'); assert.equal(s.signal, 'mention'); assert.match(s.evidence, /Priya Raman proposed/);
  assert.ok(!r.suggestions.some((x) => [x.src, x.dst].includes(other.id)));
  assert.match(r.semantic, /disabled/);
  assert.equal(suggestLinks(b).proposals, 1);
  assert.equal(suggestLinks(b).proposals, 0, 'pending pair not proposed twice');
  const p = b.inbox.list().find((x) => x.kind === 'link')!;
  b.inbox.reject(p.id, 'not relevant');
  assert.equal(suggestLinks(b).proposals, 0, 'rejected pair not proposed again');
  const e = b.neurons.create({ type: 'event', title: 'Q3 review', content: 'Priya Raman presented the roadmap.' }, USER);
  b.neurons.link(e.id, 'related_to', priya.id, USER, 'confirmed');
  assert.ok(!computeLinkSuggestions(b).suggestions.some((x) => x.src === e.id), 'already linked');
  b.close();
});

test('lexical related-memory suggestions work without embeddings and skip near-duplicates', () => {
  const b = freshBrain();
  const a = b.neurons.create({ type: 'lesson', title: 'Pin toolchain versions', content: 'Always pin the toolchain version in CI so that builds are reproducible across machines and months.' }, USER);
  const c = b.neurons.create({ type: 'problem', title: 'Flaky CI build', content: 'The CI build broke because the toolchain version in CI was not pinned and a new compiler shipped.' }, USER);
  b.neurons.create({ type: 'lesson', title: 'Pin toolchain versions!', content: 'Always pin the toolchain version in CI so that builds are reproducible across machines and months.' }, USER);
  const r = computeLinkSuggestions(b);
  const lex = r.suggestions.filter((x) => x.signal === 'lexical');
  assert.ok(lex.some((x) => [x.src, x.dst].includes(a.id) && [x.src, x.dst].includes(c.id)), JSON.stringify(lex));
  assert.ok(lex.every((x) => x.score < 0.6), 'duplicates are left to consolidation');
  assert.equal(b.inbox.suggestConsolidation(), 1, 'near-duplicate pair still merges');
  b.close();
});

test('possible contradictions: newer claim may supersede; reject keeps both active, approve supersedes the older', () => {
  const b = freshBrain();
  const old = b.neurons.create({ type: 'preference', entity: 'editor', title: 'Preferred editor is Vim', content: 'I use Vim for all editing.' }, USER);
  const nu = b.neurons.create({ type: 'preference', entity: 'editor', title: 'Preferred editor is VS Code', content: 'I switched to VS Code with the Vim plugin.' }, USER);
  b.neurons.create({ type: 'preference', entity: 'editor', title: 'Dark theme everywhere', content: 'Dark themes in every editor.' }, USER); // same entity, different topic
  assert.equal(suggestSupersessions(b).proposals, 1);
  assert.equal(suggestSupersessions(b).proposals, 0, 'not proposed twice');
  const p = b.inbox.list().find((x) => x.kind === 'supersede')!;
  assert.deepEqual([p.supersede!.old, p.supersede!.new], [old.id, nu.id]);
  b.inbox.reject(p.id);
  assert.equal(b.neurons.get(old.id).status, 'active'); assert.equal(b.neurons.get(nu.id).status, 'active');
  assert.equal(suggestSupersessions(b).proposals, 0, 'rejected pair stays decided');
  const x = b.neurons.create({ type: 'fact', entity: 'office', title: 'Office floor is 3', content: 'Office is on floor 3.' }, USER);
  const y = b.neurons.create({ type: 'fact', entity: 'office', title: 'Office floor is 4', content: 'Office moved to floor 4.' }, USER);
  suggestSupersessions(b);
  const q = b.inbox.list().find((z) => z.kind === 'supersede' && z.supersede!.old === x.id)!;
  b.inbox.approve(q.id, {}, USER);
  assert.equal(b.neurons.get(x.id).status, 'superseded'); assert.equal(b.neurons.get(y.id).status, 'active');
  b.close();
});

test('semantic link suggestions use embedding neighbours above the floor and skip near-duplicates', async () => {
  const { EmbeddingIndex } = await import('../src/search/embeddings.ts');
  const b = freshBrain();
  const a = b.neurons.create({ type: 'lesson', title: 'Sleep hygiene', content: 'No screens an hour before bed.' }, USER);
  const c = b.neurons.create({ type: 'observation', title: 'Late coffee', content: 'Afternoon caffeine keeps me awake.' }, USER);
  const u = b.neurons.create({ type: 'fact', title: 'Rent day', content: 'Rent is due on the first.' }, USER);
  // Fake provider: sleep-related texts point the same way, rent points elsewhere.
  const vec = (t: string) => /screen|caffeine|sleep|coffee/i.test(t) ? new Float32Array([1, 0.1, 0]) : new Float32Array([0, 0, 1]);
  b.embeddings = new EmbeddingIndex(b.db, { model: 'fake', calibration: { floor: 0, high: 1 }, async embed(ts) { return ts.map(vec); } });
  await b.embeddings.sync();
  const r = computeLinkSuggestions(b, { floor: 0.9 });
  const sem = r.suggestions.filter((x) => x.signal === 'semantic');
  assert.equal(sem.length, 1, JSON.stringify(r));
  assert.deepEqual(new Set([sem[0].src, sem[0].dst]), new Set([a.id, c.id]));
  assert.ok(!r.suggestions.some((x) => [x.src, x.dst].includes(u.id)));
  assert.match(r.semantic, /fake, floor 0.9/);
  b.close();
});

const tags = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(8000) }).then((r) => r.json()).catch(() => null) as any;
const chat = tags?.models?.find((m: any) => /^qwen2\.5:1\.5b/.test(m.name))?.name;
test('REAL local model extraction (qwen2.5:1.5b): finds stated memories, every quote verified', { skip: chat ? false : 'Ollama/qwen2.5:1.5b not available on this machine', timeout: 300_000 }, async () => {
  const note = 'Retro\nDecision: every deploy needs a written rollback plan.\nPriya prefers async standups over meetings.\nMaybe we try Rust some day?';
  const r = await extractWithLlm(note, { provider: 'ollama', model: chat });
  const text = r.candidates.map((c) => c.content.toLowerCase()).join(' | ');
  assert.match(text, /rollback plan/); assert.match(text, /async standups/);
  for (const c of r.candidates) assert.ok(c.line >= 1 && c.line <= 4);
});
