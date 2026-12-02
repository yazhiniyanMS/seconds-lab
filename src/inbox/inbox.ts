import { readdirSync, existsSync, readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseFrontmatter, serializeFrontmatter } from '../core/frontmatter.ts';
import { newId, nowIso } from '../core/ids.ts';
import { err } from '../core/errors.ts';
import { shingles, jaccard, candidatePairs } from '../core/text.ts';
import { extractWithLlm, type ExtractorConfig, type LlmResult } from '../memory/llm-extract.ts';
import type { Candidate } from './extract.ts';
import { extractCandidates } from './extract.ts';
import { bodyHash } from '../projects/manuals.ts';
import type { Brain } from '../brain.ts';
import type { NeuronInput, Provenance, Link } from '../neurons/schema.ts';

export type ProposalKind = 'neuron' | 'link' | 'update' | 'manual_update' | 'merge' | 'supersede';
export interface ProposalInput {
  kind: ProposalKind; title: string; reason?: string; evidence?: string[];
  neuron?: NeuronInput;                                         // kind=neuron
  link?: { src: string; rel: string; dst: string; note?: string }; // kind=link
  target?: string; patch?: Record<string, unknown>;             // kind=update (neuron id) / manual_update (doc path)
  content?: string;                                             // manual_update new body
  merge?: { ids: string[]; title: string; content: string; type: string }; // kind=merge
  supersede?: { old: string; new: string; keep_on_reject?: boolean }; // kind=supersede: approve = new replaces old; reject = new is archived (or both kept when keep_on_reject)
}
export interface Proposal extends ProposalInput { id: string; status: 'pending' | 'approved' | 'rejected'; created: string; provenance: Provenance; duplicates?: { id: string; title: string; similarity: number }[]; conflicts?: { id: string; title: string }[]; path: string }

/**
 * Review queue. Proposals are Markdown files in inbox/proposals/ so they are visible and editable outside the app.
 * Approved/rejected proposals are archived with their decision (archive/proposals/), never deleted.
 */
export class Inbox {
  brain: Brain;
  constructor(brain: Brain) { this.brain = brain; }

  propose(input: ProposalInput, prov: Omit<Provenance, 'at'>): Proposal {
    const id = newId('p');
    const p: Proposal = { ...input, id, status: 'pending', created: nowIso(), provenance: { ...prov, at: nowIso() }, path: `inbox/proposals/${id}.md` };
    if (input.kind === 'neuron' && input.neuron) {
      p.duplicates = this.findDuplicates(`${input.neuron.title}\n${input.neuron.content ?? ''}`, input.neuron.type);
      p.conflicts = this.findConflicts(input.neuron);
    }
    if (input.kind === 'link' && input.link) {
      this.brain.neurons.pathOf(input.link.src);
    }
    const { path, ...fm } = p;
    const body = `# Proposal: ${p.title}\n\n${p.reason ? `**Why:** ${p.reason}\n\n` : ''}${input.neuron ? `## Proposed memory (${input.neuron.type})\n\n${input.neuron.content ?? input.neuron.title}\n` : ''}${input.content ? `## Proposed content\n\n${input.content}\n` : ''}`;
    this.brain.vault.write(path, serializeFrontmatter({ ...fm, kind: 'proposal', proposal_kind: fm.kind }, body));
    this.brain.indexer.indexPath(path);
    return p;
  }

