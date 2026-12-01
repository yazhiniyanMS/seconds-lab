import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { parseFrontmatter } from '../core/frontmatter.ts';
import { shingles, jaccard, candidatePairs } from '../core/text.ts';
import type { Brain } from '../brain.ts';

/**
 * Memory intelligence suggestions (docs/MEMORY_INTELLIGENCE.md). Everything here only creates Memory Inbox proposals
 * with a reason and evidence; nothing changes memories until the user approves. Pairs already linked, already
 * proposed, or previously rejected are never proposed again.
 */
const ENTITY_TYPES = new Set(['person', 'project', 'organization', 'place', 'tool', 'concept', 'goal', 'event']);
const CLAIM_TYPES = new Set(['fact', 'preference', 'decision']);
/** Neuron-to-neuron cosine floors per embedding model (measured, docs/MEMORY_INTELLIGENCE.md); others use the default. */
export const LINK_FLOORS: Record<string, number> = { 'nomic-embed-text': 0.68, 'all-minilm': 0.32 };
const DEFAULT_FLOOR = 0.75; // unknown model: conservative

interface Row { id: string; type: string; title: string; content: string; entity: string | null; project: string | null; updated: string; aliases: string | null }
export interface LinkSuggestion { src: string; dst: string; rel: string; score: number; signal: 'mention' | 'semantic' | 'lexical'; evidence: string }

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const words = (s: string) => s.toLowerCase().normalize('NFKC').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Pairs that must not be proposed: linked in either direction, pending, or decided before (approved or rejected). */
function blockedPairs(brain: Brain): Set<string> {
  const out = new Set<string>();
  for (const e of brain.db.prepare(`SELECT src, COALESCE(dst_ref, dst) AS dst FROM edges`).all() as any[]) out.add(pairKey(e.src, e.dst));
  const add = (data: any) => {
    if (data.link) out.add(pairKey(data.link.src, data.link.dst));
    if (data.supersede) out.add(pairKey(data.supersede.old, data.supersede.new));
    for (const a of data.merge?.ids ?? []) for (const b of data.merge.ids) if (a !== b) out.add(pairKey(a, b));
  };
  for (const p of brain.inbox.list()) add(p);
  const dir = brain.vault.path('archive/proposals');
  for (const f of existsSync(dir) ? readdirSync(dir) : []) {
    if (!f.endsWith('.md')) continue;
    try { add(parseFrontmatter<any>(readFileSync(`${dir}/${f}`, 'utf8')).data); } catch { /* unreadable archive entry: ignore */ }
  }
  return out;
}

function activeRows(brain: Brain, project?: string): Row[] {
  return brain.db.prepare(`SELECT id, type, title, content, entity, project, updated, aliases FROM neurons WHERE status = 'active'${project ? ' AND project = ?' : ''}`)
    .all(...(project ? [project] : [])) as unknown as Row[];
}

/** Sentence of `text` containing the phrase (for evidence). */
function sentenceWith(text: string, phrase: string): string {
  const i = text.toLowerCase().indexOf(phrase.toLowerCase());
  if (i < 0) return text.slice(0, 160);
  const s = Math.max(text.lastIndexOf('.', i) + 1, text.lastIndexOf('\n', i) + 1, 0);
  const e = [text.indexOf('.', i + phrase.length), text.indexOf('\n', i + phrase.length)].filter((x) => x > 0);
  return text.slice(s, e.length ? Math.min(...e) + 1 : undefined).trim().slice(0, 200);
}

