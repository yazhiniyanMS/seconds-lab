'use strict';
/* Interactive tutorial engine. Tutorials run on the real interface:
     step = { route?, target?: selector|fn, title, body: string|fn, fallback?, optional?, actions?, wait?, onEnter? }
     wait = { click: selector } | { event: 'change', on: selector } | { until: () => bool|Promise<bool> }   // real user action / real state
   A waiting step advances only when the action really happened (never on a timer). A missing target never breaks a tour:
   the card explains and offers "Show me where" / Next. Progress is stored in device-local ui-state (never in the vault),
   per tutorial with a version, so an old walkthrough restarts cleanly after the interface changes. */
const TOUR_VERSION = 1;
const Tour = (() => {
  let T = null, card = null, hole = null, poll = 0, listeners = [], seq = 0;
  const sel = (s) => (typeof s === 'function' ? s() : s ? document.querySelector(s) : null);
  const visible = (e) => e && e.getClientRects().length > 0;
  const state = () => prefs.get('tour', {});
  const save = (id, patch) => { const s = state(); s[id] = { ...(s[id] || {}), v: TOUR_VERSION, ...patch, at: new Date().toISOString() }; prefs.set({ tour: s }); };
  const status = (id) => { const s = state()[id]; return !s || s.v !== TOUR_VERSION ? { status: 'new', step: 0 } : { status: s.status || 'new', step: s.step || 0 }; };
  const clearListeners = () => { for (const [t, ev, fn, o] of listeners) t.removeEventListener(ev, fn, o); listeners = []; clearInterval(poll); poll = 0; };

  function ensureDom() {
    if (card) return;
    hole = document.createElement('div'); hole.className = 'tour-hole'; hole.setAttribute('aria-hidden', 'true');
    card = document.createElement('div'); card.className = 'tour-card'; card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'Tutorial'); card.setAttribute('aria-live', 'polite'); card.tabIndex = -1;
    document.body.append(hole, card);
  }
  /** Modal dialogs make everything outside them inert: while one is open the tutorial card lives inside it. */
  function host() { const d = document.querySelector('dialog[open]'); for (const el of [hole, card]) if (el.parentElement !== (d || document.body)) (d || document.body).append(el); return d; }
  function place(target) {
    const d = host(); hole.style.display = 'block'; card.classList.toggle('centered', !target); hole.classList.toggle('nodim', !!d); hole.classList.toggle('center', !target);
    if (!target) { Object.assign(hole.style, { left: '50%', top: '50%', width: '0px', height: '0px' }); card.style.cssText = ''; return; }
    const r = target.getBoundingClientRect(), pad = 6;
    Object.assign(hole.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
    const cw = Math.min(360, innerWidth - 24), ch = card.offsetHeight || 180; let top, left;
    if (r.bottom + ch + 20 < innerHeight) top = r.bottom + 14; else if (r.top - ch - 20 > 0) top = r.top - ch - 14; else top = Math.max(12, Math.min(innerHeight - ch - 12, r.top));
    left = Math.max(12, Math.min(innerWidth - cw - 12, r.left)); if (r.right + cw + 20 < innerWidth && (top === Math.max(12, Math.min(innerHeight - ch - 12, r.top)))) left = r.right + 14;
    card.style.cssText = `top:${top}px;left:${left}px;width:${cw}px`;
  }
  const waitFor = async (fn, ms = 3000) => { const t0 = Date.now(); for (;;) { const r = fn(); if (r) return r; if (Date.now() - t0 > ms) return null; await new Promise((z) => setTimeout(z, 100)); } };

  async function show(i) {
    const my = ++seq; clearListeners(); T.i = i; const step = T.def.steps[i]; if (!step) return finish();
    save(T.def.id, { status: 'inprogress', step: i });
    ensureDom(); card.dataset.state = 'loading';
    if (step.route && !location.hash.startsWith(step.route)) { location.hash = step.route; await new Promise((z) => setTimeout(z, 80)); }
    if (step.onEnter) { try { T.ctx = (await step.onEnter(T.ctx)) ?? T.ctx; } catch { /* hook is best-effort */ } }
    const target = step.target ? await waitFor(() => { const e = sel(step.target); return visible(e) ? e : null; }) : null;
    if (my !== seq) return;
    const missing = !!step.target && !target;
    if (target) target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const body = typeof step.body === 'function' ? await step.body(T.ctx) : step.body;
    const waiting = !!step.wait && !missing, n = T.def.steps.length;
    card.dataset.state = 'ready';
    card.innerHTML = String(h`<div class="tour-top"><span class="tour-prog" aria-label="Step ${i + 1} of ${n}">${i + 1} / ${n}</span><span class="tour-title">${T.def.title}</span><button class="tb-btn tour-x" type="button" id="tx" aria-label="Exit tutorial" title="Exit (Esc)">×</button></div>
      <div class="tour-bar" role="progressbar" aria-valuenow="${i + 1}" aria-valuemin="1" aria-valuemax="${n}"><i style="width:${((i + 1) / n) * 100}%"></i></div>
      <h3 id="tt">${step.title}</h3><div class="tour-body">${raw(typeof body === 'string' && /<[a-z]/.test(body) ? body : esc(body || '').replace(/\n/g, '<br>'))}</div>
      ${missing ? h`<div class="tour-note">${step.fallback || 'This control is not on screen right now.'}</div>` : ''}
      ${waiting ? h`<div class="tour-wait" id="tw" role="status">Waiting for you: ${step.wait.hint || 'do this to continue'}…</div>` : ''}
      ${(step.actions || []).length ? h`<div class="tour-actions">${step.actions.map((a, k) => h`<button class="sm ${a.primary ? 'primary' : ''}" type="button" data-act="${k}">${a.label}</button>`)}</div>` : ''}
      <div class="tour-nav"><button class="ghost sm" type="button" id="tskip" title="Skip the rest">Skip tour</button><span class="tb-sp"></span>${missing && step.route ? h`<button class="sm" type="button" id="tgo">Show me where</button>` : ''}${i > 0 ? h`<button class="sm" type="button" id="tprev">Back</button>` : ''}<button class="sm primary" type="button" id="tnext" ${waiting && !step.optional ? 'disabled' : ''}>${i === n - 1 ? 'Finish' : waiting && !step.optional ? 'Skip step' : 'Next'}</button></div>`);
    const nx = card.querySelector('#tnext');
    if (waiting && !step.optional) { nx.disabled = false; nx.textContent = 'Skip step'; nx.classList.remove('primary'); }
    card.querySelector('#tx').onclick = () => stop(); card.querySelector('#tskip').onclick = () => { save(T.def.id, { status: 'skipped', step: i }); stop(true); };
    nx.onclick = () => advance(1); card.querySelector('#tprev')?.addEventListener('click', () => advance(-1));
    card.querySelector('#tgo')?.addEventListener('click', () => { location.hash = step.route; show(i); });
    card.querySelectorAll('[data-act]').forEach((b) => (b.onclick = () => { const a = step.actions[+b.dataset.act]; if (a.tour) { stop(); Tour.start(a.tour); } else if (a.hash) { stop(); location.hash = a.hash; } else a.run?.(); }));
    place(target); card.focus({ preventScroll: true });
    // keep the spotlight on the target when the window or content moves; notice if the target disappears
    poll = setInterval(() => { if (!visible(target)) { if (target && step.target) { const e = sel(step.target); if (visible(e)) place(e); } } else place(target); }, 400);
    const re = () => place(target); window.addEventListener('resize', re); listeners.push([window, 'resize', re]);
    if (waiting) arm(step, my);
  }
  function arm(step, my) {
    const done = () => { if (my !== seq) return; const w = card.querySelector('#tw'); if (w) { w.textContent = '✓ Done'; w.classList.add('ok'); } clearListeners(); setTimeout(() => { if (my === seq) advance(1); }, 600); };
    const w = step.wait;
    if (w.click) { const fn = (e) => { if (e.target.closest?.(w.click)) setTimeout(done, 50); }; document.addEventListener('click', fn, true); listeners.push([document, 'click', fn, true]); }
    if (w.event) { const fn = (e) => { if (e.target.closest?.(w.on)) done(); }; document.addEventListener(w.event, fn, true); listeners.push([document, w.event, fn, true]); }
    if (w.until) { const check = async () => { try { if (await w.until(T.ctx)) done(); } catch { /* keep waiting */ } }; check(); const id = setInterval(check, 500); listeners.push([{ removeEventListener: () => clearInterval(id) }, '', null]); }
  }
  function advance(d) { const i = T.i + d; if (i < 0) return; if (i >= T.def.steps.length) return finish(); show(i); }
  function finish() { save(T.def.id, { status: 'done', step: T.def.steps.length }); const t = T.def.title; stop(true); toast(`Tutorial complete: ${t}`); document.dispatchEvent(new CustomEvent('tour-changed')); }
  function stop(silent) { seq++; clearListeners(); card?.remove(); hole?.remove(); card = hole = null; const was = T; T = null; if (!silent && was) document.dispatchEvent(new CustomEvent('tour-changed')); }
  document.addEventListener('keydown', (e) => {
    if (!T || !card) return;
    if (e.key === 'Escape' && !document.querySelector('dialog[open]')) { e.preventDefault(); stop(); }
    else if (e.key === 'ArrowRight' && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) { const n = card.querySelector('#tnext'); if (n && !n.disabled && n.textContent !== 'Skip step') n.click(); }
    else if (e.key === 'ArrowLeft' && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) card.querySelector('#tprev')?.click();
  });
  return {
    TOURS: {},
    register(def) { this.TOURS[def.id] = def; },
    status, active: () => T?.def.id ?? null,
    async start(id, { restart = true } = {}) {
      const def = this.TOURS[id]; if (!def) { toast('That tutorial is not available', true); return; }
      stop(true); T = { def, i: 0, ctx: {} };
      const s = status(id); await show(restart ? 0 : Math.min(s.step, def.steps.length - 1));
    },
    resume(id) { return this.start(id, { restart: false }); }, stop: () => stop(),
    reset() { prefs.set({ tour: {}, onboarding: { ...(prefs.get('onboarding', {})), seen: false } }); document.dispatchEvent(new CustomEvent('tour-changed')); },
    list() { return Object.values(this.TOURS).map((d) => ({ id: d.id, title: d.title, summary: d.summary, steps: d.steps.length, ...status(d.id) })); },
  };
})();

