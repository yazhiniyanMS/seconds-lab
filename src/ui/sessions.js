'use strict';
/* Sessions & agent continuity. A session is a Markdown record agents (or you) update while working; a handoff is
   generated from the recorded entries. Everything shown comes from that record — entries are labelled by who reported
   them, and "handoff readiness" is computed from what is actually recorded, never from an agent's claim of being done. */
(() => {
  const SECTIONS = [['completed', 'Completed', 'reported'], ['test', 'Tests', 'recorded'], ['failed_attempt', 'Failures', ''], ['blocker', 'Blockers', ''], ['decision', 'Decisions', ''], ['file', 'Files touched', ''], ['next', 'Next actions', ''], ['question', 'Open questions', ''], ['assumption', 'Assumptions (unverified)', ''], ['discovery', 'Discoveries', '']];
  const ENTRY_LABEL = { progress: 'Progress', completed: 'Completed', decision: 'Decision', discovery: 'Discovery', blocker: 'Blocker', failed_attempt: 'Failed attempt', question: 'Question', assumption: 'Assumption', file: 'File', command: 'Command', test: 'Test', next: 'Next action', note: 'Note' };
  const by = (s, t) => s.entries.filter((e) => e.type === t);
  /** Handoff readiness from recorded evidence only. */
  function readiness(s) {
    const checks = [
      ['Objective stated', !!s.objective?.trim()],
      ['Current state written', !!s.state?.trim()],
      ['Work recorded (progress, completed or files)', s.entries.some((e) => ['progress', 'completed', 'file', 'command'].includes(e.type))],
      ['Tests or checks recorded', by(s, 'test').length > 0],
      ['Next action recorded', by(s, 'next').length > 0],
      ['No unresolved blockers recorded', by(s, 'blocker').length === 0],
    ];
    return { checks, ready: checks.every(([, ok]) => ok) };
  }
  const who = (s, e) => (e.by && e.by !== s.agent ? e.by : s.agent);

  EXTRA_VIEWS.sessions = async (id) => {
    const [r, ps] = await Promise.all([api('/api/sessions'), api('/api/projects')]);
    const intr = new Set(r.interrupted); let cmp = new Set(), fp = '', fs = '';
    M(h`<h1>Sessions <span class="sub">AI-independent work records. Handoffs are generated from what was recorded, not from what anyone says they did.</span><button id="snew" type="button">New session</button></h1>
      <div class="split sess"><div class="slist">
        <div class="panel" style="padding:var(--s3)"><div class="row" style="flex-wrap:nowrap"><select id="rp" aria-label="Project to resume" style="flex:1">${ps.map((p) => h`<option>${p.slug}</option>`)}</select><button class="primary" id="rgo" type="button">Resume project</button></div><div id="rout"></div></div>
        <div class="row"><select id="fp" aria-label="Filter by project"><option value="">All projects</option>${ps.map((p) => h`<option>${p.slug}</option>`)}</select><select id="fs" aria-label="Filter by status"><option value="">Any status</option><option>active</option><option>ended</option><option>interrupted</option><option>abandoned</option></select><button class="sm" id="scmp" type="button" hidden>Compare</button></div>
        <div id="srows"></div></div>
      <div id="sdetail">${ui.empty('Select a session to see its checkpoint, evidence and handoff readiness.', true)}</div></div>`);
    makeSplit($('.split.sess'), { key: 'sessions', def: 380, min: 280, max: 560, gap: 32 });
    const drawRows = () => {
      const rows = r.sessions.filter((s) => (!fp || s.project === fp) && (!fs || (intr.has(s.id) ? 'interrupted' : s.status) === fs));
      $('#srows').innerHTML = String(rows.length ? h`<div class="list">${rows.map((s) => h`<div class="li srow ${s.id === id ? 'sel' : ''}"><input type="checkbox" data-c="${s.id}" aria-label="Select for comparison" ${cmp.has(s.id) ? raw('checked') : ''}><span class="tag ${intr.has(s.id) ? 'warn' : s.status === 'active' ? 'ok' : ''}">${intr.has(s.id) ? 'interrupted?' : s.status}</span><span class="grow"><a href="#/sessions/${s.id}">${s.objective}</a><span class="sec">${s.project} · ${s.agent} · ${s.entries} entries</span></span><span class="meta">${day(s.updated)}</span></div>`)}</div>` : ui.empty(r.sessions.length ? 'No sessions match.' : 'No sessions yet. Agents start them with session_start; or use New session.'));
      $('#srows').querySelectorAll('[data-c]').forEach((c) => (c.onchange = () => { c.checked ? cmp.add(c.dataset.c) : cmp.delete(c.dataset.c); if (cmp.size > 2) { const first = [...cmp][0]; cmp.delete(first); drawRows(); } $('#scmp').hidden = cmp.size !== 2; }));
      $('#scmp').hidden = cmp.size !== 2;
    };
    $('#fp').onchange = (e) => { fp = e.target.value; drawRows(); }; $('#fs').onchange = (e) => { fs = e.target.value; drawRows(); }; drawRows();
    $('#snew').onclick = act(async () => {
      const project = ps.length === 1 ? ps[0].slug : (await ui.askText('Project slug for the new session', ps[0]?.slug || '')); if (!project) return;
      const objective = await ui.askText('Objective of this session'); if (!objective) return;
      const s = await api('/api/sessions', { method: 'POST', body: { project, objective } }); go('sessions', s.id);
    });
    $('#rgo').onclick = act(async () => {
      const x = await api(`/api/project/${$('#rp').value}/resume`);
      $('#rout').innerHTML = String(h`<h3>Findings</h3><div class="list">${x.findings.map((f) => h`<div class="${f.severity === 'warn' ? 'warn' : 'dim'}">${f.message}</div>`)}${x.findings.length ? '' : raw('<div class="ok">Context is current.</div>')}</div>
        <h3>Recommended next</h3><ol>${x.recommendations.map((c) => h`<li>${c.action}<div class="faint">${c.reason} · ${c.evidence.slice(0, 3).join(', ')}</div></li>`)}</ol>
        ${x.latest_handoff ? h`<div>Latest handoff: <a data-path="${x.latest_handoff.path}">${x.latest_handoff.objective}</a> <span class="faint">${x.latest_handoff.agent} · ${(x.latest_handoff.date || '').slice(0, 16)}</span></div>` : ''}`);
    });
    $('#scmp').onclick = act(async () => { const [a, b] = await Promise.all([...cmp].map((i) => api('/api/session/' + i))); compare(a, b); });
    if (id) await detail(id, intr);
  };

  function compare(a, b) {
    const rows = Object.keys(ENTRY_LABEL).map((t) => [ENTRY_LABEL[t], by(a, t).length, by(b, t).length]).filter(([, x, y]) => x || y);
    const col = (s) => h`<div><h3><a href="#/sessions/${s.id}">${s.objective}</a></h3><div class="faint">${s.agent}${s.model ? ' · ' + s.model : ''} · ${s.project} · ${s.status}</div>
      ${SECTIONS.filter(([t]) => ['completed', 'failed_attempt', 'blocker', 'decision', 'test', 'next'].includes(t)).map(([t, l]) => by(s, t).length ? h`<h3>${l}</h3><div class="list">${by(s, t).map((e) => h`<div>${e.text}</div>`)}</div>` : '')}</div>`;
    $('#sdetail').innerHTML = String(h`<h2>Compare sessions</h2>
      <table class="fixed"><thead><tr><th>Recorded</th><th>${a.agent}</th><th>${b.agent}</th></tr></thead><tbody>${rows.map(([l, x, y]) => h`<tr><td>${l}</td><td>${x}</td><td>${y}</td></tr>`)}<tr><td>Git</td><td class="mono">${a.git_start || '—'} → ${a.git_end || '…'}</td><td class="mono">${b.git_start || '—'} → ${b.git_end || '…'}</td></tr></tbody></table>
      <div class="cols" style="margin-top:var(--s4)">${col(a)}${col(b)}</div><p class="hint">Counts are what each session recorded; they are not a measure of quality.</p>`);
  }

  async function detail(id, intr) {
    const s = await api('/api/session/' + id), rd = readiness(s), last = s.entries[s.entries.length - 1];
    const active = s.status === 'active';
    $('#sdetail').innerHTML = String(h`<h2>${s.objective}</h2>
      <div class="kv"><div>Status</div><div>${ui.status(intr.has(s.id) ? 'warn' : active ? 'ok' : '', intr.has(s.id) ? 'Active, idle: likely interrupted' : s.status)}</div>
        <div>Project</div><div><a href="#/projects/${s.project}">${s.project}</a></div>
        <div>Agent</div><div>${s.agent}${s.model ? ' · ' + s.model : ''}${s.provider ? ' · ' + s.provider : ''}</div>
        <div>Last checkpoint</div><div class="mono">${last ? last.at.slice(0, 16).replace('T', ' ') + ' · ' + ENTRY_LABEL[last.type] : s.updated.slice(0, 16).replace('T', ' ') + ' · no entries yet'}</div>
        <div>Git</div><div class="mono">${s.git_start || 'not recorded'} → ${s.git_end || (active ? 'in progress' : 'not recorded')}</div>
        ${s.handoff ? h`<div>Handoff</div><div><a data-path="${s.handoff}">${s.handoff}</a></div>` : ''}</div>
      ${s.state ? h`<h3>Current state</h3><div class="md">${raw(md(s.state))}</div>` : ''}
      ${active ? h`<h3>Handoff readiness <span class="faint">${rd.ready ? 'everything expected is recorded' : 'based on recorded evidence'}</span></h3><div class="list">${rd.checks.map(([l, ok]) => h`<div class="li"><span class="tag ${ok ? 'ok' : 'warn'}">${ok ? 'recorded' : 'missing'}</span><span class="grow">${l}</span></div>`)}</div>
        <p class="hint">An agent saying it is finished does not count; readiness only reflects entries in this record.</p>` : ''}
      ${SECTIONS.filter(([t]) => by(s, t).length).map(([t, l, note]) => h`<h3>${l} <span class="faint">${by(s, t).length}${note === 'reported' ? ' · as reported' : ''}</span></h3><div class="list">${by(s, t).map((e) => h`<div class="li"><span class="grow">${e.text}</span><span class="meta">${who(s, e)} · ${e.at.slice(11, 16)}</span></div>`)}</div>`)}
      <details class="exp"><summary><span class="grow"><span class="title">Full timeline</span> <span class="sub">${s.entries.length} entries, oldest first</span></span></summary><div class="body"><table class="fixed"><tbody>${s.entries.map((e) => h`<tr><td class="mono faint" style="width:56px">${e.at.slice(11, 16)}</td><td style="width:120px"><span class="tag">${ENTRY_LABEL[e.type]}</span></td><td>${e.text}</td></tr>`)}</tbody></table></div></details>
      ${active ? h`<h3>Save checkpoint</h3><div class="stack"><div class="row" style="flex-wrap:nowrap"><select id="ck-t" aria-label="Entry type" style="width:150px">${Object.entries(ENTRY_LABEL).map(([k, l]) => h`<option value="${k}">${l}</option>`)}</select><input id="ck-x" aria-label="Entry text" placeholder="What happened? One line." style="flex:1"></div>
        <textarea id="ck-s" rows="3" aria-label="Current state" placeholder="Current state (optional; replaces the previous state)">${s.state || ''}</textarea>
        <div class="row"><button class="primary" id="ck-save" type="button">Save checkpoint</button><button id="send" type="button">End &amp; generate handoff</button><button id="srec" type="button">Recover as interrupted</button></div></div>` : ''}`);
    if (!active) return;
    $('#ck-save').onclick = act(async () => {
      const text = $('#ck-x').value.trim(), state = $('#ck-s').value, body = {};
      if (text) body.entries = [{ type: $('#ck-t').value, text }]; if (state !== (s.state || '')) body.state = state;
      if (!body.entries && body.state === undefined) { toast('Nothing to save'); return; }
      await api(`/api/session/${id}/checkpoint`, { method: 'POST', body }); toast('Checkpoint saved'); EXTRA_VIEWS.sessions(id);
    });
    $('#ck-x').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#ck-save').click(); } });
    $('#send').onclick = act(async () => { const x = await api(`/api/session/${id}/end`, { method: 'POST', body: { summary: await ui.askText('Summary (optional)') || undefined } }); toast('Handoff: ' + x.handoff); EXTRA_VIEWS.sessions(id); });
    $('#srec').onclick = act(async () => { const x = await api(`/api/session/${id}/recover`, { method: 'POST' }); toast('Recovered: ' + x.handoff); EXTRA_VIEWS.sessions(id); });
  }
})();
