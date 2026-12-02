import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dir = new URL('../src/ui/', import.meta.url), read = (f: string) => readFileSync(new URL(f, dir), 'utf8');
const ui = read('ui.js'), lit = ui.slice(ui.indexOf('const NAV_GROUPS = ['), ui.indexOf('const NAV_ALL'));
const { NAV_GROUPS, NavModel } = new Function(`${lit}\n${read('nav-model.js')}\nreturn { NAV_GROUPS, NavModel };`)();
const personal: string[] = NAV_GROUPS.find(([l]: any) => l === 'Personal')[1].map(([k]: any) => k);
const base = (cur: string, collapsed = new Set<string>(), mode = 'basic') => ({ groups: NAV_GROUPS, mode, cur, collapsed, pins: [], recents: [], counts: {} });
const perms = <T,>(a: T[]): T[][] => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])));

test('Personal has the pages we expect (so the regression below covers all of them)', () => { assert.deepEqual(personal, ['health', 'learning', 'review']); });
test('navigating between every Personal page in every order never collapses Personal and never rebuilds the sidebar', () => {
  for (const order of perms(personal)) {
    let collapsed = new Set<string>(); const sigs = new Set<string>();
    for (const cur of ['overview', ...order, ...order.slice().reverse()]) {
      const rv = NavModel.reveal(NAV_GROUPS, cur, collapsed); collapsed = rv.collapsed;
      const plan = NavModel.plan(base(cur, collapsed)); sigs.add(NavModel.sig(plan));
      assert.equal(plan.find((g: any) => g.key === 'Personal').collapsed, false, `Personal collapsed on ${cur}`);
      assert.equal(plan.flatMap((g: any) => g.items).filter((i: any) => i.active).length, 1, 'exactly one active item');
      assert.ok(plan.find((g: any) => g.key === 'Personal').items.length === personal.length);
    }
    assert.equal(sigs.size, 1, `structure changed while navigating (${order.join('→')})`);
  }
});
test('the active page marker follows the route without changing the structure', () => {
  const a = NavModel.plan(base('health')), b = NavModel.plan(base('learning'));
  assert.equal(NavModel.sig(a), NavModel.sig(b));
  assert.equal(a.flatMap((g: any) => g.items).find((i: any) => i.active).k, 'health'); assert.equal(b.flatMap((g: any) => g.items).find((i: any) => i.active).k, 'learning');
});
test('only the explicit toggle collapses a group, and only that group', () => {
  let c = new Set<string>(); c = NavModel.toggle(c, 'Personal'); assert.deepEqual([...c], ['Personal']);
  const p = NavModel.plan(base('overview', c)); assert.deepEqual(p.filter((g: any) => g.collapsed).map((g: any) => g.key), ['Personal']);
  for (const k of ['overview', 'vault', 'projects', 'settings']) assert.equal(NavModel.reveal(NAV_GROUPS, k, c).changed, false, `visiting ${k} must not touch Personal`);
  assert.deepEqual([...NavModel.toggle(c, 'Personal')], []);
});
test('opening a page inside a collapsed group reveals that group (it never hides one)', () => {
  const c = new Set(['Personal', 'Tools']); const r = NavModel.reveal(NAV_GROUPS, 'learning', c);
  assert.equal(r.changed, true); assert.deepEqual([...r.collapsed], ['Tools']);
});
test('Advanced is hidden in Basic unless you are on one of its pages', () => {
  assert.ok(!NavModel.plan(base('overview')).some((g: any) => g.key === 'Advanced'));
  assert.ok(NavModel.plan(base('graph')).some((g: any) => g.key === 'Advanced'));
  assert.ok(NavModel.plan(base('overview', new Set(), 'advanced')).some((g: any) => g.key === 'Advanced'));
});
test('ui.js applies route changes in place and keeps the sidebar scroll position', () => {
  assert.match(ui, /nav\.dataset\.sig !== sig/); assert.match(ui, /nav\.scrollTop = keep/); assert.match(ui, /classList\.toggle\('on', on\)/);
  assert.ok(!/\$\('#nav'\)\.innerHTML = h`/.test(ui), 'no unconditional full rebuild of the sidebar');
});
