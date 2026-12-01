import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { err } from '../core/errors.ts';

export type WriteMode = 'none' | 'propose' | 'direct';
export type Privacy = 'public' | 'normal' | 'sensitive' | 'secret';
export const PRIVACY_LEVELS: Privacy[] = ['public', 'normal', 'sensitive', 'secret'];

export interface Capability {
  read: boolean;
  /** May sensitive memories be returned when the caller explicitly asks for them? `secret` is never returned to agents. */
  include_sensitive: boolean;
  write: WriteMode;
  delete: boolean;
  /** Project slugs this agent may write to ('*' = all). Reads are not project-restricted unless read_projects is set. */
  projects: string[];
  read_projects?: string[];
}

export interface PermissionsFile { default: Capability; agents?: Record<string, Partial<Capability>> }

export const DEFAULT_PERMISSIONS: PermissionsFile = {
  default: { read: true, include_sensitive: false, write: 'propose', delete: false, projects: ['*'] },
  agents: {
    // Example: trust a specific agent to write directly to one project.
    // claude-code: { write: direct, projects: [my-project] }
  },
};

/** The local human user (CLI/UI) has full capability; agents (MCP) get the configured policy. */
export const USER_CAPABILITY: Capability = { read: true, include_sensitive: true, write: 'direct', delete: true, projects: ['*'] };

export function normalizeAgent(name: string | undefined): string {
  return (name ?? 'unknown-agent').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(0, 64) || 'unknown-agent';
}

export function loadCapability(vaultRoot: string, agent: string): Capability {
  const p = join(vaultRoot, 'system/permissions.yaml');
  const file: PermissionsFile = existsSync(p) ? (parse(readFileSync(p, 'utf8')) as PermissionsFile) : DEFAULT_PERMISSIONS;
  const base = { ...DEFAULT_PERMISSIONS.default, ...(file?.default ?? {}) };
  const over = file?.agents?.[agent] ?? {};
  const cap = { ...base, ...over } as Capability;
  if (!['none', 'propose', 'direct'].includes(cap.write)) cap.write = 'propose';
  return cap;
}

export function canWriteProject(cap: Capability, project: string | undefined): boolean {
  if (cap.write === 'none') return false;
  if (!project) return cap.projects.includes('*');
  return cap.projects.includes('*') || cap.projects.includes(project);
}

export function canReadProject(cap: Capability, project: string | undefined): boolean {
  if (!cap.read) return false;
  if (!cap.read_projects || cap.read_projects.includes('*') || !project) return true;
  return cap.read_projects.includes(project);
}

/** Which privacy levels the caller may see. */
export function visiblePrivacy(cap: Capability, wantSensitive: boolean, isUser: boolean): Privacy[] {
  if (isUser) return wantSensitive ? ['public', 'normal', 'sensitive', 'secret'] : ['public', 'normal'];
  return wantSensitive && cap.include_sensitive ? ['public', 'normal', 'sensitive'] : ['public', 'normal'];
}

export function requireRead(cap: Capability) { if (!cap.read) throw err('PERMISSION_DENIED', 'Read access is disabled for this agent'); }
