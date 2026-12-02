'use strict';
/* BrainOS UI components. Loaded before the app script; functions use h/raw/esc/$ (defined there) at call time.
   One place for: icons, sidebar, page layout, tabs, code blocks, expandable panels, status indicators, dialogs. */

const ICONS = {
  logo: '<circle cx="12" cy="12" r="2.2"/><circle cx="5" cy="7" r="1.6"/><circle cx="19" cy="7" r="1.6"/><circle cx="5" cy="17" r="1.6"/><circle cx="19" cy="17" r="1.6"/><path d="M10.2 10.8 6.3 8M13.8 10.8 17.7 8M10.2 13.2 6.3 16M13.8 13.2 17.7 16"/>',
  overview: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  vault: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5z"/><path d="M13 4h5.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H13z"/>',
  graph: '<circle cx="6" cy="6" r="2"/><circle cx="18" cy="8" r="2"/><circle cx="9" cy="18" r="2"/><path d="m7.7 7 8.5.8M7 7.8l1.5 8.2M16.6 9.6 10.7 16.6"/>',
  projects: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2.5h8.5A1.5 1.5 0 0 1 21 10v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z"/>',
  people: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"/><path d="M16 5.2a3 3 0 0 1 0 5.6M18 14.6c2 .6 3.2 2.3 3.2 5.4"/>',
  goals: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".8"/>',
  tasks: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12.2 2.8 2.8L16 9.5"/>',
  learning: '<path d="M3 9.5 12 5l9 4.5-9 4.5z"/><path d="M7 12v4c0 1.2 2.2 2.5 5 2.5s5-1.3 5-2.5v-4"/>',
  research: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5M8 10.5h5"/>',
  assistant: '<path d="M5 5h14a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 17h-7l-4.5 3.5V17H5A1.5 1.5 0 0 1 3.5 15.5v-9A1.5 1.5 0 0 1 5 5z"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.2.9-1.2 1.8M12 16.6h.01"/>',
  review: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12.2 2.4 2.4 4.6-5"/>',
  health: '<path d="M3 12h4l2.5-6 4 12 2.5-6H21"/>',
  inbox: '<path d="M4 13.5 6.5 5h11L20 13.5V18a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M4 13.5h4.5a1 1 0 0 1 1 .8 2.6 2.6 0 0 0 5 0 1 1 0 0 1 1-.8H20"/>',
  sessions: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.2 2"/>',
  manuals: '<path d="M6 3.5h9.5L19 7v13.5H6z"/><path d="M15 3.5V7.5h4M9 12h7M9 15.5h7"/>',
  activity: '<path d="M4 6h16M4 12h16M4 18h10"/>',
  sync: '<path d="M20 7.5A8.5 8.5 0 0 0 5.2 6.2L4 8M4 16.5a8.5 8.5 0 0 0 14.8 1.3L20 16"/><path d="M4 3.5V8h4.5M20 20.5V16h-4.5"/>',
  ai: '<rect x="4" y="8" width="16" height="10" rx="2"/><path d="M12 8V4.5M9 13h.01M15 13h.01M8 18v2.5M16 18v2.5"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  new: '<path d="M12 5v14M5 12h14"/>', collapse: '<path d="m14.5 6-6 6 6 6"/>', expand: '<path d="m9.5 6 6 6-6 6"/>', sidebar: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M9.5 5v14"/>', inspector: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M14.5 5v14"/>',
};
const icon = (n, size = 16) => raw(`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[n] || ''}</svg>`);