/** Compute link suggestions without writing anything. */
export function computeLinkSuggestions(brain: Brain, opts: { project?: string; limit?: number; floor?: number; maxSemantic?: number } = {}): { suggestions: LinkSuggestion[]; signals: Record<string, number>; semantic: string } {
  const rows = activeRows(brain, opts.project);
  const blocked = blockedPairs(brain);
  const best = new Map<string, LinkSuggestion>();
  const consider = (s: LinkSuggestion) => {
    if (s.src === s.dst) return;
    const k = pairKey(s.src, s.dst);
    if (blocked.has(k)) return;
    const cur = best.get(k);
    if (!cur || s.score > cur.score) best.set(k, s);
  };
  const signals = { mention: 0, semantic: 0, lexical: 0 };

  // 1) Mentions: a memory's text names an entity memory (title or alias, whole words).
  const names = new Map<string, string>(); // phrase -> entity id
  let maxLen = 1;
  for (const r of rows) {
    if (!ENTITY_TYPES.has(r.type)) continue;
    const al: string[] = r.aliases ? JSON.parse(r.aliases) : [];
    for (const n of [r.title, ...al]) {
      const w = words(n);
      if (!w.length || w.join(' ').length < 3) continue;
      const k = w.join(' ');
      if (names.has(k) && names.get(k) !== r.id) names.set(k, ''); else names.set(k, r.id); // ambiguous name: no suggestion
      maxLen = Math.max(maxLen, Math.min(w.length, 5));
    }
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const r of rows) {
    const w = words(`${r.title} ${r.content}`);
    const seen = new Set<string>();
    for (let i = 0; i < w.length; i++) for (let L = 1; L <= maxLen && i + L <= w.length; L++) {
      const id = names.get(w.slice(i, i + L).join(' '));
      if (!id || id === r.id || seen.has(id)) continue;
      seen.add(id);
      const target = byId.get(id)!;
      consider({ src: r.id, dst: id, rel: 'references', score: 0.9, signal: 'mention', evidence: `"${sentenceWith(r.content || r.title, w.slice(i, i + L).join(' '))}" mentions ${target.title}` });
      signals.mention++;
    }
  }

  // 2) Semantic neighbours from local embeddings (when enabled), below duplicate level.
  let semantic = 'disabled (no embedding model)';
  const emb = brain.embeddings;
  if (emb) {
    const max = opts.maxSemantic ?? 4000;
    const vec = emb.vectors(new Set(rows.map((r) => r.id)));
    const ids = rows.map((r) => r.id).filter((id) => vec.has(id));
    const floor = opts.floor ?? LINK_FLOORS[emb.provider.model] ?? DEFAULT_FLOOR;
    if (ids.length > max) semantic = `skipped (${ids.length} memories > ${max}; use --project)`;
    else {
      semantic = `${emb.provider.model}, floor ${floor}, ${ids.length}/${rows.length} embedded`;
      const vs = ids.map((id) => vec.get(id)!);
      const sh = new Map(rows.map((r) => [r.id, shingles(`${r.title}\n${r.content}`)]));
      for (let i = 0; i < vs.length; i++) {
        const top: [number, number][] = [];
        for (let j = 0; j < vs.length; j++) {
          if (i === j) continue;
          let d = 0; const a = vs[i], b = vs[j];
          for (let k = 0; k < a.length; k++) d += a[k] * b[k];
          if (d >= floor) top.push([j, d]);
        }
        top.sort((x, y) => y[1] - x[1]);
        for (const [j, d] of top.slice(0, 3)) {
          if (jaccard(sh.get(ids[i])!, sh.get(ids[j])!) >= 0.6) continue; // near-duplicate: consolidation handles it
          consider({ src: ids[i], dst: ids[j], rel: 'related_to', score: Math.round(d * 1000) / 1000, signal: 'semantic', evidence: `semantic similarity ${d.toFixed(3)} (${emb.provider.model})` });
          signals.semantic++;
        }
      }
    }
  }

  // 3) Lexical: IDF-weighted shared content words (works without embeddings), below duplicate level.
  const STOP = new Set('the and for that with this from have has had was were are not but you your our its into about over than then they them their there what when where which while will would could should can also just only very more most some such each other been being does did done use used using after before because is to of in on it we an at be or as by so if my me do no up am he she us i a'.split(' '));
  const bag = (t: string) => new Set(words(t).map((w) => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w)).filter((w) => w.length >= 2 && !STOP.has(w) && !/^\d+$/.test(w)));
  const bags = rows.map((r) => bag(`${r.title} ${r.content}`));
  const df = new Map<string, number>();
  for (const bg of bags) for (const w of bg) df.set(w, (df.get(w) ?? 0) + 1);
  const idf = (w: string) => Math.log(1 + rows.length / (df.get(w) ?? 1));
  const mass = bags.map((bg) => [...bg].reduce((t, w) => t + idf(w), 0));
  const tri = rows.map((r) => shingles(`${r.title}\n${r.content}`));
  for (const [i, j] of candidatePairs(bags, rows.map(() => ''), 2, Math.max(50, Math.ceil(rows.length * 0.05)))) {
    const shared = [...bags[i]].filter((w) => bags[j].has(w));
    const sc = shared.reduce((t, w) => t + idf(w), 0) / Math.max(1e-9, Math.min(mass[i], mass[j]));
    if (sc < 0.3 || jaccard(tri[i], tri[j]) >= 0.6) continue;
    const top = shared.sort((x, y) => idf(y) - idf(x)).slice(0, 5);
    consider({ src: rows[i].id, dst: rows[j].id, rel: 'related_to', score: Math.round(Math.min(sc, 0.79) * 1000) / 1000, signal: 'lexical', evidence: `shared terms: ${top.join(', ')} (overlap ${sc.toFixed(2)})` });
    signals.lexical++;
  }

  const suggestions = [...best.values()].sort((a, b) => b.score - a.score).slice(0, opts.limit ?? 30);
  return { suggestions, signals, semantic };
}

