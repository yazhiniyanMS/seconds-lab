import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join, extname, resolve, relative } from 'node:path';
import { parseFrontmatter, serializeFrontmatter } from '../core/frontmatter.ts';
import { sha256, nowIso } from '../core/ids.ts';
import { err } from '../core/errors.ts';
import { git, gitState } from './git.ts';
import type { Brain } from '../brain.ts';

export interface SourceRef { path: string; sha256: string }
const GENERATOR = 'repo-overview@1';
/** Hash of a document body, insensitive to the surrounding whitespace added by frontmatter serialization. */
export const bodyHash = (body: string) => sha256(body.trim());
const SKIP = new Set(['.git', 'node_modules', 'dist', 'build', 'target', '.next', 'vendor', '__pycache__', '.venv', 'venv']);

export function repoFiles(repo: string): string[] {
  try {
    const tracked = git(repo, ['ls-files', '-co', '--exclude-standard']).split('\n').filter(Boolean);
    if (tracked.length) return tracked;
  } catch { /* not git: walk */ }
  const out: string[] = [];
  const walk = (d: string, depth: number) => {
    if (depth > 6 || out.length > 20000) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith('.') || SKIP.has(e.name)) continue;
      const abs = join(d, e.name);
      if (e.isDirectory()) walk(abs, depth + 1); else out.push(relative(repo, abs));
    }
  };
  walk(repo, 0);
  return out;
}

export function readSource(repo: string, rel: string, max = 200_000): string | undefined {
  const abs = resolve(repo, rel);
  if (relative(repo, abs).startsWith('..')) return undefined;
  if (!existsSync(abs) || statSync(abs).size > max) return undefined;
  return readFileSync(abs, 'utf8');
}

/**
 * Generate a grounded repository overview manual. Every statement is derived from a file that is cited
 * with its content hash, so freshness can be verified later. No LLM is used.
 */