/* ---------------- Tutorials (every step points at a real control and waits for a real action) ---------------- */
(() => {
  const nav = (k) => `nav#nav a[href="#/${k}"]`;
  const hashIs = (p) => () => location.hash.startsWith(p);
  const count = async (k) => (await api('/api/onboarding'))[k];
  const base = (k) => async (ctx) => ({ ...ctx, [k]: await count(k) });
  const aiReady = async () => (await api('/api/ai/providers')).providers.some((p) => p.enabled);

  Tour.register({ id: 'welcome', title: 'Welcome to BrainOS', summary: 'A two-minute tour of the main parts of the app.', steps: [
    { title: 'Welcome to BrainOS', body: 'BrainOS keeps what you know, decide and plan in one private place on your computer.\nThis short tour points at the real buttons. Use Next, or press → ; Esc exits at any time. You can replay it from Help & Tutorials.' },
    { route: '#/overview', target: '#main .page-head', title: 'Your home', body: 'Home shows what needs attention: your next actions, recent memories, projects, goals and recent activity. A getting-started checklist below helps you set things up at your own pace.' },
    { target: '#tbsearch', title: 'Search everything', body: 'Press ⌘K from anywhere to search your memories, projects, people and tasks, or to run a command.' },
    { target: '#tbnew', title: 'Create anything', body: 'The New button creates a memory, task, goal, project, person, health record, research note, document or session. Every list also has its own create button.' },
    { target: nav('vault'), title: 'Your memories', body: 'A memory is one thing worth keeping: a fact, decision, idea or lesson. Memories are saved as plain Markdown files you own. You can link them, tag them and find them again instantly.', actions: [{ label: 'Try it: create a memory', tour: 'memory', primary: true }] },
    { target: nav('projects'), title: 'Your projects', body: 'Projects group tasks, decisions, documents and memories around something you are building or doing.', actions: [{ label: 'Try it: create a project', tour: 'projects' }] },
    { target: nav('assistant'), title: 'AI assistant', body: async () => ((await aiReady()) ? 'The assistant answers questions from your own memories and shows its sources. A provider is connected, so you can ask now.' : 'The assistant answers questions from your own memories and shows its sources. It needs an AI provider first, and none is connected yet.'),
      actions: [{ label: 'Connect an AI provider', tour: 'ai-connect' }] },
    { target: '#nav [data-grp="Personal"]', fallback: 'The Personal group holds Health, Learning and Daily Review.', title: 'Personal space (optional)', body: 'Goals, People, Health, Learning and Daily Review are optional. Use only what helps you; none of them is required.', actions: [{ label: 'Tour: goals and personal info', tour: 'personal' }] },
    { target: nav('sync'), title: 'Devices and sync', body: 'BrainOS works fully on one computer, even offline. Sync between devices is optional, end-to-end encrypted and still an early feature.', actions: [{ label: 'Learn how sync works', tour: 'sync' }] },
    { title: 'Your BrainOS workspace is ready', body: 'Where would you like to start?', actions: [
      { label: 'Create your first memory', tour: 'memory', primary: true }, { label: 'Create your first project', tour: 'projects' }, { label: 'Configure AI', tour: 'ai-connect' }, { label: 'Open Help', hash: '#/help' }] },
  ] });

  Tour.register({ id: 'memory', title: 'Your first memory', summary: 'Create, organise and find a real memory.', steps: [
    { target: nav('vault'), title: 'Open Memories', body: 'Memories is where everything you save is listed. Click it.', wait: { until: hashIs('#/vault'), hint: 'open Memories' } },
    { route: '#/vault', target: '#toolbar a[href="#/new"], #main a[href="#/new"]', title: 'Choose New memory', body: 'This starts a new memory. (This tutorial saves a real memory in your vault; you can archive it afterwards.)', wait: { until: hashIs('#/new'), hint: 'press New memory' } },
    { route: '#/new', target: '#nti', title: 'Give it a title', body: 'A short, specific title, for example “My first memory”.', wait: { until: () => ($('#nti')?.value || '').trim().length > 0, hint: 'type a title' } },
    { target: '#nco', title: 'Write the content', body: 'Write the memory itself, in your own words. Markdown works. Type [[ to link another memory.', wait: { until: () => ($('#nco')?.value || '').trim().length > 0, hint: 'write something' } },
    { target: '#nt', title: 'Choose a type', body: 'The type groups memories: fact, decision, idea, lesson… Pick the closest one or keep the default.', optional: true, wait: { event: 'change', on: '#nt', hint: 'choose a type (optional)' } },
    { target: '#ntg', title: 'Add tags', body: 'Tags make a memory easy to find. Type a word and press Enter.', optional: true, wait: { until: () => !!document.querySelector('#chips .chip'), hint: 'add a tag (optional)' } },
    { target: '#esave', title: 'Save it', body: 'Save writes the memory to your vault as a Markdown file.', wait: { until: hashIs('#/neuron/'), hint: 'press Save memory' } },
    { route: '#/vault', target: '#kq', title: 'Find it again', body: 'Type a few letters of your title here to filter the list.', wait: { until: () => ($('#kq')?.value || '').length > 0, hint: 'type in the filter' } },
    { target: '#kl .krow', fallback: 'Your memory appears in this list.', title: 'There it is', body: 'Click a memory to preview it. You can also search from anywhere with ⌘K, pin it, link it to others, and see its history.' },
  ] });

  Tour.register({ id: 'ai-connect', title: 'Connect AI', summary: 'AI providers, coding agents, and adding a provider.', steps: [
    { route: '#/ai', target: '#main .tabs', title: 'Two different things', body: 'Connect AI (providers) lets BrainOS use AI models for the assistant. Coding Agents are other tools (Claude Code, Codex, Cursor…) that connect to BrainOS to read your memories. They are separate.' },
    { target: '#main .tabs a[href="#/ai/providers"]', title: 'How sign-in works', body: 'Claude (Anthropic) and OpenAI use an API key you create on their website; a Claude or ChatGPT subscription login cannot be used by other apps, so BrainOS does not offer one. Ollama and LM Studio run on your computer and need no account.' },
    { route: '#/ai/providers', target: '.prov [data-add]', title: 'Connect a provider', body: 'Press Connect next to the provider you use (Anthropic, OpenAI, Gemini, Ollama, LM Studio or any OpenAI-compatible server). A short wizard asks for its key or address and a model, then tests it with a real request before saving.', wait: { click: '.prov [data-add]', hint: 'press Connect' } },
    { target: 'dialog.formdlg', fallback: 'The wizard opens when you press Add provider. You can press Next to continue without it.', title: 'The wizard', body: 'Choose a provider, enter the key or endpoint, pick a model from the list, and press Run test. The connection is saved only after you confirm. Finish or cancel, then press Next here.', optional: true, wait: { until: () => !document.querySelector('dialog.formdlg'), hint: 'finish or cancel the wizard (optional)' } },
    { route: '#/ai/providers', target: '.prov-conn [data-a="test"]', fallback: 'After you connect a provider, a Test button appears on its row. It makes a real request and shows the real result. If a key is rejected the row says “Needs reconnect”; press Reconnect to enter a new one, or Disconnect to forget it.', title: 'Test, reconnect, disconnect', body: 'Test makes a real request and reports exactly what happened. A rejected key shows “Needs reconnect”; Disconnect forgets the credential without touching your memories.' },
    { target: '#tasks', fallback: 'Once a provider is connected you can choose which provider and model each task uses here.', title: 'Choose the model per task', body: 'Pick a provider and model for chat and a (possibly different) one for memory suggestions.' },
    { target: nav('assistant'), title: 'Use the assistant', body: 'Open the AI Assistant to ask questions about your memories.', actions: [{ label: 'Tutorial: use AI with your knowledge', tour: 'ai-use' }] },
  ] });

  Tour.register({ id: 'ai-use', title: 'Use AI with your knowledge', summary: 'Ask, see sources, propose a memory, approve it.', steps: [
    { route: '#/assistant', target: '#aq', fallback: 'The assistant needs a connected AI provider first. Use “Connect AI” from Help, or press Next to read on.', actions: [{ label: 'Connect an AI provider', tour: 'ai-connect' }], title: 'Ask a question', body: 'Ask about something you have saved, for example “What did I decide about …?”.', wait: { until: () => ($('#aq')?.value || '').trim().length > 3, hint: 'type a question' } },
    { target: '#aprev', fallback: 'Connect a provider to use Preview.', title: 'See what is sent', body: 'Preview shows exactly which records would be sent to the model, before anything is sent.', optional: true, wait: { click: '#aprev', hint: 'press Preview (optional)' } },
    { target: '#aask', fallback: 'Connect a provider to ask.', title: 'Ask', body: 'The assistant finds relevant memories and answers only from them.', wait: { until: () => !!document.querySelector('#aout .md'), hint: 'press Ask and wait for the answer' } },
    { target: '#aout h3', fallback: 'Sources appear under an answer.', title: 'Check the sources', body: 'Every answer lists numbered sources from your own records. Click one to open it. If nothing relevant exists, the assistant says so.' },
    { target: '#aprop', fallback: 'After an answer, “Propose memories from this answer” appears here.', title: 'Turn it into a memory', body: 'AI can suggest memories from text. Suggestions are never saved automatically.', wait: { click: '#aprop', hint: 'press Propose memories' } },
    { route: '#/assistant/propose', target: '#xgo', title: 'Ask for suggestions', body: 'Press Propose. Each suggestion must quote the text it came from.', wait: { until: () => !!document.querySelector('#xout .panel'), hint: 'press Propose' } },
    { route: '#/inbox', target: '#il .irow', fallback: 'Suggestions arrive in your Inbox.', title: 'Review it in your Inbox', body: 'Select a suggestion to see its reason, evidence and possible duplicates.', wait: { until: () => !!document.querySelector('#id .panel'), hint: 'select a suggestion' } },
    { target: '#ap', fallback: 'Approve saves it as a memory; Reject archives it.', title: 'Approve (or reject)', body: 'Approve saves it as a real memory with a record of where it came from. You stay in control.', wait: { click: '#ap', hint: 'press Approve' } },
  ] });

  Tour.register({ id: 'projects', title: 'Projects and tasks', summary: 'Create a project, add a task, link a memory, track progress.', steps: [
    { route: '#/projects', target: '#pnew', title: 'New project', body: 'A project groups tasks, memories and documents.', wait: { until: () => !!document.querySelector('dialog.formdlg'), hint: 'press New project' } },
    { target: 'dialog.formdlg', fallback: 'The New project form is not open. Press Show me where, then New project.', title: 'Name it', body: 'Enter a name and press Create project.', wait: { until: () => /^#\/projects\/[a-z0-9-]+/.test(location.hash), hint: 'create the project' } },
    { target: '#main .tabs', fallback: 'Open any project from the Projects list to see its tabs.', title: 'Everything about the project', body: 'Overview, tasks, sessions, decisions, manuals, documents, linked memories, milestones and activity live in these tabs.' },
    { target: '#pmore', fallback: 'Open a project (Projects → choose one) and look for the Actions button in the toolbar.', title: 'Add things to it', body: 'The Actions menu adds a task, memory, decision, milestone or document that is already assigned to this project. Open it.', wait: { click: '#pmore', hint: 'open Actions' } },
    { target: '.menu', fallback: 'Choose “Add a task…” in the Actions menu.', title: 'Add a task', body: 'Choose “Add a task…”, type the task and press Add task. Choose “Add a memory…” the same way to link a memory to this project.', wait: { until: async (c) => (await api('/api/tasks')).reduce((a, p) => a + p.tasks.length, 0) > (c.tasks0 ?? 0), hint: 'add a task' }, onEnter: async (c) => ({ ...c, tasks0: (await api('/api/tasks')).reduce((a, p) => a + p.tasks.length, 0) }) },
    { route: '#/tasks', target: '#tl input[data-t]', fallback: 'Tasks you add appear here, grouped by project.', title: 'Track progress', body: 'Tick a task to complete it; you can also set due dates and priorities. The project overview and your Home page update.', wait: { event: 'change', on: '#tl input[data-t]', hint: 'tick a task' } },
  ] });

  Tour.register({ id: 'personal', title: 'Goals and personal information', summary: 'Goals, milestones, health records and people.', steps: [
    { route: '#/goals', target: '#radd', title: 'Create a goal', body: 'Describe what you want to achieve and optionally a target date.', wait: { until: () => !!document.querySelector('dialog.formdlg'), hint: 'press New goal' }, onEnter: base('goals') },
    { target: 'dialog.formdlg', fallback: 'The goal form is not open. Press Show me where, then New goal.', title: 'Fill it in', body: 'Enter the goal and press Create.', wait: { until: async (c) => (await count('goals')) > (c.goals ?? 0), hint: 'create the goal' } },
    { target: '#msadd', fallback: 'Select a goal in the list to see Add milestone.', title: 'Add milestones', body: 'Break the goal into steps. Progress is calculated only from milestones you complete, never guessed.', optional: true, wait: { click: '#msadd', hint: 'press Add milestone (optional)' } },
    { target: '#rdlog', fallback: 'Select a goal to see “Add a progress note”.', title: 'Record progress', body: 'Add dated progress notes any time. Mark the goal completed when done.', optional: true },
    { route: '#/health', target: '#radd', title: 'Health records (optional)', body: 'Record observations, appointments, medications and documents. They are private by default, stored only in your vault, never sent to AI or agents unless you explicitly include sensitive records with a local model, and never interpreted. Skip this if you prefer.', optional: true },
    { route: '#/people', target: '#radd', title: 'People', body: 'Add people with their relationship and notes; link memories and projects to them, and record interactions over time.', optional: true },
  ] });

  Tour.register({ id: 'sync', title: 'Sync and devices', summary: 'What syncing does today, and what it does not.', steps: [
    { route: '#/sync', target: '#main .page-head', title: 'What sync does', body: 'Sync copies your vault between your own devices through a relay server that you run. Everything is end-to-end encrypted, so the relay cannot read it.' },
    { target: '#main h2', title: 'Setting it up', body: 'You enter the relay address, then pair another device by scanning a QR code and confirming a matching code on both. Setting up a relay is a technical step.' },
    { target: '#main', title: 'What is available', body: 'Companion apps for Android and iPhone exist in the project, but they have not yet been tested on real phones, so treat syncing as an early feature. BrainOS works fully without it.' },
    { target: '#main', title: 'Conflicts and offline', body: 'Offline, everything keeps working and syncs later. If two devices edit the same file, BrainOS keeps both versions and lists a conflict for you to resolve; nothing is overwritten silently.' },
    { target: '#main', title: 'Devices and security', body: 'You can rename or revoke a device at any time; a revoked device stops syncing. Keys are kept in the system keychain.' },
  ] });
})();
