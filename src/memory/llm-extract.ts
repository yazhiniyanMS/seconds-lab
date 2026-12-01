import type { Candidate } from '../inbox/extract.ts';

/**
 * Optional local-LLM extraction (docs/MEMORY_INTELLIGENCE.md). Runs against a local Ollama chat model only.
 * The model must quote the exact source sentence for every memory; candidates whose quote is not found verbatim
 * (whitespace/case-insensitive) in the source are dropped, so the model can rephrase but never invent.
 * Results are proposals with modest confidence — they always go through the Memory Inbox.
 */
export interface ExtractorConfig { provider: 'ollama' | 'none'; model?: string; endpoint?: string; timeout_ms?: number }
export interface LlmResult { candidates: Candidate[]; dropped_unsupported: number; chunks: number; model: string; ms: number }

const TYPES = ['decision', 'lesson', 'preference', 'goal', 'problem', 'solution', 'fact', 'task', 'observation'] as const;
const SCHEMA = {
  type: 'object', required: ['memories'],
  properties: { memories: { type: 'array', items: { type: 'object', required: ['type', 'title', 'content', 'quote'],
    properties: { type: { type: 'string', enum: [...TYPES] }, title: { type: 'string' }, content: { type: 'string' }, quote: { type: 'string' } } } } },
};
const SYSTEM = `You extract durable personal memories from notes. Return JSON {"memories":[...]}.
Each memory: type (one of ${TYPES.join(', ')}), title (<= 12 words), content (one self-contained sentence), quote (the exact sentence copied from the note that states it).
Only extract what the note states explicitly: decisions made, lessons learned, stated preferences, goals, problems and their fixes, facts about people/projects, open tasks.
Skip greetings, speculation, questions, code and anything not stated. If nothing qualifies return {"memories":[]}.`;

const norm = (s: string) => s.toLowerCase().replace(/[`*_>#]/g, '').replace(/\s+/g, ' ').trim();

/** Split on line boundaries into chunks of at most `max` characters; remembers each chunk's first line number. */
export function chunkLines(text: string, max = 6000): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  let cur: string[] = [], start = 1, size = 0;
  text.split('\n').forEach((l, i) => {
    if (size + l.length > max && cur.length) { out.push({ text: cur.join('\n'), line: start }); cur = []; size = 0; start = i + 1; }
    cur.push(l); size += l.length + 1;
  });
  if (cur.some((l) => l.trim())) out.push({ text: cur.join('\n'), line: start });
  return out;
}

/** Line (1-based) where the quote occurs in the source, or 0 when it does not occur. Handles quotes spanning lines. */
export function locateQuote(source: string, quote: string): number {
  const q = norm(quote);
  if (q.length < 8) return 0;
  // Normalised text with each line's start offset, so a match maps back to the line it starts on.
  const starts: number[] = []; let flat = '';
  for (const l of source.split('\n')) { const n = norm(l); starts.push(flat.length); flat += (n ? n : '') + ' '; }
  const at = flat.indexOf(q);
  if (at < 0) return 0;
  let line = 0; while (line + 1 < starts.length && starts[line + 1] <= at) line++;
  return line + 1;
}

export async function extractWithLlm(text: string, cfg: ExtractorConfig, opts: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {}): Promise<LlmResult> {
  if (cfg.provider !== 'ollama' || !cfg.model) throw Object.assign(new Error('No local extraction model configured (brain model extractor <name>)'), { code: 'NO_EXTRACTOR' });
  const t0 = performance.now();
  const endpoint = cfg.endpoint ?? 'http://127.0.0.1:11434';
  const f = opts.fetchImpl ?? fetch;
  const out: Candidate[] = [];
  let dropped = 0;
  const chunks = chunkLines(text.replace(/```[\s\S]*?```/g, (m) => m.replace(/[^\n]/g, ' ')));
  for (const c of chunks) {
    const signal = opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(cfg.timeout_ms ?? 120_000)]) : AbortSignal.timeout(cfg.timeout_ms ?? 120_000);
    const r = await f(`${endpoint}/api/chat`, { method: 'POST', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: cfg.model, stream: false, format: SCHEMA, options: { temperature: 0, num_ctx: 8192 },
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: `Note:\n"""\n${c.text}\n"""` }] }) });
    if (!r.ok) throw Object.assign(new Error(`Extraction model failed: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`), { code: 'EXTRACTOR_FAILED' });
    const j = (await r.json()) as { message?: { content?: string } };
    let parsed: any;
    try { parsed = JSON.parse(j.message?.content ?? ''); } catch { dropped++; continue; }
    for (const m of Array.isArray(parsed?.memories) ? parsed.memories : []) {
      if (!m || !TYPES.includes(m.type) || typeof m.content !== 'string' || typeof m.quote !== 'string') { dropped++; continue; }
      const rel = locateQuote(c.text, m.quote);
      if (!rel) { dropped++; continue; } // unsupported by the source: never proposed
      const content = m.content.trim().replace(/\s+/g, ' ').slice(0, 600);
      const title = String(m.title || content).trim().replace(/[.;]$/, '').slice(0, 90);
      if (content.length < 8) { dropped++; continue; }
      out.push({ type: m.type, title, content, confidence: 0.6, line: c.line + rel - 1, rule: `llm:${cfg.model}` });
    }
  }
  return { candidates: out, dropped_unsupported: dropped, chunks: chunks.length, model: cfg.model, ms: Math.round(performance.now() - t0) };
}
