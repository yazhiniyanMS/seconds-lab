'use strict';
/* Knowledge → Memories mode: a filterable, sortable list of memories with a live preview pane, multi-select,
   pinning and a context menu. Reads /api/neurons and /api/neuron/:id; archive uses the existing DELETE (restorable). */
const KnowledgeMemories = (() => {
  async function mount(side, pane) {
    const [projects] = await Promise.all([api('/api/projects').catch(() => []), prefs.load()]);
    const st = { items: [], q: '', type: '', tag: '', origin: '', project: '', status: 'active', sort: 'updated', dense: prefs.get('vaultDense', false), sel: new Set(), cur: null, last: null };
    const load = async () => { st.items = await api('/api/neurons?limit=500' + (st.status ? '&status=' + st.status : '')); if (st.status === 'archived') { const a = await api('/api/archived'); st.items = a.map((x) => ({ id: x.id, title: x.title, type: x.type, updated: x.archived_at, tags: [], origin: 'manual', archivedPath: x.path })); } drawList(); };
    side.innerHTML = String(h`<div class="kfilters">
      <input id="kq" type="search" aria-label="Filter memories" placeholder="Filter memories…">
      <div class="row" style="flex-wrap:nowrap"><select id="kt" aria-label="Type"><option value="">All types</option></select><select id="ko" aria-label="Origin"><option value="">Any origin</option><option value="manual">Manual</option><option value="ai">AI-proposed</option><option value="agent">From agents</option><option value="captured">Captured / imported</option></select><select id="kg" aria-label="Tag"><option value="">All tags</option></select><select id="kp" aria-label="Project"><option value="">All projects</option>${projects.map((p) => h`<option value="${p.slug}">${p.name}</option>`)}</select></div>
      <div class="row" style="flex-wrap:nowrap"><select id="ks" aria-label="Sort"><option value="updated">Recently updated</option><option value="title">Title</option><option value="importance">Importance</option><option value="type">Type</option></select><select id="kst" aria-label="Status"><option value="active">Active</option><option value="proposed">Proposed</option><option value="superseded">Superseded</option><option value="archived">Archived (restorable)</option><option value="">Any status</option></select>
      <button type="button" class="ghost sm" id="kd" aria-pressed="false" title="Toggle compact rows">Compact</button></div></div>
      <div class="kbatch" id="kb" hidden></div><div class="klist tree" id="kl" role="listbox" aria-multiselectable="true" aria-label="Memories"></div>`);
    pane.innerHTML = String(ui.empty('Select a memory to preview it. ⌘-click or ⇧-click selects several.', true));
    const $s = (q) => side.querySelector(q);
    const visible = () => {
      const q = st.q.toLowerCase();
      const r = st.items.filter((n) => (!q || n.title.toLowerCase().includes(q) || n.type.includes(q)) && (!st.type || n.type === st.type) && (!st.origin || n.origin === st.origin) && (!st.tag || (n.tags || []).includes(st.tag)) && (!st.project || n.project === st.project));
      const cmp = { updated: (a, b) => String(b.updated).localeCompare(String(a.updated)), title: (a, b) => a.title.localeCompare(b.title), importance: (a, b) => b.importance - a.importance || a.title.localeCompare(b.title), type: (a, b) => a.type.localeCompare(b.type) || a.title.localeCompare(b.title) }[st.sort];
      return r.sort(cmp);
    };
    const drawBatch = () => {
      const kb = $s('#kb'); kb.hidden = !st.sel.size; if (!st.sel.size) return;
      kb.innerHTML = String(h`<span>${st.sel.size} selected</span><span class="row"><button class="sm" id="kbpin" type="button">Pin</button><button class="sm danger" id="kbarc" type="button">Archive</button><button class="sm ghost" id="kbclr" type="button">Clear</button></span>`);
      $s('#kbclr').onclick = () => { st.sel.clear(); drawList(); };
      $s('#kbpin').onclick = act(async () => { for (const id of st.sel) { const n = st.items.find((x) => x.id === id); if (n) await prefs.pin({ key: 'neuron:' + id, kind: 'neuron', id, title: n.title, type: n.type }); } toast(`Pinned ${st.sel.size}`); st.sel.clear(); drawList(); });
      $s('#kbarc').onclick = act(async () => {
        if (!await ui.ask(`Archive ${st.sel.size} memories? They move to archive/deleted and can be restored.`, { danger: true, ok: 'Archive' })) return;
        let n = 0; for (const id of [...st.sel]) { await api('/api/neuron/' + id, { method: 'DELETE' }); n++; } toast(`Archived ${n}`); st.sel.clear(); if (st.cur && !st.items.some((x) => x.id === st.cur)) pane.innerHTML = ''; await load();
      });
    };
    function drawList() {
      const types = [...new Set(st.items.map((n) => n.type))].sort(), kt = $s('#kt');
      if (kt.options.length - 1 !== types.length) kt.innerHTML = String(h`<option value="">All types</option>${types.map((t) => h`<option ${t === st.type ? 'selected' : ''}>${t}</option>`)}`);
      const tagCount = {}; for (const n of st.items) for (const t of n.tags || []) tagCount[t] = (tagCount[t] || 0) + 1;
      const tags = Object.keys(tagCount).sort(), kg = $s('#kg');
      if (kg.options.length - 1 !== tags.length) kg.innerHTML = String(h`<option value="">All tags</option>${tags.map((t) => h`<option value="${t}" ${t === st.tag ? 'selected' : ''}>${t} (${tagCount[t]})</option>`)}`);
      const rows = visible(); st.rows = rows;
      $s('#kl').classList.toggle('dense', st.dense);
      $s('#kl').innerHTML = rows.length ? String(h`${rows.map((n) => h`<div class="krow ${n.id === st.cur ? 'sel' : ''}" role="option" tabindex="-1" aria-selected="${st.sel.has(n.id)}" data-id="${n.id}"><input type="checkbox" tabindex="-1" aria-label="Select ${n.title}" ${st.sel.has(n.id) ? raw('checked') : ''}><span class="tag">${n.type}</span><span class="kt">${n.title}</span>${prefs.isPinned('neuron:' + n.id) ? h`<span class="faint" title="Pinned">●</span>` : ''}<span class="faint km">${day(n.updated)}</span></div>`)}`) : String(st.items.length ? ui.empty('No memories match these filters.') : st.status === 'active' ? ui.emptyState({ title: 'Your knowledge starts here', body: 'Memories are the information you want BrainOS to keep and organise: ideas, decisions, facts and project knowledge. Save the first one and it becomes searchable instantly.', primary: { label: 'Create your first memory', run: 'memory' }, secondary: { label: 'Learn how memories work', help: 'memories' } }) : ui.empty('Nothing here.'));
      $s('#kd').setAttribute('aria-pressed', String(st.dense));
      drawBatch();
    }
    async function preview(id) {
      st.cur = id; drawList();
      const arch = st.items.find((x) => x.id === id && x.archivedPath);
      if (arch) { pane.innerHTML = String(h`<div class="dochead"><span><span class="tag">${arch.type}</span> <b>${arch.title}</b></span><button class="primary" id="krest" type="button">Restore</button></div><p class="dim">Archived ${day(arch.updated)}. Restoring puts it back in the vault with its history.</p>`); pane.querySelector('#krest').onclick = act(async () => { await api('/api/restore', { method: 'POST', body: { path: arch.archivedPath } }); toast('Restored'); st.status = 'active'; side.querySelector('#kst').value = 'active'; st.cur = null; await load(); }); return; }
      const n = await api('/api/neuron/' + id); if (st.cur !== id) return;
      const edges = [...new Map(n.edges.map((e) => { const out = e.src === n.id, other = out ? (e.dst_ref ?? e.dst) : e.src; return [`${out}|${e.rel}|${other}`, { ...e, out, other }]; })).values()];
      const titles = n.titles || {};
      pane.innerHTML = String(h`<div class="dochead"><span><span class="tag">${n.type}</span> <b>${n.title}</b></span><span class="row"><button id="kpin" type="button">${prefs.isPinned('neuron:' + id) ? 'Unpin' : 'Pin'}</button><a class="btn ghost" href="#/graph/${id}">Graph</a><a class="btn" href="#/neuron/${id}">Open</a></span></div>
        <div class="md">${n.content ? raw(md(n.content)) : raw('<span class="faint">No details recorded.</span>')}</div>
        <h3>Details</h3><div class="kv">${['project', 'status', 'importance', 'confidence', 'privacy', 'updated', 'source'].filter((f) => n[f] !== undefined && n[f] !== '').map((f) => h`<div>${f}</div><div>${String(n[f])}</div>`)}<div>tags</div><div>${(n.tags || []).map((t) => h`<span class="tag">${t}</span>`)}${(n.tags || []).length ? '' : raw('<span class="faint">none</span>')}</div></div>
        ${edges.length ? h`<h3>Relationships</h3><div class="list">${edges.map((e) => h`<div class="li"><span class="faint mono">${e.out ? '→' : '←'}</span><span class="tag">${e.rel}</span><a class="grow" data-kprev="${e.other}">${titles[e.other] || e.other}</a></div>`)}</div>` : ''}`);
      pane.querySelector('#kpin').onclick = async () => { const key = 'neuron:' + id; prefs.isPinned(key) ? await prefs.unpin(key) : await prefs.pin({ key, kind: 'neuron', id, title: n.title, type: n.type }); preview(id); };
      pane.querySelectorAll('[data-kprev]').forEach((a) => (a.onclick = () => { if (/^n_/.test(a.dataset.kprev) || st.items.some((x) => x.id === a.dataset.kprev)) preview(a.dataset.kprev); else go('neuron', a.dataset.kprev); }));
    }
    const click = (e) => {
      const row = e.target.closest('.krow'); if (!row) return; const id = row.dataset.id, ids = st.rows.map((n) => n.id);
      if (e.shiftKey && st.last) { const a = ids.indexOf(st.last), b = ids.indexOf(id); for (const i of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) st.sel.add(i); drawList(); }
      else if (e.metaKey || e.ctrlKey || e.target.type === 'checkbox') { st.sel.has(id) ? st.sel.delete(id) : st.sel.add(id); st.last = id; drawList(); }
      else { st.last = id; preview(id); }
    };
    $s('#kl').addEventListener('click', click);
    $s('#kl').addEventListener('dblclick', (e) => { const row = e.target.closest('.krow'); if (row) go('neuron', row.dataset.id); });
    $s('#kl').addEventListener('contextmenu', (e) => {
      const row = e.target.closest('.krow'); if (!row) return; e.preventDefault(); const id = row.dataset.id, n = st.items.find((x) => x.id === id), key = 'neuron:' + id;
      ui.menu(e.clientX, e.clientY, [['Open', () => go('neuron', id)], ['Open in graph', () => go('graph', id)], [prefs.isPinned(key) ? 'Unpin' : 'Pin', async () => { prefs.isPinned(key) ? await prefs.unpin(key) : await prefs.pin({ key, kind: 'neuron', id, title: n.title, type: n.type }); drawList(); }],
        ['Copy link', () => navigator.clipboard?.writeText(`${location.origin}${location.pathname}#/neuron/${id}`).then(() => toast('Link copied'))], ['Select', () => { st.sel.add(id); drawList(); }]]);
    });
    $s('#kl').addEventListener('keydown', (e) => {
      if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return; e.preventDefault();
      const ids = st.rows.map((n) => n.id), i = ids.indexOf(st.cur);
      if (e.key === 'Enter' && st.cur) return go('neuron', st.cur);
      const next = ids[Math.max(0, Math.min(ids.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]; if (next) preview(next).then(() => $s(`[data-id="${next}"]`)?.focus());
    });
    $s('#kl').tabIndex = 0;
    $s('#kq').oninput = (e) => { st.q = e.target.value; drawList(); }; $s('#kt').onchange = (e) => { st.type = e.target.value; drawList(); }; $s('#kp').onchange = (e) => { st.project = e.target.value; drawList(); }; $s('#kg').onchange = (e) => { st.tag = e.target.value; drawList(); }; $s('#ko').onchange = (e) => { st.origin = e.target.value; drawList(); };
    $s('#ks').onchange = (e) => { st.sort = e.target.value; drawList(); }; $s('#kst').onchange = (e) => { st.status = e.target.value; load(); };
    $s('#kd').onclick = () => { st.dense = !st.dense; prefs.set({ vaultDense: st.dense }); drawList(); };
    await load();
  }
  return { mount };
})();
