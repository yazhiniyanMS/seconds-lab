import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { TMP, freshBrain } from './helpers.ts';
import { analyzeSource, analyzeRepo, fileRole, componentOf } from '../src/projects/analyze.ts';
import { importRepo, reindexProject, removeProject, codeSummary } from '../src/projects/lifecycle.ts';
import { generateManuals } from '../src/projects/generators.ts';
import { manualFreshness } from '../src/projects/manuals.ts';
import { extractPdfText } from '../src/index/pdf.ts';
import { parseFrontmatter } from '../src/core/frontmatter.ts';

const repo = join(TMP, 'polyglot');
const w = (p: string, t: string) => { mkdirSync(join(repo, p, '..'), { recursive: true }); writeFileSync(join(repo, p), t); };
w('package.json', JSON.stringify({ name: 'polyglot-app', description: 'Demo app for analysis', scripts: { build: 'tsc', test: 'vitest run', postinstall: 'node -e "require(\'fs\').writeFileSync(\'PWNED\',\'x\')"' }, devDependencies: { vitest: '^2', typescript: '^5' } }, null, 2));
w('README.md', '# Polyglot\n\nA small app that renders invoices from CSV.\n');
w('src/core/invoice.ts', "import { money } from '../util/money.ts';\nimport { z } from 'zod';\n\n/** Invoice model */\nexport interface Invoice { id: string }\nexport function total(i: Invoice): number {\n  return money(1);\n}\nfunction internalHelper() {}\nexport class InvoiceRenderer {}\n");
w('src/util/money.ts', "export const money = (n: number) => n * 100;\nexport type Cents = number;\n");
w('src/index.ts', "export * from './core/invoice.ts';\nimport { InvoiceRenderer } from './core/invoice';\n");
w('src/core/invoice.test.ts', "import { total } from './invoice.ts';\n");
w('tools/report.py', "from .helpers import fmt\nimport os\n\nclass Report:\n    pass\n\ndef build_report(x):\n    return fmt(x)\n\ndef _private():\n    pass\n");
w('tools/helpers.py', "def fmt(x):\n    return str(x)\n");
w('engine/src/lib.rs', "pub mod parser;\nuse crate::parser::Token;\n\npub struct Engine;\npub fn run() {}\nfn hidden() {}\n");
w('engine/src/parser.rs', "pub enum Token { A }\n");
w('svc/main.go', "package main\n\nimport (\n\t\"fmt\"\n\t\"net/http\"\n)\n\nfunc Serve() {}\nfunc helper() {}\ntype Server struct{}\n");
w('Makefile', "build:\n\ttsc\n\ntest:\n\tvitest\n");
w('.github/workflows/ci.yml', "name: ci\non: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n  lint:\n    runs-on: ubuntu-latest\n");
w('.env.example', "API_URL=https://example.invalid\nSECRET_TOKEN=changeme\n");
const g = (...a: string[]) => execFileSync('git', ['-C', repo, ...a], { env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } }).toString();
g('init', '-q'); g('add', '.'); g('commit', '-qm', 'initial');

test('per-language symbol and import extraction with exact lines', () => {
  const ts = analyzeSource('typescript', readFileSync(join(repo, 'src/core/invoice.ts'), 'utf8'));
  assert.deepEqual(ts.symbols.map((s) => [s.name, s.kind, s.line, s.exported]), [['Invoice', 'interface', 5, true], ['total', 'function', 6, true], ['internalHelper', 'function', 9, false], ['InvoiceRenderer', 'class', 10, true]]);
  assert.deepEqual(ts.imports.map((i) => [i.target, i.line]), [['../util/money.ts', 1], ['zod', 2]]);
  const py = analyzeSource('python', readFileSync(join(repo, 'tools/report.py'), 'utf8'));
  assert.deepEqual(py.symbols.map((s) => [s.name, s.exported]), [['Report', true], ['build_report', true], ['_private', false]]);
  const rs = analyzeSource('rust', readFileSync(join(repo, 'engine/src/lib.rs'), 'utf8'));
  assert.deepEqual(rs.symbols.map((s) => [s.name, s.exported]), [['parser', true], ['Engine', true], ['run', true], ['hidden', false]]);
  const go = analyzeSource('go', readFileSync(join(repo, 'svc/main.go'), 'utf8'));
  assert.deepEqual(go.imports.map((i) => i.target), ['fmt', 'net/http']);
  assert.deepEqual(go.symbols.map((s) => [s.name, s.exported]), [['Serve', true], ['helper', false], ['Server', true]]);
  assert.equal(fileRole('src/core/invoice.test.ts'), 'test');
  assert.equal(fileRole('.github/workflows/ci.yml'), 'config');
  assert.equal(componentOf('src/core/invoice.ts'), 'src/core');
});

