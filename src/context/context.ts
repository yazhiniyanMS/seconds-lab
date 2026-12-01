import type { DatabaseSync } from 'node:sqlite';
import { estimateTokens, truncateToTokens, shingles, jaccard } from '../core/text.ts';
import { err } from '../core/errors.ts';
import type { Search, SearchOptions, Hit } from '../search/search.ts';
import type { ContextPreset, VaultSettings } from '../vault/settings.ts';
import type { Privacy } from '../security/permissions.ts';

export interface ContextRequest {
  task: string;
  project?: string;
  person?: string;
  preset?: string;
  budget?: number;          // overrides preset budget
  maxTier?: number;         // overrides preset depth (0..4)
  since?: string; until?: string;
  exclude?: string[];
  privacy?: Privacy[];
}

export interface ContextItem { tier: number; ref: string; kind: string; title: string; tokens: number; truncated: boolean; score?: number; why: string[]; text: string; path: string }
export interface ContextPackage {
  task: string; preset: string; budget: number; used: number; maxTier: number;
  items: ContextItem[]; omitted: { ref: string; title: string; reason: string }[];
  semantic: string; text: string; ms: number;
}

const TIER_NAMES = ['Global preferences', 'Overview', 'Specific memories', 'Documentation', 'History'];
const MIN_ITEM_TOKENS = 50;

/**
 * Builds the smallest useful context package for a task. Tiers are filled in order, each capped at a share
 * of the budget; items that don't fit are truncated (with a ref to fetch the full text) or listed as omitted.
 */
export class ContextEngine {
  db: DatabaseSync;
  search: Search;
  settings: VaultSettings;
  private cache = new Map<string, ContextPackage>();
  constructor(db: DatabaseSync, search: Search, settings: VaultSettings) { this.db = db; this.search = search; this.settings = settings; }

  presets() { return this.settings.context.presets; }

