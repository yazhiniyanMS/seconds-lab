'use strict';
/* Sidebar model: pure functions (no DOM) so the navigation rules can be unit-tested.
   Rules: a group is collapsed only if the user collapsed it; navigating never collapses anything (and reveals the group of
   the page you open); `sig` describes the sidebar's STRUCTURE (what must be rebuilt), `cur` and counts are applied in place. */
const NavModel = {
  plan({ groups, mode, cur, collapsed, pins = [], recents = [], counts = {} }) {
    const adv = mode === 'advanced', out = [];
    if (pins.length) out.push({ key: 'Pinned', label: 'Pinned', items: pins.map((p) => ({ pin: p })) });
    for (const [label, items] of groups) {
      if (label === 'Advanced' && !adv && !items.some(([k]) => k === cur)) continue;   // hidden in Basic unless you are on one of its pages
      out.push({ key: label, label, items: items.map(([k, l]) => ({ k, l })) });
    }
    if (recents.length) out.push({ key: 'Recent', label: 'Recent', items: recents.map((p) => ({ pin: p })) });
    return out.map((g) => ({ ...g, collapsed: collapsed.has(g.key), items: g.items.map((i) => ({ ...i, active: i.k === cur, count: counts[i.k] ?? '' })) }));
  },
  /** Structure signature: changes only when groups/items/pins/recents/mode/collapsed state change, never because the page changed. */
  sig(model) { return JSON.stringify(model.map((g) => [g.key, g.collapsed, g.items.map((i) => i.k ?? i.pin.key + ':' + i.pin.title)])); },
  /** The group that owns a page. */
  groupOf(groups, k) { return groups.find(([, items]) => items.some(([x]) => x === k))?.[0] ?? null; },
  /** Navigating to a page reveals its group (never the reverse). Returns the new collapsed set and whether it changed. */
  reveal(groups, cur, collapsed) { const g = NavModel.groupOf(groups, cur); if (!g || !collapsed.has(g)) return { collapsed, changed: false }; const n = new Set(collapsed); n.delete(g); return { collapsed: n, changed: true }; },
  toggle(collapsed, key) { const n = new Set(collapsed); n.has(key) ? n.delete(key) : n.add(key); return n; },
};
