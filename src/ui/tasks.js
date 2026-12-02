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
    const secs = data.filter((p) => !proj || p.project === proj).map((p) => [p, p.tasks.filter((t) => (showDone || !t.done) && (!q || t.text.toLowerCase().includes(q))).sort((a, b) => (a.done - b.done) || (a.due || '9999').localeCompare(b.due || '9999'))]).filter(([, ts]) => ts.length);
    $('#tl').innerHTML = String(secs.length ? h`${secs.map(([p, ts]) => h`<section class="section"><h2><a href="#/projects/${p.project}">${p.name}</a> <span class="faint">${ts.filter((t) => !t.done).length} open</span></h2><div class="list">${ts.map((t) => h`<div class="li"><label class="grow" style="display:flex;gap:var(--s2);align-items:baseline;color:var(--fg);font-size:var(--fs-body)"><input type="checkbox" data-p="${p.project}" data-t="${t.text}" ${t.done ? raw('checked') : ''}><span style="${t.done ? 'text-decoration:line-through;color:var(--faint)' : ''}">${t.title}</span>${t.priority && t.priority !== 'normal' ? h` <span class="tag ${t.priority === 'high' ? 'warn' : ''}">${t.priority}</span>` : ''}${t.due ? h` <span class="tag ${!t.done && t.due < new Date().toISOString().slice(0, 10) ? 'err' : ''}">due ${t.due}</span>` : ''}${t.after ? h` <span class="faint">after: ${t.after}</span>` : ''}</label><span class="row" style="flex:none"><button class="sm ghost" data-e="${p.project}" data-t="${t.text}" type="button">Edit</button><button class="sm ghost danger" data-x="${p.project}" data-t="${t.text}" type="button">Delete</button></span></div>`)}</div></section>`)}` : (open || showDone ? ui.empty('No tasks match.', true) : ui.emptyState({ title: 'Nothing to do yet', body: 'Tasks belong to projects. Add a task with an optional due date and priority, and it appears here and on your Home page.', primary: { label: 'Add your first task', run: 'task' }, secondary: { label: 'Learn how tasks work', help: 'tasks' } })));
    $('#tl').querySelectorAll('[data-e]').forEach((b) => (b.onclick = async () => { const t = data.find((p) => p.project === b.dataset.e).tasks.find((x) => x.text === b.dataset.t); if (!t) return;
      const r = await ui.form({ title: 'Edit task', fields: [{ name: 'text', label: 'Task', type: 'text', required: true, value: t.title }, { name: 'due', label: 'Due date', type: 'date', value: t.due || '' }, { name: 'priority', label: 'Priority', type: 'select', options: [['normal', 'Normal'], ['high', 'High'], ['low', 'Low']], value: t.priority || 'normal' }, { name: 'after', label: 'Depends on', type: 'text', value: t.after || '' }],
        submit: (v) => api(`/api/project/${b.dataset.e}/task`, { method: 'POST', body: { match: t.text, text: v.text, due: v.due || null, priority: v.priority, after: v.after || null } }) }); if (r) { toast('Task updated'); EXTRA_VIEWS.tasks(); } }));
    $('#tl').querySelectorAll('[data-x]').forEach((b) => (b.onclick = async () => { const t = data.find((p) => p.project === b.dataset.x).tasks.find((x) => x.text === b.dataset.t); if (!t || !await ui.confirm('Delete this task?', t.title, { ok: 'Delete', danger: true })) return;
      await api(`/api/project/${b.dataset.x}/task`, { method: 'POST', body: { match: t.text, remove: true } }).catch((e) => toast(e.message, true)); toast('Task deleted'); EXTRA_VIEWS.tasks(); }));
    $('#tl').querySelectorAll('input[data-t]').forEach((c) => (c.onchange = act(async () => {
      await api(`/api/project/${c.dataset.p}/task`, { method: 'POST', body: { match: c.dataset.t, done: c.checked } });
      const t = data.find((p) => p.project === c.dataset.p).tasks.find((x) => x.text === c.dataset.t); if (t) t.done = c.checked; setTimeout(draw, 250);
    })));
  };
  $('#tp').onchange = (e) => { proj = e.target.value; draw(); }; $('#tq').oninput = (e) => { q = e.target.value.toLowerCase(); draw(); }; $('#td').onchange = (e) => { showDone = e.target.checked; draw(); };
  $('#tadd').onclick = () => taskDialog({ project: proj });
  draw();
};
