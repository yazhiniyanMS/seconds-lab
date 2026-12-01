import { existsSync, statSync } from 'node:fs';
import { resolve, basename } from 'node:path';
import { err } from '../core/errors.ts';
import { slugify } from '../core/ids.ts';
import { git } from './git.ts';
import { analyzeRepo } from './analyze.ts';
import { generateManuals, GENERATORS } from './generators.ts';
import { readSource } from './manuals.ts';
import type { Brain } from '../brain.ts';

/** Import an existing repository as a project: read-only analysis + evidence-based manuals. */
export function importRepo(brain: Brain, repoPath: string, opts: { slug?: string; name?: string; manuals?: boolean } = {}) {
  const repo = resolve(repoPath);
  if (!existsSync(repo) || !statSync(repo).isDirectory()) throw err('NO_REPO', `Not a directory: ${repo}`);
  let name = opts.name, description: string | undefined;
  const pkg = readSource(repo, 'package.json'); if (pkg) { try { const j = JSON.parse(pkg); name ??= j.name; description = j.description; } catch { /* ignore */ } }
  const cargo = readSource(repo, 'Cargo.toml'); if (cargo && !name) name = /^\s*name\s*=\s*"([^"]+)"/m.exec(cargo)?.[1];
  const py = readSource(repo, 'pyproject.toml'); if (py && !name) name = /^\s*name\s*=\s*"([^"]+)"/m.exec(py)?.[1];
  name ??= basename(repo);
  if (!description) { const readme = readSource(repo, 'README.md'); description = readme?.replace(/^#.*$/gm, '').split(/\n\s*\n/).map((p) => p.trim()).find((p) => p && !p.startsWith('!') && !p.startsWith('['))?.slice(0, 300); }
  let repo_url: string | undefined;
  try { repo_url = git(repo, ['remote', 'get-url', 'origin']).trim().replace(/\/\/[^@/]+@/, '//') || undefined; } catch { /* no remote */ }
  const slug = opts.slug ?? slugify(name.replace(/^@[^/]+\//, ''), 40);
  if (brain.projects.list().some((p) => p.repo_path && resolve(p.repo_path) === repo)) throw err('EXISTS', `This repository is already imported`);
  const analysis = analyzeRepo(brain.db, slug, repo);
  const stack = (brain.db.prepare(`SELECT lang, SUM(lines) n FROM code_files WHERE project = ? AND lang NOT IN ('other','markdown','json','yaml','toml') GROUP BY lang ORDER BY n DESC LIMIT 4`).all(slug) as any[]).map((r) => r.lang);
  brain.projects.create({ slug, name, description, repo_path: repo, repo_url, stack });
  const manuals = opts.manuals === false ? [] : generateManuals(brain, slug, [...GENERATORS]);
  brain.projects.appendHistory(slug, `repository imported from ${repo} (${analysis.files} files, ${analysis.symbols} symbols)`);
  return { slug, name, analysis, manuals };
}

/** Re-analyse the repository and regenerate manuals (user-edited manuals get proposals instead). */
export function reindexProject(brain: Brain, slug: string) {
  const meta = brain.projects.meta(slug);
  if (!meta.repo_path) throw err('NO_REPO', `Project ${slug} has no repo_path`);
  const analysis = analyzeRepo(brain.db, slug, meta.repo_path);
  const manuals = generateManuals(brain, slug, [...GENERATORS]);
  return { slug, analysis, manuals };
}

/** Remove a project from the active vault: the folder moves to archive/deleted (restorable). Repository untouched. */
export function removeProject(brain: Brain, slug: string) {
  brain.projects.meta(slug);
  const target = brain.vault.softDelete(`projects/${slug}`);
  for (const t of ['code_files', 'code_symbols', 'code_imports', 'code_analysis']) brain.db.prepare(`DELETE FROM ${t} WHERE project = ?`).run(slug);
  brain.indexer.scan();
  return { archived_to: target };
}

/** Code facts for UI/API: languages, components, symbols search. */
export function codeSummary(brain: Brain, slug: string, q?: string) {
  const a = brain.db.prepare('SELECT * FROM code_analysis WHERE project = ?').get(slug) as any;
  if (!a) return null;
  const langs = brain.db.prepare(`SELECT lang, COUNT(*) files, SUM(lines) lines FROM code_files WHERE project = ? GROUP BY lang ORDER BY lines DESC`).all(slug);
  const roles = brain.db.prepare(`SELECT role, COUNT(*) n FROM code_files WHERE project = ? GROUP BY role`).all(slug);
  const symbols = q ? brain.db.prepare(`SELECT path, name, kind, line, exported, signature FROM code_symbols WHERE project = ? AND name LIKE ? ESCAPE '\\' ORDER BY exported DESC, length(name) LIMIT 50`)
    .all(slug, `%${q.replace(/[%_\\]/g, '\\$&')}%`) : [];
  return { analysis: a, langs, roles, symbols };
}
