import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dir = new URL('../src/ui/', import.meta.url), read = (f: string) => readFileSync(new URL(f, dir), 'utf8');
const content = read('help-content.js');
const HELP: any[] = new Function(content + '\nreturn { HELP, HELP_CATS, helpSearch };')().HELP;
const { helpSearch, HELP_CATS } = new Function(content + '\nreturn { HELP, HELP_CATS, helpSearch };')();
const nav = [...read('ui.js').slice(read('ui.js').indexOf('const NAV_GROUPS'), read('ui.js').indexOf('const NAV_ALL')).matchAll(/\['([a-z]+)', '[^']+'\]/g)].map((m) => m[1]);
const tourIds = [...read('tour.js').matchAll(/Tour\.register\(\{ id: '([a-z-]+)'/g)].map((m) => m[1]);

test('help articles are complete, unique and cover the required topics', () => {
  assert.equal(new Set(HELP.map((a) => a.id)).size, HELP.length);
  for (const a of HELP) { assert.ok(a.title && a.summary && a.body && HELP_CATS.includes(a.cat), a.id); assert.ok(a.go?.hash?.startsWith('#/'), `${a.id} needs a destination`); }
  for (const need of ['what', 'first-memory', 'memories', 'search', 'ai-connect', 'ai-overview', 'agents', 'mcp', 'goals', 'health', 'people', 'learning', 'projects', 'tasks', 'sync', 'privacy', 'troubleshooting', 'shortcuts']) assert.ok(HELP.some((a) => a.id === need), `missing article ${need}`);
});
test('every help link opens a real page and every tutorial reference exists', () => {
  const routes = new Set([...nav, 'new', 'import', 'help', 'assistant']);
  for (const a of HELP) { const r = a.go.hash.replace('#/', '').split('/')[0]; assert.ok(routes.has(r), `${a.id} → ${a.go.hash} is not a page`); if (a.go.tour) assert.ok(tourIds.includes(a.go.tour), `${a.id} → unknown tutorial ${a.go.tour}`); }
});
test('help search answers the natural questions with the right article and a way to act', () => {
  const top = (q: string) => helpSearch(q)[0];
  assert.equal(top('How do I create a memory?').id, 'first-memory');
  assert.equal(top('How do I connect Claude?').id, 'ai-connect');
  assert.equal(top('How do I use AI?').id, 'ai-overview');
  assert.equal(top('How do I sync my devices?').id, 'sync');
  assert.equal(top('How do I create a goal?').id, 'goals');
  assert.ok(top('How do I create a goal?').go.tour, 'offers a tutorial');
  assert.deepEqual(helpSearch('zzzqqq'), []);
});
test('help does not promise features that do not exist', () => {
  const all = HELP.map((a) => a.body).join('\n').toLowerCase();
  for (const bad of ['sign in with claude', 'sign in with chatgpt', 'ai help assistant', 'cloud sync service']) assert.ok(!all.includes(bad), bad);
  assert.match(all, /not been tested on real phones/);
});
test('tutorials: versioned, each step has a title and body, waits use real actions, nothing advances on a timer', () => {
  const t = read('tour.js'); assert.match(t, /TOUR_VERSION/); assert.ok(tourIds.length >= 7);
  assert.ok(!/setTimeout\([^)]*advance\(1\)\s*,\s*\d{4,}/.test(t), 'no long auto-advance timers');
  for (const need of ['welcome', 'memory', 'ai-connect', 'ai-use', 'projects', 'personal', 'sync']) assert.ok(tourIds.includes(need), need);
  assert.match(t, /wait: \{ click:/); assert.match(t, /wait: \{ until:/); assert.match(t, /fallback:/);
});
test('resetting tutorials only touches ui-state keys (never the vault)', () => {
  const h = read('help.js'); const i = h.indexOf('Tour.reset()'); assert.ok(i > 0);
  const tour = read('tour.js'); assert.match(tour, /reset\(\) \{ prefs\.set\(\{ tour: \{\}/); assert.ok(!/\/api\/(neuron|file|records|project)/.test(tour.slice(tour.indexOf('reset()'), tour.indexOf('reset()') + 200)));
});