export function generateRepoManual(brain: Brain, slug: string): { path: string; action: 'created' | 'updated' | 'proposed' | 'unchanged'; sources: number } {
  const meta = brain.projects.meta(slug);
  if (!meta.repo_path) throw err('NO_REPO', `Project ${slug} has no repo_path`);
  const repo = resolve(meta.repo_path);
  if (!existsSync(repo)) throw err('NO_REPO', `Repository path does not exist: ${repo}`);
  const files = repoFiles(repo);
  const sources: SourceRef[] = [];
  const cite = (rel: string, text: string) => { if (!sources.find((s) => s.path === rel)) sources.push({ path: rel, sha256: sha256(text) }); return `\`${rel}\``; };
  const sections: string[] = [];

  // Languages
  const ext = new Map<string, number>();
  for (const f of files) { const e = extname(f).toLowerCase() || '(none)'; ext.set(e, (ext.get(e) ?? 0) + 1); }
  sections.push(`## Composition\n\n${files.length} tracked files. By extension:\n\n| Extension | Files |\n|---|---|\n${[...ext].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([e, n]) => `| ${e} | ${n} |`).join('\n')}\n\n_Source: file listing (${files.length >= 0 ? 'git ls-files or directory walk' : ''})._`);

  // Layout
  const top = new Map<string, number>();
  for (const f of files) { const t = f.includes('/') ? f.split('/')[0] + '/' : f; top.set(t, (top.get(t) ?? 0) + 1); }
  sections.push(`## Layout\n\n${[...top].sort().map(([t, n]) => `- \`${t}\`${t.endsWith('/') ? ` — ${n} files` : ''}`).join('\n')}`);

  // README
  const readme = files.find((f) => /^readme(\.md|\.txt)?$/i.test(f));
  if (readme) {
    const t = readSource(repo, readme);
    if (t) {
      const title = /^#\s+(.+)$/m.exec(t)?.[1];
      const para = t.replace(/^#.*$/gm, '').split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !p.startsWith('![') && !p.startsWith('[!'));
      sections.push(`## Purpose (from README)\n\n${title ? `**${title}**\n\n` : ''}${para ? `> ${para.slice(0, 800).replace(/\n/g, '\n> ')}` : '_README has no prose paragraph._'}\n\n_Source: ${cite(readme, t)}_`);
    }
  }

  // Manifests
  const man: string[] = [];
  for (const f of files.filter((f) => /(^|\/)package\.json$/.test(f) && !f.includes('node_modules')).slice(0, 5)) {
    const t = readSource(repo, f); if (!t) continue;
    try {
      const p = JSON.parse(t);
      man.push(`### ${cite(f, t)} — ${p.name ?? '(unnamed)'}${p.version ? ` ${p.version}` : ''}\n` +
        (p.description ? `\n${p.description}\n` : '') +
        (p.scripts ? `\n**Scripts** (development commands):\n\n${Object.entries(p.scripts).map(([k, v]) => `- \`npm run ${k}\` → \`${v}\``).join('\n')}\n` : '') +
        (p.dependencies ? `\n**Dependencies:** ${Object.keys(p.dependencies).map((d) => `\`${d}\``).join(', ')}\n` : '') +
        (p.devDependencies ? `\n**Dev dependencies:** ${Object.keys(p.devDependencies).map((d) => `\`${d}\``).join(', ')}\n` : '') +
        (p.bin ? `\n**Executables:** ${typeof p.bin === 'string' ? `\`${p.bin}\`` : Object.entries(p.bin).map(([k, v]) => `\`${k}\` → \`${v}\``).join(', ')}\n` : '') +
        (p.main ? `\n**Entry:** \`${p.main}\`\n` : ''));
    } catch { man.push(`- ${cite(f, t)}: invalid JSON`); }
  }
  for (const f of files.filter((f) => /(^|\/)Cargo\.toml$/.test(f)).slice(0, 5)) {
    const t = readSource(repo, f); if (!t) continue;
    const name = /^\s*name\s*=\s*"([^"]+)"/m.exec(t)?.[1];
    const deps = /\[dependencies\]([\s\S]*?)(\n\[|$)/.exec(t)?.[1].split('\n').map((l) => /^\s*([\w-]+)\s*=/.exec(l)?.[1]).filter(Boolean) ?? [];
    man.push(`### ${cite(f, t)} — Rust crate ${name ?? ''}\n\n**Dependencies:** ${deps.map((d) => `\`${d}\``).join(', ') || '_none_'}\n\nBuild: \`cargo build\`; test: \`cargo test\` (standard Cargo commands).\n`);
  }
  for (const f of files.filter((f) => /(^|\/)(pyproject\.toml|requirements\.txt|go\.mod)$/.test(f)).slice(0, 5)) {
    const t = readSource(repo, f); if (!t) continue;
    if (f.endsWith('go.mod')) man.push(`### ${cite(f, t)} — Go module \`${/^module\s+(\S+)/m.exec(t)?.[1] ?? '?'}\`\n`);
    else if (f.endsWith('requirements.txt')) man.push(`### ${cite(f, t)} — Python requirements\n\n${t.split('\n').filter((l) => l.trim() && !l.startsWith('#')).slice(0, 30).map((l) => `- \`${l.trim()}\``).join('\n')}\n`);
    else man.push(`### ${cite(f, t)} — Python project \`${/^\s*name\s*=\s*"([^"]+)"/m.exec(t)?.[1] ?? '?'}\`\n`);
  }
  if (man.length) sections.push(`## Build system and dependencies\n\n${man.join('\n')}`);

  // Entry points
  const entries = files.filter((f) => /(^|\/)(main|index|app|server|cli|lib)\.(ts|tsx|js|mjs|rs|py|go|swift)$/.test(f) && !/test|spec/.test(f)).slice(0, 20);
  if (entries.length) sections.push(`## Likely entry points\n\nFiles named like conventional entry points (heuristic, verify before relying on it):\n\n${entries.map((e) => `- \`${e}\``).join('\n')}`);

  // Tests
  const tests = files.filter((f) => /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.\w+$|_test\.(go|py)$/.test(f));
  sections.push(`## Tests\n\n${tests.length ? `${tests.length} test files detected, e.g.:\n\n${tests.slice(0, 10).map((t) => `- \`${t}\``).join('\n')}` : '_No test files detected by naming convention._'}`);

  // Git
  const gs = gitState(repo, 10);
  if (!('error' in gs)) sections.push(`## Recent history\n\nBranch \`${gs.branch}\` @ \`${gs.head}\`; ${gs.dirty.length} uncommitted change(s) at generation time.\n\n${gs.recent.map((c) => `- \`${c.sha}\` ${c.date} — ${c.subject}`).join('\n')}`);

  const body = `# ${meta.name} — Repository overview\n\n_Generated from repository evidence by \`${GENERATOR}\`. Statements cite their source file; a later\nchange to any cited file marks this manual stale. Edit freely: user edits are never overwritten without review._\n\n${sections.join('\n\n')}\n`;
  const path = `projects/${slug}/manuals/repository-overview.md`;
  return writeGeneratedManual(brain, slug, { path, title: `${meta.name} — Repository overview`, generator: GENERATOR, repo, body, sources });
}

export type ManualAction = 'created' | 'updated' | 'proposed' | 'unchanged';

/**
 * Shared writer for every generator: keeps the previous version in system/history, never overwrites a manual the
 * user edited (a proposal is created instead), records cited sources with hashes and the git HEAD for freshness.
 */
