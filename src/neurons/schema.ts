import { err } from '../core/errors.ts';
import { PRIVACY_LEVELS, type Privacy } from '../security/permissions.ts';

/** Built-in types. The type system is open: any lowercase identifier is accepted and gets a folder. */
export const BUILTIN_TYPES = ['person', 'project', 'organization', 'place', 'goal', 'event', 'decision', 'fact', 'observation',
  'preference', 'idea', 'concept', 'task', 'problem', 'solution', 'lesson', 'technical', 'relationship', 'resource',
  'meeting', 'milestone', 'identity'] as const;

export const BUILTIN_RELATIONS = ['related_to', 'belongs_to', 'created_by', 'collaborates_with', 'depends_on', 'supports',
  'contradicts', 'replaces', 'derived_from', 'located_at', 'part_of', 'caused_by', 'solves', 'references', 'pursues',
  'learned_from', 'supersedes', 'requires', 'blocks', 'achieves', 'evidence_for', 'implemented_in'] as const;

export type NeuronStatus = 'active' | 'proposed' | 'superseded' | 'archived' | 'expired';
export const STATUSES: NeuronStatus[] = ['active', 'proposed', 'superseded', 'archived', 'expired'];
export type LinkStatus = 'confirmed' | 'proposed';

export interface Link { rel: string; to: string; status?: LinkStatus; note?: string; created?: string }
/** Who/what produced a memory or change. AI writes carry provider/model/session/origin/evidence (Milestone 6). */
export interface Provenance { by: 'user' | 'agent' | 'rule' | 'import'; agent?: string; at: string; via?: string;
  provider?: string; model?: string; session?: string; origin?: Origin; evidence?: string[]; project?: string }
export type Origin = 'user_provided' | 'observed' | 'imported' | 'inferred' | 'generated';
export const ORIGINS: Origin[] = ['user_provided', 'observed', 'imported', 'inferred', 'generated'];

/** Frontmatter shape of a neuron file. */
export interface Neuron {
  id: string;
  type: string;
  title: string;
  content: string;
  entity?: string;
  aliases?: string[];   // alternate names, abbreviations, spellings
  topics?: string[];
  tags?: string[];
  created: string;
  updated: string;
  source?: string;
  source_ref?: string;
  confidence: number;      // 0..1
  importance: number;      // 1..5
  priority?: number;       // user-defined boost, -2..+2
  status: NeuronStatus;
  valid_from?: string;
  valid_to?: string;
  privacy: Privacy;
  project?: string;
  people?: string[];
  expires?: string;
  superseded_by?: string;
  provenance: Provenance[];
  links?: Link[];
}

export type NeuronInput = Partial<Omit<Neuron, 'id' | 'created' | 'updated'>> & { type: string; title: string; content?: string };

const IDENT = /^[a-z][a-z0-9_-]{0,39}$/;
const ISO = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;

export function validateType(t: string) { if (!IDENT.test(t)) throw err('INVALID_TYPE', `Type must match ${IDENT}: ${t}`); }
export function validateRel(r: string) { if (!IDENT.test(r)) throw err('INVALID_RELATION', `Relation must match ${IDENT}: ${r}`); }

/** Validate and normalise neuron fields. Throws BrainError with field-level messages. */
export function validateNeuron(n: Partial<Neuron>): void {
  const problems: string[] = [];
  if (!n.type || !IDENT.test(n.type)) problems.push('type: lowercase identifier required');
  if (!n.title || typeof n.title !== 'string' || !n.title.trim()) problems.push('title: required');
  if (n.title && n.title.length > 300) problems.push('title: max 300 chars');
  if (n.content && n.content.length > 200_000) problems.push('content: max 200k chars (neurons should be atomic; use a document)');
  if (n.confidence !== undefined && !(n.confidence >= 0 && n.confidence <= 1)) problems.push('confidence: 0..1');
  if (n.importance !== undefined && !(Number.isInteger(n.importance) && n.importance >= 1 && n.importance <= 5)) problems.push('importance: integer 1..5');
  if (n.priority !== undefined && !(n.priority >= -2 && n.priority <= 2)) problems.push('priority: -2..2');
  if (n.status && !STATUSES.includes(n.status)) problems.push(`status: one of ${STATUSES.join(', ')}`);
  if (n.privacy && !PRIVACY_LEVELS.includes(n.privacy)) problems.push(`privacy: one of ${PRIVACY_LEVELS.join(', ')}`);
  for (const k of ['valid_from', 'valid_to', 'expires'] as const) if (n[k] && !ISO.test(String(n[k]))) problems.push(`${k}: ISO date`);
  if (n.project && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(n.project)) problems.push('project: project slug');
  for (const l of n.links ?? []) {
    if (!l || !IDENT.test(l.rel ?? '')) problems.push(`links: invalid rel ${l?.rel}`);
    if (!l?.to) problems.push('links: target required');
  }
  for (const k of ['topics', 'tags', 'people', 'aliases'] as const) if (n[k] !== undefined && !Array.isArray(n[k])) problems.push(`${k}: list`);
  if (problems.length) throw err('VALIDATION', `Invalid neuron: ${problems.join('; ')}`, problems);
}
