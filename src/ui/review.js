'use strict';
/* Daily Review: a calm, evidence-based pass over what is actually stored — recent captures, open tasks, active projects,
   recent decisions, interrupted sessions, stalled goals and memories that need a look. Nothing is invented.
   "Reviewed" hides an item for today; "Dismiss" hides it until you choose "Show dismissed". State is device-local (ui-state). */
EXTRA_VIEWS.review = async () => {
  const [td, inbox, decs, proposed, ps] = await Promise.all([api('/api/today').catch(() => null), api('/api/inbox').catch(() => []), api('/api/neurons?type=decision&limit=6').catch(() => []), api('/api/neurons?status=proposed&limit=10').catch(() => []), api('/api/projects').catch(() => []), prefs.load()]);
  const today = new Date().toISOString().slice(0, 10);
  const state = prefs.get('review', { reviewed: {}, dismissed: {} });
  let showDismissed = false;
  const hidden = (key) => (state.reviewed[key] === today) || (!showDismissed && state.dismissed[key]);
  const sections = () => [
    ['Recent captures', 'Waiting in the Memory Inbox', inbox.slice(0, 8).map((p) => ({ key: 'inbox:' + p.id, tag: p.kind, text: p.title, sec: p.reason || '', href: '#/inbox' }))],
    ['Open tasks', 'From handoffs, blockers and task lists', (td?.next_actions || []).slice(0, 8).map((n) => ({ key: `task:${n.project}:${n.action}`, tag: n.project, text: n.action, sec: n.reason, href: '#/projects/' + n.project }))],
    ['Active projects', '', ps.filter((p) => p.status === 'active').map((p) => ({ key: 'project:' + p.slug, tag: p.status, text: p.name, sec: p.description || '', href: '#/projects/' + p.slug }))],
    ['Recent decisions', 'Still current?', decs.map((n) => ({ key: 'decision:' + n.id + ':' + String(n.updated).slice(0, 10), tag: n.status, text: n.title, sec: day(n.updated), href: '#/neuron/' + n.id }))],
    ['Sessions to look at', 'Started but never handed off', (td?.interrupted_sessions || []).map((s) => ({ key: 'session:' + s.id, tag: s.project || 'session', text: s.objective, sec: 'Last active ' + day(s.updated), href: '#/sessions/' + s.id }))],
    ['Knowledge needing review', 'Proposed or flagged', [...proposed.map((n) => ({ key: 'proposed:' + n.id, tag: n.type, text: n.title, sec: 'Proposed, not yet confirmed', href: '#/neuron/' + n.id })),
      ...(td?.goals?.stalled || []).map((g) => ({ key: 'goal:' + g.id, tag: 'stalled', text: g.title, sec: g.last_activity ? 'No related activity since ' + day(g.last_activity) : 'No related activity yet', href: '#/neuron/' + g.id })),
      ...(td?.insights || []).slice(0, 5).map((i) => ({ key: 'insight:' + i.message, tag: i.severity === 'warn' ? 'review' : 'note', text: i.message, sec: i.suggestion || '', href: '#/memhealth' }))]],
  ];
  const draw = () => {
    const secs = sections().map(([t, d, items]) => [t, d, items.filter((i) => !hidden(i.key))]), n = secs.reduce((a, s) => a + s[2].length, 0);
    const reviewedToday = Object.values(state.reviewed).filter((d) => d === today).length, dismissed = Object.keys(state.dismissed).length;
    $('#rv').innerHTML = String(h`${secs.filter(([, , it]) => it.length).map(([t, d, it]) => h`<section class="section"><h2>${t} <span class="faint">${d}</span></h2>${it.map((i) => h`<div class="li rv" data-k="${i.key}"><span class="tag">${i.tag}</span><span class="grow"><a href="${i.href}">${i.text}</a>${i.sec ? h`<span class="sec">${i.sec}</span>` : ''}</span><span class="row" style="flex:none"><button class="sm ghost" data-a="reviewed" type="button">Reviewed</button><button class="sm ghost" data-a="dismiss" type="button">Dismiss</button></span></div>`)}</section>`)}
      ${n ? '' : h`<div class="empty box">${reviewedToday || dismissed ? 'Nothing left to review right now.' : 'Nothing to review yet. Captures, tasks, decisions and sessions will appear here as you work.'}</div>`}
      <p class="hint">${reviewedToday} reviewed today · <a id="rvd">${showDismissed ? 'Hide' : 'Show'} dismissed (${dismissed})</a>${reviewedToday ? h` · <a id="rvr">Undo today’s reviews</a>` : ''}</p>`);
    $('#rv').querySelectorAll('.rv button').forEach((b) => (b.onclick = () => {
      const key = b.closest('.rv').dataset.k;
      if (b.dataset.a === 'reviewed') state.reviewed[key] = today; else state.dismissed[key] = today;
      prefs.set({ review: state }); draw();
    }));
    $('#rvd')?.addEventListener('click', () => { showDismissed = !showDismissed; if (!showDismissed) { /* hide again */ } draw(); });
    $('#rvr')?.addEventListener('click', () => { for (const k of Object.keys(state.reviewed)) if (state.reviewed[k] === today) delete state.reviewed[k]; prefs.set({ review: state }); draw(); });
  };
  M(h`<h1>Daily review <span class="sub">${today} · what your vault says needs a look. Mark things reviewed or dismiss them; nothing here is a deadline.</span></h1><div id="rv"></div>`);
  draw();
};
