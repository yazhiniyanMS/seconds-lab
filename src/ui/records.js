'use strict';
/* Personal modules: Goals, People, Health (your own records), Learning, Research. Each is a list + detail workspace over
   /api/records and /api/record/:id (src/records/records.ts). Every list has a Create action and an empty state that offers it. */
(() => {
  const today = () => new Date().toISOString().slice(0, 10);
  const KEYS = { goal: 'goals', person: 'people', health: 'health', learning: 'learning', research: 'research' };
  const CFG = {
    goal: { noun: 'goal', Noun: 'Goal', title: 'Goals', add: 'New goal', desc: 'Long- and short-term goals with milestones, linked tasks and a progress log. Progress is only what you record.', emptyTitle: 'Start by creating a goal', empty: 'A goal is something you want to achieve. Add milestones and your progress is tracked from what you actually complete.' },
    person: { noun: 'person', Noun: 'Person', title: 'People', add: 'Add person', desc: 'People you work and live with: notes, interactions, and everything linked to them.', emptyTitle: 'Add the people who matter to your work', empty: 'Keep notes about people and connect them to your projects and memories.' },
    health: { noun: 'record', Noun: 'Health record', title: 'Health', add: 'Add record', desc: 'Your own health records: observations, appointments, medications and documents. Entered by you, kept private, never interpreted.', emptyTitle: 'Keep your personal health records organized', empty: 'Add observations, appointments, medications and documents. They are private, stored only in your vault, and never interpreted.' },
    learning: { noun: 'learning item', Noun: 'Learning item', title: 'Learning', add: 'New learning item', desc: 'Subjects and topics you are learning: notes, questions, resources and review status.', emptyTitle: 'Track what you are learning', empty: 'Add a subject or topic with notes, questions and a review status.' },
    research: { noun: 'research note', Noun: 'Research note', title: 'Research', add: 'New research note', desc: 'Sources and findings, tied to projects and memories.', emptyTitle: 'Capture your research', empty: 'Save a source and your findings, tie them to a project, and turn them into memories later.' },
  };
  const HELPID = { goal: 'goals', person: 'people', health: 'health', learning: 'learning', research: 'research' };
  const SUB = [['observation', 'Observation'], ['appointment', 'Appointment'], ['medication', 'Medication'], ['document', 'Document'], ['note', 'Note']];
  const LSTATE = [['to-learn', 'To learn'], ['learning', 'Learning'], ['review', 'Needs review'], ['learned', 'Learned']];
  const projOptions = async (none = 'No project') => [['', none], ...(await api('/api/projects').catch(() => [])).map((p) => [p.slug, p.name])];

  /** Fields for create/edit per kind. */
  async function fields(kind, v = {}) {
    const proj = ['project', 'Project', 'select', { options: await projOptions(), value: v.project || '' }];
    const mk = (name, label, type, o = {}) => ({ name, label, type, ...o });
    const common = [mk('tags', 'Tags', 'tags', { value: (v.tags || []).filter((t) => !['done', 'completed', 'health', 'to-learn', 'learning', 'review', 'learned'].includes(t)), hint: 'Comma separated' })];
    if (kind === 'goal') return [mk('title', 'Goal', 'text', { required: true, value: v.title, placeholder: 'What do you want to achieve?' }), mk('content', 'Description', 'textarea', { value: v.content?.split('\n## ')[0] || '', rows: 4 }), mk('target', 'Target date', 'date', { value: v.valid_to || '' }), mk('importance', 'Importance (1–5)', 'number', { min: 1, max: 5, value: v.importance ?? 3 }), mk(...proj.slice(0, 3), proj[3]), ...common];
    if (kind === 'person') return [mk('title', 'Name', 'text', { required: true, value: v.title }), mk('relation', 'Relationship', 'text', { value: v.entity || '', placeholder: 'colleague, friend, mentor…' }), mk('content', 'Notes', 'textarea', { value: v.content?.split('\n## ')[0] || '' }), mk(...proj.slice(0, 3), proj[3]), ...common];
    if (kind === 'health') return [mk('subtype', 'Type', 'select', { options: SUB, value: v.entity || 'observation' }), mk('title', 'Title', 'text', { required: true, value: v.title, placeholder: 'e.g. Blood pressure reading, GP appointment' }), mk('date', 'Date', 'date', { required: true, value: v.valid_from?.slice(0, 10) || today() }), mk('content', 'Details', 'textarea', { value: v.content?.split('\n## ')[0] || '', hint: 'Exactly what you want to record. BrainOS does not interpret health information.' }), mk('source', 'Source', 'text', { value: v.source || '', placeholder: 'Clinic, device, document…' }), ...common];
    if (kind === 'learning') return [mk('title', 'Topic', 'text', { required: true, value: v.title }), mk('subject', 'Subject', 'text', { value: v.entity || '' }), mk('state', 'Status', 'select', { options: LSTATE, value: (v.tags || []).find((t) => LSTATE.some(([k]) => k === t)) || 'to-learn' }), mk('content', 'Notes', 'textarea', { value: v.content?.split('\n## ')[0] || '' }), mk('source', 'Resource (link or reference)', 'text', { value: v.source || '' }), mk(...proj.slice(0, 3), proj[3]), ...common];
    return [mk('title', 'Title', 'text', { required: true, value: v.title }), mk('content', 'Findings and notes', 'textarea', { value: v.content?.split('\n## ')[0] || '', rows: 6 }), mk('source', 'Source', 'text', { value: v.source || '', placeholder: 'https://… or a citation' }), mk(...proj.slice(0, 3), proj[3]), ...common];
  }
  const clean = (v) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x !== undefined));

  async function create(kind, preset = {}) {
    const c = CFG[kind], f = await fields(kind, preset);
    for (const x of f) if (preset[x.name] !== undefined) x.value = preset[x.name];
    const r = await ui.form({ title: c.add, fields: f, ok: 'Create', wide: true, submit: async (v) => api('/api/records', { method: 'POST', body: { kind, ...clean(v), ...(v.tags ? { tags: v.tags } : {}) } }) });
    if (r?.id) { toast(`${c.Noun} created`); location.hash = `#/${KEYS[kind]}/${r.id}`; if (location.hash === `#/${KEYS[kind]}/${r.id}`) route(); }
    return r;
  }
  window.createRecord = create;

  async function edit(kind, d, after) {
    const f = await fields(kind, d);
    const r = await ui.form({ title: `Edit ${CFG[kind].noun}`, fields: f, wide: true, submit: async (v) => {
      const patch = { ...clean(v), tags: v.tags ?? [] }; if (kind === 'goal') patch.target = v.target || ''; if (v.content !== undefined) patch.content = v.content + (d.content?.includes('\n## ') ? '\n\n## ' + d.content.split('\n## ').slice(1).join('\n## ') : '');
      if (kind === 'health') patch.date = v.date; if (kind !== 'health' && kind !== 'goal') { patch.project = v.project || ''; }
      return api('/api/record/' + d.id, { method: 'PATCH', body: { expected_updated: d.updated, patch } });
    } });
    if (r) { toast('Saved'); after(); }
  }

  const logSection = { goal: ['Progress log', 'Add a progress note'], person: ['Interactions', 'Record an interaction'], learning: ['Questions and review', 'Add a question or review note'], health: ['Notes', 'Add a note'], research: ['Notes', 'Add a note'] };

  async function detail(kind, id, host, reload) {
    const d = await api('/api/record/' + id), n = d;
    const hist = (n.history || []).slice(0, 8);
    const sections = (n.content || '').split('\n## '); const body = sections[0];
    const logs = sections.slice(1).map((s) => { const [t, ...rest] = s.split('\n'); return [t, rest.filter((l) => l.startsWith('- '))]; });
    const [lsec, lbtn] = logSection[kind];
    host.innerHTML = String(h`<div class="panel recpanel">
      <div class="row" style="justify-content:space-between;flex-wrap:nowrap"><div><span class="tag">${kind}</span>${n.privacy && n.privacy !== 'normal' ? h`<span class="tag warn">${n.privacy}</span>` : ''}${d.completed ? h`<span class="tag ok">completed</span>` : ''}<h2 style="margin:var(--s2) 0 0;padding:0">${n.title}</h2></div>
        <span class="row" style="flex:none"><button id="rdedit" type="button">Edit</button>${kind === 'goal' ? h`<button id="rddone" type="button" class="${d.completed ? '' : 'primary'}">${d.completed ? 'Reopen' : 'Mark completed'}</button>` : ''}<button id="rdmore" type="button" aria-haspopup="menu">More</button></span></div>
      ${kind === 'health' ? h`<div class="notice info" style="margin:var(--s3) 0">Private by default. Hidden from AI providers and agents unless you explicitly include sensitive records locally. BrainOS never interprets or diagnoses.</div>` : ''}
      <div class="kv" style="margin-top:var(--s3)">
        ${kind === 'goal' ? h`<div>Target</div><div>${n.valid_to || h`<span class="faint">none set</span>`}</div><div>Importance</div><div>${n.importance}</div>` : ''}
        ${kind === 'person' ? h`<div>Relationship</div><div>${n.entity || h`<span class="faint">not set</span>`}</div>` : ''}
        ${kind === 'health' ? h`<div>Type</div><div>${n.entity}</div><div>Date</div><div>${(n.valid_from || '').slice(0, 10)}</div>` : ''}
        ${kind === 'learning' ? h`<div>Subject</div><div>${n.entity || h`<span class="faint">not set</span>`}</div><div>Status</div><div><select id="lstate" aria-label="Status">${LSTATE.map(([k, l]) => h`<option value="${k}" ${(n.tags || []).includes(k) ? 'selected' : ''}>${l}</option>`)}</select></div>` : ''}
        ${n.project ? h`<div>Project</div><div><a href="#/projects/${n.project}">${n.project}</a></div>` : ''}
        ${n.source ? h`<div>Source</div><div class="mono-wrap">${/^https?:\/\//.test(n.source) ? h`<a href="${n.source}" target="_blank" rel="noopener">${n.source}</a>` : n.source}</div>` : ''}
        <div>Tags</div><div>${(n.tags || []).filter((t) => !['done', 'health'].includes(t)).map((t) => h`<span class="tag">${t}</span>`)}${(n.tags || []).length ? '' : h`<span class="faint">none</span>`}</div><div>Updated</div><div class="mono">${String(n.updated).slice(0, 16).replace('T', ' ')}</div></div>
      ${body ? h`<div class="md" style="margin-top:var(--s3)">${raw(md(body))}</div>` : ''}
      ${kind === 'goal' ? h`<h3>Progress ${d.progress.percent === null ? h`<span class="faint">no milestones yet</span>` : h`<span class="faint">${d.progress.done} of ${d.progress.milestones} milestones done</span>`}</h3>
        ${d.progress.percent !== null ? h`<div class="bar" role="progressbar" aria-valuenow="${d.progress.percent}" aria-valuemin="0" aria-valuemax="100" aria-label="Milestones done"><i style="width:${d.progress.percent}%"></i></div>` : ''}
        <h3>Milestones <button class="sm" id="msadd" type="button">Add milestone</button></h3>${d.milestones.length ? h`<div class="list">${d.milestones.map((m) => h`<div class="li"><label class="grow chk"><input type="checkbox" data-ms="${m.id}" ${m.done ? raw('checked') : ''}> <span style="${m.done ? 'text-decoration:line-through;color:var(--faint)' : ''}">${m.title}</span></label>${m.target ? h`<span class="meta">${m.target}</span>` : ''}</div>`)}</div>` : ui.empty('No milestones. Add the steps that mean this goal is done.')}
        <h3>Linked tasks <button class="sm" id="gtadd" type="button">Add task</button></h3>${d.tasks.length ? h`<div class="list">${d.tasks.map((t) => h`<div class="li"><span class="tag ${t.done ? 'ok' : ''}">${t.done ? 'done' : 'open'}</span><span class="grow">${t.title}<span class="sec">${t.project}${t.due ? ' · due ' + t.due : ''}</span></span></div>`)}</div>` : ui.empty('No tasks linked to this goal.')}` : ''}
      ${kind === 'person' ? h`<h3>Linked memories <button class="sm" id="pmem" type="button">New memory about ${n.title.split(' ')[0]}</button></h3>${d.mentions.length ? h`<div class="list">${d.mentions.map((m) => h`<div class="li"><span class="tag">${m.type}</span><a class="grow" data-neuron="${m.id}">${m.title}</a><span class="meta">${day(m.updated)}</span></div>`)}</div>` : ui.empty('No memories link to this person yet.')}` : ''}
      ${logs.map(([t, ls]) => h`<h3>${t}</h3><div class="list">${ls.map((l) => h`<div class="li"><span class="grow">${l.replace(/^- /, '')}</span></div>`)}</div>`)}
      <div class="row" style="margin-top:var(--s3)"><button class="sm" id="rdlog" type="button">${lbtn}</button></div>
      ${hist.length ? ui.expand('Version history', `${hist.length} earlier version(s)`, h`<div class="list">${hist.map((x) => h`<div class="li"><a data-hv="${x.at}">${x.at}</a></div>`)}</div><pre class="code" id="hvbox" hidden style="padding:var(--s3);white-space:pre-wrap"></pre>`) : ''}</div>`);
    const $h = (s) => host.querySelector(s), act2 = (fn) => act(async (...a) => { await fn(...a); reload(); });
    $h('#rdedit').onclick = () => edit(kind, d, reload);
    if ($h('#rddone')) $h('#rddone').onclick = act2(async () => { await api(`/api/record/${id}/done`, { method: 'POST', body: { done: !d.completed } }); toast(d.completed ? 'Reopened' : 'Marked completed'); });
    $h('#rdlog').onclick = async () => { const r = await ui.form({ title: lbtn, fields: [{ name: 'text', label: 'Note', type: 'textarea', required: true, rows: 3 }], ok: 'Add', submit: (v) => api(`/api/record/${id}/log`, { method: 'POST', body: { section: lsec, text: v.text } }) }); if (r) reload(); };
    $h('#rdmore').onclick = (e) => { const r = e.currentTarget.getBoundingClientRect(); ui.menu(r.left - 80, r.bottom + 4, [['Open as a memory page', () => go('neuron', id)], ['Show in graph', () => go('graph', id)], ['Copy link', () => navigator.clipboard?.writeText(`${location.origin}${location.pathname}#/${KEYS[kind]}/${id}`).then(() => toast('Link copied'))],
      ...(kind === 'research' ? [['Propose memories with AI…', () => { AI_PRESET = { neuron: id }; go('assistant', 'propose'); }]] : []), [`Archive ${CFG[kind].noun}…`, async () => { if (!await ui.confirm(`Archive this ${CFG[kind].noun}?`, 'It moves to the archive and can be restored from Archived below.', { ok: 'Archive', danger: true })) return; await api('/api/record/' + id, { method: 'DELETE' }); toast('Archived'); location.hash = `#/${KEYS[kind]}`; if (location.hash === `#/${KEYS[kind]}`) reload(true); }]]); };
    if ($h('#lstate')) $h('#lstate').onchange = act2(async (e) => { await api('/api/record/' + id, { method: 'PATCH', body: { patch: { state: e.target.value } } }); toast('Status updated'); });
    if ($h('#msadd')) $h('#msadd').onclick = async () => { const r = await ui.form({ title: 'Add milestone', fields: [{ name: 'title', label: 'Milestone', type: 'text', required: true }, { name: 'target', label: 'Target date', type: 'date' }], ok: 'Add', submit: (v) => api('/api/records', { method: 'POST', body: { kind: 'milestone', title: v.title, goal: id, ...(v.target ? { target: v.target } : {}) } }) }); if (r) reload(); };
    host.querySelectorAll('[data-ms]').forEach((c) => (c.onchange = act2(async () => { await api(`/api/record/${c.dataset.ms}/done`, { method: 'POST', body: { done: c.checked } }); })));
    if ($h('#gtadd')) $h('#gtadd').onclick = async () => { const o = await projOptions('Choose a project'); const r = await ui.form({ title: 'Add a task to this goal', fields: [{ name: 'project', label: 'Project (tasks live in a project)', type: 'select', options: o.slice(1), required: true }, { name: 'text', label: 'Task', type: 'text', required: true }, { name: 'due', label: 'Due date', type: 'date' }, { name: 'priority', label: 'Priority', type: 'select', options: [['normal', 'Normal'], ['high', 'High'], ['low', 'Low']] }], ok: 'Add task', submit: (v) => api(`/api/project/${v.project}/task`, { method: 'POST', body: { add: v.text, goal: id, ...(v.due ? { due: v.due } : {}), priority: v.priority } }) }); if (r) reload(); };
    if ($h('#pmem')) $h('#pmem').onclick = () => { NEW_PRESET = { links: [{ rel: 'related_to', to: id, title: n.title }], project: n.project || '' }; go('new'); };
    host.querySelectorAll('[data-hv]').forEach((a) => (a.onclick = act(async () => { const v = await api(`/api/neuron/${id}/version/${a.dataset.hv}`); const b = $h('#hvbox'); b.hidden = false; b.textContent = v.text ?? JSON.stringify(v, null, 2); })));
  }

  async function view(kind, arg) {
    const c = CFG[kind], key = KEYS[kind];
    const st = { status: '', q: '', sub: '', gstate: '' };
    let rows = [], archivedMode = false;
    const load = async () => { rows = await api(`/api/records?kind=${kind}${archivedMode ? '&status=archived' : ''}`); };
    await load();
    M(h`<h1>${c.title} <span class="sub">${c.desc}</span><button class="primary" id="radd" type="button">${c.add}</button></h1>
      <div class="split recs"><div><div class="row" style="margin-bottom:var(--s2)"><input id="rq" type="search" aria-label="Filter ${c.title}" placeholder="Filter…" style="flex:1">
        ${kind === 'health' ? h`<select id="rs" aria-label="Type"><option value="">All types</option>${SUB.map(([k, l]) => h`<option value="${k}">${l}</option>`)}</select>` : ''}
        ${kind === 'learning' ? h`<select id="rs" aria-label="Status"><option value="">Any status</option>${LSTATE.map(([k, l]) => h`<option value="${k}">${l}</option>`)}</select>` : ''}
        ${kind === 'goal' ? h`<select id="rs" aria-label="State"><option value="">All</option><option value="open">Open</option><option value="completed">Completed</option></select>` : ''}</div>
        <div id="rl" class="list"></div><p class="hint"><a id="rarch">Show archived</a>${kind === 'health' ? h` · <a id="rexp">Export all (JSON)</a>` : ''}</p></div>
        <div id="rd">${ui.empty(`Select a ${c.noun} to see its details.`, true)}</div></div>`);
    makeSplit($('.split.recs'), { key: 'recs', def: 340, min: 260, max: 520 });
    const cur = { id: arg };
    const draw = () => {
      const q = st.q.toLowerCase();
      const rs = rows.filter((r) => (!q || `${r.title} ${r.content || ''}`.toLowerCase().includes(q)) && (kind !== 'health' || !st.sub || r.entity === st.sub) && (kind !== 'learning' || !st.sub || r.tags.includes(st.sub)) && (kind !== 'goal' || !st.sub || (st.sub === 'completed') === r.tags.includes('completed')));
      $('#rl').innerHTML = String(rs.length ? h`${rs.map((r) => h`<div class="li rrow ${r.id === cur.id ? 'sel' : ''}" data-id="${r.id}" tabindex="0"><span class="grow">${r.title}<span class="sec">${rowSub(kind, r)}</span></span>${r.tags.includes('completed') ? h`<span class="tag ok">done</span>` : ''}</div>`)}` : rows.length ? ui.empty('Nothing matches the filter.') : (archivedMode ? ui.empty('Nothing archived.', true) : ui.emptyState({ title: c.emptyTitle, body: c.empty, primary: { label: c.add, run: kind }, secondary: { label: `Learn about ${c.title.toLowerCase()}`, help: HELPID[kind] } })));
      $('#rl').querySelectorAll('.rrow').forEach((el) => { el.onclick = () => { location.hash = `#/${key}/${el.dataset.id}`; }; el.onkeydown = (e) => { if (e.key === 'Enter') el.click(); }; });
      
    };
    const show = async () => { if (!cur.id) return; const host = $('#rd'); if (archivedMode) { host.innerHTML = String(h`<div class="panel"><b>${rows.find((r) => r.id === cur.id)?.title ?? ''}</b><p class="dim">Archived.</p><button id="rrest" type="button" class="primary">Restore</button></div>`); $('#rrest').onclick = act(async () => { const a = await api('/api/archived'); const m = (a.neurons || a).find?.((x) => (x.id || '') === cur.id || String(x.path || '').includes(cur.id)); if (!m) throw new Error('Archived file not found'); await api('/api/restore', { method: 'POST', body: { path: m.path } }); toast('Restored'); archivedMode = false; await load(); draw(); show(); }); return; }
      try { await detail(kind, cur.id, host, async (gone) => { if (gone) cur.id = null; await load(); draw(); if (cur.id) show(); else $('#rd').innerHTML = String(ui.empty(`Select a ${c.noun} to see its details.`, true)); }); } catch (e) { host.innerHTML = String(ui.error(e.message)); } };
    $('#radd').onclick = () => create(kind);
    $('#rq').oninput = (e) => { st.q = e.target.value; draw(); }; if ($('#rs')) $('#rs').onchange = (e) => { st.sub = e.target.value; draw(); };
    $('#rarch').onclick = async () => { archivedMode = !archivedMode; $('#rarch').textContent = archivedMode ? 'Show active' : 'Show archived'; await load(); draw(); };
    if ($('#rexp')) $('#rexp').onclick = () => { const blob = new Blob([JSON.stringify(rows.map((r) => ({ date: (r.valid_from || '').slice(0, 10), type: r.entity, title: r.title, details: r.content, tags: r.tags, source: r.source, updated: r.updated })), null, 2)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `health-records-${today()}.json`; a.click(); URL.revokeObjectURL(a.href); toast('Exported'); };
    draw(); show();
  }
  const rowSub = (kind, r) => kind === 'goal' ? `${r.progress.percent === null ? 'no milestones' : `${r.progress.done}/${r.progress.milestones} milestones`}${r.valid_to ? ' · target ' + r.valid_to : ''}`
    : kind === 'health' ? `${r.entity || 'note'} · ${(r.valid_from || '').slice(0, 10)}` : kind === 'person' ? (r.entity || '') : kind === 'learning' ? [r.entity, r.tags.find((t) => LSTATE.some(([k]) => k === t))].filter(Boolean).join(' · ') : (r.source || day(r.updated));
  for (const kind of Object.keys(CFG)) EXTRA_VIEWS[KEYS[kind]] = (arg) => view(kind, arg);
})();
let NEW_PRESET = null, AI_PRESET = null;
