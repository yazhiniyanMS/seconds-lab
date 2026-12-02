import { err } from '../core/errors.ts';
import type { Brain } from '../brain.ts';
import { chat, resolveFeature, isCloud, type ChatMsg, type Provider } from './providers.ts';

/**
 * The assistant answers from the user's own records only. Pipeline: question → full-text/semantic search (existing hybrid
 * index) → privacy filter (sensitive excluded; secret never; sensitive never leaves the device) → ranked, size-bounded
 * context → provider → answer with numbered sources. The whole vault is never sent; `preview` shows exactly what would be.
 */
const MAX_RECORDS = 8, MAX_CHARS_EACH = 1200, MAX_CONTEXT = 7000;

export interface AskOpts { question: string; provider?: string; model?: string; project?: string; includeSensitive?: boolean; preview?: boolean; signal?: AbortSignal; timeoutMs?: number }
export interface Source { n: number; ref: string; kind: string; type?: string; title: string; path: string; project?: string | null }

function consent(p: Provider) { if (isCloud(p) && !p.allow_cloud) throw err('AI_CONSENT', `"${p.name}" is a cloud provider. Selected records would leave this computer. Turn on "Allow sending selected records" for this provider first.`); }

export async function buildContext(brain: Brain, o: { question: string; project?: string; includeSensitive: boolean; cloud: boolean }) {
  const privacy: any[] = ['public', 'normal', ...(o.includeSensitive && !o.cloud ? ['sensitive'] : [])];
  const r = await brain.search.search(o.question, { limit: 16, ...(o.project ? { project: o.project } : {}), privacy } as any);
  const seen = new Set<string>(), sources: Source[] = []; let text = '';
  for (const h of r.hits as any[]) {
    if (sources.length >= MAX_RECORDS || text.length >= MAX_CONTEXT) break;
    const key = h.kind === 'neuron' ? h.ref : h.path; if (seen.has(key)) continue; seen.add(key);
    let body = String(h.snippet ?? '');
    if (h.kind === 'neuron') { try { const n: any = brain.neurons.get(h.ref); if (n.status !== 'active' || n.privacy === 'secret' || (n.privacy === 'sensitive' && !privacy.includes('sensitive'))) continue; body = n.content || body; } catch { continue; } }
    body = body.replace(/\[|\]/g, '').slice(0, MAX_CHARS_EACH);
    const n = sources.length + 1; sources.push({ n, ref: h.ref, kind: h.kind, type: h.type, title: h.title, path: h.path, project: h.project });
    text += `[${n}] (${h.type ?? h.kind}) ${h.title}\n${body}\n\n`;
  }
  return { sources, context: text.trim(), chars: text.length, private_included: privacy.includes('sensitive') };
}

const SYSTEM = `You are the BrainOS assistant. Answer ONLY from the numbered records in CONTEXT, which come from the user's personal knowledge base.
Cite the records you use like [1] or [2][3]. If CONTEXT does not contain the answer, say exactly that you do not have enough information in the user's records, and do not guess.
Never invent personal facts, dates, names, medical or financial details. Be concise.`;

export async function ask(brain: Brain, o: AskOpts) {
  const q = String(o.question ?? '').trim(); if (!q) throw err('VALIDATION', 'Ask a question');
  if (q.length > 4000) throw err('VALIDATION', 'Question is too long (4,000 characters max)');
  const { provider: p, model: useModel } = resolveFeature('ask', { provider: o.provider, model: o.model });
  const ctx = await buildContext(brain, { question: q, project: o.project, includeSensitive: !!o.includeSensitive, cloud: isCloud(p) });
  const sent = { records: ctx.sources.length, chars: ctx.chars, private_included: ctx.private_included, provider: p.name, cloud: isCloud(p) };
  if (o.preview) return { preview: true, sources: ctx.sources, context: ctx.context, sent };
  consent(p);
  if (!ctx.sources.length) { // nothing relevant stored: answer honestly without calling the provider or sending anything
    brain.audit.log({ actor: 'user', action: 'ai.ask', target: p.id, outcome: 'ok', detail: 'no matching records; nothing sent' });
    return { answer: 'I could not find anything about that in your records, so I cannot answer it. Try different words or add the information as a memory.', sources: [], insufficient: true, provider: p.name, model: useModel, sent: { ...sent, records: 0, chars: 0 } };
  }
  const messages: ChatMsg[] = [{ role: 'system', content: SYSTEM }, { role: 'user', content: `CONTEXT:\n${ctx.context}\n\nQUESTION: ${q}` }];
  brain.audit.log({ actor: 'user', action: 'ai.ask', target: p.id, outcome: 'ok', detail: `sent ${ctx.sources.length} record(s), ${ctx.chars} chars to ${p.name}${isCloud(p) ? ' (cloud)' : ''}; question text not logged` });
  const r = await chat(p, messages, { model: useModel, signal: o.signal, timeoutMs: o.timeoutMs });
  const cited = [...new Set([...r.text.matchAll(/\[(\d+)\]/g)].map((m) => +m[1]))].filter((n) => n >= 1 && n <= ctx.sources.length);
  return { answer: r.text.trim(), sources: ctx.sources, cited, insufficient: false, provider: p.name, model: r.model, sent };
}