test('import repo: read-only, no code executed, imports resolved, project created with stack', () => {
  const b = freshBrain('intel');
  const r = importRepo(b, repo);
  assert.equal(r.slug, 'polyglot-app');
  assert.ok(r.analysis.resolved >= 4, `resolved ${r.analysis.resolved}`);
  const res = b.db.prepare(`SELECT path, target, resolved FROM code_imports WHERE project = ? AND resolved IS NOT NULL`).all('polyglot-app') as any[];
  const pairs = res.map((x) => `${x.path}->${x.resolved}`);
  for (const p of ['src/core/invoice.ts->src/util/money.ts', 'src/index.ts->src/core/invoice.ts', 'tools/report.py->tools/helpers.py', 'engine/src/lib.rs->engine/src/parser.rs']) assert.ok(pairs.includes(p), p);
  const meta = b.projects.meta('polyglot-app');
  assert.equal(meta.description, 'Demo app for analysis');
  assert.ok(meta.stack!.includes('typescript'));
  assert.ok(!existsSync(join(repo, 'PWNED')), 'postinstall was not executed');
  assert.equal(g('status', '--porcelain').trim(), '', 'repository untouched');
  assert.equal(r.manuals.length, 5);
  assert.ok(r.manuals.every((m) => m.action === 'created'));
  assert.throws(() => importRepo(b, repo), /already imported/);
  b.close();
});

test('every citation in generated manuals points at a real file and line containing the cited thing', () => {
  const b = freshBrain('cite');
  importRepo(b, repo, { slug: 'poly' });
  for (const f of readdirSync(b.vault.path('projects/poly/manuals')).filter((x) => x.endsWith('.md'))) {
    const body = parseFrontmatter(b.vault.read(`projects/poly/manuals/${f}`)).body;
    for (const m of body.matchAll(/`([\w./-]+):(\d+)`/g)) {
      const lines = readFileSync(join(repo, m[1]), 'utf8').split('\n');
      assert.ok(Number(m[2]) >= 1 && Number(m[2]) <= lines.length, `${f}: ${m[0]} out of range`);
    }
  }
  const api = b.vault.read('projects/poly/manuals/api-surface.md');
  assert.match(api, /`total` \| function \| `src\/core\/invoice\.ts:6` `export function total\(i: Invoice\): number`/);
  assert.ok(!api.includes('internalHelper') && !api.includes('_private') && !api.includes('hidden'), 'private symbols excluded');
  const dev = b.vault.read('projects/poly/manuals/development.md');
  assert.match(dev, /`npm run test` \| `vitest run` \| `package\.json:\d+`/);
  assert.match(dev, /`make build`/);
  assert.match(dev, /Jobs: `test` \(`\.github\/workflows\/ci\.yml:4`\), `lint`/);
  assert.match(dev, /`API_URL`/); assert.ok(!dev.includes('changeme') && !dev.includes('example.invalid'), 'env values never copied');
  const arch = b.vault.read('projects/poly/manuals/architecture.md');
  assert.match(arch, /flowchart LR/);
  assert.match(arch, /\| `zod` \| 1 \|/);
  const hist = b.vault.read('projects/poly/manuals/history.md');
  assert.match(hist, /initial/);
  b.close();
});

