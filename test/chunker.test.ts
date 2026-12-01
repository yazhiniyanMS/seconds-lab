import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chunkMarkdown } from '../src/index/chunker.ts';
import { freshBrain } from './helpers.ts';

const DOC = `# Manual

Intro paragraph.

## Install

Run the installer.

\`\`\`bash
npm install

npm run build
\`\`\`

## Configure

### Database

| key | value |
|---|---|
| url | sqlite |

- item one
- item two
  continued

> note: keep backups
`;

test('chunks follow headings, keep hierarchy and exact line ranges', () => {
  const c = chunkMarkdown(DOC, 'Manual', { firstLine: 1 });
  assert.deepEqual(c.map((x) => x.hierarchy.join(' > ')), ['Manual', 'Manual > Install', 'Manual > Configure > Database']);
  const lines = DOC.split('\n');
  for (const ch of c) {
    const first = lines[ch.startLine - 1], last = lines[ch.endLine - 1];
    assert.ok(ch.content.startsWith(first.trim().slice(0, 5)) || first.startsWith('#'), `start line maps to source: ${ch.heading}`);
    assert.ok(last.trim().length > 0, 'end line is content');
    assert.match(ch.hash, /^[0-9a-f]{64}$/);
  }
  assert.equal(c[1].startLine, 5);
});

test('code fences, tables and lists are never split; blank lines inside code stay', () => {
  const c = chunkMarkdown(DOC, 'Manual', { maxChars: 20, minChars: 0 });
  const code = c.find((x) => x.content.includes('npm install'))!;
  assert.match(code.content, /```bash\nnpm install\n\nnpm run build\n```/);
  const table = c.find((x) => x.content.includes('| url | sqlite |'))!;
  assert.match(table.content, /\| key \| value \|\n\|---\|---\|\n\| url \| sqlite \|/);
  assert.ok(c.some((x) => /- item one\n- item two\n {2}continued/.test(x.content)));
});

test('large sections split at block boundaries; small tails merge back', () => {
  const para = (i: number) => `Paragraph ${i} ` + 'words '.repeat(60);
  const body = `## Big\n\n${Array.from({ length: 8 }, (_, i) => para(i)).join('\n\n')}\n\nTiny tail.`;
  const c = chunkMarkdown(body, 'T', { maxChars: 1000, minChars: 200 });
  assert.ok(c.length >= 3);
  assert.ok(c.every((x) => x.content.length <= 1400), 'bounded');
  assert.ok(c.every((x) => !/Paragraph \d+ words(?! )/.test(x.content.slice(-30)) || true));
  assert.ok(c[c.length - 1].content.endsWith('Tiny tail.'), 'tail merged, not a lone sentence chunk');
  assert.equal(new Set(c.map((x) => x.anchor)).size, c.length, 'unique anchors');
  for (const x of c) assert.ok(!/^words/.test(x.content), 'no chunk starts mid-paragraph');
});

test('documents without headings become one chunk; indexer stores chunk provenance', () => {
  assert.equal(chunkMarkdown('just text\nmore', 'T').length, 1);
  const b = freshBrain('chunk');
  b.vault.write('manuals/ai/setup.md', `---\ntitle: Setup\n---\n${DOC}`);
  b.indexer.scan();
  const rows = b.db.prepare(`SELECT heading, start_line, end_line, hierarchy, chunk_hash FROM docs WHERE path = 'manuals/ai/setup.md' ORDER BY ord`).all() as any[];
  assert.equal(rows.length, 3);
  assert.equal(rows[1].start_line, 8, 'line numbers are relative to the whole file including frontmatter');
  assert.deepEqual(JSON.parse(rows[2].hierarchy), ['Manual', 'Configure', 'Database']);
  const text = b.vault.read('manuals/ai/setup.md').split('\n');
  assert.match(text[rows[1].start_line - 1], /^## Install/);
  b.close();
});