/* ---------- AI memory proposals ---------- */
export type ExtractKind = 'memories' | 'decisions' | 'tasks';
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const EXTRACT_SYSTEM = (k: ExtractKind) => `You extract ${k === 'memories' ? 'durable personal knowledge (preferences, long-term goals, project decisions, important people, learning, commitments, technical knowledge, important events)' : k === 'decisions' ? 'decisions that were made' : 'concrete tasks that were explicitly agreed or stated'} from the TEXT.
Return ONLY a JSON array (max 8 items). Each item: {"type": one of fact|decision|preference|lesson|goal|task|person|event|technical|idea, "title": short, "content": one or two sentences, "quote": an EXACT quotation from TEXT that supports it, "reason": why this is worth keeping, "confidence": number 0..1}.
Only include what the TEXT states. Never infer, never add facts that are not in the TEXT. If nothing qualifies return [].`;

export interface ProposeOpts { kind?: ExtractKind; text?: string; neuron?: string; session?: string; project?: string; provider?: string; model?: string; signal?: AbortSignal; timeoutMs?: number }
export async function proposeFromText(brain: Brain, o: ProposeOpts) {
  const kind = o.kind ?? 'memories';
  if (!['memories', 'decisions', 'tasks'].includes(kind)) throw err('VALIDATION', 'kind must be memories, decisions or tasks');
  const { provider: p, model: useModel } = resolveFeature('extract', { provider: o.provider, model: o.model }); consent(p);
  let text = String(o.text ?? ''), source = 'pasted text';
  if (o.neuron) { const n: any = brain.neurons.get(o.neuron); if (n.privacy !== 'normal' && n.privacy !== 'public' && isCloud(p)) throw err('AI_CONSENT', 'This record is private and cannot be sent to a cloud provider'); text = `${n.title}\n\n${n.content}`; source = `memory ${o.neuron}`; }
  if (o.session) { const s: any = brain.sessions.get(o.session); text = `Objective: ${s.objective}\n${s.state ? `State: ${s.state}\n` : ''}${s.entries.map((e: any) => `${e.type}: ${e.text}`).join('\n')}`; source = `session ${o.session}`; }
  text = text.trim(); if (!text) throw err('VALIDATION', 'Nothing to extract from: give text, a memory or a session'); if (text.length > 20000) throw err('VALIDATION', 'Text is too long (20,000 characters max)');
  brain.audit.log({ actor: 'user', action: 'ai.extract', target: p.id, outcome: 'ok', detail: `sent ${text.length} chars from ${source} to ${p.name}${isCloud(p) ? ' (cloud)' : ''}` });
  const r = await chat(p, [{ role: 'system', content: EXTRACT_SYSTEM(kind) }, { role: 'user', content: `TEXT:\n${text}` }], { model: useModel, json: true, signal: o.signal, timeoutMs: o.timeoutMs, maxTokens: 2000 });
  let items: any[]; try { const m = /\[[\s\S]*\]/.exec(r.text); items = JSON.parse(m ? m[0] : r.text); if (!Array.isArray(items)) throw 0; } catch { throw err('AI_BAD_OUTPUT', 'The model did not return a JSON list. Nothing was proposed.'); }
  const proposals: any[] = []; let dropped = 0; const hay = norm(text);
  for (const it of items.slice(0, 8)) {
    const type = String(it?.type ?? 'fact').toLowerCase(), title = String(it?.title ?? '').trim(), content = String(it?.content ?? '').trim(), quote = String(it?.quote ?? '').trim();
    if (!/^[a-z][a-z0-9_-]{0,39}$/.test(type) || !title || title.length > 300 || !content || !quote || !hay.includes(norm(quote))) { dropped++; continue; } // unsupported by the source → dropped, never stored
    const confidence = Math.max(0, Math.min(1, Number(it?.confidence) || 0.5));
    proposals.push(brain.inbox.propose({ kind: 'neuron', title, reason: String(it?.reason ?? '').slice(0, 400) || `Extracted by ${p.name}`, evidence: [quote.slice(0, 400)], neuron: { type: kind === 'tasks' ? 'task' : type, title, content, confidence, ...(o.project ? { project: o.project } : {}), source: `ai:${source}` } as any },
      { by: 'agent', agent: 'ai-assistant', via: 'ai-extract', provider: p.name, model: r.model, origin: 'generated', evidence: [quote.slice(0, 200)] } as any));
  }
  return { proposals: proposals.map((x) => ({ id: x.id, title: x.title, type: x.neuron?.type, confidence: x.neuron?.confidence, reason: x.reason, evidence: x.evidence, duplicates: x.duplicates ?? [], conflicts: x.conflicts ?? [] })), dropped_unsupported: dropped, provider: p.name, model: r.model, source };
}
