import { resolve } from 'node:path';
import { err } from '../core/errors.ts';
import { git, gitState } from './git.ts';
import { analyzeRepo, componentOf } from './analyze.ts';
import { readSource, writeGeneratedManual, generateRepoManual, type SourceRef, type ManualAction } from './manuals.ts';
import { sha256 } from '../core/ids.ts';
import type { Brain } from '../brain.ts';

/**
 * Evidence-based manual generators (docs/PROJECT_INTELLIGENCE.md). Every statement comes from the analysis tables,
 * a manifest file, or git history and cites its source (file:line). Nothing is inferred by a model.
 */
export const GENERATORS = ['overview', 'architecture', 'api', 'development', 'history'] as const;
export type GeneratorName = typeof GENERATORS[number];

interface Ctx { brain: Brain; slug: string; repo: string; name: string; sources: Map<string, SourceRef> }
const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const code = (s: string) => '`' + s.replace(/`/g, "'") + '`';

function ctxFor(brain: Brain, slug: string): Ctx {
  const meta = brain.projects.meta(slug);
  if (!meta.repo_path) throw err('NO_REPO', `Project ${slug} has no repo_path`);
  const repo = resolve(meta.repo_path);
  if (!brain.db.prepare('SELECT 1 FROM code_analysis WHERE project = ?').get(slug)) analyzeRepo(brain.db, slug, repo);
  return { brain, slug, repo, name: meta.name, sources: new Map() };
}
function cite(c: Ctx, path: string, line?: number): string {
  if (!c.sources.has(path)) {
    const row = c.brain.db.prepare('SELECT hash FROM code_files WHERE project = ? AND path = ?').get(c.slug, path) as any;
    const hash = row?.hash || (() => { const t = readSource(c.repo, path, 5_000_000); return t === undefined ? '' : sha256(t); })();
    if (hash) c.sources.set(path, { path, sha256: hash });
  }
  return code(line ? `${path}:${line}` : path);
}
const rows = (c: Ctx, sql: string, ...a: any[]) => c.brain.db.prepare(sql).all(c.slug, ...a) as any[];
const header = (c: Ctx, what: string) => `# ${c.name} — ${what}\n\n_Generated from repository evidence (read-only analysis; no code was executed). Every statement cites its source;\na change to any cited file marks this manual stale. Edit freely: user edits are never overwritten without review._\n`;

function architecture(c: Ctx): string {
  const files = rows(c, `SELECT path, lang, lines, role FROM code_files WHERE project = ?`);
  const imps = rows(c, `SELECT path, target, resolved, line FROM code_imports WHERE project = ?`);
  const syms = rows(c, `SELECT path, name, kind, line FROM code_symbols WHERE project = ? AND exported = 1`);
  const byComp = new Map<string, { files: number; lines: number; langs: Map<string, number>; exports: { name: string; path: string; line: number }[] }>();
  for (const f of files) {
    const k = componentOf(f.path);
    const e = byComp.get(k) ?? { files: 0, lines: 0, langs: new Map(), exports: [] };
    e.files++; e.lines += f.lines ?? 0; e.langs.set(f.lang, (e.langs.get(f.lang) ?? 0) + 1); byComp.set(k, e);
  }
  for (const s of syms) byComp.get(componentOf(s.path))?.exports.push(s);
  const comps = [...byComp.entries()].sort((a, b) => b[1].lines - a[1].lines);
  const out = [header(c, 'Architecture')];
  const langs = new Map<string, number>(); for (const f of files) langs.set(f.lang, (langs.get(f.lang) ?? 0) + (f.lines ?? 0));
  out.push(`## Summary\n\n${files.length} files; ${[...langs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([l, n]) => `${l} ${n.toLocaleString('en')} lines`).join(', ')}.\nRoles: ${['source', 'entry', 'test', 'config', 'docs'].map((r) => `${r} ${files.filter((f) => f.role === r).length}`).join(', ')}.\n`);
  out.push(`## Components\n\nA component is a top-level directory (or the second level under src/, packages/, crates/…).\n\n| Component | Files | Lines | Languages | Exported symbols (examples) |\n|---|---|---|---|---|\n` +
    comps.slice(0, 40).map(([k, v]) => `| ${code(k)} | ${v.files} | ${v.lines.toLocaleString('en')} | ${[...v.langs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([l]) => l).join(', ')} | ${v.exports.slice(0, 4).map((s) => `${code(s.name)} (${cite(c, s.path, s.line)})`).join(', ') || '—'} |`).join('\n') + '\n');
  // Component dependency graph from resolved imports.
  const edges = new Map<string, { n: number; example: { path: string; line: number } }>();
  for (const i of imps) {
    if (!i.resolved) continue;
    const a = componentOf(i.path), b = componentOf(i.resolved);
    if (a === b) continue;
    const k = `${a}→${b}`;
    const e = edges.get(k); if (e) e.n++; else edges.set(k, { n: 1, example: { path: i.path, line: i.line } });
  }
  const el = [...edges.entries()].sort((a, b) => b[1].n - a[1].n);
  const id = (s: string) => 'c_' + s.replace(/[^A-Za-z0-9]/g, '_');
  out.push(`## Component dependencies\n\nDerived from ${imps.filter((i) => i.resolved).length} resolved internal imports (of ${imps.length} imports).\n\n` +
    (el.length ? '```mermaid\nflowchart LR\n' + [...new Set(el.slice(0, 40).flatMap(([k]) => k.split('→')))].map((n) => `  ${id(n)}["${n}"]`).join('\n') + '\n' +
      el.slice(0, 40).map(([k, v]) => `  ${id(k.split('→')[0])} -->|${v.n}| ${id(k.split('→')[1])}`).join('\n') + '\n```\n\n' +
      `| From | To | Imports | Example |\n|---|---|---|---|\n` + el.slice(0, 40).map(([k, v]) => `| ${code(k.split('→')[0])} | ${code(k.split('→')[1])} | ${v.n} | ${cite(c, v.example.path, v.example.line)} |`).join('\n') + '\n'
      : '_No cross-component imports were resolved._\n'));
  // Fan-in.
  const fanIn = new Map<string, number>(); for (const i of imps) if (i.resolved) fanIn.set(i.resolved, (fanIn.get(i.resolved) ?? 0) + 1);
  const top = [...fanIn.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15);
  if (top.length) out.push(`## Most depended-on modules\n\n| Module | Imported by |\n|---|---|\n${top.map(([p, n]) => `| ${cite(c, p)} | ${n} file(s) |`).join('\n')}\n`);
  const entries = files.filter((f) => f.role === 'entry').slice(0, 25);
  if (entries.length) out.push(`## Entry points\n\nFiles whose name or location marks them as entry points (heuristic):\n\n${entries.map((f) => `- ${cite(c, f.path)}`).join('\n')}\n`);
  // External dependencies actually imported.
  const ext = new Map<string, { n: number; at: { path: string; line: number } }>();
  for (const i of imps) {
    if (i.resolved || i.target.startsWith('.')) continue;
    const pkg = i.target.startsWith('@') ? i.target.split('/').slice(0, 2).join('/') : i.target.split(/[/:.]/)[0];
    if (!pkg || /^(crate|self|super)$/.test(pkg)) continue;
    const e = ext.get(pkg); if (e) e.n++; else ext.set(pkg, { n: 1, at: { path: i.path, line: i.line } });
  }
  const extL = [...ext.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 25);
  if (extL.length) out.push(`## External modules used in code\n\n| Module | Import sites | First seen |\n|---|---|---|\n${extL.map(([k, v]) => `| ${code(k)} | ${v.n} | ${cite(c, v.at.path, v.at.line)} |`).join('\n')}\n`);
  return out.join('\n');
}

function apiSurface(c: Ctx): string {
  const syms = rows(c, `SELECT path, name, kind, line, signature FROM code_symbols WHERE project = ? AND exported = 1 ORDER BY path, line`);
  const out = [header(c, 'API surface'), `${syms.length} exported/public symbols found by line-based parsing. Private helpers are omitted.\n`];
  const by = new Map<string, any[]>(); for (const s of syms) by.set(s.path, [...(by.get(s.path) ?? []), s]);
  let shown = 0;
  for (const [p, ss] of [...by.entries()].filter(([p]) => !/(^|\/)(test|tests|__tests__)\/|\.test\./.test(p))) {
    if (shown > 500) { out.push(`\n_…${syms.length - shown} more symbols not listed (limit 500)._`); break; }
    out.push(`## ${p}\n\n| Symbol | Kind | Declaration |\n|---|---|---|\n${ss.map((s) => `| ${code(s.name)} | ${s.kind} | ${cite(c, s.path, s.line)} ${code(esc(s.signature))} |`).join('\n')}\n`);
    shown += ss.length;
  }
  return out.join('\n');
}

function development(c: Ctx): string {
  const files = rows(c, `SELECT path, role, lang FROM code_files WHERE project = ?`);
  const has = (re: RegExp) => files.filter((f) => re.test(f.path)).map((f) => f.path);
  const out = [header(c, 'Development guide')];
  const cmds: string[] = [];
  for (const p of has(/(^|\/)package\.json$/).slice(0, 5)) {
    const t = readSource(c.repo, p); if (!t) continue;
    try {
      const j = JSON.parse(t); const lines = t.split('\n');
      for (const [k, v] of Object.entries<string>(j.scripts ?? {})) {
        const ln = lines.findIndex((l) => l.includes(`"${k}"`)) + 1;
        cmds.push(`| ${code(`npm run ${k}`)} | ${code(esc(v))} | ${cite(c, p, ln || undefined)} |`);
      }
      const dev = { ...(j.dependencies ?? {}), ...(j.devDependencies ?? {}) };
      const fw = ['vitest', 'jest', 'mocha', 'ava', 'playwright', '@playwright/test', 'cypress', 'typescript', 'eslint', 'prettier', 'vite', 'webpack', 'next', 'react', 'electron', '@tauri-apps/cli'].filter((x) => dev[x]);
      if (fw.length) out.push(`**Tooling declared in ${cite(c, p)}:** ${fw.map(code).join(', ')}.\n`);
      if (j.engines) out.push(`**Engines (${cite(c, p)}):** ${Object.entries(j.engines).map(([k, v]) => `${k} ${v}`).join(', ')}.\n`);
    } catch { /* invalid json */ }
  }
  for (const p of has(/(^|\/)(Makefile|justfile)$/).slice(0, 3)) {
    const t = readSource(c.repo, p); if (!t) continue;
    t.split('\n').forEach((l, i) => { const m = /^([A-Za-z0-9_.-]+):(?!=)/.exec(l); if (m && !m[1].startsWith('.')) cmds.push(`| ${code(`${p.endsWith('justfile') ? 'just' : 'make'} ${m[1]}`)} | (target) | ${cite(c, p, i + 1)} |`); });
  }
  for (const p of has(/(^|\/)Cargo\.toml$/).slice(0, 3)) for (const k of ['build', 'test', 'run']) cmds.push(`| ${code(`cargo ${k}`)} | standard Cargo command | ${cite(c, p)} |`);
  for (const p of has(/(^|\/)pyproject\.toml$/).slice(0, 3)) {
    const t = readSource(c.repo, p); if (!t) continue;
    const sec = /\[project\.scripts\]([\s\S]*?)(\n\[|$)/.exec(t)?.[1] ?? '';
    for (const l of sec.split('\n')) { const m = /^\s*([\w-]+)\s*=\s*"([^"]+)"/.exec(l); if (m) cmds.push(`| ${code(m[1])} | ${code(m[2])} | ${cite(c, p, t.split('\n').indexOf(l) + 1)} |`); }
  }
  for (const p of has(/(^|\/)go\.mod$/).slice(0, 2)) for (const k of ['build ./...', 'test ./...']) cmds.push(`| ${code(`go ${k}`)} | standard Go command | ${cite(c, p)} |`);
  out.push(`## Commands\n\n${cmds.length ? `| Command | Runs | Defined in |\n|---|---|---|\n${cmds.join('\n')}` : '_No build or task definitions were found._'}\n`);
  const tests = files.filter((f) => f.role === 'test');
  out.push(`## Tests\n\n${tests.length ? `${tests.length} test file(s), e.g.:\n\n${tests.slice(0, 15).map((t) => `- ${cite(c, t.path)}`).join('\n')}` : '_No test files detected by naming convention._'}\n`);
  const ci = has(/^\.github\/workflows\/.+\.ya?ml$|^\.gitlab-ci\.yml$|^\.circleci\//);
  if (ci.length) {
    const jobs: string[] = [];
    for (const p of ci.slice(0, 10)) {
      const t = readSource(c.repo, p); if (!t) continue;
      const lines = t.split('\n'); let inJobs = false;
      lines.forEach((l, i) => {
        if (/^jobs:\s*$/.test(l)) { inJobs = true; return; }
        if (inJobs && /^\S/.test(l)) inJobs = false;
        const m = inJobs ? /^ {2}([\w-]+):\s*$/.exec(l) : null;
        if (m) jobs.push(`${code(m[1])} (${cite(c, p, i + 1)})`);
      });
    }
    out.push(`## Continuous integration\n\nWorkflow files: ${ci.map((p) => cite(c, p)).join(', ')}.${jobs.length ? `\n\nJobs: ${jobs.join(', ')}.` : ''}\n`);
  }
  const envEx = has(/(^|\/)\.env\.(example|sample|template)$|(^|\/)example\.env$/);
  if (envEx.length) {
    const names: string[] = [];
    for (const p of envEx.slice(0, 3)) { const t = readSource(c.repo, p); if (t) t.split('\n').forEach((l, i) => { const m = /^\s*([A-Z][A-Z0-9_]*)\s*=/.exec(l); if (m) names.push(`${code(m[1])} (${cite(c, p, i + 1)})`); }); }
    out.push(`## Configuration variables\n\nNames only — values are never copied into the vault:\n\n${names.join(', ') || '_none_'}\n`);
  }
  const cfg = files.filter((f) => f.role === 'config').map((f) => f.path);
  if (cfg.length) out.push(`## Configuration files\n\n${cfg.slice(0, 40).map((p) => `- ${cite(c, p)}`).join('\n')}\n`);
  const docker = has(/(^|\/)(Dockerfile|docker-compose\.ya?ml)$/);
  if (docker.length) out.push(`## Containers\n\n${docker.map((p) => `- ${cite(c, p)}`).join('\n')}\n`);
  return out.join('\n');
}

function history(c: Ctx): string {
  const st = gitState(c.repo, 1);
  if ('error' in st) return header(c, 'History') + `\n_${st.error}; history is unavailable._\n`;
  c.sources.set('git:HEAD', { path: 'git:HEAD', sha256: st.head });
  const raw = git(c.repo, ['log', '-n300', '--date=short', '--name-only', '--pretty=format:\u0001%h\u001f%ad\u001f%s']);
  const commits = raw.split('\u0001').filter(Boolean).map((blk) => { const [head, ...fl] = blk.split('\n'); const [sha, date, subject] = head.split('\u001f'); return { sha, date, subject, files: fl.filter(Boolean) }; });
  const out = [header(c, 'History'), `Based on the last ${commits.length} commit(s) up to \`${st.head}\` on \`${st.branch}\` (source: git history).\n`];
  const months = new Map<string, number>(); for (const cm of commits) months.set(cm.date.slice(0, 7), (months.get(cm.date.slice(0, 7)) ?? 0) + 1);
  out.push(`## Activity by month\n\n| Month | Commits |\n|---|---|\n${[...months.entries()].sort().reverse().slice(0, 18).map(([m, n]) => `| ${m} | ${n} |`).join('\n')}\n`);
  const comp = new Map<string, { n: number; last: string; subjects: string[] }>();
  for (const cm of commits) for (const k of new Set(cm.files.map(componentOf))) { const e = comp.get(k) ?? { n: 0, last: cm.date, subjects: [] }; e.n++; if (e.subjects.length < 3) e.subjects.push(`${cm.sha} ${cm.subject}`); comp.set(k, e); }
  out.push(`## Changes by component\n\n| Component | Commits | Last change | Recent |\n|---|---|---|---|\n${[...comp.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 30).map(([k, v]) => `| ${code(k)} | ${v.n} | ${v.last} | ${v.subjects.map((s) => esc(s)).join('<br>')} |`).join('\n')}\n`);
  let tags: string[] = [];
  try { tags = git(c.repo, ['tag', '--list', '--sort=-creatordate']).split('\n').filter(Boolean).slice(0, 20); } catch { /* no tags */ }
  if (tags.length) out.push(`## Tags\n\n${tags.map((t) => `- ${code(t)}`).join('\n')}\n`);
  // Sessions ↔ commits: handoffs record git_head; commits between consecutive handoffs belong to that session window.
  const hs = (c.brain.db.prepare(`SELECT path, title, frontmatter FROM docs WHERE project = ? AND kind = 'handoff' AND ord = 0 ORDER BY path`).all(c.slug) as any[])
    .map((h) => ({ path: h.path, title: h.title, ...(h.frontmatter ? JSON.parse(h.frontmatter) : {}) })).filter((h) => h.git_head);
  if (hs.length) {
    const lines: string[] = [];
    for (let i = 0; i < hs.length; i++) {
      const from = hs[i - 1]?.git_head, to = hs[i].git_head;
      let n = '?';
      try { n = from ? git(c.repo, ['rev-list', '--count', `${from}..${to}`]).trim() : git(c.repo, ['rev-list', '--count', to]).trim(); } catch { /* unknown commit */ }
      lines.push(`| ${esc(String(hs[i].date ?? '').slice(0, 10))} | ${esc(hs[i].agent ?? '')} | ${esc(hs[i].title)} | ${code(to)} | ${n} |`);
    }
    out.push(`## Sessions and commits\n\nEach session handoff records the commit it ended on; commits since the previous handoff belong to that session window.\n\n| Date | Agent | Session | Ended at | Commits in window |\n|---|---|---|---|---|\n${lines.join('\n')}\n`);
  }
  out.push(`## Recent commits\n\n${commits.slice(0, 25).map((cm) => `- ${code(cm.sha)} ${cm.date} — ${esc(cm.subject)}`).join('\n')}\n`);
  return out.join('\n');
}

const TITLES: Record<Exclude<GeneratorName, 'overview'>, [string, string, (c: Ctx) => string]> = {
  architecture: ['Architecture', 'architecture.md', architecture],
  api: ['API surface', 'api-surface.md', apiSurface],
  development: ['Development guide', 'development.md', development],
  history: ['History', 'history.md', history],
};

/** Run one or all generators for a project. Re-analyses the repository first when `reanalyze` is set. */
export function generateManuals(brain: Brain, slug: string, which: GeneratorName[] = [...GENERATORS], opts: { reanalyze?: boolean } = {}): { generator: string; path: string; action: ManualAction; sources: number }[] {
  const meta = brain.projects.meta(slug);
  if (!meta.repo_path) throw err('NO_REPO', `Project ${slug} has no repo_path`);
  if (opts.reanalyze) analyzeRepo(brain.db, slug, meta.repo_path);
  const out: { generator: string; path: string; action: ManualAction; sources: number }[] = [];
  for (const g of which) {
    if (g === 'overview') { out.push({ generator: g, ...generateRepoManual(brain, slug) }); continue; }
    const c = ctxFor(brain, slug);
    const [title, file, fn] = TITLES[g];
    const body = fn(c);
    out.push({ generator: g, ...writeGeneratedManual(brain, slug, { path: `projects/${slug}/manuals/${file}`, title: `${c.name} — ${title}`, generator: `${g}@1`, repo: c.repo, body, sources: [...c.sources.values()] }) });
  }
  return out;
}