/* Navigation: only screens that exist. */
const NAV_GROUPS = [
  ['Home', [['overview', 'Home'], ['inbox', 'Inbox'], ['search', 'Search']]],
  ['Your space', [['vault', 'Memories'], ['projects', 'Projects'], ['tasks', 'Tasks'], ['goals', 'Goals'], ['people', 'People']]],
  ['Personal', [['health', 'Health'], ['learning', 'Learning'], ['review', 'Daily Review']]],
  ['Tools', [['assistant', 'AI Assistant'], ['documents', 'Documents'], ['research', 'Research'], ['ai', 'AI Connections']]],
  ['System', [['sync', 'Sync & Devices'], ['help', 'Help & Tutorials'], ['settings', 'Settings']]],
  ['Advanced', [['graph', 'Graph'], ['sessions', 'Sessions'], ['manuals', 'Manuals'], ['activity', 'Connection Activity'], ['memhealth', 'Memory Maintenance']]],
];
const NAV_ALL = NAV_GROUPS.flatMap(([, items]) => items);
const isCollapsed = () => appearance.get('nav', 'open') === 'collapsed';
function setCollapsed(on) { appearance.set('nav', on ? 'collapsed' : 'open'); $('#app').classList.toggle('collapsed', on); const b = $('#navtoggle'); if (b) { b.setAttribute('aria-label', on ? 'Show sidebar' : 'Hide sidebar'); b.title = on ? 'Show sidebar (⌘B)' : 'Hide sidebar (⌘B)'; } }
const uiMode = () => appearance.get('mode', 'basic');
const setUiMode = (m) => { appearance.set('mode', m); refreshChrome(); };
let navState = null; // { collapsed:Set } kept in memory so a click never depends on a round trip to storage
function renderNav(cur, counts = {}, version = '') {
  const nav = $('#nav'), mode = uiMode();
  if (!navState) navState = { collapsed: new Set(prefs.get('navGroups', [])) };
  // Opening a page reveals its group; it never collapses anything.
  const rv = NavModel.reveal(NAV_GROUPS, cur, navState.collapsed); if (rv.changed) { navState.collapsed = rv.collapsed; prefs.set({ navGroups: [...rv.collapsed] }); }
  const pins = prefs.get('pins', []).slice(0, 8), recents = prefs.get('recent', []).filter((r) => !prefs.isPinned(r.key)).slice(0, 4);
  const model = NavModel.plan({ groups: NAV_GROUPS, mode, cur, collapsed: navState.collapsed, pins, recents, counts }), sig = NavModel.sig(model) + mode;
  if (nav.dataset.sig !== sig || !nav.firstElementChild) {
    const keep = nav.scrollTop;
    const item = (it) => it.pin ? h`<a class="item" data-pin="${it.pin.key}" href="${itemHref(it.pin)}" title="${it.pin.title}" aria-label="${it.pin.title}">${icon(it.pin.kind === 'project' ? 'projects' : it.pin.kind === 'doc' ? 'manuals' : 'vault')}<span class="t">${it.pin.title}</span></a>`
      : h`<a class="item ${it.active ? 'on' : ''}" data-k="${it.k}" href="#/${it.k}" title="${it.l}" aria-label="${it.l}" ${it.active ? raw('aria-current="page"') : ''}>${icon(NAV_ICON[it.k] || it.k)}<span class="t">${it.l}</span><span class="n">${it.count}</span></a>`;
    nav.innerHTML = h`<div class="brand"><span>${icon('logo', 20)}</span><span class="bt">BrainOS</span></div>
      ${model.map((g) => h`<div class="nav-group ${g.collapsed ? 'shut' : ''}" role="group" aria-label="${g.label}" data-key="${g.key}"><button class="nav-label" type="button" data-grp="${g.key}" aria-expanded="${!g.collapsed}"><span class="chev">›</span>${g.label}</button><div class="nav-items">${g.items.map(item)}</div></div>`)}
      <div class="nav-foot"><button class="ghost sm" id="modebtn" type="button" title="${mode === 'advanced' ? 'Hide advanced sections' : 'Show advanced sections (Graph, Sessions, Manuals, diagnostics)'}">${mode === 'advanced' ? 'Hide advanced' : 'Show advanced'}</button><span class="ver" id="fo">${version}</span></div>`;
    nav.dataset.sig = sig; nav.scrollTop = keep;
    // Only the group heading toggles a group. Handlers live on those buttons and change the DOM in place: no rebuild, no stored-state round trip.
    nav.querySelectorAll('[data-grp]').forEach((b) => (b.onclick = () => {
      const key = b.dataset.grp; navState.collapsed = NavModel.toggle(navState.collapsed, key); prefs.set({ navGroups: [...navState.collapsed] });
      const g = b.closest('.nav-group'), shut = navState.collapsed.has(key); g.classList.toggle('shut', shut); b.setAttribute('aria-expanded', String(!shut));
      nav.dataset.sig = NavModel.sig(NavModel.plan({ groups: NAV_GROUPS, mode: uiMode(), cur: location.hash.split('/')[1] || 'overview', collapsed: navState.collapsed, pins: prefs.get('pins', []).slice(0, 8), recents: prefs.get('recent', []).filter((r) => !prefs.isPinned(r.key)).slice(0, 4), counts })) + uiMode();
    }));
    $('#modebtn').onclick = () => setUiMode(uiMode() === 'advanced' ? 'basic' : 'advanced');
  } else {
    // Same structure: just move the active marker and refresh counts. Nothing is re-created, so scroll, focus and group state stay put.
    nav.querySelectorAll('a.item[data-k]').forEach((a) => { const on = a.dataset.k === cur; a.classList.toggle('on', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); const n = a.querySelector('.n'); if (n && n.textContent !== String(counts[a.dataset.k] ?? '')) n.textContent = counts[a.dataset.k] ?? ''; });
    const f = $('#fo'); if (f && version && f.textContent !== version) f.textContent = version;
  }
  setCollapsed(isCollapsed()); renderToolbar(cur);
}
const NAV_ICON = { overview: 'overview', inbox: 'inbox', search: 'search', vault: 'vault', projects: 'projects', tasks: 'tasks', goals: 'goals', people: 'people', health: 'health', learning: 'learning', review: 'review', assistant: 'assistant', documents: 'manuals', research: 'research', ai: 'ai', sync: 'sync', help: 'help', settings: 'settings', graph: 'graph', sessions: 'sessions', manuals: 'manuals', activity: 'activity', memhealth: 'health' };

