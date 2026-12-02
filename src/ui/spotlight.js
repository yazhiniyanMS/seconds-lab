'use strict';
/* Spotlight: ⌘K search + commands overlay (⌘⇧P opens it in command mode, ⌘F in the app). Keyboard-first, grouped list.
   Empty query: pinned, recent, recent searches, common commands. Typing: commands, full-text/semantic search (/api/search),
   projects, people, tasks, sessions. Everything it opens is an existing route. Shortcuts live in keys.js (registry). */
(() => {
  const host = () => document.getElementById('spot');
  let items = [], sel = 0, cache = null, seq = 0, timer = 0, lastFocus = null, lastQuery = '';
  const norm = (s) => String(s || '').toLowerCase();
  const match = (q, ...f) => !q || f.some((x) => norm(x).includes(q));
  const ICON = { neuron: 'vault', project: 'projects', doc: 'manuals' };

  function commands() {
    const c = [
      { g: 'Commands', t: 'Quick capture', ic: 'new', m: comboLabel('mod+shift+n'), run: () => openCapture() },
      { g: 'Commands', t: 'Capture a note', ic: 'new', run: () => openCapture('note') },
      { g: 'Commands', t: 'Create task', ic: 'goals', run: () => taskDialog() },
      { g: 'Commands', t: 'New goal', ic: 'goals', run: () => createRecord('goal') },
      { g: 'Commands', t: 'Add health record', ic: 'health', run: () => createRecord('health') },
      { g: 'Commands', t: 'Add person', ic: 'people', run: () => createRecord('person') },
      { g: 'Commands', t: 'Ask the assistant', ic: 'assistant', run: () => go('assistant') },
      { g: 'Commands', t: 'Capture a link', ic: 'new', run: () => openCapture('link') },
      { g: 'Commands', t: 'Import notes (Markdown, JSON, CSV)', ic: 'manuals', run: () => go('import') },
      { g: 'Commands', t: 'New memory', ic: 'new', m: comboLabel('mod+n'), run: () => go('new') },
      { g: 'Commands', t: 'Open most recent session', ic: 'sessions', run: async () => { const r = await api('/api/sessions?limit=1').catch(() => null); const x = r?.sessions?.[0]; x ? go('sessions', x.id) : toast('No sessions yet'); } },
      { g: 'Commands', t: 'Daily review', ic: 'review', run: () => go('review') },
      { g: 'Commands', t: 'Open graph', ic: 'graph', m: comboLabel('mod+3'), run: () => go('graph') },
      { g: 'Commands', t: 'Open settings', ic: 'settings', m: comboLabel('mod+8'), run: () => go('settings') },
    ];
    for (const [k, l] of NAV_ALL) if (!['graph', 'settings', 'review'].includes(k)) c.push({ g: 'Commands', t: 'Go to ' + l, ic: k, run: () => go(k) });
    c.push({ g: 'Commands', t: 'Toggle sidebar', ic: 'sidebar', m: comboLabel('mod+b'), run: () => setCollapsed(!isCollapsed()) });
    for (const [v, l] of [['system', 'Match system'], ['light', 'Light'], ['dark', 'Dark']]) c.push({ g: 'Commands', t: 'Appearance: ' + l, ic: 'settings', run: () => { appearance.set('theme', v); applyAppearance(); } });
    return c;
  }
  async function load() {
    if (cache) return cache;
    const [projects, people, today, overview] = await Promise.all([api('/api/projects').catch(() => []), api('/api/people').catch(() => []), api('/api/today').catch(() => null), api('/api/overview').catch(() => null), prefs.load()]);
    cache = { projects, people, tasks: today?.next_actions || [], sessions: overview?.sessions || [] };
    return cache;
  }
  const open_ = (it) => () => { go(it.kind === 'neuron' ? 'neuron' : it.kind === 'project' ? 'projects' : 'vault', it.id); };
  function local(q) {
    const out = [], c = cache || { projects: [], people: [], tasks: [], sessions: [] };
    for (const p of c.projects) if (q && match(q, p.name, p.slug)) out.push({ g: 'Projects', t: p.name, ic: 'projects', m: p.status, run: () => go('projects', p.slug) });
    for (const p of c.people) if (q && match(q, p.title)) out.push({ g: 'People', t: p.title, ic: 'people', run: () => go('neuron', p.id) });
    for (const t of c.tasks) if (q && match(q, t.action, t.project)) out.push({ g: 'Tasks', t: t.action, ic: 'goals', m: t.project, run: () => go('projects', t.project) });
    for (const s of c.sessions) if (q && match(q, s.title, s.agent)) out.push({ g: 'Sessions', t: s.title, ic: 'sessions', m: s.agent || '', run: () => go('vault', s.path) });
    return out.slice(0, 12);
  }
  function home() {
    const out = [];
    for (const p of prefs.get('pins', []).slice(0, 5)) out.push({ g: 'Pinned', t: p.title, ic: ICON[p.kind], m: p.type || '', run: open_(p) });
    for (const r of prefs.get('recent', []).filter((r) => !prefs.isPinned(r.key)).slice(0, 5)) out.push({ g: 'Recent', t: r.title, ic: ICON[r.kind], m: r.type || '', run: open_(r) });
    for (const q of prefs.get('searches', []).slice(0, 3)) out.push({ g: 'Recent searches', t: q, ic: 'search', again: q });
    return [...out, ...commands().slice(0, 6)];
  }
  const GROUP = { decision: 'Decisions', person: 'People', task: 'Tasks', goal: 'Goals' };
  const KIND = { neuron: 'Memories', manual: 'Manuals', note: 'Documents', project: 'Projects', handoff: 'Sessions' };
  function draw() {
    const res = host().querySelector('.res'); let last = '', html = '';
    items.forEach((it, i) => { if (it.g !== last) { html += `<div class="grp">${esc(it.g)}</div>`; last = it.g; } html += `<div class="it ${i === sel ? 'on' : ''}" role="option" data-i="${i}" aria-selected="${i === sel}">${icon(it.ic || 'search')}<span class="t">${esc(it.t)}${it.sn ? `<span class="sn">${esc(it.sn)}</span>` : ''}</span>${it.m ? `<span class="m">${esc(it.m)}</span>` : ''}</div>`; });
    res.innerHTML = html || `<div class="none">${host().querySelector('input').value ? 'No results' : 'Type to search memories, projects, people, tasks and sessions'}</div>`;
    res.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }
  async function update() {
    const raw = host().querySelector('input').value, cmdOnly = raw.startsWith('>'), q = norm(raw.replace(/^>/, '').trim()), my = ++seq;
    lastQuery = raw.trim();
    const cmds = commands().filter((c) => match(q, c.t));
    items = !q && !cmdOnly ? home() : [...cmds, ...(cmdOnly ? [] : local(q))]; sel = 0; draw();
    if (q.length < 2 || cmdOnly) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const r = await api('/api/search?' + new URLSearchParams({ q: raw.trim(), mode: 'hybrid', limit: '8' }));
        if (my !== seq) return;
        const hits = r.hits.map((x) => ({ g: x.kind === 'neuron' ? (GROUP[x.type] || 'Memories') : (KIND[x.kind] || 'Results'), t: x.title, ic: x.kind === 'neuron' ? 'vault' : 'manuals', m: x.type || x.project || '', sn: (x.snippet || '').replace(/\s+/g, ' ').replace(/[\[\]]/g, '').slice(0, 90), searched: true,
          run: () => (x.kind === 'neuron' ? go('neuron', x.ref) : go('vault', x.path)) }));
        items = [...hits, ...items.filter((i) => !hits.some((h2) => h2.t === i.t))]; sel = 0; draw();
      } catch { /* search is optional here; local results remain */ }
    }, 120);
  }
  function close() { const s = host(); if (s.hidden) return; s.hidden = true; s.innerHTML = ''; seq++; (lastFocus && document.contains(lastFocus) ? lastFocus : document.getElementById('main'))?.focus?.(); }
  function remember(q) { if (q.length < 2) return; markMilestone('search'); prefs.set({ searches: [q, ...prefs.get('searches', []).filter((x) => x !== q)].slice(0, 8) }); }
  function choose(i) {
    const it = items[i]; if (!it) return;
    if (it.again) { const inp = host().querySelector('input'); inp.value = it.again; update(); return; }
    if (it.searched) remember(lastQuery);
    close(); it.run();
  }
  async function open(mode = '') {
    const s = host(); lastFocus = document.activeElement;
    s.innerHTML = `<div class="box"><div class="in">${icon('search', 18)}<input type="text" role="combobox" aria-expanded="true" aria-controls="spres" aria-label="Search and commands" placeholder="Search or type > for commands" autocomplete="off" spellcheck="false"></div><div class="res" id="spres" role="listbox"></div><div class="foot"><span>↑↓ select</span><span>↵ open</span><span>esc close</span></div></div>`;
    s.hidden = false; const input = s.querySelector('input'); input.value = mode; input.focus();
    input.oninput = update;
    s.onkeydown = (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
      else if (e.key === 'Enter' || e.key === 'NumpadEnter') { e.preventDefault(); choose(sel); }
    };
    s.onmousedown = (e) => { if (e.target === s) close(); const it = e.target.closest('.it'); if (it) { e.preventDefault(); choose(+it.dataset.i); } };
    s.onmousemove = (e) => { const it = e.target.closest('.it'); if (it && +it.dataset.i !== sel) { sel = +it.dataset.i; s.querySelectorAll('.it').forEach((n, i) => { n.classList.toggle('on', i === sel); n.setAttribute('aria-selected', String(i === sel)); }); } };
    update(); cache = null; await load(); if (!s.hidden) update();
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !host().hidden) { e.preventDefault(); close(); } });
  window.spotlight = { open, close };
})();