export function suggestLinks(brain: Brain, opts: { project?: string; limit?: number; floor?: number } = {}) {
  const r = computeLinkSuggestions(brain, opts);
  const title = (id: string) => (brain.db.prepare('SELECT title FROM neurons WHERE id = ?').get(id) as any)?.title ?? id;
  for (const s of r.suggestions)
    brain.inbox.propose({ kind: 'link', title: `Link "${title(s.src)}" ${s.rel.replace('_', ' ')} "${title(s.dst)}"`, reason: `Suggested from ${s.signal}: ${s.evidence}`, evidence: [s.src, s.dst],
      link: { src: s.src, rel: s.rel, dst: s.dst, note: `suggested (${s.signal})` } }, { by: 'rule', agent: `suggest:${s.signal}` });
  return { proposals: r.suggestions.length, signals: r.signals, semantic: r.semantic };
}

/**
 * Possible contradictions: two active claims (fact/preference/decision) about the same entity whose titles talk about
 * the same thing (≥ 50% shared title words) but whose content differs. Proposes that the newer replaces the older;
 * rejecting keeps both unchanged.
 */
export function suggestSupersessions(brain: Brain, opts: { project?: string; limit?: number } = {}) {
  const rows = activeRows(brain, opts.project).filter((r) => CLAIM_TYPES.has(r.type) && r.entity);
  const blocked = blockedPairs(brain);
  const groups = new Map<string, Row[]>();
  for (const r of rows) { const k = `${r.type}\u0000${r.entity!.toLowerCase()}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
  let n = 0;
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => a.updated.localeCompare(b.updated));
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
      const [old, nu] = [g[i], g[j]];
      if (blocked.has(pairKey(old.id, nu.id)) || old.content.trim() === nu.content.trim()) continue;
      const ta = new Set(words(old.title)), tb = new Set(words(nu.title));
      const overlap = [...ta].filter((w) => tb.has(w)).length / Math.max(1, Math.min(ta.size, tb.size));
      if (overlap < 0.5) continue;
      if (jaccard(shingles(old.content), shingles(nu.content)) >= 0.8) continue; // same statement reworded: a merge, not a contradiction
      brain.inbox.propose({ kind: 'supersede', title: `Newer ${nu.type} about ${nu.entity} may replace an older one`,
        reason: `Both are ${nu.type}s about "${nu.entity}" on the same topic but say different things. Older (${old.updated.slice(0, 10)}): "${old.content.slice(0, 140)}" — newer (${nu.updated.slice(0, 10)}): "${nu.content.slice(0, 140)}". Approve to keep the newer one (the older is marked superseded); reject to keep both.`,
        evidence: [old.id, nu.id], supersede: { old: old.id, new: nu.id, keep_on_reject: true } }, { by: 'rule', agent: 'suggest:contradiction' });
      blocked.add(pairKey(old.id, nu.id));
      if (++n >= (opts.limit ?? 20)) return { proposals: n };
    }
  }
  return { proposals: n };
}
