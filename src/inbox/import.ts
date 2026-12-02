import { err } from '../core/errors.ts';
import type { Brain } from '../brain.ts';

/**
 * Knowledge import: preview first, then commit. Markdown/text files are preserved as-is in inbox/raw (the normal
 * extraction path); JSON and CSV rows become Memory Inbox proposals. Nothing writes a memory directly and nothing
 * overwrites an existing file or memory: duplicates are detected and skipped (or reported) and source files are kept.
 */
export interface ImportFile { name: string; text: string }
export interface Candidate { title: string; content: string; type: string; tags: string[]; project?: string; row?: number; duplicates: { id: string; title: string; similarity: number }[]; in_file_duplicate?: boolean }
export interface ImportItem { name: string; format: 'markdown' | 'text' | 'json' | 'csv' | 'unsupported'; bytes: number; candidates: Candidate[]; errors: string[]; raw_duplicate?: boolean }
export interface ImportPreview { items: ImportItem[]; totals: { files: number; candidates: number; duplicates: number; errors: number } }

const MAX_FILES = 50, MAX_FILE = 1_000_000, MAX_ROWS = 500, TYPE_RE = /^[a-z][a-z0-9_-]{0,30}$/;
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}
const tagsOf = (v: unknown) => (Array.isArray(v) ? v : String(v ?? '').split(/[;,]/)).map((t) => String(t).trim().replace(/^#/, '')).filter(Boolean).slice(0, 20);

function toCandidate(brain: Brain, find: ReturnType<Brain['inbox']['duplicateFinder']>, o: { title?: unknown; content?: unknown; type?: unknown; tags?: unknown; project?: unknown }, row: number, errors: string[], seen: Set<string>): Candidate | null {
  const content = String(o.content ?? '').trim(); let title = String(o.title ?? '').trim();
  if (!title && !content) { errors.push(`Row ${row}: needs a title or content`); return null; }
  if (!title) title = content.split('\n')[0].slice(0, 80);
  if (title.length > 200) { errors.push(`Row ${row}: title is longer than 200 characters`); return null; }
  const type = String(o.type ?? '').trim().toLowerCase() || 'fact';
  if (!TYPE_RE.test(type)) { errors.push(`Row ${row}: invalid type "${type}"`); return null; }
  const project = o.project ? String(o.project) : undefined;
  if (project && !brain.projects.list().some((p: any) => p.slug === project)) { errors.push(`Row ${row}: unknown project "${project}"`); return null; }
  const key = norm(title), dupInFile = seen.has(key); seen.add(key);
  return { title, content: content || title, type, tags: tagsOf(o.tags), project, row, duplicates: find(`${title}\n${content}`, type, 0.6), ...(dupInFile ? { in_file_duplicate: true } : {}) };
}

export function previewImport(brain: Brain, files: ImportFile[]): ImportPreview {
  if (!Array.isArray(files) || !files.length) throw err('VALIDATION', 'No files to import');
  if (files.length > MAX_FILES) throw err('VALIDATION', `Import at most ${MAX_FILES} files at a time`);
  const items: ImportItem[] = [], find = brain.inbox.duplicateFinder();
  for (const f of files) {
    const name = String(f?.name ?? '').replace(/^.*[\\/]/, ''), text = String(f?.text ?? ''), ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase();
    const item: ImportItem = { name, format: 'unsupported', bytes: Buffer.byteLength(text), candidates: [], errors: [] };
    items.push(item);
    if (!name || name.startsWith('.')) { item.errors.push('Invalid file name'); continue; }
    if (item.bytes > MAX_FILE) { item.errors.push('File is larger than 1 MB'); continue; }
    if (text.includes('\u0000')) { item.errors.push('File looks binary; only text is supported'); continue; }
    const seen = new Set<string>();
    if (ext === 'md' || ext === 'markdown' || ext === 'txt') {
      item.format = ext === 'txt' ? 'text' : 'markdown';
      if (!text.trim()) { item.errors.push('File is empty'); continue; }
      const title = (/^#\s+(.+)$/m.exec(text)?.[1] ?? name.replace(/\.[^.]+$/, '')).slice(0, 200);
      const dups = find(text, undefined, 0.6);
      item.raw_duplicate = brain.vault.exists(`inbox/raw/${name}`);
      item.candidates.push({ title, content: text.slice(0, 600), type: 'document', tags: [], duplicates: dups });
    } else if (ext === 'json') {
      item.format = 'json';
      let data: any; try { data = JSON.parse(text); } catch (e) { item.errors.push('Invalid JSON: ' + (e as Error).message); continue; }
      const arr = Array.isArray(data) ? data : Array.isArray(data?.memories) ? data.memories : null;
      if (!arr) { item.errors.push('Expected an array of objects, or { "memories": [...] }'); continue; }
      if (arr.length > MAX_ROWS) { item.errors.push(`At most ${MAX_ROWS} rows per file`); continue; }
      arr.forEach((o: any, i: number) => { if (!o || typeof o !== 'object' || Array.isArray(o)) { item.errors.push(`Row ${i + 1}: not an object`); return; } const c = toCandidate(brain, find, o, i + 1, item.errors, seen); if (c) item.candidates.push(c); });
    } else if (ext === 'csv') {
      item.format = 'csv';
      const rows = parseCsv(text); if (rows.length < 2) { item.errors.push('CSV needs a header row and at least one data row'); continue; }
      const head = rows[0].map((h) => h.trim().toLowerCase()), col = (...n: string[]) => head.findIndex((h) => n.includes(h));
      const ti = col('title', 'name'), ci = col('content', 'text', 'body', 'note'), ty = col('type'), tg = col('tags', 'tag'), pj = col('project');
      if (ti < 0 && ci < 0) { item.errors.push('CSV needs a "title" or "content" column'); continue; }
      if (rows.length - 1 > MAX_ROWS) { item.errors.push(`At most ${MAX_ROWS} rows per file`); continue; }
      rows.slice(1).forEach((r, i) => { const c = toCandidate(brain, find, { title: ti >= 0 ? r[ti] : '', content: ci >= 0 ? r[ci] : '', type: ty >= 0 ? r[ty] : '', tags: tg >= 0 ? r[tg] : '', project: pj >= 0 ? r[pj] : '' }, i + 2, item.errors, seen); if (c) item.candidates.push(c); });
    } else item.errors.push(`Unsupported file type .${ext || '?'} (use .md, .txt, .json or .csv)`);
  }
  const cands = items.flatMap((i) => i.candidates);
  return { items, totals: { files: items.length, candidates: cands.length, duplicates: cands.filter((c) => c.in_file_duplicate || c.duplicates.some((d) => d.similarity >= 0.8)).length, errors: items.reduce((a, i) => a + i.errors.length, 0) } };
}

export function commitImport(brain: Brain, files: ImportFile[], opts: { skipDuplicates?: boolean } = {}) {
  const preview = previewImport(brain, files), skipDup = opts.skipDuplicates !== false;
  let written = 0, proposals = 0, skipped = 0; const byName = new Map(files.map((f) => [String(f.name).replace(/^.*[\\/]/, ''), f.text]));
  for (const it of preview.items) {
    if (it.errors.length && !it.candidates.length) continue;
    if (it.format === 'markdown' || it.format === 'text') {
      if (skipDup && it.candidates[0]?.duplicates.some((d) => d.similarity >= 0.8)) { skipped++; continue; }
      const target = it.raw_duplicate ? `inbox/raw/${Date.now()}-${it.name}` : `inbox/raw/${it.name}`;
      brain.vault.write(target, byName.get(it.name)!); written++; continue;
    }
    for (const c of it.candidates) {
      if (skipDup && (c.in_file_duplicate || c.duplicates.some((d) => d.similarity >= 0.8))) { skipped++; continue; }
      brain.inbox.propose({ kind: 'neuron', title: c.title, reason: `Imported from ${it.name}${c.row ? ` (row ${c.row})` : ''}`, neuron: { type: c.type, title: c.title, content: c.content, tags: c.tags, ...(c.project ? { project: c.project } : {}), source: `import:${it.name}` } as any }, { by: 'import', via: 'import' });
      proposals++;
    }
  }
  return { files_written: written, proposals, skipped_duplicates: skipped, errors: preview.items.flatMap((i) => i.errors.map((e) => `${i.name}: ${e}`)), preview: preview.totals };
}
