'use strict';
/* Spotlight: ⌘K search + commands overlay (⌘⇧P opens it in command mode). Keyboard-first, grouped compact list.
   Sources: commands (navigation, new memory, appearance), full-text/semantic search (/api/search), projects, people,
   open tasks and recent sessions (loaded once per open). Everything it opens is an existing route. */
(() => {
  const host = () => document.getElementById('spot');
  let items = [], sel = 0, cache = null, seq = 0, timer = 0, lastFocus = null;
  const norm = (s) => String(s || '').toLowerCase();
  const match = (q, ...f) => !q || f.some((x) => norm(x).includes(q));

  function commands() {
    const c = NAV_ALL.map(([k, l]) => ({ g: 'Commands', t: 'Go to ' + l, ic: k, run: () => go(k) }));
    c.push({ g: 'Commands', t: 'New memory', ic: 'new', m: '⌘N', run: () => go('new') });
    c.push({ g: 'Commands', t: 'Toggle sidebar', ic: 'sidebar', m: '⌘B', run: () => setCollapsed(!isCollapsed()) });
    for (const [v, l] of [['system', 'Match system'], ['light', 'Light'], ['dark', 'Dark']]) c.push({ g: 'Commands', t: 'Appearance: ' + l, ic: 'settings', run: () => { try { localStorage.setItem('brain-theme', v); } catch { /* storage blocked */ } applyAppearance(); } });
    return c;
  }
  async function load() {
    if (cache) return cache;
    const [projects, people, today, overview] = await Promise.all([api('/api/projects').catch(() => []), api('/api/people').catch(() => []), api('/api/today').catch(() => null), api('/api/overview').catch(() => null)]);
    cache = { projects, people, tasks: today?.next_actions || [], sessions: overview?.sessions || [] };
    return cache;
  }
  function local(q) {
    const out = [], c = cache || { projects: [], people: [], tasks: [], sessions: [] };
    for (const p of c.projects) if (q && match(q, p.name, p.slug)) out.push({ g: 'Projects', t: p.name, ic: 'projects', m: p.status, run: () => go('projects', p.slug) });
    for (const p of c.people) if (q && match(q, p.title)) out.push({ g: 'People', t: p.title, ic: 'people', run: () => go('neuron', p.id) });
    for (const t of c.tasks) if (q && match(q, t.action, t.project)) out.push({ g: 'Tasks', t: t.action, ic: 'goals', m: t.project, run: () => go('projects', t.project) });
    for (const s of c.sessions) if (q && match(q, s.title, s.agent)) out.push({ g: 'Sessions', t: s.title, ic: 'sessions', m: s.agent || '', run: () => go('vault', s.path) });
    return out.slice(0, 12);
  }
  const KIND = { neuron: 'Memories', manual: 'Documents', note: 'Documents', project: 'Projects', handoff: 'Sessions' };
  function draw() {
    const res = host().querySelector('.res'); let last = '', html = '';
    items.forEach((it, i) => { if (it.g !== last) { html += `<div class="grp">${esc(it.g)}</div>`; last = it.g; } html += `<div class="it ${i === sel ? 'on' : ''}" role="option" data-i="${i}" aria-selected="${i === sel}">${icon(it.ic || 'search')}<span class="t">${esc(it.t)}</span>${it.m ? `<span class="m">${esc(it.m)}</span>` : ''}</div>`; });
    res.innerHTML = html || `<div class="none">${host().querySelector('input').value ? 'No results' : 'Type to search memories, projects, people, tasks and sessions'}</div>`;
    res.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }
  async function update() {
    const raw = host().querySelector('input').value, cmdOnly = raw.startsWith('>'), q = norm(raw.replace(/^>/, '').trim()), my = ++seq;
    const cmds = commands().filter((c) => match(q, c.t)); items = q || cmdOnly ? [...cmds, ...(cmdOnly ? [] : local(q))] : cmds.slice(0, 7); sel = 0; draw();
    if (q.length < 2 || cmdOnly) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const r = await api('/api/search?' + new URLSearchParams({ q: raw.trim(), mode: 'hybrid', limit: '8' }));
        if (my !== seq) return;
        const hits = r.hits.map((x) => ({ g: KIND[x.kind] || 'Results', t: x.title, ic: x.kind === 'neuron' ? 'vault' : 'manuals', m: x.type || x.project || '', run: () => (x.kind === 'neuron' ? go('neuron', x.ref) : go('vault', x.path)) }));
        items = [...hits, ...items.filter((i) => !hits.some((h2) => h2.t === i.t && h2.g === i.g))]; sel = 0; draw();
      } catch { /* search is optional here; local results remain */ }
    }, 120);
  }
  function close() { const s = host(); if (s.hidden) return; s.hidden = true; s.innerHTML = ''; seq++; (lastFocus && document.contains(lastFocus) ? lastFocus : document.getElementById('main'))?.focus?.(); }
  function choose(i) { const it = items[i]; if (!it) return; close(); it.run(); }
  async function open(mode = '') {
    const s = host(); lastFocus = document.activeElement;
    s.innerHTML = `<div class="box"><div class="in">${icon('search', 18)}<input type="text" role="combobox" aria-expanded="true" aria-controls="spres" aria-label="Search and commands" placeholder="Search or type > for commands" autocomplete="off" spellcheck="false"></div><div class="res" id="spres" role="listbox"></div><div class="foot"><span>↑↓ select</span><span>↵ open</span><span>esc close</span></div></div>`;
    s.hidden = false; const input = s.querySelector('input'); input.value = mode; input.focus();
    input.oninput = update;
    input.onkeydown = (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(sel); }
    };
    s.onmousedown = (e) => { if (e.target === s) close(); const it = e.target.closest('.it'); if (it) { e.preventDefault(); choose(+it.dataset.i); } };
    update(); cache = null; await load(); if (!s.hidden) update();
  }
  document.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); host().hidden ? open() : close(); }
    else if (mod && e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); open('>'); }
    else if (e.key === 'Escape' && !host().hidden) { e.preventDefault(); close(); }
  });
  window.spotlight = { open, close };
})();
