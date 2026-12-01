/** Token estimate. Heuristic (~4 chars/token for English prose, code is denser). Documented as an estimate. */
export function estimateTokens(s: string): number {
  if (!s) return 0;
  const words = s.split(/\s+/).filter(Boolean).length;
  return Math.max(Math.ceil(s.length / 4), Math.ceil(words * 1.3));
}

export const STOPWORDS = new Set(('a an and are as at be but by for from has have how i if in into is it its of on or our so that the their them then there these they this to was we what when where which who why will with you your do does did can could should would my me about not no yes any all').split(' '));

/** Lowercased content terms (no stopwords, length >= 2). */
export function terms(s: string): string[] {
  return (s.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

/** Word 3-shingles for near-duplicate detection. */
export function shingles(s: string, k = 3): Set<string> {
  const t = (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const out = new Set<string>();
  if (t.length < k) { if (t.length) out.add(t.join(' ')); return out; }
  for (let i = 0; i + k <= t.length; i++) out.add(t.slice(i, i + k).join(' '));
  return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/** Truncate to a token budget at a sentence/line boundary where possible. */
export function truncateToTokens(s: string, maxTokens: number): { text: string; truncated: boolean } {
  if (estimateTokens(s) <= maxTokens) return { text: s, truncated: false };
  const maxChars = Math.max(40, maxTokens * 4 - 20);
  let cut = s.slice(0, maxChars);
  const boundary = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf('. '));
  if (boundary > maxChars * 0.5) cut = cut.slice(0, boundary + 1);
  return { text: cut.trimEnd() + ' …', truncated: true };
}

/** First N sentences as a cheap extractive summary (no LLM required). */
export function leadSummary(s: string, sentences = 2): string {
  const flat = s.replace(/^#+\s.*$/gm, '').replace(/\s+/g, ' ').trim();
  const parts = flat.match(/[^.!?]+[.!?]+/g) ?? [flat];
  return parts.slice(0, sentences).join(' ').trim();
}
