'use strict';
/* Shell services shared by every screen: one keyboard registry (no duplicate shortcuts), device-local preferences
   (pins, recents, search history — stored through /api/ui-state, never in the vault), and Quick Capture.
   Loaded after ui.js; uses api/go/toast/h/icon at call time. */

/* Views defined outside index.html register here and are merged into the router table (V). */
const EXTRA_VIEWS = {};

/* Appearance and layout preferences: localStorage first, then the device-local ui-state (the native app's web view does not keep localStorage). */
const appearance = {
  get(k, d) { let v = null; try { v = localStorage.getItem('brain-' + k); } catch { /* storage blocked */ } return v || prefs.get(k, null) || d; },
  set(k, v) { try { localStorage.setItem('brain-' + k, v); } catch { /* storage blocked */ } prefs.set({ [k]: v }); },
};

/* ---------- Keyboard registry ---------- */
const KEYS = [];
const isMac = /Mac/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl+';
function comboLabel(combo) {
  return combo.split('+').map((p) => ({ mod: MOD.replace('+', ''), shift: isMac ? '⇧' : 'Shift', alt: isMac ? '⌥' : 'Alt', enter: '↵', esc: 'Esc' }[p] ?? p.toUpperCase())).join(isMac ? '' : '+');
}
/** register({ id, combo: 'mod+shift+n', label, group, run, inInputs? }). A repeated combo is a programming error. */
function registerKey(def) {
  const clash = KEYS.find((k) => k.combo === def.combo);
  if (clash) { console.error(`Shortcut ${def.combo} already used by "${clash.label}"`); return; }
  KEYS.push(def);
}
function comboOf(e) {
  const k = e.altKey && /^(Key|Digit)/.test(e.code) ? e.code.replace(/^(Key|Digit)/, '').toLowerCase() : e.key.toLowerCase(); // ⌥ changes e.key on macOS
  return [(e.metaKey || e.ctrlKey) ? 'mod' : '', e.shiftKey ? 'shift' : '', e.altKey ? 'alt' : '', k].filter(Boolean).join('+');
}
document.addEventListener('keydown', (e) => {
  if (e.isComposing || !(e.metaKey || e.ctrlKey)) return;
  const c = comboOf(e), def = KEYS.find((k) => k.combo === c);
  if (!def) return;
  if (!def.inInputs && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && !def.always) return;
  e.preventDefault(); def.run(e);
});

/* ---------- Device-local preferences (pins, recents, search history) ---------- */
const prefs = (() => {
  let state = null, loading = null, timer = 0, pending = {};
  const load = () => (state ? Promise.resolve(state) : (loading ??= api('/api/ui-state').then((s) => (state = s ?? {})).catch(() => (state = {}))));
  const save = (patch) => { Object.assign(state, patch); pending = { ...pending, ...patch }; clearTimeout(timer); timer = setTimeout(() => { const body = pending; pending = {}; api('/api/ui-state', { method: 'PUT', body }).catch(() => {}); }, 150); };
  return {
    load, get: (k, d) => (state?.[k] ?? d),
    set(patch) { return load().then(() => save(patch)); },
    async track(item) { // recents: newest first, unique by key, capped
      await load(); const list = [item, ...(state.recent ?? []).filter((r) => r.key !== item.key)].slice(0, 25); save({ recent: list });
    },
    async pin(item) { await load(); const pins = state.pins ?? []; if (pins.some((p) => p.key === item.key)) return; save({ pins: [...pins, item].slice(0, 30) }); refreshChrome(); },
    async unpin(key) { await load(); save({ pins: (state.pins ?? []).filter((p) => p.key !== key) }); refreshChrome(); },
    isPinned: (key) => (state?.pins ?? []).some((p) => p.key === key),
  };
})();
const refreshChrome = () => { try { nav((location.hash.split('/')[1]) || 'overview'); } catch { /* shell not ready */ } };
const itemHref = (it) => (it.kind === 'neuron' ? `#/neuron/${encodeURIComponent(it.id)}` : it.kind === 'project' ? `#/projects/${encodeURIComponent(it.id)}` : `#/vault/${encodeURIComponent(it.id)}`);

