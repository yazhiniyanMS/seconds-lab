import { resolve, extname, dirname, posix } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { sha256, nowIso } from '../core/ids.ts';
import { err } from '../core/errors.ts';
import { tx } from '../index/db.ts';
import { repoFiles, readSource } from './manuals.ts';
import { gitState } from './git.ts';

/**
 * Read-only static analysis of a repository (docs/PROJECT_INTELLIGENCE.md). Files are only *read*; nothing in the
 * repository is executed, built or modified. Parsing is line-based per language: robust and dependency-free,
 * but approximate (documented limitations: no type resolution, macros, or dynamic imports).
 */
export const LANGS: Record<string, string> = {
  '.ts': 'typescript', '.tsx': 'typescript', '.mts': 'typescript', '.cts': 'typescript', '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.py': 'python', '.rs': 'rust', '.go': 'go', '.swift': 'swift', '.kt': 'kotlin', '.java': 'java', '.rb': 'ruby', '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.hpp': 'cpp', '.cs': 'csharp',
  '.sh': 'shell', '.sql': 'sql', '.md': 'markdown', '.json': 'json', '.yaml': 'yaml', '.yml': 'yaml', '.toml': 'toml', '.html': 'html', '.css': 'css', '.lua': 'lua', '.luau': 'luau',
};
const CODE = new Set(['typescript', 'javascript', 'python', 'rust', 'go', 'swift', 'kotlin', 'java', 'ruby', 'c', 'cpp', 'csharp', 'lua', 'luau']);
const MAX_FILE = 400_000, MAX_FILES = 20_000;

export interface Sym { name: string; kind: string; line: number; exported: boolean; signature: string }
export interface Imp { target: string; line: number }

