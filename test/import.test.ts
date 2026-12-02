import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { freshBrain, seed } from './helpers.ts';
import { previewImport, commitImport, parseCsv } from '../src/inbox/import.ts';

const b = freshBrain('import');
seed(b);
b.projects.create({ slug: 'imp', name: 'Imp' });

test('csv parser handles quotes, commas and newlines in cells', () => {
  assert.deepEqual(parseCsv('a,b\n"x, y","he said ""hi"""\n'), [['a', 'b'], ['x, y', 'he said "hi"']]);
  assert.deepEqual(parseCsv('t,c\r\n1,"line1\nline2"\r\n'), [['t', 'c'], ['1', 'line1\nline2']]);
});
test('preview validates formats, rows and projects without writing anything', () => {
  const before = b.inbox.list().length;
  const p = previewImport(b, [
    { name: 'a.csv', text: 'title,content,type,tags,project\nAlpha,First idea,idea,"x;y",imp\nBeta,Second,BAD TYPE,,\n,,,,\nGamma,Third,fact,,nope\n' },
    { name: 'b.json', text: JSON.stringify([{ title: 'Delta', content: 'd' }, 'oops', { title: 'Delta', content: 'again' }]) },
    { name: 'c.exe', text: 'x' }, { name: 'd.md', text: '# Notes\n\nSomething to keep.' }, { name: 'e.json', text: '{bad' },
  ]);
  assert.equal(b.inbox.list().length, before);
  const csv = p.items[0]; assert.equal(csv.candidates.length, 1); assert.deepEqual(csv.candidates[0].tags, ['x', 'y']); assert.equal(csv.errors.length, 2);
  const js = p.items[1]; assert.equal(js.candidates.length, 2); assert.equal(js.candidates[1].in_file_duplicate, true); assert.equal(js.errors.length, 1);
  assert.match(p.items[2].errors[0], /Unsupported/); assert.equal(p.items[3].format, 'markdown'); assert.match(p.items[4].errors[0], /Invalid JSON/);
});
test('commit creates proposals and raw files, skips duplicates, never overwrites', () => {
  const before = b.inbox.list().length;
  const files = [{ name: 'n.csv', text: 'title,content\nOne,first\nOne,again\nTwo,second\n' }, { name: 'doc.md', text: '# Doc\n\nHello import.' }];
  const r = commitImport(b, files);
  assert.equal(r.proposals, 2); assert.equal(r.skipped_duplicates, 1); assert.equal(r.files_written, 1);
  assert.equal(b.inbox.list().length, before + 2);
  assert.equal(readFileSync(b.vault.path('inbox/raw/doc.md'), 'utf8'), '# Doc\n\nHello import.');
  const again = commitImport(b, [{ name: 'doc.md', text: '# Doc\n\nHello import.' }], { skipDuplicates: false });
  assert.equal(again.files_written, 1); assert.ok(existsSync(b.vault.path('inbox/raw/doc.md')));
  assert.equal(readFileSync(b.vault.path('inbox/raw/doc.md'), 'utf8'), '# Doc\n\nHello import.');
  assert.throws(() => commitImport(b, []), /No files/);
});