/* Page layout: every screen is "header + content" in a width-capped column. Views keep emitting
   <h1>Title <span class="sub">description</span> …actions</h1>; this turns it into the standard page header. */
const PAGE_WIDTH = { overview: 'wide', search: 'wide', vault: 'wide', projects: 'wide', sessions: 'wide', ai: 'wide', activity: 'wide', health: 'wide', manuals: 'wide', new: 'editor', review: 'default', tasks: 'default', learning: 'default', research: 'default', memhealth: 'default', assistant: 'wide', help: 'wide', documents: 'wide', sync: 'default', settings: 'default', inbox: 'default', people: 'default', goals: 'default', neuron: 'default' };
function renderPage(html, view) {
  const main = $('#main'); main.classList.remove('flush');
  const page = document.createElement('div'); page.className = `page w-${PAGE_WIDTH[view] ?? 'default'}`; page.innerHTML = String(html);
  const h1 = page.firstElementChild?.tagName === 'H1' ? page.firstElementChild : null;
  if (h1) {
    const head = document.createElement('header'); head.className = 'page-head';
    const t = document.createElement('div'), title = document.createElement('h1'), actions = document.createElement('div'); actions.className = 'actions';
    let desc = ''; const kick = document.createElement('div'); kick.className = 'kicker';
    for (const n of [...h1.childNodes]) {
      if (n.classList?.contains('tag')) kick.append(n);
      else if (n.nodeType === 3) title.append(n.textContent.trim() ? n.textContent : '');
      else if (n.classList?.contains('sub')) desc += (desc ? ' · ' : '') + n.textContent;
      else if (/^(BUTTON|A|LABEL|SELECT|INPUT)$/.test(n.tagName)) actions.append(n);
      else title.append(n);
    }
    title.textContent = title.textContent.trim(); if (kick.childNodes.length) t.append(kick); t.append(title); if (desc) { const p = document.createElement('p'); p.className = 'desc'; p.textContent = desc; t.append(p); }
    head.append(t, actions); h1.replaceWith(head);
    const ctx = $('#toolbar .tb-ctx'); if (ctx) {
      // Toolbar space is limited: keep primary actions and the first three others; the rest move into a "More" menu (their elements stay in the DOM so every handler still works).
      const nodes = [...actions.childNodes], isBtn = (n) => /^(BUTTON|A)$/.test(n.tagName), primary = (n) => n.classList.contains('primary') || (n.tagName === 'A' && !n.classList.contains('ghost'));
      let plain = 0; const extra = nodes.filter((n) => { if (!isBtn(n) || primary(n)) return false; return ++plain > 3; });
      ctx.replaceChildren(...nodes.filter((n) => !extra.includes(n)));
      const hold = document.createElement('div'); hold.hidden = true; hold.append(...extra); ctx.append(hold);
      const more = document.createElement('button'); more.type = 'button'; more.className = 'tb-more'; more.setAttribute('aria-haspopup', 'menu'); more.title = 'More actions'; more.textContent = 'More'; more.hidden = !extra.length;
      more.onclick = () => { const r = more.getBoundingClientRect(); ui.menu(r.left, r.bottom + 4, [...hold.children].map((n) => [n.textContent.trim() || n.title || 'Action', () => n.click()])); };
      ctx.prepend(more);
      // Still too wide for the window? Move more of the plain buttons into the menu, last first.
      const fit = () => { for (;;) { if (ctx.scrollWidth <= ctx.clientWidth + 1) break; const cand = [...ctx.children].filter((n) => n !== more && n !== hold && isBtn(n) && !primary(n)).pop(); if (!cand) break; hold.prepend(cand); more.hidden = false; } };
      requestAnimationFrame(fit); window.__fitToolbar = fit;
    }
  } else { $('#toolbar .tb-ctx')?.replaceChildren(); }
  main.replaceChildren(page); main.scrollTop = 0; $('#toolbar').classList.remove('scrolled'); const ib = $('#inspbtn'); if (ib) ib.hidden = !hasInspector(); window.contextHelp?.(view);
}
const renderFlush = () => { $('#main').classList.add('flush'); $('#toolbar .tb-ctx')?.replaceChildren(); const ib = $('#inspbtn'); if (ib) ib.hidden = true; setTimeout(() => window.contextHelp?.(location.hash.split('/')[1]), 0); };