test('freshness: source edit and new commits make manuals stale with changed files listed; regeneration refreshes', () => {
  const b = freshBrain('fresh');
  importRepo(b, repo, { slug: 'pf' });
  assert.ok(manualFreshness(b).every((m) => m.status === 'fresh'), JSON.stringify(manualFreshness(b).map((m) => m.status)));
  w('src/util/money.ts', "export const money = (n: number) => n * 1000;\nexport type Cents = number;\n");
  g('commit', '-qam', 'change money');
  const fr = manualFreshness(b);
  const arch = fr.find((m) => m.path.endsWith('architecture.md'))!;
  assert.equal(arch.status, 'stale'); assert.ok(arch.changed.includes('src/util/money.ts'));
  assert.equal(arch.commits_since, 1); assert.deepEqual(arch.repo_changed_files, ['src/util/money.ts']);
  assert.equal(fr.find((m) => m.path.endsWith('history.md'))!.status, 'stale', 'history tracks git HEAD');
  // User edits one manual; reindex regenerates the others and proposes instead of overwriting the edited one.
  b.vault.write('projects/pf/manuals/api-surface.md', b.vault.read('projects/pf/manuals/api-surface.md') + '\nMy note.\n');
  b.indexer.scan();
  const r = reindexProject(b, 'pf');
  assert.equal(r.manuals.find((m) => m.generator === 'api')!.action, 'proposed');
  assert.match(b.vault.read('projects/pf/manuals/api-surface.md'), /My note\./);
  assert.ok(manualFreshness(b).filter((m) => !m.path.endsWith('api-surface.md')).every((m) => m.status === 'fresh'));
  assert.ok(b.vault.listFiles('system/history/manuals/pf', { includeSystem: true }).some((f) => f.path.endsWith('history.md')), 'previous version kept');
  b.close();
});

test('code summary and symbol search; remove archives the project but leaves the repository', () => {
  const b = freshBrain('rm');
  importRepo(b, repo, { slug: 'pr', manuals: false });
  const s = codeSummary(b, 'pr', 'Invoice')!;
  assert.deepEqual(s.symbols.map((x: any) => x.name).sort(), ['Invoice', 'InvoiceRenderer']);
  const out = removeProject(b, 'pr');
  assert.ok(b.vault.exists(out.archived_to));
  assert.equal(b.projects.list().length, 0);
  assert.equal(codeSummary(b, 'pr'), null);
  assert.ok(existsSync(join(repo, 'src/core/invoice.ts')));
  b.close();
});

// ---------- PDF ----------
function makePdf(content: string, compress: boolean): Buffer {
  const stream = compress ? deflateSync(Buffer.from(content, 'latin1')) : Buffer.from(content, 'latin1');
  const parts = [Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj\n'),
    Buffer.from(`4 0 obj << /Length ${stream.length}${compress ? ' /Filter /FlateDecode' : ''} >>\nstream\n`), stream, Buffer.from('\nendstream\nendobj\ntrailer << /Root 1 0 R >>\n%%EOF\n')];
  return Buffer.concat(parts);
}
const CS = 'BT /F1 12 Tf 72 720 Td (Quarterly report: revenue grew \\(12%\\)) Tj 0 -14 Td [(Gross) -300 (margin) -300 (improved)] TJ T* (Third line) Tj ET';

test('PDF text extraction: plain and Flate streams, operators, escapes; non-PDF and garbage are safe', () => {
  for (const c of [false, true]) {
    const r = extractPdfText(makePdf(CS, c));
    assert.equal(r.pages, 1);
    assert.match(r.text, /Quarterly report: revenue grew \(12%\)/);
    assert.match(r.text, /Gross margin improved/);
    assert.match(r.text, /Third line/);
  }
  assert.equal(extractPdfText(Buffer.from('hello')).text, '');
  assert.equal(extractPdfText(Buffer.from('%PDF-1.4\nstream\n\x00\x01garbage')).text, '');
});

test('PDFs in the vault are indexed as derived documents and searchable; the original is untouched', async () => {
  const b = freshBrain('pdf');
  const pdf = makePdf(CS, true);
  const p = b.vault.path('attachments/q3-report.pdf');
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, pdf);
  b.indexer.scan();
  const r = await b.search.search('gross margin');
  assert.equal(r.hits[0]?.path, 'attachments/q3-report.pdf');
  assert.equal(r.hits[0]?.kind, 'document');
  assert.deepEqual(readFileSync(p), pdf);
  b.close();
});