/* ---------- Quick Capture ---------- */
const CAPTURE_KINDS = [['note', 'Note'], ['idea', 'Idea'], ['task', 'Task'], ['link', 'Link'], ['research', 'Research']];
let captureDraft = { kind: 'note', text: '', url: '', project: '', tags: '' };
async function openCapture(kind, preset) {
  if (document.querySelector('dialog.capture')) return;
  if (kind) captureDraft = { ...captureDraft, kind };
  if (preset) captureDraft = { ...captureDraft, ...preset };
  const projects = await api('/api/projects').catch(() => []);
  const d = document.createElement('dialog'); d.className = 'dlg capture';
  d.innerHTML = String(h`<form method="dialog"><h3>Quick capture</h3>
    <div class="seg" role="radiogroup" aria-label="What are you capturing">${CAPTURE_KINDS.map(([k, l]) => h`<button type="button" role="radio" data-k="${k}" aria-checked="false">${l}</button>`)}</div>
    <textarea id="cp-text" rows="5" aria-label="Capture" placeholder="Write it down…" style="font-family:var(--sans);font-size:14px"></textarea>
    <input id="cp-url" aria-label="Link URL" placeholder="https://…" hidden>
    <div class="row" style="flex-wrap:nowrap"><select id="cp-proj" aria-label="Project"><option value="">No project</option>${projects.map((p) => h`<option value="${p.slug}">${p.name}</option>`)}</select><input id="cp-tags" aria-label="Tags (comma separated)" placeholder="tags, comma separated" style="flex:1"></div>
    <div class="hint" id="cp-hint"></div><div class="field-err" id="cp-err" role="alert" hidden></div>
    <div class="acts"><span class="hint" style="margin-right:auto"><span class="kbd">${comboLabel('mod+enter')}</span> saves</span><button type="button" id="cp-cancel">Cancel</button><button class="primary" id="cp-save" type="submit">Save to inbox</button></div></form>`);
  document.body.append(d);
  const $$ = (s) => d.querySelector(s), tx = $$('#cp-text');
  tx.value = captureDraft.text; $$('#cp-url').value = captureDraft.url; $$('#cp-proj').value = captureDraft.project; $$('#cp-tags').value = captureDraft.tags;
  const sync = () => {
    const k = captureDraft.kind, direct = k === 'task' && $$('#cp-proj').value && !tx.value.includes('\n');
    d.querySelectorAll('[data-k]').forEach((b) => { b.classList.toggle('on', b.dataset.k === k); b.setAttribute('aria-checked', String(b.dataset.k === k)); });
    $$('#cp-url').hidden = k !== 'link';
    $$('#cp-save').textContent = direct ? 'Add task' : 'Save to inbox';
    $$('#cp-hint').textContent = direct ? 'Goes straight onto the project’s task list.' : 'Saved to the Memory Inbox; you review it before it becomes a memory.';
    tx.placeholder = { note: 'Write it down…', idea: 'An idea worth keeping…', task: 'One line: what needs doing?', link: 'Why is this link worth keeping?', research: 'What do you want to look into?' }[k];
  };
  d.querySelectorAll('[data-k]').forEach((b) => (b.onclick = () => { captureDraft.kind = b.dataset.k; sync(); (captureDraft.kind === 'link' ? $$('#cp-url') : tx).focus(); }));
  const keep = () => { captureDraft = { kind: captureDraft.kind, text: tx.value, url: $$('#cp-url').value, project: $$('#cp-proj').value, tags: $$('#cp-tags').value }; };
  const close = () => { keep(); d.close(); d.remove(); };
  tx.addEventListener('input', sync); $$('#cp-proj').addEventListener('change', sync);
  $$('#cp-cancel').onclick = close; d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  d.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); $$('#cp-save').click(); } });
  d.querySelector('form').onsubmit = async (e) => {
    e.preventDefault(); const err = $$('#cp-err'); err.hidden = true; const btn = $$('#cp-save'); btn.disabled = true;
    try {
      const r = await api('/api/capture', { method: 'POST', body: { kind: captureDraft.kind, text: tx.value, url: $$('#cp-url').value.trim() || undefined, project: $$('#cp-proj').value || undefined, tags: $$('#cp-tags').value.split(',').map((t) => t.trim()).filter(Boolean) } });
      captureDraft = { kind: captureDraft.kind, text: '', url: '', project: '', tags: '' }; d.close(); d.remove();
      toast(r.destination === 'inbox' ? 'Saved to Memory Inbox' : `Task added to ${r.project}`);
      if (r.destination === 'inbox') { counts.inbox = (counts.inbox || 0) + 1; refreshChrome(); }
      if (/^#\/(inbox|overview|tasks|review)?$/.test(location.hash) || location.hash === '') route();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
  };
  d.showModal(); sync(); (captureDraft.kind === 'link' && !captureDraft.url ? $$('#cp-url') : tx).focus();
}

/* ---------- Built-in shortcuts ---------- */
registerKey({ id: 'search', combo: 'mod+k', label: 'Search and commands', group: 'Search', always: true, run: () => (document.getElementById('spot').hidden ? window.spotlight?.open() : window.spotlight?.close()) });
registerKey({ id: 'commands', combo: 'mod+shift+p', label: 'Command palette', group: 'Search', always: true, run: () => window.spotlight?.open('>') });
registerKey({ id: 'capture', combo: 'mod+shift+n', label: 'Quick capture', group: 'Create', always: true, run: () => openCapture() });
registerKey({ id: 'create', combo: 'mod+shift+o', label: 'Create menu', group: 'Create', always: true, run: () => document.getElementById('tbnew')?.click() });
registerKey({ id: 'task', combo: 'mod+shift+t', label: 'New task', group: 'Create', always: true, run: () => taskDialog() });
registerKey({ id: 'sidebar', combo: 'mod+b', label: 'Show or hide sidebar', group: 'View', run: () => setCollapsed(!isCollapsed()) });
registerKey({ id: 'inspector', combo: 'mod+alt+i', label: 'Show or hide inspector', group: 'View', always: true, run: () => { if (!document.getElementById('inspbtn').hidden) setInspector(!isInspectorOff()); } });
registerKey({ id: 'save', combo: 'mod+s', label: 'Save the current form', group: 'Edit', always: true, run: () => { const b = document.querySelector('#esave, #save'); if (b && !b.disabled && b.offsetParent) b.click(); } });
registerKey({ id: 'back', combo: 'mod+[', label: 'Back', group: 'Navigate', always: true, run: () => history.back() });
registerKey({ id: 'forward', combo: 'mod+]', label: 'Forward', group: 'Navigate', always: true, run: () => history.forward() });
for (const [n, view, label] of [[1, 'overview', 'Overview'], [2, 'search', 'Search & Context'], [3, 'graph', 'Graph'], [4, 'projects', 'Projects'], [5, 'inbox', 'Memory Inbox'], [6, 'sync', 'Sync & Devices'], [7, 'ai', 'AI Connections'], [8, 'settings', 'Settings']])
  registerKey({ id: 'go-' + view, combo: 'mod+' + n, label: label, group: 'Navigate', always: true, run: () => go(view) });
registerKey({ id: 'new', combo: 'mod+n', label: 'New memory', group: 'Create', always: true, run: () => go('new') });

/* ---------- Resizable split panes ---------- */
/** Make the first column of a two-column grid draggable (pointer) and adjustable (arrow keys); width is remembered per key. */
function makeSplit(el, { key, def, min = 220, max = 560, gap = 24 }) {
  if (!el || el.querySelector(':scope > .splitter')) return;
  let w = Math.min(max, Math.max(min, +prefs.get('split:' + key, def) || def));
  const apply = () => { el.style.setProperty('--col', w + 'px'); el.style.setProperty('--gap', gap + 'px'); }; apply();
  const h_ = document.createElement('div'); h_.className = 'splitter'; h_.tabIndex = 0; h_.setAttribute('role', 'separator'); h_.setAttribute('aria-orientation', 'vertical'); h_.setAttribute('aria-label', 'Resize panel'); h_.title = 'Drag to resize';
  const set = (v, persist) => { w = Math.min(max, Math.max(min, Math.round(v))); apply(); h_.setAttribute('aria-valuenow', String(w)); if (persist) prefs.set({ ['split:' + key]: w }); };
  h_.onpointerdown = (e) => { e.preventDefault(); h_.setPointerCapture(e.pointerId); const x0 = e.clientX, w0 = w; h_.classList.add('drag');
    h_.onpointermove = (m) => set(w0 + m.clientX - x0, false); h_.onpointerup = () => { h_.classList.remove('drag'); h_.onpointermove = h_.onpointerup = null; prefs.set({ ['split:' + key]: w }); }; };
  h_.onkeydown = (e) => { if (e.key === 'ArrowLeft') { e.preventDefault(); set(w - 16, true); } else if (e.key === 'ArrowRight') { e.preventDefault(); set(w + 16, true); } else if (e.key === 'Home') { e.preventDefault(); set(def, true); } };
  h_.ondblclick = () => set(def, true);
  el.append(h_);
}
