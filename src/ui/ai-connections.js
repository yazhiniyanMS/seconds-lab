'use strict';
/* AI Connections tabs backed by real services:
   providers  — AI providers used INSIDE BrainOS (wizard, test = real request, keys write-only in the Keychain)
   assistant  — status and data-sharing controls for the assistant
   agents     — MCP clients that connect TO BrainOS (detect, install, real test, revoke, tool-call history)
   activity   — every recorded MCP tool call and AI request */
const AI_NEW = {};
(() => {
  const chip = (ok, on, off, ts) => h`<span class="tag ${ok ? 'ok' : ''}" title="${ts || ''}">${ok ? on : off}${ts ? ' · ' + String(ts).slice(0, 16).replace('T', ' ') : ''}</span>`;

  /* ---------------- AI Providers ---------------- */
  AI_NEW.providers = async (header) => {
    const cfg = await api('/api/ai/providers');
    M(h`${header}<div class="row" style="margin-bottom:var(--s3)"><button class="primary" id="padd" type="button">Add provider</button><a class="btn ghost" href="#/assistant">Open Assistant</a></div>
      ${cfg.providers.length ? h`<div class="list">${cfg.providers.map((p) => h`<div class="li" data-p="${p.id}"><span class="grow"><b>${p.name}</b> <span class="tag">${p.label}</span>${p.id === cfg.default ? h`<span class="tag ok">default</span>` : ''}${!p.enabled ? h`<span class="tag warn">not finished</span>` : ''}${p.cloud ? h`<span class="tag warn">cloud · sharing ${p.allow_cloud ? 'allowed' : 'off'}</span>` : h`<span class="tag">local</span>`}
        <span class="sec mono-wrap">${p.endpoint} · model: ${p.model || 'not set'} · credentials: ${p.has_key ? 'saved in Keychain' : KINDS_NEEDS(cfg, p) ? 'MISSING' : 'not needed'}</span><span class="sec" id="st-${p.id}">Status unknown until tested.</span></span>
        <span class="row" style="flex:none"><button class="sm" data-a="test" type="button">Test</button><button class="sm" data-a="edit" type="button">Edit</button>${p.id !== cfg.default && p.enabled ? h`<button class="sm" data-a="def" type="button">Set default</button>` : ''}<button class="sm danger" data-a="rm" type="button">Remove</button></span></div>`)}</div>
        <h2>Per-feature provider</h2><div class="row"><label class="f">Ask<select id="fa" aria-label="Provider for Ask">${cfg.providers.filter((p) => p.enabled).map((p) => h`<option value="${p.id}" ${p.id === (cfg.features.ask || cfg.default) ? 'selected' : ''}>${p.name}</option>`)}</select></label>
          <label class="f">Memory extraction<select id="fx" aria-label="Provider for extraction">${cfg.providers.filter((p) => p.enabled).map((p) => h`<option value="${p.id}" ${p.id === (cfg.features.extract || cfg.default) ? 'selected' : ''}>${p.name}</option>`)}</select></label></div>` : ui.emptyState({ title: 'Connect an AI provider to use AI inside BrainOS', body: 'Run a model on this computer (Ollama, LM Studio) or use Claude or OpenAI with your own API key. Nothing counts as connected until a real test request succeeds.', primary: { label: 'Add AI provider', run: 'provider' }, secondary: { label: 'How to connect an AI provider', help: 'ai-connect' } })}
      <p class="hint">Status is shown only from a real request. Credentials are stored in the macOS Keychain, are never displayed again, and never appear in logs or error messages.</p>`);
    $('#padd').onclick = () => wizard(cfg);
    document.querySelectorAll('[data-p] [data-a]').forEach((b) => (b.onclick = act(async () => {
      const id = b.closest('[data-p]').dataset.p, p = cfg.providers.find((x) => x.id === id), a = b.dataset.a;
      if (a === 'edit') return wizard(cfg, p);
      if (a === 'def') { await api('/api/ai/defaults', { method: 'PUT', body: { default: id } }); return AI_NEW.providers(header); }
      if (a === 'rm') { if (!await ui.confirm(`Disconnect ${p.name}?`, 'Its saved key is deleted from the Keychain. Your records are not affected.', { ok: 'Disconnect', danger: true })) return; await api('/api/ai/providers/' + id, { method: 'DELETE' }); return AI_NEW.providers(header); }
      const st = $('#st-' + id); st.textContent = 'Testing with a real request…'; b.disabled = true;
      try { const r = await api(`/api/ai/providers/${id}/test`, { method: 'POST', body: { chat: !!p.model } });
        st.innerHTML = String(r.ok ? h`<span class="ok">Connected in ${r.ms} ms · ${r.models.length} model(s)${r.chat_ok ? h` · model replied “${r.reply}”` : p.model ? '' : ' · choose a model to test generation'}${r.model_ok === false ? ' · the saved model was not found in the list' : ''}</span>` : h`<span class="err">Failed: ${r.error}</span>`);
      } finally { b.disabled = false; } })));
    if ($('#fa')) { $('#fa').onchange = act(async () => { await api('/api/ai/defaults', { method: 'PUT', body: { features: { ask: $('#fa').value } } }); toast('Saved'); }); $('#fx').onchange = act(async () => { await api('/api/ai/defaults', { method: 'PUT', body: { features: { extract: $('#fx').value } } }); toast('Saved'); }); }
  };
  const KINDS_NEEDS = (cfg, p) => cfg.kinds.find((k) => k.kind === p.kind)?.needsKey;

  /* 7-step connection wizard (edit mode skips straight to credentials). Cancelling removes a half-created provider. */
  async function wizard(cfg, existing) {
    const S = { step: existing ? 3 : 1, kind: existing?.kind || '', name: existing?.name || '', endpoint: existing?.endpoint || '', key: '', model: existing?.model || '', models: [], id: existing?.id || '', created: false, test: null, share: !!existing?.allow_cloud, makeDefault: !existing, err: '', busy: false };
    const info = () => cfg.kinds.find((k) => k.kind === S.kind);
    const d = document.createElement('dialog'); d.className = 'dlg formdlg wide'; document.body.append(d);
    const STEPS = ['Provider', 'Authentication', 'Credentials', 'Model', 'Test', 'Save', 'Use'];
    const close = async (keep) => { if (S.created && !keep && !existing) await api('/api/ai/providers/' + S.id, { method: 'DELETE' }).catch(() => {}); d.close(); d.remove(); };
    d.addEventListener('cancel', (e) => { e.preventDefault(); close(S.step >= 7); });
    const draw = () => {
      const k = info();
      let body = '';
      if (S.step === 1) body = String(h`<p class="dim">Choose what BrainOS should connect to.</p><div class="stack">${cfg.kinds.map((x) => h`<label class="li wzk" style="cursor:pointer"><input type="radio" name="wk" value="${x.kind}" ${S.kind === x.kind ? raw('checked') : ''}><span class="grow"><b>${x.label}</b><span class="sec">${x.cloud ? 'Cloud: selected records are sent to the provider only when you allow it.' : 'Runs on this computer.'}</span></span></label>`)}</div>`);
      if (S.step === 2) body = String(h`<p><b>${k.label}</b></p><div class="list"><div class="li"><input type="radio" checked disabled><span class="grow">${k.auth}<span class="sec">${k.auth_note}</span></span></div>${k.cloud ? h`<div class="li"><input type="radio" disabled><span class="grow faint">Sign in with an account (OAuth / subscription)<span class="sec">Not available: ${k.label} does not offer sign-in for third-party applications, so BrainOS does not pretend to.</span></span></div>` : ''}</div>`);
      if (S.step === 3) body = String(h`<div class="stack"><div class="f"><label for="wn">Name</label><input id="wn" value="${S.name || k.label}"></div><div class="f"><label for="we">Endpoint</label><input id="we" value="${S.endpoint || k.endpoint}" placeholder="http://127.0.0.1:11434"><span class="hint">${k.endpoint ? 'Default shown; change it only if you use a proxy or another host.' : 'Required for this provider type.'}</span></div>
        ${k.needsKey || k.kind === 'openai-compatible' ? h`<div class="f"><label for="wk2">API key ${k.needsKey ? '' : '(optional)'}</label><input id="wk2" type="password" autocomplete="new-password" placeholder="${existing?.has_key ? 'Saved — leave blank to keep' : 'Paste your API key'}"><span class="hint">Stored in the macOS Keychain. It is never shown again.</span></div>` : ''}</div>`);
      if (S.step === 4) body = String(S.models.length ? h`<p class="dim">${S.models.length} model(s) available from ${S.name}.</p><div class="f"><label for="wm">Model</label><select id="wm">${S.models.map((m) => h`<option ${m === S.model ? 'selected' : ''}>${m}</option>`)}</select></div>` : h`<div class="notice">${S.err || 'No models were returned.'}</div><div class="f" style="margin-top:var(--s3)"><label for="wm2">Type a model name</label><input id="wm2" value="${S.model}" placeholder="e.g. llama3.2"></div>`);
      if (S.step === 5) body = String(h`<p class="dim">BrainOS will make real requests to ${S.endpoint}: list models, then ask <b>${S.model}</b> to reply “ok”.</p>${S.test ? (S.test.ok ? h`<div class="notice ok"><b>Connected</b> in ${S.test.ms} ms · ${S.test.models.length} model(s) · the model replied “${S.test.reply}”.</div>` : h`<div class="notice err"><b>Test failed:</b> ${S.test.error}</div>`) : ''}<div class="row"><button type="button" id="wtest" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Testing…' : S.test ? 'Test again' : 'Run test'}</button></div>`);
      if (S.step === 6) body = String(h`<div class="kv"><div>Provider</div><div>${k.label}</div><div>Name</div><div>${S.name}</div><div>Endpoint</div><div class="mono-wrap">${S.endpoint}</div><div>Model</div><div>${S.model}</div><div>Credentials</div><div>${S.key || existing?.has_key ? 'In Keychain' : 'none'}</div></div>
        ${k.cloud ? h`<label class="chk" style="margin-top:var(--s3)"><input type="checkbox" id="wsh" ${S.share ? 'checked' : ''}> Allow sending selected records to ${k.label} (you still see exactly what is sent before each request via Preview)</label>` : h`<p class="hint">This provider runs on this computer; records never leave it.</p>`}<label class="chk" style="margin-top:var(--s2)"><input type="checkbox" id="wdf" ${S.makeDefault ? 'checked' : ''}> Make this the default provider</label>`);
      if (S.step === 7) body = String(h`<div class="notice ok"><b>${S.name} is connected and saved.</b></div><p class="dim">Open the Assistant to ask a question about your memories, or ask it to propose memories from text.</p>`);
      d.innerHTML = String(h`<form method="dialog" novalidate><h3>${existing ? 'Edit provider' : 'Add AI provider'} <span class="faint" style="font-weight:400">Step ${S.step} of 7 · ${STEPS[S.step - 1]}</span></h3>${raw(body)}<div class="field-err" role="alert">${S.step === 3 || S.step === 6 ? S.err : ''}</div>
        <div class="acts"><button type="button" id="wc">${S.step === 7 ? 'Close' : 'Cancel'}</button>${S.step > 1 && S.step < 7 ? h`<button type="button" id="wb">Back</button>` : ''}${S.step === 7 ? h`<a class="btn" href="#/assistant" id="wgo">Open Assistant</a>` : h`<button class="primary" id="wn_" type="submit" ${S.busy || (S.step === 1 && !S.kind) || (S.step === 5 && !S.test?.ok) ? 'disabled' : ''}>${S.step === 6 ? 'Save connection' : S.step === 5 ? 'Next' : 'Next'}</button>`}</div></form>`);
      d.querySelector('#wc').onclick = () => close(S.step >= 7);
      if (d.querySelector('#wgo')) d.querySelector('#wgo').onclick = () => close(true);
      d.querySelectorAll('[name=wk]').forEach((r) => (r.onchange = () => { S.kind = r.value; S.name = ''; S.endpoint = ''; draw(); }));
      if (d.querySelector('#wb')) d.querySelector('#wb').onclick = () => { S.err = ''; S.step = S.step === 3 && existing ? 3 : S.step - 1; draw(); };
      if (d.querySelector('#wtest')) d.querySelector('#wtest').onclick = async () => { S.busy = true; S.test = null; draw(); try { S.test = await api(`/api/ai/providers/${S.id}/test`, { method: 'POST', body: { chat: true } }); } catch (e) { S.test = { ok: false, error: e.message }; } S.busy = false; draw(); };
      d.querySelector('form').onsubmit = async (e) => { e.preventDefault(); await next(); };
    };
    const next = async () => {
      S.err = ''; const k = info();
      try {
        if (S.step === 1) { if (!S.kind) return; S.step = 2; }
        else if (S.step === 2) S.step = 3;
        else if (S.step === 3) {
          S.name = d.querySelector('#we') && d.querySelector('#wn').value.trim(); S.endpoint = d.querySelector('#we').value.trim(); S.key = d.querySelector('#wk2')?.value || '';
          if (!S.name) throw new Error('Give the connection a name'); if (!S.endpoint) throw new Error('Enter the endpoint');
          if (k.needsKey && !S.key && !existing?.has_key) throw new Error(`${k.label} needs an API key`);
          const r = await api('/api/ai/providers', { method: 'POST', body: { ...(S.id ? { id: S.id } : {}), kind: S.kind, name: S.name, endpoint: S.endpoint, ...(S.key ? { api_key: S.key } : {}), ...(existing ? {} : { enabled: false }), ...(S.model ? { model: S.model } : {}) } });
          S.id = r.id; S.created = !existing; S.key = S.key ? '(saved)' : '';
          S.models = []; S.err = ''; try { S.models = (await api(`/api/ai/providers/${S.id}/models`)).models; } catch (e) { S.err = `Could not list models: ${e.message}`; }
          if (S.models.length && !S.models.includes(S.model)) S.model = S.models[0]; S.step = 4;
        }
        else if (S.step === 4) { S.model = d.querySelector('#wm')?.value || d.querySelector('#wm2')?.value.trim(); if (!S.model) throw new Error('Choose or type a model'); await api('/api/ai/providers', { method: 'POST', body: { id: S.id, model: S.model } }); S.test = null; S.step = 5; }
        else if (S.step === 5) { if (!S.test?.ok) return; S.step = 6; }
        else if (S.step === 6) {
          S.share = d.querySelector('#wsh')?.checked ?? false; S.makeDefault = d.querySelector('#wdf').checked;
          await api('/api/ai/providers', { method: 'POST', body: { id: S.id, enabled: true, allow_cloud: S.share } });
          if (S.makeDefault) await api('/api/ai/defaults', { method: 'PUT', body: { default: S.id } });
          S.step = 7; toast('Connection saved');
        }
      } catch (e) { S.err = e.message; }
      draw();
    };
    d.showModal(); draw();
    d.addEventListener('close', () => { if (location.hash.startsWith('#/ai')) AI_NEW.providers && V.ai('providers'); });
  }

  /* ---------------- AI Assistant tab ---------------- */
  AI_NEW.assistant = async (header) => {
    const [cfg, audit] = await Promise.all([api('/api/ai/providers'), api('/api/audit?limit=200').catch(() => [])]);
    const def = cfg.providers.find((p) => p.id === cfg.default), recent = audit.filter((e) => e.action.startsWith('ai.')).slice(-6).reverse();
    M(h`${header}${def && def.enabled ? h`<div class="statusrow"><div><div class="k">Default provider</div><div class="v">${def.name}</div><div class="s">${def.cloud ? 'cloud' : 'this computer'} · model ${def.model || 'not set'}</div></div><div><div class="k">Records leave this computer</div><div class="v ${def.cloud && def.allow_cloud ? 'warn' : ''}">${def.cloud ? (def.allow_cloud ? 'Only when you ask, after allowing' : 'No — sharing is off') : 'Never'}</div><div class="s">Preview shows the exact records first</div></div><div><div class="k">Private (sensitive) records</div><div class="v">${def.cloud ? 'Never sent' : 'Only if you tick the box'}</div><div class="s">secret records are never sent</div></div></div>
      <div class="row" style="margin:var(--s4) 0"><a class="btn" href="#/assistant">Ask a question</a><a class="btn ghost" href="#/assistant/propose">Propose memories from text</a></div>` : ui.empty(h`No working provider. <a href="#/ai/providers">Connect one</a> first.`, true)}
      <h2>Data sharing by provider</h2>${cfg.providers.length ? h`<div class="list">${cfg.providers.map((p) => h`<div class="li"><span class="grow"><b>${p.name}</b><span class="sec">${p.cloud ? 'Cloud provider' : 'Local provider'}</span></span>${p.cloud ? h`<label class="chk"><input type="checkbox" data-share="${p.id}" ${p.allow_cloud ? 'checked' : ''}> Allow sending selected records</label>` : h`<span class="tag">stays on this computer</span>`}</div>`)}</div>` : ui.empty('No providers.')}
      <h2>Recent assistant requests <span class="faint">from the audit log (question text is never logged)</span></h2>${recent.length ? h`<div class="list">${recent.map((e) => h`<div class="li"><span class="mono faint" style="width:110px;flex:none">${e.at.slice(5, 16).replace('T', ' ')}</span><span class="grow">${e.action.replace('ai.', '')} <span class="sec">${e.detail || ''}</span></span></div>`)}</div>` : ui.empty('No assistant requests yet.')}`);
    document.querySelectorAll('[data-share]').forEach((c) => (c.onchange = act(async () => { await api('/api/ai/providers', { method: 'POST', body: { id: c.dataset.share, allow_cloud: c.checked } }); toast(c.checked ? 'Sharing allowed for this provider' : 'Sharing turned off'); })));
  };

  /* ---------------- MCP Agents ---------------- */
  AI_NEW.agents = async (header) => {
    const { clients } = await api('/api/mcp/agents');
    M(h`${header}<p class="dim" style="margin-top:0">These are programs that connect <b>to</b> BrainOS (over MCP) to read and propose memories. Each status below comes from separate evidence; “connected” and “used” appear only when the client itself did it.</p>
      <div class="list">${clients.map((c) => h`<div class="li agentrow" data-c="${c.id}" style="flex-wrap:wrap"><span class="grow" style="min-width:260px"><b>${c.name}</b> <span class="faint">agent “${c.agent}”</span>${c.revoked ? h` <span class="tag err">access revoked</span>` : ''}
          <span class="sec" style="display:flex;gap:var(--s1);flex-wrap:wrap;margin-top:var(--s1)">${chip(c.detected, 'Config detected', 'No config')} ${c.installed_at && !c.detected ? h`<span class="tag warn">Installed earlier, config no longer found</span>` : chip(c.installed, 'Installed by BrainOS', 'Not installed', c.installed_at)} ${chip(!!c.tested, 'Tested by BrainOS', 'Not tested', c.tested)} ${chip(!!c.last_connect, 'Client connected', 'Never connected', c.last_connect)} ${chip(!!c.last_success, 'Tool call succeeded', 'No tool calls', c.last_success?.at)}</span>
          <span class="sec">${c.last_success ? `Last successful interaction: ${c.last_success.tool}, ${String(c.last_success.at).slice(0, 16).replace('T', ' ')} · ${c.calls} call(s)${c.denied ? `, ${c.denied} denied` : ''}` : 'No successful tool call from this client yet.'}${c.config_error ? ' · ' + c.config_error : ''}</span></span>
        <span class="row" style="flex:none">${c.installed ? h`<button class="sm" data-a="uninstall" type="button">Disconnect</button>` : c.can_install ? h`<button class="sm primary" data-a="install" type="button">Connect</button>` : ''}
          <button class="sm" data-a="test" type="button" ${c.id === 'generic' || c.kind === 'manual' && !c.installed ? '' : ''}>Test connection</button>${c.revoked ? h`<button class="sm" data-a="restore" type="button">Restore access</button>` : h`<button class="sm danger" data-a="revoke" type="button">Revoke access</button>`}<button class="sm ghost" data-a="more" type="button">Details</button></span>
        <div class="agentdetail" hidden style="flex-basis:100%"></div></div>`)}</div>
      <p class="hint">Revoking sets this agent to no read and no write in the permissions file; it takes effect on the very next call. Agent names are attribution from the configuration, not authentication.</p>`);
    const reload = () => AI_NEW.agents(header);
    document.querySelectorAll('.agentrow [data-a]').forEach((b) => (b.onclick = act(async () => {
      const row = b.closest('.agentrow'), id = row.dataset.c, c = clients.find((x) => x.id === id), a = b.dataset.a;
      if (a === 'install') { const where = c.kind === 'cli' ? 'by running `claude mcp add` (user scope)' : `in ${c.config_file}`; if (!await ui.confirm(`Connect ${c.name}?`, `BrainOS will add a “brainos” MCP server ${where}. Existing settings are kept and a backup is made. Nothing else is changed.`, { ok: 'Connect' })) return; await api(`/api/mcp/agents/${id}/install`, { method: 'POST', body: { confirm: true } }); toast(`${c.name}: configuration written. Restart the client to load it.`); return reload(); }
      if (a === 'uninstall') { if (!await ui.confirm(`Disconnect ${c.name}?`, 'Removes the brainos entry from its configuration (a backup is made). Memories are not affected.', { ok: 'Disconnect', danger: true })) return; await api(`/api/mcp/agents/${id}/uninstall`, { method: 'POST' }); return reload(); }
      if (a === 'revoke') { if (!await ui.confirm(`Revoke ${c.name}?`, 'Every tool call from this agent will be denied until you restore access.', { ok: 'Revoke', danger: true })) return; await api(`/api/mcp/agents/${id}/revoke`, { method: 'POST' }); return reload(); }
      if (a === 'restore') { await api(`/api/mcp/agents/${id}/restore`, { method: 'POST' }); return reload(); }
      const det = row.querySelector('.agentdetail');
      if (a === 'test') { det.hidden = false; det.innerHTML = String(ui.loading('Launching the configured command and calling memory_search…')); b.disabled = true;
        try { const r = await api(`/api/mcp/agents/${id}/test`, { method: 'POST' }); const keepHtml = String(h`<div class="notice ${r.ok ? 'ok' : 'err'}"><b>${r.ok ? 'Passed' : 'Failed'}</b> · ${r.note}</div><div class="list">${r.steps.map((s) => h`<div class="li"><span class="tag ${s.ok ? 'ok' : 'err'}">${s.ok ? 'ok' : 'failed'}</span><span class="grow">${s.name}${s.detail ? h`<span class="sec err">${s.detail}</span>` : ''}</span><span class="meta">${s.ms} ms</span></div>`)}</div>`); await reload(); const nd = document.querySelector(`.agentrow[data-c="${id}"] .agentdetail`); nd.hidden = false; nd.innerHTML = keepHtml; }
        finally { b.disabled = false; } return; }
      if (a === 'more') { if (!det.hidden) { det.hidden = true; return; } det.hidden = false; const x = await api(`/api/mcp/agents/${id}`);
        det.innerHTML = String(h`<h3>How to connect</h3><p class="dim">${x.note} ${x.docs}</p>${x.config.json ? ui.code(x.config.file || 'JSON', JSON.stringify(x.config.json, null, 2)) : x.config.toml ? ui.code(x.config.file, x.config.toml) : x.config.command ? ui.code('Run in a terminal', x.config.command, { wrap: true }) : ''}
          <h3>Recent tool calls</h3>${x.history.length ? h`<div class="list">${x.history.map((e) => h`<div class="li"><span class="tag ${e.outcome === 'ok' ? 'ok' : e.outcome === 'denied' ? 'err' : ''}">${e.outcome}</span><span class="grow mono-wrap">${e.tool}${e.target ? h` <span class="faint">${e.target}</span>` : ''}${e.by_brainos_test ? h` <span class="tag">BrainOS test</span>` : ''}</span><span class="meta">${e.at.slice(5, 16).replace('T', ' ')}</span></div>`)}</div>` : ui.empty('No tool calls from this agent yet.')}`); }
    })));
  };

  /* ---------------- Activity ---------------- */
  AI_NEW.activity = async (header) => {
    const rows = (await api('/api/audit?limit=500')).filter((e) => /^(mcp|ai)\./.test(e.action)).reverse().slice(0, 150);
    const actors = [...new Set(rows.map((r) => r.actor))].sort();
    M(h`${header}<div class="row" style="margin-bottom:var(--s3)"><select id="aa" aria-label="Agent"><option value="">All agents</option>${actors.map((a) => h`<option>${a}</option>`)}</select><select id="ar" aria-label="Result"><option value="">All results</option><option>ok</option><option>denied</option><option>error</option><option>proposed</option></select></div><div id="al"></div>`);
    const draw = () => { const a = $('#aa').value, r = $('#ar').value, l = rows.filter((e) => (!a || e.actor === a) && (!r || e.outcome === r));
      $('#al').innerHTML = String(l.length ? h`<div class="list">${l.map((e) => h`<div class="li"><span class="mono faint" style="width:110px;flex:none">${e.at.slice(5, 16).replace('T', ' ')}</span><span class="tag ${e.outcome === 'ok' ? 'ok' : e.outcome === 'denied' || e.outcome === 'error' ? 'err' : ''}">${e.outcome}</span><span class="grow"><b>${e.actor}</b> · <span class="mono-wrap">${e.action}</span>${e.target ? h`<span class="sec mono-wrap">${e.target}</span>` : ''}${e.detail ? h`<span class="sec">${e.detail}</span>` : ''}</span></div>`)}</div>` : ui.empty('No MCP or AI activity recorded yet.', true)); };
    $('#aa').onchange = draw; $('#ar').onchange = draw; draw();
  };
})();
