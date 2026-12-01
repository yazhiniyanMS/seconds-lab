/**
 * M9 evaluation with real local models (Ollama). Two parts:
 *  1. Link floor: cosine between memories on the same topic (related) vs different topics (unrelated), per model,
 *     and precision/recall at candidate floors → LINK_FLOORS in src/memory/suggest.ts.
 *  2. Extraction: run the local chat model over labelled notes; count expected memories found, unsupported quotes
 *     dropped, and extra (unlabelled) proposals.
 * Usage: node bench/memory-intel-eval.ts [chat-model]   → bench/results/memory-intel.json
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { extractWithLlm } from '../src/memory/llm-extract.ts';
import { normalize, MODEL_PROFILES } from '../src/search/embeddings.ts';

const EP = 'http://127.0.0.1:11434';
const TOPICS: Record<string, string[]> = {
  deploys: ['Every production deploy needs a written rollback plan.', 'The outage in March happened because the migration could not be rolled back.', 'Blue-green deployments let us switch traffic back instantly.', 'Release checklist: run smoke tests before shifting traffic.'],
  health: ['I sleep better when I stop using screens an hour before bed.', 'Running three times a week keeps my resting heart rate low.', 'Caffeine after 2pm ruins my sleep.', 'My doctor recommended more vitamin D in winter.'],
  family: ['Mum’s birthday is on the 14th of June.', 'My sister Anu is moving to Bangalore next month.', 'Dad prefers phone calls over video calls.', 'We do a family dinner every second Sunday.'],
  ml: ['Fine-tuning the small model overfit after two epochs.', 'Retrieval quality improved when we chunked documents by heading.', 'The embedding model nomic-embed-text handles long passages well.', 'Evaluation set: 200 labelled question–answer pairs.'],
  money: ['Rent is due on the first of every month.', 'I keep six months of expenses as an emergency fund.', 'The electricity bill doubled this winter.', 'Moved the savings to a high-interest account.'],
};

async function embed(model: string, texts: string[]): Promise<Float32Array[]> {
  const r = await fetch(`${EP}/api/embed`, { method: 'POST', body: JSON.stringify({ model, input: texts.map((t) => ((MODEL_PROFILES as any)[model]?.document ?? '') + t) }) });
  const j = (await r.json()) as { embeddings: number[][] };
  return j.embeddings.map((e) => normalize(Float32Array.from(e)));
}

async function linkFloor(model: string) {
  const items = Object.entries(TOPICS).flatMap(([t, xs]) => xs.map((x) => ({ t, x })));
  const v = await embed(model, items.map((i) => i.x));
  const rel: number[] = [], unrel: number[] = [];
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    let d = 0; for (let k = 0; k < v[i].length; k++) d += v[i][k] * v[j][k];
    (items[i].t === items[j].t ? rel : unrel).push(d);
  }
  const at = (f: number) => { const tp = rel.filter((x) => x >= f).length, fp = unrel.filter((x) => x >= f).length; return { floor: f, precision: tp + fp ? +(tp / (tp + fp)).toFixed(3) : 1, recall: +(tp / rel.length).toFixed(3), false_links: fp }; };
  const q = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return +s[Math.floor(p * (s.length - 1))].toFixed(3); };
  const floors = [];
  for (let f = 0.2; f <= 0.9001; f += 0.02) floors.push(at(+f.toFixed(2)));
  return { model, related: { n: rel.length, p50: q(rel, 0.5), p90: q(rel, 0.9) }, unrelated: { n: unrel.length, p50: q(unrel, 0.5), p99: q(unrel, 0.99), max: q(unrel, 1) }, floors };
}

const NOTES = [
  { text: `# Retro 12 Nov\nWe looked at the outage.\nDecision: every deploy needs a written rollback plan.\nLesson learned: never run a migration without a dry run on staging.\nPriya prefers async standups over meetings.\nMaybe we should look at Rust at some point?\nTODO: book the offsite venue`, expect: ['rollback plan', 'dry run', 'async standups', 'offsite'] },
  { text: `Notes from the call with Dad\n\nHe said the knee is better after physio.\nHe prefers phone calls to video calls because the video lags.\nWe agreed that I will visit in December.\nThe weather has been awful.`, expect: ['physio', 'phone calls', 'visit in december'] },
  { text: `Budget thoughts\n\nThe electricity bill doubled this winter.\nI decided to move the savings to a high-interest account.\nGoal: keep six months of expenses as an emergency fund.\nNot sure if the car needs replacing.`, expect: ['electricity', 'high-interest', 'six months'] },
];

async function extraction(model: string) {
  const out = [];
  let expected = 0, found = 0, proposed = 0, extra = 0, dropped = 0, ms = 0;
  for (const n of NOTES) {
    const r = await extractWithLlm(n.text, { provider: 'ollama', model, timeout_ms: 300_000 });
    const hits = n.expect.filter((e) => r.candidates.some((c) => c.content.toLowerCase().includes(e)));
    expected += n.expect.length; found += hits.length; proposed += r.candidates.length; extra += r.candidates.filter((c) => !n.expect.some((e) => c.content.toLowerCase().includes(e))).length; dropped += r.dropped_unsupported; ms += r.ms;
    out.push({ candidates: r.candidates.map((c) => `${c.type}@${c.line}: ${c.content}`), missed: n.expect.filter((e) => !hits.includes(e)), dropped_unsupported: r.dropped_unsupported, ms: r.ms });
  }
  return { model, expected, found, recall: +(found / expected).toFixed(3), proposed, unlabelled_extra: extra, dropped_unsupported: dropped, ms, notes: out };
}

const chat = process.argv[2] ?? 'qwen2.5:1.5b';
const res = { at: new Date().toISOString(), link_floor: [await linkFloor('nomic-embed-text'), await linkFloor('all-minilm')], extraction: process.argv.includes('--no-extract') ? null as any : await extraction(chat) };
mkdirSync('bench/results', { recursive: true });
writeFileSync('bench/results/memory-intel.json', JSON.stringify(res, null, 2));
for (const l of res.link_floor) {
  console.log(`${l.model}: related p50 ${l.related.p50} p90 ${l.related.p90}; unrelated p50 ${l.unrelated.p50} p99 ${l.unrelated.p99} max ${l.unrelated.max}`);
  console.log('  ' + l.floors.filter((f) => f.recall > 0 && f.recall < 1).map((f) => `${f.floor}: P ${f.precision} R ${f.recall} FP ${f.false_links}`).join(' | '));
}
const e = res.extraction;
if (!e) process.exit(0);
console.log(`extraction ${e.model}: recall ${e.recall} (${e.found}/${e.expected}), proposed ${e.proposed}, extra ${e.unlabelled_extra}, dropped unsupported ${e.dropped_unsupported}, ${e.ms} ms`);
for (const n of e.notes) console.log(' -', n.candidates.join('\n   '), n.missed.length ? `\n   MISSED: ${n.missed.join(', ')}` : '');
