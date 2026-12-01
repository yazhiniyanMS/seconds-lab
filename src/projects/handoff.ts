import { serializeFrontmatter, parseFrontmatter } from '../core/frontmatter.ts';
import { nowIso } from '../core/ids.ts';
import { err } from '../core/errors.ts';
import { gitState } from './git.ts';
import type { Brain } from '../brain.ts';

export interface HandoffInput {
  project: string; agent?: string; model?: string; objective: string; initial_state?: string; completed?: string[];
  files_modified?: string[]; commands?: string[]; tests?: string[]; test_results?: string; decisions?: string[]; problems?: string[];
  unfinished?: string[]; next_actions?: string[]; memories?: string[]; manuals?: string[];
  provider?: string; session_id?: string; interrupted?: boolean; summary?: string; discoveries?: string[]; failed_attempts?: string[]; blockers?: string[]; questions?: string[]; assumptions?: string[];
}

const list = (xs?: string[]) => (xs && xs.length ? xs.map((x) => `- ${x.replace(/\n/g, ' ')}`).join('\n') : '_none recorded_');

/** Session handoffs: one Markdown file per session in projects/<slug>/sessions/. Self-contained; no transcript needed. */
export function createHandoff(brain: Brain, h: HandoffInput): { path: string } {
  const meta = brain.projects.meta(h.project);
  if (!h.objective?.trim()) throw err('VALIDATION', 'objective is required');
  const at = nowIso();
  const agent = (h.agent ?? 'unknown').toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 40);
  const git = meta.repo_path ? gitState(meta.repo_path, 5) : undefined;
  const gitMd = !git ? '_no repository configured_' : 'error' in git ? `_${git.error}_`
    : `- branch: \`${git.branch}\` @ \`${git.head}\`\n- uncommitted changes: ${git.dirty.length}${git.dirty.length ? '\n' + git.dirty.slice(0, 30).map((d) => `  - \`${d}\``).join('\n') : ''}\n- recent commits:\n${git.recent.map((c) => `  - ${c.sha} ${c.date} ${c.subject}`).join('\n')}`;
  const fm = { kind: 'handoff', project: h.project, date: at, agent, provider: h.provider, model: h.model, session_id: h.session_id, interrupted: h.interrupted || undefined, objective: h.objective.split('\n')[0].slice(0, 200),
    git_head: git && !('error' in git) ? git.head : undefined, memories: h.memories, manuals: h.manuals };
  const body = `# ${h.interrupted ? 'Interrupted session — recovered handoff' : 'Handoff'}: ${h.objective.split('\n')[0].slice(0, 120)}
${h.interrupted ? '\n> The session ended without a handoff. Only recorded entries are below; verify progress before relying on it.\n' : ''}
## Objective
${h.objective}
${h.summary ? `\n## Summary\n${h.summary}\n` : ''}
## Initial state
${h.initial_state ?? '_not recorded_'}

## Work completed
${list(h.completed)}

## Files modified
${list(h.files_modified)}

## Commands executed
${list(h.commands)}

## Tests
${list(h.tests)}

**Results:** ${h.test_results ?? '_not recorded_'}

## Decisions
${list(h.decisions)}

## Discoveries
${list(h.discoveries)}

## Problems
${list(h.problems)}

## Blockers
${list(h.blockers)}

## Failed approaches
${list(h.failed_attempts)}

## Open questions
${list(h.questions)}

## Unverified assumptions
${list(h.assumptions)}

## Unfinished tasks
${list(h.unfinished)}

## Next recommended actions
${list(h.next_actions)}

## Relevant memories
${list(h.memories?.map((m) => `[[${m}]]`))}

## Relevant manuals
${list(h.manuals?.map((m) => `[[${m}]]`))}

## Git state
${gitMd}
`;
  const path = `projects/${h.project}/sessions/${at.replace(/[:.]/g, '-').slice(0, 19)}-${agent}.md`;
  brain.vault.write(path, serializeFrontmatter(fm, body));
  brain.indexer.indexPath(path);
  brain.projects.appendHistory(h.project, `session handoff by ${agent}: ${fm.objective}`);
  return { path };
}

/** Everything a new agent needs to resume: latest handoff (full), status, open tasks, decisions. */
export function resumeContext(brain: Brain, project: string) {
  const st = brain.projects.status(project, { git: true });
  const latest = st.handoffs[0];
  const handoff = latest ? parseFrontmatter(brain.vault.read(latest.path)) : undefined;
  return {
    project: st.meta, status: st.status, open_tasks: st.open_tasks, decisions: st.decisions,
    latest_handoff: latest ? { path: latest.path, ...handoff!.data, body: handoff!.body } : null,
    earlier_handoffs: st.handoffs.slice(1), git: st.git,
  };
}
