import { terms, STOPWORDS } from '../core/text.ts';

/**
 * Query syntax (docs/RETRIEVAL_ARCHITECTURE.md):
 *   words                 any of the words (ranked; stemmed)
 *   "exact phrase"        phrase must appear
 *   prefix*               prefix match (min 2 chars before *)
 *   -word / -"phrase"     exclude
 *   key:value / key:"a b" filters: project, type, kind, person, tag, topic, source, status, since, until, is
 *     is:proposed | is:superseded | is:archived include those statuses
 */
export interface ParsedQuery {
  text: string;                  // free text without filters/operators (for semantic + entity detection)
  terms: string[];               // content terms (stopwords removed)
  phrases: string[];
  prefixes: string[];
  excludes: string[];
  filters: { project?: string[]; type?: string[]; kind?: string[]; person?: string[]; tag?: string[]; topic?: string[]; source?: string[]; status?: string[]; since?: string; until?: string; is?: string[] };
}

const KEYS = new Set(['project', 'type', 'kind', 'person', 'tag', 'topic', 'source', 'status', 'since', 'until', 'is']);
const TOKEN = /(-?)(?:([a-z]+):)?(?:"([^"]*)"|(\S+))/gi;

export function parseQuery(q: string): ParsedQuery {
  const out: ParsedQuery = { text: '', terms: [], phrases: [], prefixes: [], excludes: [], filters: {} };
  const free: string[] = [];
  for (const m of q.normalize('NFKC').matchAll(TOKEN)) {
    const [, neg, key, quoted, bare] = m;
    const value = (quoted ?? bare ?? '').trim();
    if (!value) continue;
    const k = key?.toLowerCase();
    if (k && KEYS.has(k)) {
      if (k === 'since' || k === 'until') { if (/^\d{4}(-\d{2}){0,2}$/.test(value)) out.filters[k] = value; continue; }
      const f = out.filters as Record<string, string[]>;
      (f[k] ??= []).push(k === 'type' || k === 'kind' || k === 'status' || k === 'is' ? value.toLowerCase() : value);
      continue;
    }
    const word = key ? `${key}:${value}` : value; // unknown key: treat literally
    if (neg) { out.excludes.push(...(quoted !== undefined ? [quoted] : terms(word))); continue; }
    if (quoted !== undefined && !key) { out.phrases.push(quoted); free.push(quoted); continue; }
    if (/^[\p{L}\p{N}_]{2,}\*$/u.test(word)) { out.prefixes.push(word.slice(0, -1).toLowerCase()); free.push(word.slice(0, -1)); continue; }
    free.push(word);
  }
  out.text = free.join(' ').trim();
  out.terms = [...new Set(terms(out.text))].filter((t) => !STOPWORDS.has(t) && !out.prefixes.includes(t)).slice(0, 24);
  return out;
}

/** FTS5 MATCH expression: (any term | phrase | prefix*) AND required phrases NOT excludes. Every token quoted (injection-safe). */
export function ftsExpression(p: ParsedQuery): string | null {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const any = [...p.terms.map(q), ...p.prefixes.map((x) => `${q(x)}*`), ...p.phrases.map(q)];
  if (!any.length) return null;
  let expr = `(${any.join(' OR ')})`;
  for (const ph of p.phrases) expr += ` AND ${q(ph)}`;
  for (const ex of p.excludes) expr += ` NOT ${q(ex)}`;
  return expr;
}
