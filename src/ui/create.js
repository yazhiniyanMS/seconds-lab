'use strict';
/* Global Create: one menu (toolbar “New”) for everything that can be created, each backed by a real endpoint.
   Context from the current screen pre-fills defaults (inside a project, tasks/sessions/memories get that project). */
(() => {
  const ctxProject = () => { const m = /^#\/projects\/([a-z0-9-]+)/.exec(location.hash); return m ? m[1] : ''; };
  const projOpts = async (none) => { const ps = await api('/api/projects').catch(() => []); return [...(none ? [['', none]] : []), ...ps.map((p) => [p.slug, p.name])]; };
  const refresh = () => { const v = location.hash.split('/')[1]; if (['tasks', 'projects', 'sessions', 'vault', 'overview', 'inbox', 'review'].includes(v) || !v) route(); };
  const slug = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'untitled';

  window.taskDialog = async (preset = {}) => {
    const po = await projOpts(); if (!po.length) { toast('Create a project first: tasks live inside projects.', true); return projectDialog(); }
    const goals = await api('/api/records?kind=goal').catch(() => []);
    const r = await ui.form({ title: 'New task', ok: 'Add task', fields: [
      { name: 'text', label: 'Task', type: 'text', required: true, value: preset.text || '' }, { name: 'project', label: 'Project', type: 'select', options: po, value: preset.project || ctxProject() || po[0][0], required: true },
      { name: 'due', label: 'Due date', type: 'date' }, { name: 'priority', label: 'Priority', type: 'select', options: [['normal', 'Normal'], ['high', 'High'], ['low', 'Low']] },
      { name: 'after', label: 'Depends on (text of another task)', type: 'text', hint: 'Optional. Shown as “after: …”; it does not block completion.' },
      { name: 'goal', label: 'Goal', type: 'select', options: [['', 'None'], ...goals.map((g) => [g.id, g.title])] }],
      submit: (v) => api(`/api/project/${v.project}/task`, { method: 'POST', body: { add: v.text, ...(v.due ? { due: v.due } : {}), priority: v.priority, ...(v.after ? { after: v.after } : {}), ...(v.goal ? { goal: v.goal } : {}) } }) });
    if (r) { toast('Task added'); refresh(); } return r;
  };
  window.projectDialog = async () => {
    const r = await ui.form({ title: 'New project', ok: 'Create project', fields: [{ name: 'name', label: 'Name', type: 'text', required: true }, { name: 'slug', label: 'Identifier', type: 'text', hint: 'Lowercase letters, digits and dashes. Leave blank to derive from the name.' }, { name: 'description', label: 'Description', type: 'textarea', rows: 3 }, { name: 'repo_path', label: 'Repository folder (optional, read-only analysis)', type: 'text' }],
      submit: (v) => api('/api/projects', { method: 'POST', body: { slug: v.slug || slug(v.name), name: v.name, ...(v.description ? { description: v.description } : {}), ...(v.repo_path ? { repo_path: v.repo_path } : {}) } }) });
    if (r) { toast('Project created'); go('projects', r.slug || r.meta?.slug); } return r;
  };
  window.docDialog = async () => {
    const r = await ui.form({ title: 'New document', ok: 'Create document', wide: true, fields: [{ name: 'title', label: 'Title', type: 'text', required: true }, { name: 'folder', label: 'Folder', type: 'select', options: [['knowledge', 'knowledge/'], ['inbox/raw', 'inbox/raw/ (to be processed)'], ...(ctxProject() ? [[`projects/${ctxProject()}`, `projects/${ctxProject()}/`]] : [])], value: ctxProject() ? `projects/${ctxProject()}` : 'knowledge' }, { name: 'text', label: 'Content (Markdown)', type: 'textarea', rows: 8 }],
      submit: async (v) => { const path = `${v.folder}/${slug(v.title)}.md`; await api('/api/file', { method: 'PUT', body: { path, text: `# ${v.title}\n\n${v.text || ''}\n`, create: true } }); return { path }; } });
    if (r?.path) { toast('Document created'); go('vault', r.path); } return r;
  };
  window.sessionDialog = async (preset = {}) => {
    const po = await projOpts(); if (!po.length) { toast('Create a project first: sessions belong to a project.', true); return projectDialog(); }
    const r = await ui.form({ title: 'New session', ok: 'Start session', fields: [{ name: 'project', label: 'Project', type: 'select', options: po, value: preset.project || ctxProject() || po[0][0], required: true }, { name: 'objective', label: 'Objective', type: 'textarea', rows: 3, required: true }],
      submit: (v) => api('/api/sessions', { method: 'POST', body: { project: v.project, objective: v.objective } }) });
    if (r?.id) { toast('Session started'); go('sessions', r.id); } return r;
  };
  window.EMPTY_ACTIONS = { memory: () => go('new'), task: () => taskDialog(), project: () => projectDialog(), goal: () => createRecord('goal'), person: () => createRecord('person'), health: () => createRecord('health'), learning: () => createRecord('learning'), research: () => createRecord('research'), document: () => docDialog(), session: () => sessionDialog(), capture: () => openCapture(),
    provider: () => { go('ai', 'providers'); setTimeout(() => document.querySelector('.prov [data-add]')?.click(), 700); } };
  window.showCreateMenu = (btn) => {
    const rc = btn.getBoundingClientRect(), p = ctxProject();
    ui.menu(rc.left, rc.bottom + 4, [
      ['New memory', () => { if (p) NEW_PRESET = { project: p }; go('new'); }], ['New task…', () => taskDialog({ project: p })], ['New goal…', () => createRecord('goal')], ['New project…', () => projectDialog()],
      ['New person…', () => createRecord('person')], ['New health record…', () => createRecord('health')], ['New learning item…', () => createRecord('learning')], ['New research note…', () => createRecord('research')],
      ['New document…', () => docDialog()], ['New session…', () => sessionDialog({ project: p })], ['Quick capture', () => openCapture()]]);
  };
})();