  async build(req: ContextRequest): Promise<ContextPackage> {
    const t0 = performance.now();
    const presetName = req.preset ?? this.settings.context.default_preset;
    const preset: ContextPreset | undefined = this.settings.context.presets[presetName];
    if (!preset) throw err('UNKNOWN_PRESET', `Unknown preset ${presetName}; available: ${Object.keys(this.settings.context.presets).join(', ')}`);
    const budget = Math.max(100, Math.min(req.budget ?? preset.budget, 200_000));
    const maxTier = Math.max(0, Math.min(req.maxTier ?? preset.maxTier, 4));
    const key = JSON.stringify({ req, budget, maxTier, v: this.version() });
    const hit = this.cache.get(key);
    if (hit) return hit;

    const items: ContextItem[] = [];
    const omitted: ContextPackage['omitted'] = [];
    const seenShingles: Set<string>[] = [];
    const seenRefs = new Set<string>(req.exclude ?? []);
    let used = 0;
    // Fill to ~90% of the budget; rendering adds tier headings. A final pass below enforces the hard limit.
    const fillBudget = Math.floor(budget * 0.9);
    used += estimateTokens(`# Context for: ${req.task}\n_preset x, budget x tokens; refs can be expanded with memory_get_\n`) + 12;

    const add = (tier: number, cap: number, c: { ref: string; kind: string; title: string; text: string; path: string; score?: number; why: string[] }): boolean => {
      if (seenRefs.has(c.ref)) return false;
      const sh = shingles(c.text);
      const dup = seenShingles.findIndex((s) => jaccard(s, sh) > 0.7);
      if (dup >= 0) { omitted.push({ ref: c.ref, title: c.title, reason: `near-duplicate of ${items[dup]?.ref ?? 'earlier item'}` }); seenRefs.add(c.ref); return false; }
      const tierUsed = items.filter((i) => i.tier === tier).reduce((s, i) => s + i.tokens, 0);
      const room = Math.min(cap - tierUsed, fillBudget - used);
      const framing = estimateTokens(`### ${c.title} (${c.ref})\n`);
      let body = c.text, truncated = false;
      if (estimateTokens(body) + framing > room) {
        if (room - framing < MIN_ITEM_TOKENS) { omitted.push({ ref: c.ref, title: c.title, reason: room <= 0 ? 'budget exhausted' : 'did not fit remaining budget' }); return false; }
        ({ text: body, truncated } = truncateToTokens(body, room - framing));
      }
      const tokens = estimateTokens(body) + framing;
      items.push({ tier, ref: c.ref, kind: c.kind, title: c.title, tokens, truncated, score: c.score, why: c.why, text: body, path: c.path });
      seenRefs.add(c.ref); seenShingles.push(sh); used += tokens;
      return true;
    };
    const cap = (t: number) => Math.floor(budget * (preset.perTier[t] ?? 0.2));
    const privacy = req.privacy ?? ['public', 'normal'];
    const base: SearchOptions = { project: req.project, person: req.person, since: req.since, until: req.until, privacy, exclude: req.exclude };

    // Tier 0: pinned global preferences/identity (importance >= 4).
    const prefs = this.db.prepare(`SELECT id, type, title, content, path, privacy FROM neurons WHERE type IN ('preference','identity') AND status = 'active' AND importance >= 4 ORDER BY importance DESC, updated DESC LIMIT 20`).all() as any[];
    for (const p of prefs) if (privacy.includes(p.privacy)) add(0, cap(0), { ref: p.id, kind: 'neuron', title: p.title, text: p.content || p.title, path: p.path, why: ['pinned global preference'] });

    // Tier 1: scoped overview.
    if (maxTier >= 1) {
      if (req.project) {
        const overview = this.db.prepare(`SELECT ref, title, heading, content, path, privacy FROM docs WHERE project = ? AND kind = 'project' AND privacy IN (${privacy.map(() => '?').join(',')}) ORDER BY ord LIMIT 2`).all(req.project, ...privacy) as any[];
        if (!overview.length) throw err('NO_SUCH_PROJECT', `Project not indexed: ${req.project}`);
        for (const o of overview) add(1, cap(1), { ref: o.ref, kind: 'project', title: o.heading ?? o.title, text: o.content, path: o.path, why: ['project overview'] });
        const status = this.db.prepare(`SELECT ref, title, content, path FROM docs WHERE path = ? ORDER BY ord LIMIT 3`).all(`projects/${req.project}/STATUS.md`) as any[];
        for (const s of status) add(1, cap(1), { ref: s.ref, kind: 'note', title: `Status: ${s.title}`, text: s.content, path: s.path, why: ['current project status'] });
      }
      if (req.person) {
        const p = this.db.prepare(`SELECT id, title, content, path, privacy FROM neurons WHERE type = 'person' AND (id = ? OR lower(title) = lower(?))`).get(req.person, req.person) as any;
        if (p && privacy.includes(p.privacy)) add(1, cap(1), { ref: p.id, kind: 'neuron', title: p.title, text: p.content || p.title, path: p.path, why: ['person profile'] });
      }
    }

    // Tier 2: specific neurons ranked for the task.
    if (maxTier >= 2) {
      const r = await this.search.search(req.task, { ...base, kinds: ['neuron'], limit: 30 });
      for (const h of r.hits) add(2, cap(2), fromHit(h));
      if (req.project) {
        // Active decisions and open tasks of the project are always candidates even if wording differs.
        const decisions = this.db.prepare(`SELECT id, title, content, path FROM neurons WHERE project = ? AND type = 'decision' AND status = 'active' AND privacy IN (${privacy.map(() => '?').join(',')}) ORDER BY importance DESC, updated DESC LIMIT 5`).all(req.project, ...privacy) as any[];
        for (const d of decisions) add(2, cap(2), { ref: d.id, kind: 'neuron', title: d.title, text: d.content || d.title, path: d.path, why: ['active project decision'] });
        const tasks = this.db.prepare(`SELECT ref, title, content, path FROM docs WHERE path = ? LIMIT 1`).get(`projects/${req.project}/TASKS.md`) as any;
        if (tasks) {
          const open = tasks.content.split('\n').filter((l: string) => /^\s*[-*] \[ \]/.test(l)).join('\n');
          if (open) add(2, cap(2), { ref: tasks.ref, kind: 'note', title: 'Open tasks', text: open, path: tasks.path, why: ['unfinished project tasks'] });
        }
      }
    }
    // Tier 3: documentation sections.
    if (maxTier >= 3) {
      const r = await this.search.search(req.task, { ...base, kinds: ['manual', 'note', 'project'], limit: 15 });
      for (const h of r.hits) add(3, cap(3), fromHit(h));
    }
    // Tier 4: history (handoffs, superseded decisions).
    if (maxTier >= 4) {
      const r = await this.search.search(req.task, { ...base, kinds: ['handoff', 'neuron'], includeSuperseded: true, limit: 10 });
      for (const h of r.hits) if (h.kind === 'handoff' || h.status === 'superseded') add(4, cap(4), fromHit(h));
      if (req.project) {
        const last = this.db.prepare(`SELECT ref, title, content, path FROM docs WHERE project = ? AND kind = 'handoff' ORDER BY path DESC, ord LIMIT 3`).all(req.project) as any[];
        for (const l of last) add(4, cap(4), { ref: l.ref, kind: 'handoff', title: l.title, text: l.content, path: l.path, why: ['latest session handoff'] });
      }
    }

    const pkg: ContextPackage = { task: req.task, preset: presetName, budget, used, maxTier, items, omitted, semantic: this.search.embeddings ? 'active' : 'disabled', text: '', ms: 0 };
    pkg.text = render(pkg);
    // Hard guarantee: drop the least valuable item (deepest tier, lowest score) until the rendered package fits.
    while (estimateTokens(pkg.text) > budget && pkg.items.length) {
      let worst = 0;
      pkg.items.forEach((it, i) => { const w = pkg.items[worst]; if (it.tier > w.tier || (it.tier === w.tier && (it.score ?? 1) < (w.score ?? 1))) worst = i; });
      const [d] = pkg.items.splice(worst, 1);
      pkg.omitted.push({ ref: d.ref, title: d.title, reason: 'removed to stay within budget' });
      pkg.text = render(pkg);
    }
    pkg.used = estimateTokens(pkg.text);
    pkg.ms = Math.round(performance.now() - t0);
    if (this.cache.size > 50) this.cache.clear();
    this.cache.set(key, pkg);
    return pkg;
  }

  private version(): string {
    return (this.db.prepare(`SELECT COUNT(*) || ':' || COALESCE(MAX(indexed_at),'') AS v FROM files`).get() as any).v;
  }
}

function fromHit(h: Hit) {
  return { ref: h.ref, kind: h.kind, title: h.heading ? `${h.title} › ${h.heading}` : h.title, text: h.content || h.title, path: h.path, score: h.score, why: h.why };
}

function render(p: ContextPackage): string {
  const lines = [`# Context for: ${p.task}`, `_preset ${p.preset}, budget ${p.budget} tokens; refs can be expanded with memory_get_`, ''];
  for (let t = 0; t <= 4; t++) {
    const its = p.items.filter((i) => i.tier === t);
    if (!its.length) continue;
    lines.push(`## T${t} ${TIER_NAMES[t]}`);
    for (const i of its) lines.push(`### ${i.title} (${i.ref})${i.truncated ? ' [truncated]' : ''}`, i.text.trim(), '');
  }
  if (p.omitted.length) lines.push(`_${p.omitted.length} more item(s) available; request a deeper preset or memory_get by ref._`);
  return lines.join('\n');
}