export function writeGeneratedManual(brain: Brain, slug: string, m: { path: string; title: string; generator: string; repo: string; body: string; sources: SourceRef[] }): { path: string; action: ManualAction; sources: number } {
  const st = gitState(m.repo, 1);
  const head = 'error' in st ? undefined : st.head;
  const fm = { kind: 'manual', title: m.title, project: slug, generated: true, generator: m.generator, repo: m.repo, last_verified: nowIso(), verified_head: head,
    body_hash: bodyHash(m.body), sources: m.sources };
  const n = m.sources.length;
  if (brain.vault.exists(m.path)) {
    const cur = parseFrontmatter<any>(brain.vault.read(m.path));
    const userEdited = cur.data.body_hash && bodyHash(cur.body) !== cur.data.body_hash;
    if (userEdited) {
      const pr = brain.inbox.propose({ kind: 'manual_update', title: `Regenerated ${m.path}`, target: m.path, content: m.body, evidence: m.sources.map((s) => s.path).slice(0, 50),
        reason: 'Manual was edited by the user; regeneration is proposed instead of overwriting.' }, { by: 'rule', agent: m.generator });
      return { path: pr.path, action: 'proposed', sources: n };
    }
    if (bodyHash(cur.body) === bodyHash(m.body)) {
      // Content unchanged: refresh verification metadata only (sources re-hashed, so freshness becomes "fresh").
      brain.vault.write(m.path, serializeFrontmatter({ ...cur.data, last_verified: fm.last_verified, verified_head: head, sources: m.sources }, cur.body));
      brain.indexer.indexPath(m.path);
      return { path: m.path, action: 'unchanged', sources: n };
    }
    brain.vault.write(`system/history/manuals/${slug}/${nowIso().replace(/[:.]/g, '-')}-${m.path.split('/').pop()}`, brain.vault.read(m.path));
    brain.vault.write(m.path, serializeFrontmatter(fm, m.body));
    brain.indexer.indexPath(m.path);
    brain.projects.appendHistory(slug, `manual regenerated: ${m.path}`);
    return { path: m.path, action: 'updated', sources: n };
  }
  brain.vault.write(m.path, serializeFrontmatter(fm, m.body));
  brain.indexer.indexPath(m.path);
  brain.projects.appendHistory(slug, `manual generated: ${m.path}`);
  return { path: m.path, action: 'created', sources: n };
}

export interface Freshness { path: string; status: 'fresh' | 'stale' | 'unverifiable' | 'user-edited'; changed: string[]; missing: string[]; last_verified?: string;
  project?: string; generator?: string; commits_since?: number; repo_changed_files?: string[] }

/** Compare every generated manual's cited sources against the repository now. */
export function manualFreshness(brain: Brain): Freshness[] {
  const rows = brain.db.prepare(`SELECT path, frontmatter FROM docs WHERE kind = 'manual' AND ord = 0`).all() as any[];
  const out: Freshness[] = [];
  for (const r of rows) {
    const fm = r.frontmatter ? JSON.parse(r.frontmatter) : {};
    if (!Array.isArray(fm.sources) || !fm.repo) { if (fm.generated) out.push({ path: r.path, status: 'unverifiable', changed: [], missing: [] }); continue; }
    const changed: string[] = [], missing: string[] = [];
    const st = gitState(fm.repo, 1);
    const head = 'error' in st ? undefined : st.head;
    for (const s of fm.sources as SourceRef[]) {
      if (s.path === 'git:HEAD') { if (head && head !== s.sha256) changed.push('git:HEAD'); continue; }
      const t = readSource(fm.repo, s.path, 5_000_000);
      if (t === undefined) missing.push(s.path); else if (sha256(t) !== s.sha256) changed.push(s.path);
    }
    // Git intelligence: what changed in the repository since this manual was verified.
    let commits_since: number | undefined, repo_changed_files: string[] | undefined;
    if (fm.verified_head && head && fm.verified_head !== head) {
      try {
        commits_since = git(fm.repo, ['rev-list', '--count', `${fm.verified_head}..HEAD`]).trim() as unknown as number;
        repo_changed_files = git(fm.repo, ['diff', '--name-only', `${fm.verified_head}..HEAD`]).split('\n').filter(Boolean).slice(0, 200);
      } catch { /* history rewritten or shallow clone */ }
    }
    const { body } = parseFrontmatter(brain.vault.read(r.path));
    const edited = fm.body_hash && bodyHash(body) !== fm.body_hash;
    out.push({ path: r.path, status: changed.length || missing.length ? 'stale' : edited ? 'user-edited' : 'fresh', changed, missing, last_verified: fm.last_verified,
      project: fm.project, generator: fm.generator, commits_since: commits_since === undefined ? undefined : Number(commits_since), repo_changed_files });
  }
  return out;
}
