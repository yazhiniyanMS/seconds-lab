'use strict';
/* Tasks: every open task across projects, read from each project's TASKS.md. Checking a task writes back to that file
   (same endpoint as the project page). Quick add goes to the chosen project. */
EXTRA_VIEWS.tasks = async () => {
  const data = await api('/api/tasks');
  let proj = '', showDone = false, q = '';
  const open = data.reduce((a, p) => a + p.tasks.filter((t) => !t.done).length, 0);
  M(h`<h1>Tasks <span class="sub">${open} open across ${data.filter((p) => p.tasks.some((t) => !t.done)).length} project(s). Tasks live in each project’s TASKS.md.</span><button class="primary" id="tadd" type="button">Add task <span class="kbd">${comboLabel('mod+shift+t')}</span></button></h1>
    <div class="row" style="margin-bottom:var(--s4)"><select id="tp" aria-label="Project"><option value="">All projects</option>${data.map((p) => h`<option value="${p.project}">${p.name}</option>`)}</select><input id="tq" type="search" aria-label="Filter tasks" placeholder="Filter…" style="width:200px"><label><input type="checkbox" id="td"> Show completed</label></div><div id="tl"></div>`);
  const draw = () => {
    const secs = data.filter((p) => !proj || p.project === proj).map((p) => [p, p.tasks.filter((t) => (showDone || !t.done) && (!q || t.text.toLowerCase().includes(q)))]).filter(([, ts]) => ts.length);
    $('#tl').innerHTML = String(secs.length ? h`${secs.map(([p, ts]) => h`<section class="section"><h2><a href="#/projects/${p.project}">${p.name}</a> <span class="faint">${ts.filter((t) => !t.done).length} open</span></h2><div class="list">${ts.map((t) => h`<div class="li"><label class="grow" style="display:flex;gap:var(--s2);align-items:baseline;color:var(--fg);font-size:var(--fs-body)"><input type="checkbox" data-p="${p.project}" data-t="${t.text}" ${t.done ? raw('checked') : ''}><span style="${t.done ? 'text-decoration:line-through;color:var(--faint)' : ''}">${t.text}</span></label></div>`)}</div></section>`)}` : ui.empty(open || showDone ? 'No tasks match.' : 'No open tasks. Add one with Add task, or write them in a project’s TASKS.md.', true));
    $('#tl').querySelectorAll('input[data-t]').forEach((c) => (c.onchange = act(async () => {
      await api(`/api/project/${c.dataset.p}/task`, { method: 'POST', body: { match: c.dataset.t, done: c.checked } });
      const t = data.find((p) => p.project === c.dataset.p).tasks.find((x) => x.text === c.dataset.t); if (t) t.done = c.checked; setTimeout(draw, 250);
    })));
  };
  $('#tp').onchange = (e) => { proj = e.target.value; draw(); }; $('#tq').oninput = (e) => { q = e.target.value.toLowerCase(); draw(); }; $('#td').onchange = (e) => { showDone = e.target.checked; draw(); };
  $('#tadd').onclick = () => openCapture('task', { project: proj });
  draw();
};