  list(status: Proposal['status'] = 'pending'): Proposal[] {
    const dir = this.brain.vault.path('inbox/proposals');
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => this.read(`inbox/proposals/${f}`)).filter((p) => p.status === status)
      .sort((a, b) => a.created.localeCompare(b.created));
  }

  get(id: string): Proposal {
    if (!/^p_[a-z0-9]+$/.test(id)) throw err('VALIDATION', 'bad proposal id');
    const path = `inbox/proposals/${id}.md`;
    if (!this.brain.vault.exists(path)) throw err('NOT_FOUND', `No pending proposal ${id}`);
    return this.read(path);
  }

  private read(path: string): Proposal {
    const { data } = parseFrontmatter<any>(this.brain.vault.read(path));
    const { proposal_kind, ...rest } = data;
    return { ...rest, kind: proposal_kind, path } as Proposal;
  }

  /** Apply a proposal (optionally with user edits to the neuron fields), then archive it. */
  approve(id: string, edits: Partial<NeuronInput> = {}, actor: Omit<Provenance, 'at'> = { by: 'user' }) {
    const p = this.get(id);
    let result: unknown;
    const prov: Omit<Provenance, 'at'> = { by: p.provenance.by, agent: p.provenance.agent, via: `approved by ${actor.by}${actor.agent ? ':' + actor.agent : ''}` };
    switch (p.kind) {
      case 'neuron': {
        const n = { ...p.neuron!, ...edits, status: 'active' as const, provenance: [{ ...p.provenance }] };
        result = this.brain.neurons.create(n as NeuronInput, prov);
        break;
      }
      case 'link': {
        const l = p.link!;
        result = this.brain.neurons.link(l.src, l.rel, l.dst, prov, 'confirmed', l.note);
        break;
      }
      case 'update':
        result = this.brain.neurons.update(p.target!, p.patch as any, prov);
        break;
      case 'manual_update': {
        const target = p.target!;
        if (this.brain.vault.exists(target)) this.brain.vault.write(`system/history/docs/${nowIso().replace(/[:.]/g, '-')}-${basename(target)}`, this.brain.vault.read(target));
        const cur = this.brain.vault.exists(target) ? parseFrontmatter<any>(this.brain.vault.read(target)) : { data: {}, body: '' };
        const fm = { ...cur.data, last_verified: nowIso(), body_hash: bodyHash(p.content ?? '') };
        this.brain.vault.write(target, serializeFrontmatter(fm, p.content ?? ''));
        this.brain.indexer.indexPath(target);
        result = { path: target };
        break;
      }
      case 'merge': {
        const m = p.merge!;
        const originals = m.ids.map((i) => this.brain.neurons.get(i));
        const merged = this.brain.neurons.create({
          type: m.type, title: m.title, content: m.content, project: originals[0].project,
          importance: Math.max(...originals.map((o) => o.importance ?? 3)), confidence: Math.max(...originals.map((o) => o.confidence ?? 0.7)),
          tags: [...new Set(originals.flatMap((o) => o.tags ?? []))], links: m.ids.map((i) => ({ rel: 'derived_from', to: i, status: 'confirmed' as const })),
          provenance: originals.flatMap((o) => o.provenance ?? []),
        }, prov);
        for (const o of originals) this.brain.neurons.supersede(o.id, merged.id, prov);
        result = merged;
        break;
      }
      case 'supersede': {
        const { old, new: nu } = p.supersede!;
        this.brain.neurons.update(nu, { status: 'active' }, prov);
        this.brain.neurons.supersede(old, nu, prov);
        result = { superseded: old, by: nu };
        break;
      }
      default: throw err('VALIDATION', `Unknown proposal kind ${(p as any).kind}`);
    }
    this.close(p, 'approved', actor);
    return result;
  }

  reject(id: string, reason?: string, actor: Omit<Provenance, 'at'> = { by: 'user' }) {
    const p = this.get(id);
    // Rejecting a conflict resolution keeps the existing memory and archives the competing new one (recoverable).
    if (p.kind === 'supersede' && p.supersede && !p.supersede.keep_on_reject) { try { this.brain.neurons.archive(p.supersede.new); } catch { /* already gone */ } }
    this.close(p, 'rejected', actor, reason);
  }

  private close(p: Proposal, status: 'approved' | 'rejected', actor: Omit<Provenance, 'at'>, reason?: string) {
    const raw = parseFrontmatter<any>(this.brain.vault.read(p.path));
    const fm = { ...raw.data, status, decided: nowIso(), decided_by: actor.agent ?? actor.by, decision_reason: reason };
    this.brain.vault.write(`archive/proposals/${p.id}.md`, serializeFrontmatter(fm, raw.body));
    this.brain.vault.softDelete(p.path); // keep nothing pending; original stays recoverable in archive/deleted
    this.brain.indexer.indexPath(p.path);
  }

  /** Near-duplicates among active neurons (same type preferred). */
  /** Same results as findDuplicates, but the existing memories are shingled once: use for bulk checks (import). */
  duplicateFinder(): (text: string, type?: string, threshold?: number) => { id: string; title: string; similarity: number }[] {
    const rows = (this.brain.db.prepare(`SELECT id, title, content, type FROM neurons WHERE status IN ('active','proposed')`).all() as any[]).map((r) => ({ id: r.id, title: r.title, type: r.type, sh: shingles(`${r.title}\n${r.content}`) }));
    return (text, type, threshold = 0.5) => { const sh = shingles(text);
      return rows.map((r) => ({ id: r.id, title: r.title, similarity: jaccard(sh, r.sh) * (type && r.type !== type ? 0.8 : 1) })).filter((r) => r.similarity >= threshold).sort((a, b) => b.similarity - a.similarity).slice(0, 5).map((r) => ({ ...r, similarity: Math.round(r.similarity * 100) / 100 })); };
  }

  findDuplicates(text: string, type?: string, threshold = 0.5): { id: string; title: string; similarity: number }[] {
    const sh = shingles(text);
    const rows = this.brain.db.prepare(`SELECT id, title, content, type FROM neurons WHERE status IN ('active','proposed')`).all() as any[];
    return rows.map((r) => ({ id: r.id, title: r.title, similarity: jaccard(sh, shingles(`${r.title}\n${r.content}`)) * (type && r.type !== type ? 0.8 : 1) }))
      .filter((r) => r.similarity >= threshold).sort((a, b) => b.similarity - a.similarity).slice(0, 5)
      .map((r) => ({ ...r, similarity: Math.round(r.similarity * 100) / 100 }));
  }

  /** Possible conflicts: same type + entity/title, still active, but different content. */
  findConflicts(n: NeuronInput): { id: string; title: string }[] {
    if (!n.entity && !n.title) return [];
    const rows = this.brain.db.prepare(`SELECT id, title, content FROM neurons WHERE status = 'active' AND type = ? AND (lower(title) = lower(?) OR (entity IS NOT NULL AND lower(entity) = lower(?) AND type IN ('fact','preference','decision')))`)
      .all(n.type, n.title, n.entity ?? '\u0000') as any[];
    return rows.filter((r) => r.content.trim() !== (n.content ?? '').trim()).map((r) => ({ id: r.id, title: r.title }));
  }

  /**
   * A capture made on a phone (frontmatter `captured_via`) is explicit: the whole text becomes one proposal, typed by its
   * `kind`, with its project, tags and link. It is never run through the extraction rules (which would drop plain notes).
   */
  private ingestPhoneCapture(text: string, archivedRef: string, project?: string): { proposals: number; skipped: number; by_llm: number } | null {
    const { data, body } = parseFrontmatter<any>(text);
    if (!data || !data.captured_via) return null;
    const TYPES: Record<string, string> = { note: 'observation', idea: 'idea', task: 'task', link: 'resource', research: 'concept' };
    const content = body.trim(); if (!content) return { proposals: 0, skipped: 0, by_llm: 0 };
    const title = (content.split('\n').find((l) => l.trim()) ?? content).replace(/^#+\s*/, '').slice(0, 80);
    const tags = (Array.isArray(data.tags) ? data.tags : String(data.tags ?? '').split(',')).map((t: unknown) => String(t).trim().replace(/^#/, '')).filter(Boolean);
    const proj = data.project ? String(data.project) : project;
    const known = proj && this.brain.projects.list().some((p: any) => p.slug === proj) ? proj : undefined;
    this.propose({ kind: 'neuron', title, reason: `Captured on a phone (${data.captured_via})`, evidence: [archivedRef], neuron: { type: TYPES[String(data.kind ?? 'note')] ?? 'observation', title, content, tags, ...(known ? { project: known } : {}), source: data.url ? String(data.url) : 'phone' } as any }, { by: 'user', via: 'phone capture' });
    return { proposals: 1, skipped: 0, by_llm: 0 };
  }

  /** Ingest raw files from inbox/raw: preserve original in archive/imported, create proposals for extracted candidates. */
  processRaw(opts: { project?: string } = {}): { files: number; proposals: number; skipped_duplicates: number } {
    const dir = this.brain.vault.path('inbox/raw');
    let files = 0, proposals = 0, skipped = 0;
    for (const f of existsSync(dir) ? readdirSync(dir) : []) {
      if (f.startsWith('.') || !/\.(md|txt|markdown)$/i.test(f)) continue;
      const rel = `inbox/raw/${f}`;
      const text = readFileSync(this.brain.vault.path(rel), 'utf8');
      const stamp = nowIso().slice(0, 10);
      const archived = `archive/imported/${stamp}/${f}`;
      const r = this.ingestPhoneCapture(text, archived, opts.project) ?? this.ingestText(text, archived, opts.project);
      this.brain.vault.move(rel, this.brain.vault.exists(archived) ? `archive/imported/${stamp}/${newId('f')}-${f}` : archived);
      files++; proposals += r.proposals; skipped += r.skipped;
    }
    return { files, proposals, skipped_duplicates: skipped };
  }

  /**
   * Rules plus (optionally) the local extraction model. LLM candidates that restate a rule candidate are dropped;
   * if the model is unavailable the rules still run and the error is reported, never swallowed.
   */
  async ingestTextSmart(text: string, sourceRef: string, project?: string, llm?: ExtractorConfig): Promise<{ proposals: number; skipped: number; llm?: Omit<LlmResult, 'candidates'> & { proposed: number }; llm_error?: string }> {
    const rules = extractCandidates(text);
    let extra: Candidate[] = [], info: any, llmError: string | undefined;
    if (llm && llm.provider === 'ollama') {
      try {
        const r = await extractWithLlm(text, llm);
        const rs = rules.map((c) => shingles(c.content));
        extra = r.candidates.filter((c) => !rs.some((s) => jaccard(s, shingles(c.content)) >= 0.5) && !rules.some((x) => x.line === c.line && x.type === c.type));
        const { candidates, ...rest } = r; info = { ...rest, proposed: 0 };
      } catch (e) { llmError = (e as Error).message; }
    }
    const res = this.ingestText(text, sourceRef, project, [...rules, ...extra]);
    if (info) info.proposed = res.by_llm;
    return { proposals: res.proposals, skipped: res.skipped, ...(info ? { llm: info } : {}), ...(llmError ? { llm_error: llmError } : {}) };
  }

  async processRawSmart(opts: { project?: string; llm?: ExtractorConfig } = {}) {
    const dir = this.brain.vault.path('inbox/raw');
    let files = 0, proposals = 0, skipped = 0, llmProposals = 0, dropped = 0; const errors: string[] = [];
    for (const f of existsSync(dir) ? readdirSync(dir) : []) {
      if (f.startsWith('.') || !/\.(md|txt|markdown)$/i.test(f)) continue;
      const rel = `inbox/raw/${f}`;
      const text = readFileSync(this.brain.vault.path(rel), 'utf8');
      const stamp = nowIso().slice(0, 10);
      const archived = `archive/imported/${stamp}/${f}`;
      const r: any = this.ingestPhoneCapture(text, archived, opts.project) ?? await this.ingestTextSmart(text, archived, opts.project, opts.llm);
      this.brain.vault.move(rel, this.brain.vault.exists(archived) ? `archive/imported/${stamp}/${newId('f')}-${f}` : archived);
      files++; proposals += r.proposals; skipped += r.skipped; llmProposals += r.llm?.proposed ?? 0; dropped += r.llm?.dropped_unsupported ?? 0;
      if (r.llm_error) errors.push(`${f}: ${r.llm_error}`);
    }
    return { files, proposals, skipped_duplicates: skipped, llm_proposals: llmProposals, llm_dropped_unsupported: dropped, llm_errors: errors };
  }

  ingestText(text: string, sourceRef: string, project?: string, candidates?: Candidate[]): { proposals: number; skipped: number; by_llm: number } {
    let proposals = 0, skipped = 0, byLlm = 0;
    for (const c of candidates ?? extractCandidates(text)) {
      const dups = this.findDuplicates(c.content, c.type, 0.8);
      if (dups.length) { skipped++; continue; }
      const isLlm = c.rule.startsWith('llm:');
      this.propose({ kind: 'neuron', title: c.title, reason: isLlm ? `Extracted by local model ${c.rule.slice(4)} from ${sourceRef}:${c.line} (quote verified in source)` : `Extracted by rule "${c.rule}" from ${sourceRef}:${c.line}`, evidence: [`${sourceRef}:${c.line}`],
        neuron: { type: c.type, title: c.title, content: c.content, confidence: c.confidence, source: sourceRef, source_ref: `${sourceRef}:${c.line}`, project } },
        isLlm ? { by: 'agent', agent: `extract:${c.rule.slice(4)}`, provider: 'ollama', model: c.rule.slice(4), origin: 'inferred' as const } : { by: 'rule', agent: `extract:${c.rule}` });
      proposals++; if (isLlm) byLlm++;
    }
    return { proposals, skipped, by_llm: byLlm };
  }

  /** Suggest merges for clusters of near-duplicate active neurons (consolidation). Proposals only. */
  suggestConsolidation(threshold = 0.6): number {
    const rows = this.brain.db.prepare(`SELECT id, title, content, type FROM neurons WHERE status = 'active'`).all() as any[];
    const pending = new Set(this.list().flatMap((p) => p.merge?.ids ?? []));
    const used = new Set<string>();
    let n = 0;
    const sh = rows.map((r) => shingles(`${r.title}\n${r.content}`));
    // Candidate pairs via shared shingles (near-linear) instead of comparing every pair.
    const nb = new Map<number, number[]>();
    for (const [a, b] of candidatePairs(sh, rows.map((r) => r.type), 2)) if (jaccard(sh[a], sh[b]) >= threshold) { nb.set(a, [...(nb.get(a) ?? []), b]); nb.set(b, [...(nb.get(b) ?? []), a]); }
    for (let i = 0; i < rows.length; i++) {
      if (used.has(rows[i].id) || pending.has(rows[i].id) || !nb.has(i)) continue;
      const group = [i];
      for (const j of (nb.get(i) ?? []).sort((x, y) => x - y)) if (!used.has(rows[j].id) && !pending.has(rows[j].id)) group.push(j);
      if (group.length < 2) continue;
      for (const g of group) used.add(rows[g].id);
      const longest = group.map((g) => rows[g]).sort((a, b) => b.content.length - a.content.length)[0];
      this.propose({ kind: 'merge', title: `Merge ${group.length} similar ${rows[i].type} memories`, reason: 'Near-duplicate content; merged memory keeps derived_from links to the originals, which are marked superseded.',
        merge: { ids: group.map((g) => rows[g].id), title: longest.title, content: longest.content, type: rows[i].type } }, { by: 'rule', agent: 'consolidate' });
      n++;
    }
    return n;
  }
}

export type { Link };