/* Toolbar: sidebar toggle, back/forward, title, contextual actions (moved from the page header), search, inspector toggle. */
const hasInspector = () => !!document.querySelector('#main .editor-side, #main .inspector');
const isInspectorOff = () => { try { return localStorage.getItem('brain-inspector') === 'off'; } catch { return false; } };
function setInspector(off) { try { localStorage.setItem('brain-inspector', off ? 'off' : 'on'); } catch { /* storage blocked */ } $('#app').classList.toggle('no-inspector', off); const b = $('#inspbtn'); if (b) b.setAttribute('aria-pressed', String(!off)); }
function renderToolbar(cur) {
  const label = (NAV_ALL.find(([k]) => k === cur) || [, cur === 'neuron' ? 'Memory' : cur === 'new' ? 'New memory' : ''])[1];
  const tb = $('#toolbar');
  tb.innerHTML = h`<button class="tb-btn" id="navtoggle" type="button">${icon('sidebar')}</button>
    <button class="tb-btn" id="tbback" type="button" title="Back" aria-label="Back">${icon('collapse')}</button><button class="tb-btn" id="tbfwd" type="button" title="Forward" aria-label="Forward">${icon('expand')}</button>
    <span class="tb-title">${label}</span><span class="tb-sp"></span><span class="tb-ctx"></span>
    <button class="tb-btn" id="tbhelp" type="button" aria-haspopup="menu" title="Help and tutorials" aria-label="Help">${icon('help')}</button>
    <button class="tb-new" id="tbnew" type="button" aria-haspopup="menu" title="Create something new">${icon('new', 14)}<span>New</span></button>
    <button class="tb-search" id="tbsearch" type="button" title="Search and commands (⌘K)">${icon('search', 14)}<span>Search</span><span class="kbd">⌘K</span></button>
    <button class="tb-btn" id="inspbtn" type="button" title="Show or hide inspector" aria-label="Inspector" aria-pressed="true" hidden>${icon('inspector')}</button>`;
  $('#navtoggle').onclick = () => setCollapsed(!isCollapsed()); setCollapsed(isCollapsed());
  $('#tbback').onclick = () => history.back(); $('#tbfwd').onclick = () => history.forward();
  $('#tbsearch').onclick = () => window.spotlight?.open(); $('#tbnew').onclick = (e) => window.showCreateMenu?.(e.currentTarget); $('#tbhelp').onclick = (e) => window.showHelpMenu?.(e.currentTarget);
  $('#inspbtn').onclick = () => setInspector(!isInspectorOff()); setInspector(isInspectorOff());
}
document.addEventListener('DOMContentLoaded', () => { $('#main').addEventListener('scroll', (e) => $('#toolbar').classList.toggle('scrolled', e.target.scrollTop > 4), { passive: true }); });

