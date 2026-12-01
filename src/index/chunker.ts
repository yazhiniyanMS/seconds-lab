import { sha256, slugify } from '../core/ids.ts';

/**
 * Structure-aware Markdown chunking (see docs/CHUNKING.md).
 * - A heading (H1–H4) always starts a new chunk; the heading path is kept as `hierarchy`.
 * - Blocks (paragraph, list, table, fenced code, blockquote) are never split internally.
 * - A section larger than `maxChars` is split at block boundaries; a single oversized block stays whole.
 * - Tiny trailing pieces are merged into the previous piece of the same section.
 * Every chunk records 1-based start/end line numbers in the original file and a content hash.
 */
export interface Chunk { heading: string; hierarchy: string[]; anchor: string; content: string; startLine: number; endLine: number; hash: string }

interface Block { lines: string[]; start: number; end: number; kind: 'heading' | 'code' | 'table' | 'list' | 'quote' | 'para' }

export function chunkMarkdown(body: string, title: string, opts: { firstLine?: number; maxChars?: number; minChars?: number } = {}): Chunk[] {
  const first = opts.firstLine ?? 1, MAX = opts.maxChars ?? 1500, MIN = opts.minChars ?? 200;
  const lines = body.split('\n');
  // 1. Blocks
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    const start = i;
    let kind: Block['kind'];
    if (/^(```|~~~)/.test(l.trim())) {
      const fence = l.trim().slice(0, 3); i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) i++;
      i = Math.min(i + 1, lines.length); kind = 'code';
    } else if (/^#{1,6}\s+\S/.test(l)) { i++; kind = 'heading'; }
    else if (/^\s*\|/.test(l)) { while (i < lines.length && /^\s*\|/.test(lines[i])) i++; kind = 'table'; }
    else if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) { while (i < lines.length && lines[i].trim() && (/^\s*([-*+]|\d+[.)])\s+/.test(lines[i]) || /^\s{2,}\S/.test(lines[i]))) i++; kind = 'list'; }
    else if (/^\s*>/.test(l)) { while (i < lines.length && /^\s*>/.test(lines[i])) i++; kind = 'quote'; }
    else { while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|```|~~~|\s*\||\s*>)/.test(lines[i]) && !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) i++; kind = 'para'; }
    blocks.push({ lines: lines.slice(start, i), start, end: i - 1, kind });
  }
  // 2. Sections by heading (H1–H4); H5/H6 stay inside their parent section.
  const chunks: Chunk[] = [];
  const stack: { level: number; text: string }[] = [];
  let cur: Block[] = [];
  const flush = () => {
    const body = cur.filter((b) => b.kind !== 'heading');
    if (!body.length) { cur = []; return; }
    const hierarchy = stack.length ? stack.map((s) => s.text) : [title];
    const heading = hierarchy[hierarchy.length - 1];
    const pieces: Block[][] = [];
    let piece: Block[] = [], size = 0;
    for (const b of cur) {
      const len = b.lines.join('\n').length;
      if (piece.length && size + len > MAX && piece.some((x) => x.kind !== 'heading')) { pieces.push(piece); piece = []; size = 0; }
      piece.push(b); size += len + 1;
    }
    if (piece.length) {
      const len = piece.reduce((s, b) => s + b.lines.join('\n').length, 0);
      if (pieces.length && len < MIN) pieces[pieces.length - 1].push(...piece); else pieces.push(piece);
    }
    pieces.forEach((p, k) => {
      const content = p.map((b) => b.lines.join('\n')).join('\n\n').trim();
      chunks.push({ heading, hierarchy, anchor: slugify(heading) + (k ? `-${k + 1}` : ''), content, startLine: first + p[0].start, endLine: first + p[p.length - 1].end, hash: sha256(content) });
    });
    cur = [];
  };
  for (const b of blocks) {
    const m = b.kind === 'heading' ? /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(b.lines[0]) : null;
    if (m && m[1].length <= 4) {
      flush();
      const level = m[1].length;
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      stack.push({ level, text: m[2] });
    }
    cur.push(b);
  }
  flush();
  if (!chunks.length) {
    const content = body.trim();
    chunks.push({ heading: title, hierarchy: [title], anchor: slugify(title), content, startLine: first, endLine: first + Math.max(0, lines.length - 1), hash: sha256(content) });
  }
  // Unique anchors across the document.
  const seen = new Map<string, number>();
  for (const c of chunks) { const n = seen.get(c.anchor) ?? 0; seen.set(c.anchor, n + 1); if (n) c.anchor = `${c.anchor}-${n + 1}`; }
  return chunks;
}
