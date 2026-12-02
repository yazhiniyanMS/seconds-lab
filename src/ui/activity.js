'use strict';
/* Activity: the audit log as a day-grouped feed. Only recorded events appear. Filter by category, agent and text.
   "Dismiss" hides an event from this view on this device (the audit log itself is never modified). */
EXTRA_VIEWS.activity = async () => {
  const [rows, ui_] = await Promise.all([api('/api/audit?limit=500'), prefs.load()]);
  const dismissed = new Set(prefs.get('activityDismissed', []));
  const key = (e) => `${e.at}|${e.actor}|${e.action}|${e.target ?? ''}`;
  const cat = (e) => (e.outcome === 'denied' || e.outcome === 'error' ? 'problems' : e.outcome === 'proposed' || /capture|propose|inbox/.test(e.action) ? 'proposals' : e.actor === 'user' ? 'you' : 'agents');
  const CATS = [['', 'All'], ['you', 'Your changes'], ['agents', 'Agents'], ['proposals', 'Captures & proposals'], ['problems', 'Problems']];
  const st = { c: '', a: '', q: '', showDismissed: false };
  const actors = [...new Set(rows.map((r) => r.actor))].sort();
  M(h`<h1>Connection activity <span class="sub">Every tool call and change recorded in the audit log, newest first. Nothing here is inferred.</span></h1>
    <div class="row" style="margin-bottom:var(--s4)"><div class="seg" role="radiogroup" aria-label="Category">${CATS.map(([k, l]) => h`<button type="button" role="radio" data-c="${k}" class="${k === '' ? 'on' : ''}">${l}</button>`)}</div>
      <select id="fa" aria-label="Filter by agent"><option value="">All actors</option>${actors.map((a) => h`<option>${a}</option>`)}</select><input id="fq" type="search" aria-label="Filter events" placeholder="Filter…" style="width:180px"></div><div id="al"></div>`);
  const dayLabel = (d) => { const t = new Date().toISOString().slice(0, 10), y = new Date(Date.now() - 864e5).toISOString().slice(0, 10); return d === t ? 'Today' : d === y ? 'Yesterday' : d; };
  const link = (e) => { const t = String(e.target ?? ''); return /^n_/.test(t) ? `#/neuron/${t}` : /^s_/.test(t) ? `#/sessions/${t}` : /^p_/.test(t) ? '#/inbox' : /\.md$/.test(t) ? `#/vault/${encodeURIComponent(t)}` : ''; };
  const draw = () => {
    const q = st.q.toLowerCase();
    const list = rows.filter((e) => (!st.c || cat(e) === st.c) && (!st.a || e.actor === st.a) && (!q || `${e.actor} ${e.action} ${e.target ?? ''} ${e.detail ?? ''}`.toLowerCase().includes(q)) && (st.showDismissed || !dismissed.has(key(e)))).slice().reverse().slice(0, 300);
    const days = new Map(); for (const e of list) { const d = e.at.slice(0, 10); if (!days.has(d)) days.set(d, []); days.get(d).push(e); }
    $('#al').innerHTML = String(list.length ? h`${[...days].map(([d, es]) => h`<h2>${dayLabel(d)} <span class="faint">${es.length}</span></h2><div class="list">${es.map((e) => h`<div class="li"><span class="mono faint" style="width:44px;flex:none">${e.at.slice(11, 16)}</span>${ui.status(e.outcome === 'ok' ? 'ok' : e.outcome === 'proposed' ? 'info' : 'err', '')}<span class="grow"><b>${e.actor}</b> · <span class="mono-wrap">${e.action.replace(/^mcp\./, '')}</span>${e.target ? h`<span class="sec mono-wrap">${link(e) ? h`<a href="${link(e)}">${e.target}</a>` : e.target}</span>` : ''}${e.detail ? h`<span class="sec">${e.detail}</span>` : ''}</span><button class="sm ghost" data-d="${key(e)}" type="button" title="Hide from this view">Dismiss</button></div>`)}</div>`)}` : ui.empty(rows.length ? 'No events match these filters.' : 'No activity recorded yet. It appears when agents call tools or you change things.', true));
    $('#al').querySelectorAll('[data-d]').forEach((b) => (b.onclick = () => { dismissed.add(b.dataset.d); prefs.set({ activityDismissed: [...dismissed].slice(-500) }); draw(); }));
  };
  document.querySelectorAll('[data-c]').forEach((b) => (b.onclick = () => { st.c = b.dataset.c; document.querySelectorAll('[data-c]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', String(x === b)); }); draw(); }));
  $('#fa').onchange = (e) => { st.a = e.target.value; draw(); }; $('#fq').oninput = (e) => { st.q = e.target.value; draw(); };
  draw();
};