/* Components (return trusted fragments) */
const ui = {
  status(kind, text) { return h`<span class="status"><span class="dot ${kind}"></span>${text}</span>`; },
  tag(text, kind = '') { return h`<span class="tag ${kind}">${text}</span>`; },
  tabs(items, cur, base) { return h`<nav class="tabs" aria-label="Sections">${items.map(([k, l]) => h`<a class="${k === cur ? 'on' : ''}" href="#/${base}/${k}" ${k === cur ? raw('aria-current="page"') : ''}>${l}</a>`)}</nav>`; },
  code(label, text, { wrap = false } = {}) { return h`<div class="code ${wrap ? 'wrap' : ''}"><div class="code-head"><span class="l">${label}</span><button class="sm cp" type="button" data-cp="${text}" aria-label="Copy ${label}">Copy</button></div><pre><code>${text}</code></pre></div>`; },
  expand(title, sub, bodyHtml, { open = false, badge = '' } = {}) { return h`<details class="exp" ${open ? raw('open') : ''}><summary><span class="grow"><span class="title">${title}</span> <span class="sub">${sub}</span></span>${badge}</summary><div class="body">${bodyHtml}</div></details>`; },
  emptyState({ title, body, primary, secondary }) {
    const b = (x, cls) => (x ? (x.run ? h`<button class="${cls}" type="button" data-run="${x.run}">${x.label}</button>` : x.help ? h`<button class="${cls}" type="button" data-help="${x.help}">${x.label}</button>` : h`<button class="${cls}" type="button" data-go="${x.go}">${x.label}</button>`) : '');
    return h`<div class="emptystate"><h3>${title}</h3><p>${body}</p><div class="row">${b(primary, 'primary')}${b(secondary, '')}</div></div>`;
  },
  empty(text, box = false) { return h`<div class="empty ${box ? 'box' : ''}">${text}</div>`; },
  loading(text = 'Loading…') { return h`<div class="loading" role="status">${text}</div>`; },
  error(text) { return h`<div class="notice err" role="alert">${text}</div>`; },
  /* Dialogs replace window.confirm/prompt: styled, keyboard-friendly, work inside the desktop app too. */
  dialog({ title, message = '', input = null, ok = 'OK', danger = false, cancel = 'Cancel' }) {
    return new Promise((resolve) => {
      const d = document.createElement('dialog'); d.className = 'dlg';
      d.innerHTML = String(h`<form method="dialog"><h3>${title}</h3>${message ? h`<p>${message}</p>` : ''}${input !== null ? h`<input id="dlgin" aria-label="${title}" value="${input}">` : ''}<div class="acts"><button value="cancel" type="button" id="dlgc">${cancel}</button><button class="${danger ? 'danger' : 'primary'}" value="ok" id="dlgok">${ok}</button></div></form>`);
      document.body.append(d); const done = (v) => { d.close(); d.remove(); resolve(v); };
      d.querySelector('#dlgc').onclick = () => done(input !== null ? null : false);
      d.querySelector('form').onsubmit = (e) => { e.preventDefault(); done(input !== null ? d.querySelector('#dlgin').value : true); };
      d.addEventListener('cancel', (e) => { e.preventDefault(); done(input !== null ? null : false); });
      d.showModal(); (d.querySelector('#dlgin') || d.querySelector('#dlgok')).focus();
    });
  },
  confirm(title, message, opts = {}) { return ui.dialog({ title, message, ok: opts.ok ?? 'Confirm', danger: !!opts.danger }); },
  prompt(title, value = '') { return ui.dialog({ title, input: value, ok: 'Save' }); },
  ask(message, opts = {}) { return ui.dialog({ title: message, ok: opts.ok ?? 'OK', danger: !!opts.danger }); },
  askText(message, value = '') { return ui.dialog({ title: message, input: value, ok: 'OK' }); },
  /* Context menu at a point: items = [[label, fn]] */
  menu(x, y, items) {
    document.querySelector('.menu')?.remove();
    const m = document.createElement('div'); m.className = 'menu'; m.setAttribute('role', 'menu'); m.style.left = x + 'px'; m.style.top = y + 'px';
    for (const [label, fn] of items) { const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.textContent = label; b.onclick = () => { m.remove(); fn(); }; m.append(b); }
    document.body.append(m); m.querySelector('button')?.focus();
    const close = (e) => { if (!m.contains(e.target) || e.type === 'keydown') { m.remove(); document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); } };
    setTimeout(() => { document.addEventListener('mousedown', close); document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(e); }); });
  },
};
/* Copy buttons (event delegation: works for any code block rendered anywhere). */
document.addEventListener('click', (e) => {
  const b = e.target.closest('button.cp[data-cp]'); if (!b) return;
  navigator.clipboard?.writeText(b.dataset.cp).then(() => { const t = b.textContent; b.textContent = 'Copied'; setTimeout(() => (b.textContent = t), 1200); }, () => toast('Copy failed', true));
});

window.addEventListener('resize', () => window.__fitToolbar?.());

/* Empty-state buttons: each one runs a real creation workflow, opens a page or opens a help article. */
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-run],[data-go],[data-help]'); if (!b || !b.closest('.emptystate')) return;
  if (b.dataset.go) location.hash = b.dataset.go; else if (b.dataset.help) go('help', b.dataset.help); else window.EMPTY_ACTIONS?.[b.dataset.run]?.();
});
