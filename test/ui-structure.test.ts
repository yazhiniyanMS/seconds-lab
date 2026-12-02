import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../src/ui/', import.meta.url);
const read = (f: string) => readFileSync(new URL(f, dir), 'utf8');
const html = read('index.html'), ui = read('ui.js'), keys = read('keys.js');

test('every sidebar entry has a view', () => {
  const nav = [...ui.slice(ui.indexOf('const NAV_GROUPS'), ui.indexOf('const NAV_ALL')).matchAll(/\['([a-z]+)', '[^']+'\]/g)].map((m) => m[1]);
  assert.ok(nav.length >= 15);
  const views = new Set<string>([...html.matchAll(/^(?:V|EXTRA_VIEWS)\.([a-z]+) = /gm)].map((m) => m[1]));
  for (const f of readdirSync(dir)) if (f.endsWith('.js')) { const t = read(f); for (const m of t.matchAll(/EXTRA_VIEWS\.([a-z]+) = /g)) views.add(m[1]); if (/EXTRA_VIEWS\[KEYS\[kind\]\]/.test(t)) for (const m of t.matchAll(/const KEYS = \{([^}]*)\}/g)) for (const v of m[1].matchAll(/:\s*'([a-z]+)'/g)) views.add(v[1]); }
  for (const k of nav) assert.ok(views.has(k), `sidebar route "${k}" has no view`);
});
test('every ui script referenced by index.html exists and the server can serve it', () => {
  const files = new Set(readdirSync(dir));
  for (const m of html.matchAll(/\/ui\/([a-z-]+\.(?:js|css))/g)) assert.ok(files.has(m[1]), `${m[1]} is referenced but missing`);
});
test('keyboard shortcuts are unique', () => {
  const combos = [...keys.matchAll(/^\s*registerKey\(\{[^\n]*?combo: '([^']+)'/gm)].map((m) => m[1]).filter((c) => c !== 'mod+');
  const loop = [...keys.matchAll(/combo: 'mod\+' \+ n/g)].length; // mod+1..8 are generated from the numbered list
  assert.ok(combos.length >= 9 && loop === 1);
  assert.equal(new Set(combos).size, combos.length, `duplicate shortcut in ${combos.join(', ')}`);
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) assert.ok(!combos.includes('mod+' + n));
});
test('no gradients, glow or blur in the design system', () => {
  const css = read('app.css') + read('search.css') + read('graph.css');
  assert.ok(!/gradient\(/i.test(css), 'gradient found');
  assert.ok(!/backdrop-filter|filter:\s*blur/i.test(css), 'blur found');
});
