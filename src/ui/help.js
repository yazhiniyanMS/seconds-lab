'use strict';
/* Help & Tutorials: searchable Help Center, tutorial launcher with persisted progress, first-launch welcome,
   onboarding checklist (progress from real data), toolbar Help menu, contextual help, and Settings → Help & Learning.
   Tutorial/onboarding state is stored in device-local ui-state, never in the vault: resetting it cannot touch your data. */
const markMilestone = (k) => { const m = prefs.get('milestones', {}); if (!m[k]) prefs.set({ milestones: { ...m, [k]: true } }); };
(() => {
  const byId = (id) => HELP.find((a) => a.id === id);
  const search = helpSearch;
  window.helpSearch = search;
  const shortcutsHtml = () => h`<div class="kv">${KEYS.map((k) => h`<div>${k.group}</div><div>${k.label} <span class="kbd">${comboLabel(k.combo)}</span></div>`)}</div><p class="hint">Also: Esc closes dialogs and tutorials; ← → move through a tutorial.</p>`;
  const articleBody = (a) => (a.body === '__SHORTCUTS__' ? shortcutsHtml() : a.body === '__ABOUT__' ? h`<p>BrainOS ${document.getElementById('fo')?.textContent || ''}. Your memories, projects and records are plain Markdown files in your vault folder on this computer. Tutorial progress and interface preferences are stored separately on this device and never in your vault.</p>` : h`<div class="md">${raw(md(a.body))}</div>`);
  const tourChip = (t) => t.status === 'done' ? h`<span class="tag ok">Completed</span>` : t.status === 'inprogress' ? h`<span class="tag warn">In progress · step ${t.step + 1} of ${t.steps}</span>` : t.status === 'skipped' ? h`<span class="tag">Skipped</span>` : h`<span class="tag">Not started</span>`;

  EXTRA_VIEWS.help = async (arg) => {
    await prefs.load();
    const art = arg && byId(arg.split('?')[0]);
    if (art) {
      M(h`<h1>${art.title} <span class="sub">${art.summary}</span><a class="btn ghost" href="#/help">All help topics</a></h1>${articleBody(art)}
        <div class="row" style="margin-top:var(--s4)">${art.go?.hash ? h`<button class="primary" id="hgo" type="button">${art.go.label}</button>` : ''}${art.go?.tour ? h`<button id="hrun" type="button">Start the tutorial</button>` : ''}</div>
        ${helpRelated(art)}`);
      $('#hgo')?.addEventListener('click', () => { if (art.go.tour) Tour.start(art.go.tour); else go(art.go.hash.replace('#/', '').split('/')[0], art.go.hash.split('/').slice(2).join('/') || undefined); });
      $('#hrun')?.addEventListener('click', () => Tour.start(art.go.tour)); return;
    }
    const tours = Tour.list(), unfinished = tours.filter((t) => t.status === 'inprogress');
    M(h`<h1>Help & Tutorials <span class="sub">Guides, interactive tutorials and answers. Everything here describes what BrainOS does today.</span><button class="primary" id="hstart" type="button">Replay App Tour</button></h1>
      <div class="f" style="max-width:640px"><label for="hq" class="vh">Search help</label><input id="hq" type="search" placeholder="Ask in your own words: how do I connect Claude? how do I create a goal?" aria-label="Search help" style="height:36px;font-size:14px"></div><div id="hres" style="margin:var(--s3) 0 var(--s5)"></div>
      <div id="hhome"><h2>Interactive tutorials <span class="faint">they run on the real screens; progress is remembered on this device</span></h2><div class="list">${tours.map((t) => h`<div class="li"><span class="grow"><b>${t.title}</b><span class="sec">${t.summary}</span></span>${tourChip(t)}<span class="row" style="flex:none">${t.status === 'inprogress' ? h`<button class="sm primary" data-t="${t.id}" data-m="resume" type="button">Continue</button>` : ''}<button class="sm" data-t="${t.id}" data-m="start" type="button">${t.status === 'new' ? 'Start' : 'Replay'}</button></span></div>`)}</div>
      ${unfinished.length ? h`<p class="hint">You have ${unfinished.length} unfinished tutorial(s).</p>` : ''}
      ${HELP_CATS.map((c) => h`<h2>${c}</h2><div class="list">${HELP.filter((a) => a.cat === c).map((a) => h`<div class="li"><span class="grow"><a href="#/help/${a.id}">${a.title}</a><span class="sec">${a.summary}</span></span></div>`)}</div>`)}</div>`);
    $('#hstart').onclick = () => Tour.start('welcome');
    document.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => (b.dataset.m === 'resume' ? Tour.resume(b.dataset.t) : Tour.start(b.dataset.t))));
    const draw = () => { const q = $('#hq').value.trim(); $('#hhome').hidden = !!q; if (!q) { $('#hres').innerHTML = ''; return; } const r = search(q);
      $('#hres').innerHTML = String(r.length ? h`<div class="list">${r.map((a) => h`<div class="li"><span class="grow"><a href="#/help/${a.id}">${a.title}</a><span class="sec">${a.summary}</span></span><span class="row" style="flex:none">${a.go?.tour ? h`<button class="sm" data-st="${a.go.tour}" type="button">Start tutorial</button>` : ''}${a.go?.hash ? h`<button class="sm" data-gh="${a.go.hash}" type="button">${a.go.label.replace(/^Start the /, 'Open ')}</button>` : ''}</span></div>`)}</div><p class="hint">Results come from the built-in help articles. This is a keyword search, not an AI assistant.</p>` : ui.empty('No help article matches. Try other words, or browse the topics below.', true));
      $('#hres').querySelectorAll('[data-st]').forEach((b) => (b.onclick = () => Tour.start(b.dataset.st))); $('#hres').querySelectorAll('[data-gh]').forEach((b) => (b.onclick = () => { location.hash = b.dataset.gh; })); };
    $('#hq').oninput = draw; if (/q=/.test(arg || '')) { $('#hq').value = decodeURIComponent(arg.split('q=')[1]); draw(); } $('#hq').focus();
  };
  const helpRelated = (a) => { const r = HELP.filter((x) => x.cat === a.cat && x.id !== a.id).slice(0, 4); return r.length ? h`<h2>Related</h2><div class="list">${r.map((x) => h`<div class="li"><a href="#/help/${x.id}">${x.title}</a></div>`)}</div>` : ''; };

  /* ---- toolbar Help menu ---- */
  window.showHelpMenu = (btn) => { const r = btn.getBoundingClientRect(), art = (id) => () => go('help', id);
    ui.menu(r.right - 220, r.bottom + 4, [['Getting started', art('what')], ['Interactive product tour', () => Tour.start('welcome')], ['Search help articles', () => { location.hash = '#/help'; setTimeout(() => $('#hq')?.focus(), 300); }], ['Keyboard shortcuts', art('shortcuts')], ['AI setup guide', art('ai-connect')], ['Memory guide', art('memories')], ['Projects guide', art('projects')], ['Sync guide', art('sync')], ['Troubleshooting', art('troubleshooting')], ['Help & tutorials', () => go('help')], ['About BrainOS', art('about')]]); };

  /* ---- contextual help under every page header ---- */
  const CTX = { vault: ['memories', 'Learn how memories work', 'What is a memory?', 'A memory is one piece of knowledge you want to keep. Memories are plain Markdown files in your vault; you can tag, link and search them.'],
    ai: ['ai-connect', 'How to connect an AI provider', 'What is an AI provider?', 'An AI provider is the service that runs the model behind the assistant: Claude or OpenAI (with your API key) or a model on your own computer (Ollama, LM Studio). Coding agents are a different thing: tools that connect to BrainOS.'],
    assistant: ['ai-overview', 'How the assistant uses your memories', 'Does it send my notes to AI?', 'Only records you can preview, and only to a provider you allowed. A local model keeps everything on your computer. Sensitive records are never sent to the cloud.'],
    inbox: ['ai-proposals', 'How suggestions work', 'What happens when AI proposes a memory?', 'It is placed here with the reason and the quote it came from. Nothing becomes a memory until you approve it; you can edit or reject it.'],
    sync: ['sync', 'How device sync works', 'What happens when two devices edit the same record?', 'BrainOS keeps both versions: the other one is saved as a conflict copy and listed under Conflicts so you can choose. Nothing is overwritten silently.'],
    health: ['health', 'About health records', 'How is my information stored?', 'As private Markdown files in your own vault folder. It is not sent to AI or agents unless you explicitly include sensitive records with a local model, and BrainOS never interprets it.'],
    goals: ['goals', 'How to organize and track goals', 'How is progress calculated?', 'Only from the milestones you tick off. A goal with no milestones shows no percentage.'],
    people: ['people', 'How people work', null], learning: ['learning', 'About learning items', null], review: ['review', 'About Daily Review', null], projects: ['projects', 'How projects work', null], tasks: ['tasks', 'How tasks work', null],
    search: ['search', 'Search tips', null], documents: ['documents', 'About documents', null], research: ['research', 'About research notes', null], sessions: ['sessions', 'What are sessions?', null],
    activity: ['agents', 'About connection activity', null], memhealth: ['diagnostics', 'About memory maintenance', null], graph: ['relationships', 'What are relationships?', 'What are relationships?', 'Relationships say how memories connect (related to, part of, depends on…). The graph draws them so you can explore.'] };
  window.contextHelp = (view) => {
    const c = CTX[view]; if (!c) return; const [id, label, q, a] = c;
    const head = document.querySelector('#main .page-head');
    if (!head) { const ctx = $('#toolbar .tb-ctx'); if (ctx) { const b = document.createElement('button'); b.type = 'button'; b.className = 'sm ghost'; b.textContent = '? ' + label; b.onclick = () => go('help', id); ctx.prepend(b); } return; }
    const t = head.querySelector('.desc') || head.firstElementChild; const l = document.createElement('a'); l.className = 'helplink'; l.textContent = label; l.href = `#/help/${id}`; l.title = 'Open the help article'; t.append(document.createTextNode(' '), l);
    if (q) { const d = document.createElement('details'); d.className = 'learn'; d.innerHTML = `<summary>${esc(q)}</summary><p>${esc(a)}</p>`; head.after(d); }
  };

  /* ---- first launch ---- */
  window.maybeWelcome = async () => {
    await prefs.load(); const ob = prefs.get('onboarding', {}); if (ob.seen) return;
    const set = (v) => prefs.set({ onboarding: { ...ob, seen: true, choice: v, at: new Date().toISOString() } });
    const d = document.createElement('dialog'); d.className = 'dlg'; d.innerHTML = String(h`<form method="dialog"><h3>Welcome to BrainOS</h3><p class="dim">Let’s set up your personal workspace. A two-minute tour points out the main parts of the app. You can replay it any time from Help & Tutorials.</p><div class="acts"><button type="button" id="wo">Explore on my own</button><button class="primary" id="wt" type="submit">Take a quick tour</button></div></form>`);
    document.body.append(d); d.addEventListener('cancel', (e) => { e.preventDefault(); set('explore'); d.close(); d.remove(); });
    d.querySelector('#wo').onclick = () => { set('explore'); d.close(); d.remove(); }; d.querySelector('form').onsubmit = (e) => { e.preventDefault(); set('tour'); d.close(); d.remove(); Tour.start('welcome'); };
    d.showModal(); d.querySelector('#wt').focus();
  };

  /* ---- onboarding checklist on Home: every tick is derived from real data ---- */
  window.overviewExtras = async () => {
    const ob = prefs.get('onboarding', {}); if (ob.checklistDismissed) return;
    const f = await api('/api/onboarding').catch(() => null); if (!f) return; const ms = prefs.get('milestones', {}), skip = ob.skip || {};
    const items = [
      ['Create your first memory', f.memories > 0, () => go('new'), 'memory'], ['Create your first project', f.projects > 0, () => projectDialog(), 'projects'], ['Add a goal', f.goals > 0, () => createRecord('goal'), null],
      ['Connect an AI provider', f.ai_providers > 0, () => go('ai'), 'ai-connect'], ['Try Search', !!ms.search, () => window.spotlight?.open(), null],
      ['Look at your personal workspace', f.people + f.health + f.learning > 0 || !!skip.personal, () => go('health'), 'personal'],
    ];
    const done = items.filter((i) => i[1]).length, host = document.querySelector('#main .page-head'); if (!host) return;
    const box = document.createElement('section'); box.className = 'checklist'; box.setAttribute('aria-label', 'Getting started');
    box.innerHTML = String(h`<div class="row" style="justify-content:space-between"><b>Getting started <span class="faint">${done} of ${items.length}</span></b><button class="sm ghost" id="ckdis" type="button" title="You can bring this back in Help & Tutorials">Dismiss</button></div>
      <div class="bar" role="progressbar" aria-valuenow="${done}" aria-valuemin="0" aria-valuemax="${items.length}"><i style="width:${(done / items.length) * 100}%"></i></div>
      <div class="list">${items.map(([l, ok], i) => h`<div class="li"><span class="tag ${ok ? 'ok' : ''}" aria-label="${ok ? 'done' : 'not done'}">${ok ? '✓' : '○'}</span><span class="grow" style="${ok ? 'color:var(--faint)' : ''}">${l}</span>${ok ? '' : h`<button class="sm" data-ck="${i}" type="button">${i === 5 ? 'Open' : i === 4 ? 'Search' : 'Start'}</button>${i === 5 ? h`<button class="sm ghost" data-skip="personal" type="button">Not needed</button>` : ''}`}</div>`)}</div>`);
    (document.querySelector('#main .learn') || host).after(box);
    box.querySelectorAll('[data-ck]').forEach((b) => (b.onclick = () => items[+b.dataset.ck][2]()));
    box.querySelector('[data-skip]')?.addEventListener('click', () => { prefs.set({ onboarding: { ...ob, skip: { ...skip, personal: true } } }); route(); });
    box.querySelector('#ckdis').onclick = () => { prefs.set({ onboarding: { ...ob, checklistDismissed: true } }); box.remove(); toast('Hidden. Restore it from Help & Tutorials → Settings.'); };
  };

  /* ---- Settings → Help & Learning, and Basic/Advanced mode ---- */
  window.settingsExtras = () => {
    const page = document.querySelector('#main .page'); if (!page) return; const ob = prefs.get('onboarding', {}), tours = Tour.list();
    const mode = uiMode(), sec = document.createElement('section'); sec.id = 'helplearn';
    sec.innerHTML = String(h`<h2>Interface <span class="faint">Basic hides advanced sections; nothing is removed</span></h2><div class="row"><div class="seg" role="radiogroup" aria-label="Interface mode"><button type="button" data-mode="basic" class="${mode === 'basic' ? 'on' : ''}" role="radio" aria-checked="${mode === 'basic'}">Basic</button><button type="button" data-mode="advanced" class="${mode === 'advanced' ? 'on' : ''}" role="radio" aria-checked="${mode === 'advanced'}">Advanced</button></div><span class="hint">Advanced adds Graph, Sessions, Manuals, diagnostics and technical settings.</span></div>
      <h2>Help & Learning <span class="faint">tutorial progress is stored on this device only; resetting it never touches your memories or settings</span></h2>
      <div class="row"><button class="primary" id="hl-app" type="button">Replay App Tour</button><button id="hl-reset" type="button">Reset all tutorial progress</button><a class="btn ghost" href="#/help">Open Help & Tutorials</a>${ob.checklistDismissed ? h`<button id="hl-ck" type="button">Restore getting-started checklist</button>` : ''}</div>
      <div class="list" style="margin-top:var(--s3)">${tours.map((t) => h`<div class="li"><span class="grow">${t.title}</span>${tourChip(t)}<span class="row" style="flex:none">${t.status === 'inprogress' ? h`<button class="sm" data-hr="${t.id}" data-m="resume" type="button">Continue</button>` : ''}<button class="sm" data-hr="${t.id}" data-m="start" type="button">${t.id === 'welcome' ? 'Restart Welcome Tutorial' : 'Replay'}</button></span></div>`)}</div>`);
    const first = page.querySelector('h2'); (first || page.firstChild).before(sec);
    api('/api/ai/providers').then((c) => { const ok = c.providers.filter((p) => p.enabled), d = ok.find((p) => p.id === c.default) || ok[0], s2 = document.createElement('section');
      s2.innerHTML = String(h`<h2>AI Providers <span class="faint">connect the AI used by the Assistant and memory suggestions</span></h2><div class="row"><span>${d ? h`Default: <b>${d.name}</b>${d.model ? ' · ' + d.model : ''}` : 'No AI provider is connected.'}</span><a class="btn ${d ? 'ghost' : ''}" href="#/ai/providers">${d ? 'Manage connections' : 'Connect an AI provider'}</a></div>`); sec.before(s2); }).catch(() => {});
    sec.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => { setUiMode(b.dataset.mode); route(); }));
    sec.querySelector('#hl-app').onclick = () => Tour.start('welcome'); sec.querySelectorAll('[data-hr]').forEach((b) => (b.onclick = () => (b.dataset.m === 'resume' ? Tour.resume(b.dataset.hr) : Tour.start(b.dataset.hr))));
    sec.querySelector('#hl-reset').onclick = async () => { if (!await ui.confirm('Reset all tutorial progress?', 'Tutorials will show as not started and the welcome prompt returns. Your memories, projects and settings are not changed.', { ok: 'Reset' })) return; Tour.reset(); prefs.set({ onboarding: { seen: false }, milestones: {} }); toast('Tutorial progress reset'); route(); };
    sec.querySelector('#hl-ck')?.addEventListener('click', () => { prefs.set({ onboarding: { ...ob, checklistDismissed: false } }); toast('Checklist restored'); route(); });
    if (mode === 'basic') { // technical sections stay available in Advanced mode
      let hidden = 0; for (const h2 of page.querySelectorAll('h2')) if (/^(Semantic search|AI context size|Search ranking|Configuration files)/.test(h2.textContent.trim())) { let n = h2; do { n.hidden = true; n = n.nextElementSibling; } while (n && n.tagName !== 'H2' && n.id !== 'helplearn'); hidden++; }
      page.querySelectorAll('#models, details.exp').forEach((e) => (e.hidden = true));
      const note = document.createElement('p'); note.className = 'hint'; note.innerHTML = 'Technical settings (semantic search models, AI context size, search ranking, configuration files) are hidden in Basic mode. <a id="hl-adv">Show advanced settings</a>'; page.append(note); note.querySelector('#hl-adv').onclick = () => { setUiMode('advanced'); route(); };
    }
  };
  document.addEventListener('tour-changed', () => { if (location.hash.startsWith('#/help') || location.hash.startsWith('#/settings')) route(); });
})();
