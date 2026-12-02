'use strict';
/* Assistant: ask questions answered only from your own records (with numbered sources and a preview of exactly what is
   sent), propose memories from text / a memory / a session (proposals go to the Memory Inbox, never straight into the vault),
   and manage AI providers. API keys are write-only: the server never returns them. */
EXTRA_VIEWS.assistant = async (tab = 'ask') => {
  const TABS = [['ask', 'Ask'], ['propose', 'Propose memories'], ['providers', 'Providers']];
  if (!TABS.some(([k]) => k === tab)) tab = 'ask';
  const [cfg, projects] = await Promise.all([api('/api/ai/providers'), api('/api/projects').catch(() => [])]);
  const head = h`<h1>Assistant <span class="sub">Answers come from your own records. Nothing is sent to a provider except the records you can preview.</span></h1>${ui.tabs(TABS, tab, 'assistant')}`;
  const noProv = !cfg.providers.length;
  const provSel = (id) => h`<select id="${id}" aria-label="Provider">${cfg.providers.filter((p) => p.enabled).map((p) => h`<option value="${p.id}" ${p.id === (id === 'pv' ? (cfg.features.ask || cfg.default) : (cfg.features.extract || cfg.default)) ? 'selected' : ''}>${p.name}${p.cloud ? ' (cloud)' : ' (local)'}</option>`)}</select>`;
  const needProvider = () => ui.empty(h`No AI provider is set up yet. <a href="#/assistant/providers">Add a provider</a> (Anthropic, OpenAI, Ollama, LM Studio or any OpenAI-compatible endpoint) to use the assistant.`, true);
  const src = (s) => h`<a ${s.kind === 'neuron' ? raw(`data-neuron="${esc(s.ref)}"`) : raw(`data-path="${esc(s.path)}"`)}>[${s.n}] ${s.title}</a>`;

  if (tab === 'ask') {
    M(h`${head}${noProv ? needProvider() : h`<div class="panel"><div class="row"><label class="f">Provider ${provSel('pv')}</label><label class="f">Model<input id="pm" aria-label="Model (blank = provider default)" placeholder="provider default" style="width:200px"></label>
      <label class="f">Project context<select id="pp" aria-label="Project"><option value="">All records</option>${projects.map((p) => h`<option value="${p.slug}">${p.name}</option>`)}</select></label></div>
      <textarea id="aq" rows="3" aria-label="Question" placeholder="Ask about your memories, projects, goals, sessions…" style="font-family:var(--sans);font-size:14px;margin-top:var(--s3)"></textarea>
      <div class="row" style="margin-top:var(--s2)"><label class="chk"><input type="checkbox" id="asens"> Include private (sensitive) records — local providers only</label></div>
      <div class="row" style="margin-top:var(--s3)"><button class="primary" id="aask" type="button">Ask <span class="kbd">${comboLabel('mod+enter')}</span></button><button id="aprev" type="button">Preview what will be sent</button><button id="acancel" type="button" hidden>Cancel</button><span class="hint" id="astat"></span></div></div><div id="aout"></div>`}`);
    if (noProv) return;
    let rid = '';
    const body = () => ({ question: $('#aq').value, provider: $('#pv').value, model: $('#pm').value.trim() || undefined, project: $('#pp').value || undefined, includeSensitive: $('#asens').checked });
    const busy = (on, msg = '') => { $('#aask').disabled = on; $('#aprev').disabled = on; $('#acancel').hidden = !on; $('#astat').textContent = msg; };
    const showSent = (s) => h`<p class="hint">Sent to ${s.provider} (${s.cloud ? 'cloud' : 'this computer'}): ${s.records} record(s), ${s.chars.toLocaleString()} characters${s.private_included ? ', including private records' : ''}.</p>`;
    $('#aprev').onclick = act(async () => { busy(true, 'Searching your records…'); try { const r = await api('/api/ai/ask', { method: 'POST', body: { ...body(), preview: true } });
      $('#aout').innerHTML = String(h`<div class="panel"><h3 style="margin-top:0">This would be sent to ${r.sent.provider}</h3>${r.sources.length ? h`<div class="list">${r.sources.map((s) => h`<div class="li"><span class="tag">${s.type || s.kind}</span><span class="grow">${src(s)}</span></div>`)}</div><details class="exp"><summary><span class="grow"><span class="title">Exact context</span></span></summary><div class="body"><pre class="code" style="padding:var(--s3);white-space:pre-wrap;max-height:300px;overflow:auto">${r.context}</pre></div></details>` : ui.empty('No matching records. Nothing would be sent.')}${showSent(r.sent)}</div>`); } finally { busy(false); } });
    const ask = act(async () => {
      const b = body(); if (!b.question.trim()) { toast('Type a question first', true); return; }
      rid = 'r' + Date.now(); busy(true, 'Thinking…');
      try { const r = await api('/api/ai/ask', { method: 'POST', body: { ...b, request_id: rid } });
        $('#aout').innerHTML = String(h`<div class="panel"><div class="md" style="max-width:none;white-space:pre-wrap">${r.answer}</div>${r.insufficient ? h`<p class="hint">Not enough information in your records.</p>` : ''}${r.sources.length ? h`<h3>Sources</h3><div class="list">${r.sources.map((s) => h`<div class="li"><span class="tag ${r.cited?.includes(s.n) ? 'ok' : ''}">${r.cited?.includes(s.n) ? 'cited' : 'retrieved'}</span><span class="grow">${src(s)}</span></div>`)}</div>` : ''}${showSent(r.sent)}<p class="hint">${r.provider} · ${r.model}. AI can be wrong; check the sources.</p>
          <div class="row"><button class="sm" id="aprop" type="button">Propose memories from this answer</button></div></div>`);
        $('#aprop').onclick = () => { AI_PRESET = { text: `Question: ${b.question}\n\nAnswer: ${r.answer}` }; go('assistant', 'propose'); };
      } catch (e) { $('#aout').innerHTML = String(ui.error(e.message)); } finally { busy(false); } });
    $('#aask').onclick = ask; $('#aq').addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); ask(); } });
    $('#acancel').onclick = () => { api('/api/ai/cancel', { method: 'POST', body: { request_id: rid } }).catch(() => {}); $('#astat').textContent = 'Cancelling…'; };
    return;
  }

  if (tab === 'propose') {
    const preset = AI_PRESET; AI_PRESET = null;
    const sess = (await api('/api/sessions?limit=20').catch(() => ({ sessions: [] }))).sessions;
    M(h`${head}${noProv ? needProvider() : h`<div class="panel"><p class="dim" style="margin-top:0">The model reads the text and proposes memories. Every proposal needs a quote from the text, is checked for duplicates and conflicts, and waits in the Memory Inbox for your approval. Unsupported claims are dropped.</p>
      <div class="row"><label class="f">Provider ${provSel('xv')}</label><label class="f">Extract<select id="xk" aria-label="What to extract"><option value="memories">Durable memories</option><option value="decisions">Decisions</option><option value="tasks">Tasks</option></select></label>
        <label class="f">Project<select id="xp" aria-label="Project"><option value="">None</option>${projects.map((p) => h`<option value="${p.slug}">${p.name}</option>`)}</select></label>
        <label class="f">Or from a session<select id="xs" aria-label="Session"><option value="">—</option>${sess.map((s) => h`<option value="${s.id}">${s.objective.slice(0, 50)}</option>`)}</select></label></div>
      <textarea id="xt" rows="8" aria-label="Text to extract from" placeholder="Paste notes, meeting minutes, an article excerpt…" style="margin-top:var(--s3);font-family:var(--sans);font-size:13px">${preset?.text ?? ''}</textarea>
      <div class="row" style="margin-top:var(--s3)"><button class="primary" id="xgo" type="button">Propose</button><button id="xcancel" type="button" hidden>Cancel</button><span class="hint" id="xstat"></span></div></div><div id="xout"></div>`}`);
    if (noProv) return; if (preset?.neuron) { $('#xt').placeholder = 'Using the selected memory…'; $('#xt').dataset.neuron = preset.neuron; }
    let rid = '';
    $('#xgo').onclick = act(async () => {
      rid = 'x' + Date.now(); $('#xgo').disabled = true; $('#xcancel').hidden = false; $('#xstat').textContent = 'Reading…';
      try { const r = await api('/api/ai/propose', { method: 'POST', body: { request_id: rid, kind: $('#xk').value, provider: $('#xv').value, project: $('#xp').value || undefined, text: $('#xt').value || undefined, session: $('#xs').value || undefined, neuron: $('#xt').dataset.neuron && !$('#xt').value ? $('#xt').dataset.neuron : undefined } });
        counts.inbox = (counts.inbox || 0) + r.proposals.length; refreshChrome();
        $('#xout').innerHTML = String(h`<div class="panel"><b>${r.proposals.length} proposal(s)</b> from ${r.source} via ${r.provider} · ${r.model}${r.dropped_unsupported ? h` <span class="faint">· ${r.dropped_unsupported} dropped: not supported by the text</span>` : ''}
          ${r.proposals.length ? h`<div class="list">${r.proposals.map((p) => h`<div class="li"><span class="tag">${p.type}</span><span class="grow">${p.title}<span class="sec">“${(p.evidence || [''])[0]}” · confidence ${Math.round((p.confidence ?? 0) * 100)}%${p.duplicates.length ? ' · possible duplicate' : ''}${p.conflicts.length ? ' · conflict' : ''}</span></span></div>`)}</div><a class="btn" href="#/inbox">Review in Memory Inbox</a>` : ui.empty('Nothing in the text qualified.')}</div>`);
      } catch (e) { $('#xout').innerHTML = String(ui.error(e.message)); } finally { $('#xgo').disabled = false; $('#xcancel').hidden = true; $('#xstat').textContent = ''; } });
    $('#xcancel').onclick = () => api('/api/ai/cancel', { method: 'POST', body: { request_id: rid } }).catch(() => {});
    return;
  }

  // providers now live under AI Connections
  if (tab === 'providers') { location.replace('#/ai/providers'); return; }
  // (legacy providers panel below is unreachable)
  const kindInfo = Object.fromEntries(cfg.kinds.map((k) => [k.kind, k]));
  const dlg = async (p) => {
    const edit = !!p; let models = [];
    if (p) models = await api(`/api/ai/providers/${p.id}/models`).then((r) => r.models).catch(() => []);
    const r = await ui.form({ title: edit ? `Edit ${p.name}` : 'Add AI provider', ok: edit ? 'Save' : 'Add provider', wide: true,
      intro: 'Keys are stored in the macOS Keychain and are never shown again. After saving, use Test to make a real request.',
      fields: [
        { name: 'kind', label: 'Provider', type: 'select', value: p?.kind || 'ollama', options: cfg.kinds.map((k) => [k.kind, k.label]) },
        { name: 'name', label: 'Name', type: 'text', required: true, value: p?.name || '' },
        { name: 'endpoint', label: 'Endpoint', type: 'text', value: p?.endpoint || '', hint: 'Leave blank for the provider default. Local: http://127.0.0.1:11434 (Ollama), http://127.0.0.1:1234/v1 (LM Studio).' },
        { name: 'api_key', label: edit && p.has_key ? 'API key (saved — leave blank to keep)' : 'API key', type: 'password', hint: 'Not needed for local providers.' },
        { name: 'model', label: 'Model', type: models.length ? 'select' : 'text', options: [['', 'Choose…'], ...models.map((m) => [m, m])], value: p?.model || '', hint: models.length ? '' : 'Type a model name, or save and use “Fetch models”.' },
        { name: 'allow_cloud', label: 'Data sharing', type: 'checkbox', value: !!p?.allow_cloud, hint: 'Allow sending selected records to this provider (required for cloud providers; shown before every request via Preview).' },
      ], submit: async (v) => { const body = { ...(edit ? { id: p.id } : {}), kind: v.kind, name: v.name, endpoint: v.endpoint || (kindInfo[v.kind].endpoint || ''), model: v.model || undefined, allow_cloud: v.allow_cloud, ...(v.api_key ? { api_key: v.api_key } : {}) }; if (!body.endpoint) throw new Error('This provider type needs an endpoint'); return api('/api/ai/providers', { method: 'POST', body }); } });
    if (r) { toast('Provider saved'); EXTRA_VIEWS.assistant('providers'); }
  };
  M(h`${head}<div class="row" style="margin-bottom:var(--s3)"><button class="primary" id="padd" type="button">Add provider</button></div>
    ${cfg.providers.length ? h`<div class="list">${cfg.providers.map((p) => h`<div class="li" data-p="${p.id}"><span class="grow"><b>${p.name}</b> <span class="tag">${p.label}</span>${p.id === cfg.default ? h`<span class="tag ok">default</span>` : ''}${p.cloud ? h`<span class="tag warn">cloud${p.allow_cloud ? ' · sharing allowed' : ' · sharing off'}</span>` : h`<span class="tag">local</span>`}<span class="sec mono-wrap">${p.endpoint} · model: ${p.model || 'not set'} · key: ${p.has_key ? 'saved' : 'none'}</span><span class="sec" id="st-${p.id}"></span></span>
      <span class="row" style="flex:none"><button class="sm" data-a="test" type="button">Test</button><button class="sm" data-a="edit" type="button">Edit</button>${p.id !== cfg.default ? h`<button class="sm" data-a="def" type="button">Make default</button>` : ''}<button class="sm danger" data-a="rm" type="button">Remove</button></span></div>`)}</div>
      <h2>Per-feature models <span class="faint">which provider each feature uses</span></h2><div class="row"><label class="f">Ask<select id="fa" aria-label="Provider for Ask">${cfg.providers.map((p) => h`<option value="${p.id}" ${p.id === (cfg.features.ask || cfg.default) ? 'selected' : ''}>${p.name}</option>`)}</select></label>
        <label class="f">Memory extraction<select id="fx" aria-label="Provider for extraction">${cfg.providers.map((p) => h`<option value="${p.id}" ${p.id === (cfg.features.extract || cfg.default) ? 'selected' : ''}>${p.name}</option>`)}</select></label></div>` : ui.empty('No providers yet. Add Ollama or LM Studio to run models on this computer, or add a cloud provider with your own API key.', true)}
    <h2>Automatic capture <span class="faint">off by default; always proposals, never direct writes</span></h2>
    <label class="chk"><input type="checkbox" id="aauto" ${cfg.auto?.sessions ? 'checked' : ''} ${cfg.providers.length ? '' : 'disabled'}> When a session ends, propose memories from it using the default provider${cfg.providers.find((p) => p.id === cfg.default)?.cloud ? ' (cloud: the session text is sent to that provider)' : ''}</label>
    <div class="list" style="margin-top:var(--s3)"><div class="li"><span class="tag ok">available</span><span class="grow">Files in inbox/raw<span class="sec">Processed into proposals when you press Process in the Memory Inbox or by an automation (inbox.raw event).</span></span></div>
      <div class="li"><span class="tag ok">available</span><span class="grow">Phone captures<span class="sec">Arrive through sync as inbox/raw files and become typed proposals.</span></span></div>
      <div class="li"><span class="tag ok">available</span><span class="grow">Browser extension<span class="sec">Saves pages and selections you choose as proposals.</span></span></div></div>
    <p class="hint">A provider is shown as connected only after a real test request succeeds. Nothing is shared with a cloud provider unless you turn on sharing for it.</p>`);
  $('#padd').onclick = () => dlg();
  document.querySelectorAll('[data-p] [data-a]').forEach((b) => (b.onclick = act(async () => {
    const id = b.closest('[data-p]').dataset.p, p = cfg.providers.find((x) => x.id === id), a = b.dataset.a;
    if (a === 'edit') return dlg(p);
    if (a === 'def') { await api('/api/ai/defaults', { method: 'PUT', body: { default: id } }); return EXTRA_VIEWS.assistant('providers'); }
    if (a === 'rm') { if (!await ui.confirm(`Remove ${p.name}?`, 'Its saved key is deleted from the Keychain. Your records are not affected.', { ok: 'Remove', danger: true })) return; await api('/api/ai/providers/' + id, { method: 'DELETE' }); return EXTRA_VIEWS.assistant('providers'); }
    const st = $('#st-' + id); st.textContent = 'Testing…'; b.disabled = true;
    try { const r = await api(`/api/ai/providers/${id}/test`, { method: 'POST' });
      st.innerHTML = String(r.ok ? h`<span class="ok">Connected in ${r.ms} ms · ${r.models.length} model(s)${r.model_ok === false ? ' · the selected model was not found' : ''}</span>` : h`<span class="err">Failed: ${r.error}</span>`);
      if (r.ok && !p.model && r.models.length) st.innerHTML += String(h` <a data-pickm="${id}">Choose a model</a>`);
      st.querySelector('[data-pickm]')?.addEventListener('click', async () => { const m = await ui.form({ title: 'Choose a model', fields: [{ name: 'model', label: 'Model', type: 'select', options: r.models.map((x) => [x, x]) }], submit: (v) => api('/api/ai/providers', { method: 'POST', body: { id, model: v.model } }) }); if (m) EXTRA_VIEWS.assistant('providers'); });
    } finally { b.disabled = false; } })));
  if ($('#aauto')) $('#aauto').onchange = act(async () => { await api('/api/ai/defaults', { method: 'PUT', body: { auto: { sessions: $('#aauto').checked } } }); toast($('#aauto').checked ? 'Automatic session capture on' : 'Automatic session capture off'); });
  if ($('#fa')) { $('#fa').onchange = act(async () => { await api('/api/ai/defaults', { method: 'PUT', body: { features: { ask: $('#fa').value } } }); toast('Saved'); }); $('#fx').onchange = act(async () => { await api('/api/ai/defaults', { method: 'PUT', body: { features: { extract: $('#fx').value } } }); toast('Saved'); }); }
};
