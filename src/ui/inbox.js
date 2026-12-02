'use strict';
/* Memory Inbox as a triage workspace: list + editor, filters, duplicate/conflict evidence, related-memory suggestions,
   project assignment, batch approve/reject. Nothing is converted or discarded silently: approving writes a memory you
   have seen (and may edit); rejecting archives the proposal with its reason (archive/proposals), it is never deleted. */
EXTRA_VIEWS.inbox = async (selId) => {
  const [list, ps] = await Promise.all([api('/api/inbox'), api('/api/projects').catch(() => [])]);
  counts.inbox = list.length || ''; nav('inbox');
  const st = { kind: '', src: '', sel: new Set(), cur: selId && list.some((p) => p.id === selId) ? selId : null };
  const srcOf = (p) => (p.provenance?.via === 'quick capture' ? 'capture' : p.provenance?.by === 'agent' ? 'agent' : 'other');
  M(h`<h1>Memory inbox <span class="sub">${list.length} waiting for your review. Nothing becomes a memory until you approve it.</span><button id="icap" type="button">Quick capture</button><a class="btn ghost" href="#/import">Import…</a><button id="proc" type="button">Process inbox/raw</button><button id="sugg" type="button">Suggest links &amp; fixes</button><button id="cons" type="button">Suggest consolidation</button></h1>
    ${list.length ? h`<div class="split inbx"><div><div class="row" style="margin-bottom:var(--s2)"><select id="ik" aria-label="Kind"><option value="">All kinds</option>${[...new Set(list.map((p) => p.kind))].map((k) => h`<option>${k}</option>`)}</select><select id="is" aria-label="Source"><option value="">Any source</option><option value="capture">Your captures</option><option value="agent">Agents</option><option value="other">Other</option></select><label><input type="checkbox" id="ia"> Select all</label></div>
      <div class="kbatch" id="ib" hidden></div><div id="il" class="list"></div></div><div id="id">${ui.empty('Select an item to review it.', true)}</div></div>` : ui.emptyState({ title: 'Your inbox is empty', body: `Quick captures, imports and AI suggestions wait here for your review. Nothing becomes a memory until you approve it. Capture an idea with ${comboLabel('mod+shift+n')}.`, primary: { label: 'Quick capture', run: 'capture' }, secondary: { label: 'What happens to suggestions?', help: 'ai-proposals' } })}`);
  $('#icap').onclick = () => openCapture();
  $('#proc').onclick = act(async () => { const r = await api('/api/inbox/process', { method: 'POST', body: { llm: false } }); toast(`${r.files} file(s), ${r.proposals} proposal(s)${r.skipped_duplicates ? `, ${r.skipped_duplicates} duplicate(s) skipped` : ''}`); EXTRA_VIEWS.inbox(); });
  $('#sugg').onclick = act(async () => { const r = await api('/api/inbox/suggest', { method: 'POST' }); toast(`${r.links.proposals} link(s), ${r.contradictions.proposals} possible contradiction(s), ${r.merges} merge(s)`); EXTRA_VIEWS.inbox(); });
  $('#cons').onclick = act(async () => { const r = await api('/api/inbox/consolidate', { method: 'POST' }); toast(`${r.proposals} merge proposal(s)`); EXTRA_VIEWS.inbox(); });
  if (!list.length) return;
  makeSplit($('.split.inbx'), { key: 'inbox', def: 360, min: 280, max: 560 });
  const rows = () => list.filter((p) => (!st.kind || p.kind === st.kind) && (!st.src || srcOf(p) === st.src));
  const drawBatch = () => {
    const ib = $('#ib'); ib.hidden = !st.sel.size; if (!st.sel.size) return;
    ib.innerHTML = String(h`<span>${st.sel.size} selected</span><span class="row"><button class="sm primary" id="bap" type="button">Approve selected</button><button class="sm danger" id="brj" type="button">Reject selected</button></span>`);
    $('#bap').onclick = act(async () => {
      const chosen = list.filter((p) => st.sel.has(p.id)), safe = chosen.filter((p) => p.kind === 'neuron' && !(p.duplicates?.length) && !(p.conflicts?.length)), skipped = chosen.length - safe.length;
      if (!safe.length) { toast('Nothing safe to approve in bulk: duplicates, conflicts and non-memory proposals need individual review.', true); return; }
      if (!await ui.ask(`Approve ${safe.length} memor${safe.length === 1 ? 'y' : 'ies'} as proposed?${skipped ? ` ${skipped} with duplicates, conflicts or another kind stay for individual review.` : ''}`, { ok: 'Approve' })) return;
      for (const p of safe) await api(`/api/inbox/${p.id}/approve`, { method: 'POST', body: { edits: {} } });
      toast(`Approved ${safe.length}`); EXTRA_VIEWS.inbox();
    });
    $('#brj').onclick = act(async () => {
      if (!await ui.ask(`Reject ${st.sel.size} item(s)? They are archived with the decision and can be found in archive/proposals.`, { danger: true, ok: 'Reject' })) return;
      for (const id of st.sel) await api(`/api/inbox/${id}/reject`, { method: 'POST', body: { reason: 'rejected in bulk' } });
      toast(`Rejected ${st.sel.size}`); EXTRA_VIEWS.inbox();
    });
  };
  const draw = () => {
    const rs = rows();
    $('#il').innerHTML = String(rs.length ? h`${rs.map((p) => h`<div class="li irow ${p.id === st.cur ? 'sel' : ''}" data-id="${p.id}" tabindex="0"><input type="checkbox" aria-label="Select" ${st.sel.has(p.id) ? raw('checked') : ''}><span class="tag">${p.kind}</span><span class="grow">${p.title}<span class="sec">${srcOf(p) === 'capture' ? 'Your capture' : p.provenance.by + (p.provenance.agent ? ':' + p.provenance.agent : '')} · ${day(p.created)}</span></span>${p.duplicates?.length ? h`<span class="tag warn">duplicate?</span>` : ''}${p.conflicts?.length ? h`<span class="tag err">conflict</span>` : ''}</div>`)}` : ui.empty('No items match.'));
    $('#il').querySelectorAll('.irow').forEach((el) => {
      el.onclick = (e) => { const id = el.dataset.id; if (e.target.type === 'checkbox') { e.target.checked ? st.sel.add(id) : st.sel.delete(id); drawBatch(); return; } st.cur = id; draw(); detail(); };
      el.onkeydown = (e) => { if (e.key === 'Enter') el.click(); if (e.key === 'ArrowDown') el.nextElementSibling?.focus(); if (e.key === 'ArrowUp') el.previousElementSibling?.focus(); };
    });
    drawBatch();
  };
  async function detail() {
    const p = list.find((x) => x.id === st.cur); if (!p) return;
    const types = [p.neuron?.type, 'fact', 'decision', 'preference', 'lesson', 'observation', 'idea', 'task', 'goal', 'problem', 'solution', 'resource', 'concept'].filter((v, i, a) => v && a.indexOf(v) === i);
    $('#id').innerHTML = String(h`<div class="panel"><div class="row"><span class="tag">${p.kind}</span><b>${p.title}</b></div><div class="hint">${srcOf(p) === 'capture' ? 'Your quick capture' : p.provenance.by + (p.provenance.agent ? ':' + p.provenance.agent : '')} · ${day(p.created)}${p.provenance.via ? ' · ' + p.provenance.via : ''}</div>
      ${p.neuron ? h`<div class="stack" style="margin-top:var(--s3)"><div class="row" style="flex-wrap:nowrap"><select id="ty" aria-label="Type" style="width:140px">${types.map((t) => h`<option ${t === p.neuron.type ? 'selected' : ''}>${t}</option>`)}</select><input id="ti" aria-label="Title" value="${p.neuron.title}" style="flex:1"></div>
        <textarea id="co" rows="8" aria-label="Content" style="font-family:var(--sans);font-size:13px">${p.neuron.content || ''}</textarea>
        <div class="row" style="flex-wrap:nowrap"><select id="pr" aria-label="Project" style="width:180px"><option value="">No project</option>${ps.map((x) => h`<option value="${x.slug}" ${x.slug === p.neuron.project ? 'selected' : ''}>${x.name}</option>`)}</select><input id="tg" aria-label="Tags" placeholder="tags, comma separated" value="${(p.neuron.tags || []).join(', ')}" style="flex:1"></div></div>` : ''}
      ${p.link ? h`<div class="mono">${p.link.src} —${p.link.rel}→ ${p.link.dst}</div>` : ''}${p.merge ? h`<div class="dim">merge: ${p.merge.ids.join(', ')}</div><div>${p.merge.content}</div>` : ''}${p.content ? h`<details class="exp"><summary><span class="grow">Proposed content for ${p.target}</span></summary><div class="body"><div class="md">${raw(md(p.content))}</div></div></details>` : ''}
      ${p.reason ? h`<p class="dim">${p.reason}</p>` : ''}
      ${p.duplicates?.length ? h`<div class="notice"><b>Possible duplicates</b>${p.duplicates.map((d) => h`<div><a data-neuron="${d.id}">${d.title}</a> <span class="faint">similarity ${d.similarity}</span></div>`)}<div class="hint">Reject this item if the existing memory already says it, or approve to keep both.</div></div>` : ''}
      ${p.conflicts?.length ? h`<div class="notice err"><b>Conflicts with</b>${p.conflicts.map((d) => h`<div><a data-neuron="${d.id}">${d.title}</a></div>`)}</div>` : ''}
      <div id="rel" class="stack" style="margin-top:var(--s3)"></div>
      <div class="row" style="margin-top:var(--s4)"><button class="primary" id="ap" type="button">Approve <span class="kbd">${comboLabel('mod+enter')}</span></button><button id="rj" type="button">Reject</button><button class="ghost" id="nx" type="button">Skip</button></div></div>`);
    const edits = () => (p.neuron ? { type: $('#ty').value, title: $('#ti').value, content: $('#co').value, ...($('#pr').value ? { project: $('#pr').value } : {}), tags: $('#tg').value.split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean) } : {});
    const after = () => { const rs = rows(), i = rs.findIndex((x) => x.id === p.id), nxt = rs[i + 1] || rs[i - 1]; EXTRA_VIEWS.inbox(nxt?.id); };
    $('#ap').onclick = act(async () => { await api(`/api/inbox/${p.id}/approve`, { method: 'POST', body: { edits: edits() } }); toast('Approved'); after(); });
    $('#rj').onclick = act(async () => { const reason = await ui.askText('Reason (optional)'); if (reason === null) return; await api(`/api/inbox/${p.id}/reject`, { method: 'POST', body: { reason: reason || undefined } }); toast('Rejected and archived'); after(); });
    $('#nx').onclick = () => { const rs = rows(), i = rs.findIndex((x) => x.id === p.id), n = rs[(i + 1) % rs.length]; st.cur = n.id; draw(); detail(); };
    $('#id').onkeydown = (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); $('#ap').click(); } };
    if (p.neuron) { // related memories already in the vault
      try {
        const words = p.neuron.title.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 3).slice(0, 6).join(' ');
        const r = words ? await api('/api/search?limit=8&mode=keyword&kinds=neuron&q=' + encodeURIComponent(words)) : { hits: [] };
        const dup = new Set((p.duplicates || []).map((d) => d.id)), rel = (r.hits || []).filter((x) => x.kind === 'neuron' && !dup.has(x.ref)).slice(0, 3);
        if (rel.length && st.cur === p.id) $('#rel').innerHTML = String(h`<h3>Related memories already saved</h3><div class="list">${rel.map((x) => h`<div class="li"><span class="tag">${x.type || 'memory'}</span><a class="grow" data-neuron="${x.ref}">${x.title}</a></div>`)}</div>`);
      } catch { /* suggestions are optional */ }
    }
  }
  $('#ik').onchange = (e) => { st.kind = e.target.value; draw(); }; $('#is').onchange = (e) => { st.src = e.target.value; draw(); };
  $('#ia').onchange = (e) => { for (const p of rows()) e.target.checked ? st.sel.add(p.id) : st.sel.delete(p.id); draw(); };
  draw(); if (st.cur) detail();
};
