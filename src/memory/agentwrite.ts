import { err } from '../core/errors.ts';
import { canWriteProject, type Capability } from '../security/permissions.ts';
import { ORIGINS, type NeuronInput, type Origin, type Provenance } from '../neurons/schema.ts';
import type { Brain } from '../brain.ts';

/** Attribution supplied by an external AI with every write (docs/MCP_SECURITY.md). */
export interface Attribution { provider?: string; model?: string; session_id?: string; origin?: Origin; evidence?: string[] }

export function provenanceFor(agent: string, a: Attribution = {}, project?: string): Omit<Provenance, 'at'> {
  if (a.origin && !ORIGINS.includes(a.origin)) throw err('VALIDATION', `origin must be one of ${ORIGINS.join(', ')}`);
  return { by: 'agent', agent, provider: a.provider?.slice(0, 60), model: a.model?.slice(0, 80), session: a.session_id, origin: a.origin ?? 'generated',
    evidence: a.evidence?.slice(0, 20).map((e) => String(e).slice(0, 300)), project };
}

/** Speculative origins can never become confirmed facts automatically. */
const SPECULATIVE: Origin[] = ['inferred', 'generated'];

export type CreateOutcome =
  | { status: 'created'; id: string; path: string; neuron_status: string }
  | { status: 'duplicate'; existing: { id: string; title: string; similarity: number }[] }
  | { status: 'conflict'; id: string; existing: { id: string; title: string }[]; proposal: string; note: string }
  | { status: 'queued_for_review'; proposal: string; duplicates?: unknown; conflicts?: unknown };

/**
 * Create a memory on behalf of an agent. Never overwrites: duplicates return the existing memory, conflicts keep the
 * existing record, store the new claim as proposed with a `contradicts` link, and queue a resolution proposal.
 */
export function agentCreate(brain: Brain, cap: Capability, agent: string, input: NeuronInput, attr: Attribution = {}, opts: { allowDuplicate?: boolean } = {}): CreateOutcome {
  if (!canWriteProject(cap, input.project)) throw err('PERMISSION_DENIED', `Agent "${agent}" may not write to ${input.project ? `project ${input.project}` : 'unscoped memory'}`);
  const prov = provenanceFor(agent, attr, input.project);
  const speculative = SPECULATIVE.includes(prov.origin!);
  const n: NeuronInput = { ...input, source: input.source ?? (attr.evidence?.[0]), confidence: speculative ? Math.min(input.confidence ?? 0.5, 0.6) : input.confidence,
    status: speculative ? 'proposed' : input.status === 'proposed' ? 'proposed' : 'active' };
  const dups = brain.inbox.findDuplicates(`${n.title}\n${n.content ?? ''}`, n.type, 0.85);
  if (dups.length && !opts.allowDuplicate) return { status: 'duplicate', existing: dups };
  const conflicts = brain.inbox.findConflicts(n);
  if (cap.write !== 'direct') {
    const p = brain.inbox.propose({ kind: 'neuron', title: n.title, reason: `${prov.origin} by ${agent}${prov.model ? ` (${prov.model})` : ''}`, evidence: attr.evidence, neuron: n }, prov);
    return { status: 'queued_for_review', proposal: p.id, duplicates: p.duplicates, conflicts: p.conflicts };
  }
  if (conflicts.length) {
    const created = brain.neurons.create({ ...n, status: 'proposed', links: [...(n.links ?? []), ...conflicts.map((c) => ({ rel: 'contradicts', to: c.id, status: 'proposed' as const }))] }, prov);
    const p = brain.inbox.propose({ kind: 'supersede', title: `Conflict: "${n.title}" vs existing memory`, reason: `New ${prov.origin} claim from ${agent} disagrees with ${conflicts.length} active memory(ies). Approve to replace the existing one; reject to keep it.`,
      supersede: { old: conflicts[0].id, new: created.id }, evidence: attr.evidence }, prov);
    return { status: 'conflict', id: created.id, existing: conflicts, proposal: p.id, note: 'Existing memory kept; new claim stored as proposed and linked with contradicts; resolution queued for the user.' };
  }
  const created = brain.neurons.create(n, prov);
  return { status: 'created', id: created.id, path: brain.neurons.pathOf(created.id), neuron_status: created.status };
}