type Rule = [RegExp, string, (m: RegExpExecArray, line: string) => boolean];
const RULES: Record<string, { sym: Rule[]; imp: RegExp[] }> = {
  typescript: {
    sym: [
      [/^\s*export\s+(?:default\s+)?(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/, 'function', () => true],
      [/^\s*export\s+(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, 'class', () => true],
      [/^\s*export\s+(?:declare\s+)?interface\s+([A-Za-z_$][\w$]*)/, 'interface', () => true],
      [/^\s*export\s+(?:declare\s+)?type\s+([A-Za-z_$][\w$]*)/, 'type', () => true],
      [/^\s*export\s+(?:declare\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/, 'enum', () => true],
      [/^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/, 'const', () => true],
      [/^\s*(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/, 'function', () => false],
      [/^\s*(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, 'class', () => false],
      [/^\s*(?:interface)\s+([A-Za-z_$][\w$]*)/, 'interface', () => false],
    ],
    imp: [/^\s*import\s+(?:type\s+)?(?:[\s\S]*?\sfrom\s+)?['"]([^'"]+)['"]/, /^\s*export\s+(?:\*|\{[^}]*\})\s+from\s+['"]([^'"]+)['"]/, /require\(\s*['"]([^'"]+)['"]\s*\)/, /import\(\s*['"]([^'"]+)['"]\s*\)/],
  },
  python: {
    sym: [[/^(?:async\s+)?def\s+([A-Za-z_]\w*)/, 'function', (m) => !m[1].startsWith('_')], [/^class\s+([A-Za-z_]\w*)/, 'class', (m) => !m[1].startsWith('_')], [/^([A-Z][A-Z0-9_]+)\s*=/, 'const', () => true]],
    imp: [/^\s*from\s+(\.*[\w.]*)\s+import\s/, /^\s*import\s+([\w.]+)/],
  },
  rust: {
    sym: [[/^\s*(pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/, 'function', (m) => !!m[1]], [/^\s*(pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)/, 'struct', (m) => !!m[1]],
      [/^\s*(pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_]\w*)/, 'enum', (m) => !!m[1]], [/^\s*(pub(?:\([^)]*\))?\s+)?trait\s+([A-Za-z_]\w*)/, 'trait', (m) => !!m[1]], [/^\s*(pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)/, 'module', (m) => !!m[1]]],
    imp: [/^\s*(?:pub\s+)?use\s+([\w:]+)/, /^\s*(?:pub\s+)?mod\s+([A-Za-z_]\w*)\s*;/],
  },
  go: {
    sym: [[/^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/, 'function', (m) => /^[A-Z]/.test(m[1])], [/^type\s+([A-Za-z_]\w*)\s+(?:struct|interface)/, 'type', (m) => /^[A-Z]/.test(m[1])]],
    imp: [/^\s*import\s+(?:\w+\s+)?"([^"]+)"/, /^\s+(?:\w+\s+)?"([^"]+)"\s*$/],
  },
  swift: {
    sym: [[/^\s*(public\s+|open\s+)?(?:final\s+)?(class|struct|enum|protocol|actor)\s+([A-Za-z_]\w*)/, 'type', (m) => !!m[1]], [/^\s*(public\s+|open\s+)?(?:static\s+)?func\s+([A-Za-z_]\w*)/, 'function', (m) => !!m[1]]],
    imp: [/^\s*import\s+(\w+)/],
  },
};
RULES.javascript = RULES.typescript;

/** Symbols and imports of one file (line numbers are 1-based). */
export function analyzeSource(lang: string, text: string): { symbols: Sym[]; imports: Imp[] } {
  const r = RULES[lang];
  if (!r) return { symbols: [], imports: [] };
  const symbols: Sym[] = [], imports: Imp[] = [];
  const lines = text.split('\n');
  let inBlockComment = false, inGoImport = false;
  lines.forEach((line, i) => {
    const trimmed = line.trim();
    if (lang !== 'python') {
      if (inBlockComment) { if (trimmed.includes('*/')) inBlockComment = false; return; }
      if (trimmed.startsWith('/*')) { if (!trimmed.includes('*/')) inBlockComment = true; return; }
      if (trimmed.startsWith('//')) return;
    } else if (trimmed.startsWith('#')) return;
    if (lang === 'go') { if (/^import\s*\($/.test(trimmed)) { inGoImport = true; return; } if (inGoImport && trimmed === ')') { inGoImport = false; return; } }
    for (const [re, kind, exp] of r.sym) {
      const m = re.exec(line);
      if (!m) continue;
      const name = m[m.length - 1] && /^[A-Za-z_$]/.test(m[m.length - 1]) ? m[m.length - 1] : m[1];
      if (!name || /^(if|for|while|switch|return|new)$/.test(name)) continue;
      symbols.push({ name, kind: kind === 'type' && m[2] && /class|struct|enum|protocol|actor|interface/.test(m[2]) ? m[2] : kind, line: i + 1, exported: exp(m, line), signature: trimmed.replace(/\s*\{\s*$/, '').slice(0, 160) });
      break;
    }
    for (const re of r.imp) {
      if (lang === 'go' && re.source.startsWith('^\\s+') && !inGoImport) continue;
      const m = re.exec(line);
      if (m) { imports.push({ target: m[1], line: i + 1 }); break; }
    }
  });
  return { symbols, imports };
}

/** Resolve an import to a repository file where possible (relative TS/JS, Python packages, Rust mod files). */
function resolveImport(lang: string, from: string, target: string, files: Set<string>): string | null {
  const dir = posix.dirname(from);
  const tryPaths = (base: string, exts: string[]) => { for (const e of exts) if (files.has(base + e)) return base + e; return null; };
  if (lang === 'typescript' || lang === 'javascript') {
    if (!target.startsWith('.')) return null;
    const base = posix.normalize(posix.join(dir, target));
    const noExt = base.replace(/\.(js|mjs|cjs|jsx)$/, '');
    return tryPaths(base, ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx', '/index.js']) ?? tryPaths(noExt, ['.ts', '.tsx']);
  }
  if (lang === 'python') {
    let t = target, d = '';
    const dots = /^\.+/.exec(t)?.[0].length ?? 0;
    if (dots) { d = dir; for (let i = 1; i < dots; i++) d = posix.dirname(d); t = t.slice(dots); }
    const base = posix.join(d, t.replace(/\./g, '/'));
    return tryPaths(base, ['.py', '/__init__.py']) ?? tryPaths(posix.join('src', base), ['.py', '/__init__.py']);
  }
  if (lang === 'rust' && /^[A-Za-z_]\w*$/.test(target)) return tryPaths(posix.join(dir, target), ['.rs', '/mod.rs']);
  if (lang === 'rust' && target.startsWith('crate::')) { const seg = target.split('::')[1]; return tryPaths(posix.join('src', seg), ['.rs', '/mod.rs']); }
  return null;
}

export function fileRole(path: string): string {
  if (/(^|\/)(test|tests|__tests__|spec)\/|\.(test|spec)\.\w+$|_test\.(go|py)$|^test_.*\.py$/.test(path)) return 'test';
  if (/(^|\/)(package\.json|Cargo\.toml|pyproject\.toml|go\.mod|setup\.py|requirements.*\.txt|Makefile|justfile|Dockerfile|docker-compose\.ya?ml|tsconfig.*\.json|\.github\/workflows\/.+\.ya?ml)$/.test(path)) return 'config';
  if (/(^|\/)(docs?|documentation)\/|README|CHANGELOG|\.md$/i.test(path)) return 'docs';
  if (/(^|\/)(main|index|app|server|cli|lib|mod)\.(ts|tsx|js|mjs|rs|py|go|swift)$|__main__\.py$|(^|\/)bin\//.test(path)) return 'entry';
  return 'source';
}

/** Analyse a project's repository into code_* tables. Returns counts and timing. */
export function analyzeRepo(db: DatabaseSync, project: string, repoPath: string) {
  const t0 = performance.now();
  const repo = resolve(repoPath);
  const files = repoFiles(repo).filter((f) => !/(^|\/)(node_modules|dist|build|target|vendor|\.venv|venv|__pycache__)\//.test(f)).slice(0, MAX_FILES);
  if (!files.length) throw err('NO_REPO', `No files found in ${repo}`);
  const set = new Set(files);
  const rows: { path: string; lang: string; lines: number; bytes: number; hash: string; role: string; symbols: Sym[]; imports: (Imp & { resolved: string | null })[] }[] = [];
  for (const f of files) {
    const lang = LANGS[extname(f).toLowerCase()] ?? (f.endsWith('Makefile') ? 'make' : f.endsWith('Dockerfile') ? 'docker' : 'other');
    const text = readSource(repo, f, MAX_FILE);
    if (text === undefined || text.includes('\0')) { rows.push({ path: f, lang, lines: 0, bytes: 0, hash: '', role: fileRole(f), symbols: [], imports: [] }); continue; }
    const a = CODE.has(lang) ? analyzeSource(lang, text) : { symbols: [], imports: [] };
    rows.push({ path: f, lang, lines: text.split('\n').length, bytes: Buffer.byteLength(text), hash: sha256(text), role: fileRole(f), symbols: a.symbols,
      imports: a.imports.map((i) => ({ ...i, resolved: resolveImport(lang, f, i.target, set) })) });
  }
  const gs = gitState(repo, 1);
  tx(db, () => {
    for (const t of ['code_files', 'code_symbols', 'code_imports']) db.prepare(`DELETE FROM ${t} WHERE project = ?`).run(project);
    const iF = db.prepare('INSERT INTO code_files(project, path, lang, lines, bytes, hash, role) VALUES (?,?,?,?,?,?,?)');
    const iS = db.prepare('INSERT INTO code_symbols(project, path, name, kind, line, exported, signature) VALUES (?,?,?,?,?,?,?)');
    const iI = db.prepare('INSERT INTO code_imports(project, path, target, resolved, line) VALUES (?,?,?,?,?)');
    for (const r of rows) {
      iF.run(project, r.path, r.lang, r.lines, r.bytes, r.hash, r.role);
      for (const s of r.symbols) iS.run(project, r.path, s.name, s.kind, s.line, s.exported ? 1 : 0, s.signature);
      for (const i of r.imports) iI.run(project, r.path, i.target, i.resolved, i.line);
    }
    db.prepare('INSERT OR REPLACE INTO code_analysis(project, repo, head, analyzed_at, files, ms) VALUES (?,?,?,?,?,?)')
      .run(project, repo, 'error' in gs ? null : gs.head, nowIso(), rows.length, Math.round(performance.now() - t0));
  });
  return { files: rows.length, symbols: rows.reduce((s, r) => s + r.symbols.length, 0), imports: rows.reduce((s, r) => s + r.imports.length, 0),
    resolved: rows.reduce((s, r) => s + r.imports.filter((i) => i.resolved).length, 0), ms: Math.round(performance.now() - t0) };
}

/** Component = first path segment (or first two under src/ or packages/). */
export function componentOf(path: string): string {
  const p = path.split('/');
  if (p.length === 1) return '(root)';
  if (['src', 'packages', 'apps', 'crates', 'lib', 'internal', 'cmd', 'pkg'].includes(p[0]) && p.length > 2) return `${p[0]}/${p[1]}`;
  return p[0];
}

export { dirname };
