/*
 * Search & Context workspace: query syntax, modes, grouped results with highlights, paging, history and saved
 * searches (device-local), and an editable context preview. Also the semantic-model settings panel.
 */
(function (root) {
  'use strict';
  const KIND_LABEL = { neuron: 'Memories', manual: 'Manuals', note: 'Notes', project: 'Projects', handoff: 'Sessions' };
  const CATS = ['preferences', 'constraints', 'overview', 'status', 'memories', 'decisions', 'tasks', 'related', 'docs', 'manuals', 'history', 'personal'];

  function mount(host, deps) {
    const { api, go, toast, esc } = deps;
    const $ = (s) => host.querySelector(s);
    let ui = { history: [], saved: [] }, page = 0, last = null, ctxReq = null, destroyed = false;
    const act = (fn) => async (...a) => { try { await fn(...a); } catch (e) { if (e.message !== 'stale' && !destroyed) toast(e.message, true); } };

    host.innerHTML = `
    <div class="s-wrap">
      <div class="s-bar">
        <input id="sq" class="searchbox" placeholder='Search or describe a task — try: project:atlas type:decision "exact phrase" retr* -exclude' aria-label="Search query" autocomplete="off">
        <div class="row s-opts">
          <select id="smode" aria-label="Retrieval mode"><option value="hybrid">Hybrid</option><option value="keyword">Keyword</option><option value="semantic">Semantic</option></select>
          <select id="sproj" aria-label="Project"><option value="">All projects</option></select>
          <select id="skind" aria-label="Kind"><option value="">All kinds</option><option value="neuron">Memories</option><option value="manual">Manuals</option><option value="note">Notes</option><option value="project">Projects</option><option value="handoff">Sessions</option></select>
          <label class="chk"><input type="checkbox" id="shist"> include history</label>
          <button class="primary" id="sgo">Search</button><button id="sctx">Build context</button><button id="ssave" title="Save this search">Save</button>
          <span class="faint" id="sstat"></span>
        </div>
        <div class="row s-chips" id="schips"></div>
      </div>
      <div class="s-main">
        <div id="sres" class="s-res"><div class="s-help faint">
          <b>Query syntax</b>: words (any, stemmed) · <code>"exact phrase"</code> · <code>prefix*</code> · <code>-exclude</code> ·
          <code>project:X</code> <code>type:decision</code> <code>kind:manual</code> <code>person:"Name"</code> <code>tag:T</code> <code>topic:T</code> <code>source:agent</code> <code>status:active</code> <code>since:2026-01</code> <code>until:2026-06</code> <code>is:superseded</code>.
          <br>Hybrid combines keyword, local semantic similarity (if a model is enabled in Settings), entity/alias matching, graph proximity and metadata. Nothing is returned when nothing is relevant.</div></div>
        <aside class="s-side" id="sside"></aside>
      </div>
    </div>`;

    function chips() {
      const box = $('#schips');
      const hist = (ui.history || []).slice(0, 8), saved = ui.saved || [];
      box.innerHTML = (saved.length ? `<span class="faint">Saved:</span>${saved.map((s, i) => `<a class="chip" data-s="${i}">${esc(s.name)}</a><a class="chip-x" data-del="${i}" title="Remove">×</a>`).join('')}` : '')
        + (hist.length ? `<span class="faint">Recent:</span>${hist.map((h) => `<a class="chip" data-h="${esc(h)}">${esc(h.length > 40 ? h.slice(0, 38) + '…' : h)}</a>`).join('')}` : '');
      box.querySelectorAll('[data-h]').forEach((a) => (a.onclick = () => { $('#sq').value = a.dataset.h; run(0); }));
      box.querySelectorAll('[data-s]').forEach((a) => (a.onclick = () => { const s = ui.saved[+a.dataset.s]; $('#sq').value = s.q; $('#smode').value = s.mode || 'hybrid'; $('#sproj').value = s.project || ''; $('#skind').value = s.kind || ''; run(0); }));
      box.querySelectorAll('[data-del]').forEach((a) => (a.onclick = act(async () => { ui.saved.splice(+a.dataset.del, 1); ui = await api('/api/ui-state', { method: 'PUT', body: { saved: ui.saved } }); chips(); })));
    }

    function mark(snippet, hl) {
      let o = '', p = 0;
      for (const [a, b] of hl || []) { o += esc(snippet.slice(p, a)) + '<mark>' + esc(snippet.slice(a, b)) + '</mark>'; p = b; }
      return o + esc(snippet.slice(p));
    }

    async function run(pg) {
      const q = $('#sq').value.trim();
      if (!q) return;
      page = pg;
      const qs = new URLSearchParams({ q, mode: $('#smode').value, project: $('#sproj').value, kinds: $('#skind').value, limit: '20', offset: String(pg * 20), superseded: $('#shist').checked ? '1' : '' });
      const r = await api('/api/search?' + qs);
      last = r; if (typeof markMilestone === 'function' && r.hits) markMilestone('search');
      if (!(ui.history || []).includes(q)) { ui.history = [q, ...(ui.history || [])].slice(0, 30); api('/api/ui-state', { method: 'PUT', body: { history: ui.history } }).catch(() => {}); chips(); }
      $('#sstat').textContent = `${r.total} result(s) · ${r.ms} ms · ${r.mode}${r.semantic === 'active' ? ` · semantic on (${r.semanticCoverage?.embedded}/${r.semanticCoverage?.total})` : r.semantic === 'error' ? ' · semantic unavailable' : r.semantic === 'disabled' ? ' · semantic off' : ''}${r.cached ? ' · cached' : ''}`;
      const groups = {};
      for (const h of r.hits) (groups[h.kind] = groups[h.kind] || []).push(h);
      const ents = r.entities.length ? `<div class="faint">Recognised: ${r.entities.map((e) => `<a data-graph="${esc(e.id)}">${esc(e.name)}</a>${e.via === 'alias' ? ' (alias)' : ''}`).join(', ')}</div>` : '';
      const filt = Object.entries(r.parsed.filters).map(([k, v]) => `<span class="tag">${esc(k)}:${esc(Array.isArray(v) ? v.join(',') : v)}</span>`).join('');
      $('#sres').innerHTML = ents + (filt ? `<div>${filt}</div>` : '') + (r.semantic === 'error' ? `<div class="warn">Semantic search unavailable (${esc(r.semanticError || '')}); showing keyword results.</div>` : '')
        + (r.hits.length ? Object.entries(groups).map(([k, hs]) => `<h2>${esc(KIND_LABEL[k] || k)} <span class="faint">${hs.length}</span></h2><div class="s-list">${hs.map((x) => `
          <div class="s-hit" tabindex="0" data-ref="${esc(x.ref)}">
            <div class="s-top"><span class="score" title="relevance score">${x.score.toFixed(2)}</span>${x.type && x.kind === 'neuron' ? `<span class="tag">${esc(x.type)}</span>` : ''}
              <a class="s-title" data-open="${esc(x.ref)}" data-vpath="${esc(x.path)}" data-kind="${esc(x.kind)}">${esc(x.title)}${x.hierarchy && x.hierarchy.length > 1 ? ` <span class="faint">› ${esc(x.hierarchy.slice(1).join(' › '))}</span>` : x.heading ? ` <span class="faint">› ${esc(x.heading)}</span>` : ''}</a>
              ${x.project ? `<span class="tag">${esc(x.project)}</span>` : ''}${x.status !== 'active' ? `<span class="tag warn">${esc(x.status)}</span>` : ''}${x.unconfirmed ? '<span class="tag warn" title="proposed or low confidence">unverified</span>' : ''}${x.conflicts ? `<span class="tag err" title="${esc(x.conflicts.map((c) => c.title).join('; '))}">contested</span>` : ''}
              <span class="faint s-date">${esc((x.updated || '').slice(0, 10))}</span></div>
            <div class="s-snip">${mark(x.snippet, x.highlights)}</div>
            <div class="s-why faint">${esc(x.why.join(' · '))}${x.lines ? ` · <span class="mono">${esc(x.path)}:${x.lines[0]}-${x.lines[1]}</span>` : ''} · <a data-graph="${esc(x.ref.startsWith('doc:') ? 'doc:' + x.path : x.ref)}">graph</a> · <a data-pin="${esc(x.ref)}">add to context</a></div>
          </div>`).join('')}</div>`).join('')
          + `<div class="row">${page > 0 ? '<button id="sprev">← Previous</button>' : ''}${r.offset + r.hits.length < r.total ? '<button id="snext">More →</button>' : ''}</div>`
          : `<div class="empty">No relevant results for “${esc(q)}”. Nothing is padded in when nothing matches.${r.semantic === 'disabled' ? ' Enabling a local semantic model in Settings finds paraphrases.' : ''}</div>`);
      bindResults();
    }

    function bindResults() {
      host.querySelectorAll('[data-open]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); a.dataset.kind === 'neuron' ? go('neuron', a.dataset.open) : go('vault', a.dataset.vpath); }));
      host.querySelectorAll('[data-graph]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); go('graph', a.dataset.graph); }));
      host.querySelectorAll('[data-pin]').forEach((a) => (a.onclick = act(async (e) => { e.preventDefault(); ctxReq = ctxReq || baseReq(); ctxReq.include = [...new Set([...(ctxReq.include || []), a.dataset.pin])]; await buildContext(); })));
      host.querySelectorAll('.s-hit').forEach((el) => (el.onkeydown = (e) => { if (e.key === 'Enter') el.querySelector('[data-open]').click(); if (e.key === 'ArrowDown') { e.preventDefault(); (el.nextElementSibling || el.parentElement.nextElementSibling?.nextElementSibling?.firstElementChild)?.focus(); } if (e.key === 'ArrowUp') { e.preventDefault(); el.previousElementSibling?.focus(); } }));
      if ($('#snext')) $('#snext').onclick = act(() => run(page + 1));
      if ($('#sprev')) $('#sprev').onclick = act(() => run(page - 1));
    }

    function baseReq() { return { task: $('#sq').value.trim(), project: $('#sproj').value || undefined, mode: $('#smode').value, preset: 'balanced', include: [], exclude: [], excludeCategories: [] }; }

    async function buildContext() {
      if (!ctxReq.task) { toast('Type a task first', true); return; }
      const p = await api('/api/context', { method: 'POST', body: ctxReq });
      const presets = await api('/api/presets');
      const pct = Math.min(100, (p.used / p.budget) * 100);
      $('#sside').innerHTML = `
        <h2>Context preview <span class="faint">${p.items.length} items · ${p.ms} ms</span></h2>
        <div class="row"><span>${p.used} / ${p.budget} tokens</span><div class="bar" style="flex:1"><i style="width:${pct}%"></i></div></div>
        <div class="faint s-hint">Token counts are estimates (${esc(p.tokenizer)}), not a model tokenizer.</div>
        <div class="row"><label>Preset <select id="cpre">${Object.keys(presets).map((k) => `<option ${k === p.preset ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select></label>
          <label>Budget <input id="cbud" type="number" style="width:80px" value="${ctxReq.budget || ''}" placeholder="${p.budget}"></label>
          <label>Depth <select id="ctier">${[0, 1, 2, 3, 4].map((t) => `<option ${t === p.maxTier ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
          <label>Graph hops <select id="cgd">${[0, 1, 2, 3].map((t) => `<option ${t === p.limits.graphDepth ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
        <div class="row"><label>Max memories <input id="cmn" type="number" style="width:56px" value="${p.limits.maxNeurons}"></label><label>Doc chunks <input id="cmc" type="number" style="width:56px" value="${p.limits.maxChunks}"></label>
          <label>Manuals <input id="cmm" type="number" style="width:56px" value="${p.limits.maxManuals}"></label><label>History <input id="cmh" type="number" style="width:56px" value="${p.limits.maxHistory}"></label></div>
        <details><summary class="dim">Exclude categories (${(ctxReq.excludeCategories || []).length})</summary><div class="row">${CATS.map((c) => `<label class="chk"><input type="checkbox" name="cx" value="${c}" ${(ctxReq.excludeCategories || []).includes(c) ? 'checked' : ''}> ${c}</label>`).join('')}</div></details>
        <div class="row"><input id="cadd" placeholder="Add item by ref (n_… or doc:path)" style="flex:1"><button id="caddb">Add</button></div>
        <div class="row"><button class="primary" id="capply">Rebuild</button><button id="csave">Save as preset</button><button id="ccopy">Copy package</button></div>
        <div class="faint s-hint">Understood: ${esc(p.interpretation.query)}${p.interpretation.project ? ` · project ${esc(p.interpretation.project)}` : ''}${p.interpretation.entities.length ? ` · entities ${esc(p.interpretation.entities.map((e) => e.name).join(', '))}` : ''}</div>
        ${p.contradictions.length ? `<div class="err">⚠ ${p.contradictions.length} unresolved contradiction(s): ${p.contradictions.map((c) => `${esc(c.aTitle)} ↔ ${esc(c.bTitle)}`).join('; ')}</div>` : ''}
        <table class="s-items"><tr><th>T</th><th>Tok</th><th>Item</th><th></th></tr>${p.items.map((i) => `<tr>
          <td class="tier">T${i.tier}</td><td class="mono">${i.tokens}${i.truncated ? '✂' : ''}</td>
          <td><div>${esc(i.title)} <span class="tag">${esc(i.category)}</span>${i.unconfirmed ? '<span class="tag warn">unverified</span>' : ''}${i.conflicts ? '<span class="tag err">contested</span>' : ''}</div><div class="faint">${esc(i.why.join(' · '))}</div><div class="mono faint">${esc(i.path)}${i.lines ? `:${i.lines[0]}-${i.lines[1]}` : ''}</div></td>
          <td><button class="x" data-x="${esc(i.ref)}" title="Remove from context">×</button><button class="x" data-exp="${esc(i.ref)}" title="Show full item with surrounding sections">⤢</button></td></tr>`).join('')}</table>
        ${p.omitted.length ? `<details><summary class="dim">${p.omitted.length} omitted</summary>${p.omitted.map((o) => `<div class="faint">${esc(o.title)} — ${esc(o.reason)}${o.reason === 'removed by user' ? ` <a data-undo="${esc(o.ref)}">restore</a>` : ''}</div>`).join('')}</details>` : ''}
        <details><summary class="dim">Package text sent to the AI</summary><pre class="fm s-pkg">${esc(p.text)}</pre></details>
        <pre class="fm s-exp" hidden></pre>`;
      const side = $('#sside');
      const num = (id) => { const v = side.querySelector(id).value; return v === '' ? undefined : Number(v); };
      side.querySelector('#capply').onclick = act(async () => {
        Object.assign(ctxReq, { preset: side.querySelector('#cpre').value, budget: num('#cbud'), maxTier: num('#ctier'), graphDepth: num('#cgd'), maxNeurons: num('#cmn'), maxChunks: num('#cmc'), maxManuals: num('#cmm'), maxHistory: num('#cmh'),
          excludeCategories: [...side.querySelectorAll('input[name=cx]:checked')].map((x) => x.value) });
        await buildContext();
      });
      side.querySelector('#cpre').onchange = act(async () => { ctxReq = { ...baseReq(), include: ctxReq.include, exclude: ctxReq.exclude, preset: side.querySelector('#cpre').value }; await buildContext(); });
      side.querySelectorAll('[data-x]').forEach((b) => (b.onclick = act(async () => { ctxReq.exclude = [...new Set([...(ctxReq.exclude || []), b.dataset.x])]; ctxReq.include = (ctxReq.include || []).filter((r) => r !== b.dataset.x); await buildContext(); })));
      side.querySelectorAll('[data-undo]').forEach((b) => (b.onclick = act(async () => { ctxReq.exclude = (ctxReq.exclude || []).filter((r) => r !== b.dataset.undo); await buildContext(); })));
      side.querySelectorAll('[data-exp]').forEach((b) => (b.onclick = act(async () => { const e = await api('/api/context/expand', { method: 'POST', body: { ref: b.dataset.exp, surrounding: 1 } }); const pre = side.querySelector('.s-exp'); pre.hidden = false; pre.textContent = `${e.title} (${e.tokens} tokens)\n\n${e.content}`; pre.scrollIntoView({ block: 'nearest' }); })));
      side.querySelector('#caddb').onclick = act(async () => { const r = side.querySelector('#cadd').value.trim(); if (!r) return; ctxReq.include = [...new Set([...(ctxReq.include || []), r])]; await buildContext(); });
      side.querySelector('#ccopy').onclick = () => navigator.clipboard?.writeText(p.text).then(() => toast('Context copied'), () => toast('Copy failed', true));
      side.querySelector('#csave').onclick = act(async () => {
        const name = await ui.askText('Preset name (lowercase, e.g. my-engineering)'); if (!name) return;
        const pr = presets[p.preset] || {};
        await api('/api/context/presets', { method: 'PUT', body: { name, preset: { ...pr, budget: p.budget, maxTier: p.maxTier, ...p.limits, exclude: ctxReq.excludeCategories, description: `Saved from preview (${p.preset})` } } });
        toast(`Preset “${name}” saved to vault settings`);
      });
    }

    $('#sgo').onclick = act(() => run(0));
    $('#sctx').onclick = act(async () => { ctxReq = baseReq(); await buildContext(); });
    $('#ssave').onclick = act(async () => {
      const q = $('#sq').value.trim(); if (!q) return;
      const name = await ui.askText('Name for this saved search', q.slice(0, 30)); if (!name) return;
      ui.saved = [...(ui.saved || []), { name, q, mode: $('#smode').value, project: $('#sproj').value, kind: $('#skind').value }];
      ui = await api('/api/ui-state', { method: 'PUT', body: { saved: ui.saved } }); chips();
    });
    $('#sq').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); (e.shiftKey ? $('#sctx') : $('#sgo')).click(); } if (e.key === 'ArrowDown') { e.preventDefault(); host.querySelector('.s-hit')?.focus(); } };
    $('#sq').oninput = debounce(() => { if ($('#sq').value.trim().length >= 3) act(() => run(0))(); }, 350);

    (async () => {
      try {
        const [st, projects] = await Promise.all([api('/api/ui-state'), api('/api/projects')]);
        ui = { history: st.history || [], saved: st.saved || [] };
        $('#sproj').innerHTML += projects.map((p) => `<option>${esc(p.slug)}</option>`).join('');
        chips();
        if (deps.arg) { $('#sq').value = deps.arg; await run(0); }
        $('#sq').focus();
      } catch (e) { if (e.message !== 'stale') toast(e.message, true); }
    })();
    return () => { destroyed = true; };
  }

  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

  /** Settings → Semantic search panel. */
  async function renderModels(box, deps) {
    const { api, toast, esc } = deps;
    const e = await api('/api/embeddings');
    const active = e.config.provider === 'ollama' ? e.config.model : 'none';
    const rt = e.runtime;
    box.innerHTML = `
      <h2>Semantic search <span class="faint">local models only · device setting</span></h2>
      <div class="kv"><div>Active model</div><div>${esc(active)}</div>
        <div>Coverage</div><div>${e.coverage ? `${e.coverage.embedded}/${e.coverage.total} items · ${(e.coverage.bytes / 1048576).toFixed(1)} MiB of vectors` : '—'}</div>
        <div>Runtime</div><div>${rt.available ? 'Ollama (local) reachable' : `<span class="warn">${esc(rt.error)}</span>`}</div>
        <div>Indexing</div><div id="mjob">${e.job ? `${esc(e.job.phase)} ${e.job.done}/${e.job.total}${e.job.failed ? `, ${e.job.failed} failed` : ''}` : 'idle'}</div>
        <div>Search cache</div><div>${e.cache.hits} hits / ${e.cache.misses} misses</div></div>
      <table><tr><th>Model</th><th>Installed</th><th>Download</th><th>Dims</th><th>Context</th><th></th></tr>
        ${Object.entries(e.profiles).map(([k, p]) => { const inst = rt.models.find((m) => m.name === k); return `<tr><td>${esc(k)}${k === active ? ' <span class="tag acc">active</span>' : ''}<div class="faint">${esc(p.note)}</div></td>
          <td>${inst ? `yes (${inst.sizeMB} MB)` : 'no'}</td><td>~${p.sizeMB} MB</td><td>${p.dims}</td><td>${p.ctx}</td>
          <td>${inst ? (k === active ? '' : `<button data-use="${esc(k)}">Use</button>`) : `<span class="faint mono">brain model pull ${esc(k)}</span>`}</td></tr>`; }).join('')}
        ${rt.models.filter((m) => m.embedding && !e.profiles[m.name]).map((m) => `<tr><td>${esc(m.name)}<div class="faint">uncalibrated</div></td><td>yes (${m.sizeMB} MB)</td><td></td><td></td><td></td><td><button data-use="${esc(m.name)}">Use</button></td></tr>`).join('')}</table>
      <div class="row"><button id="msync" ${active === 'none' ? 'disabled' : ''}>Index now</button><button id="mcancel">Cancel indexing</button><button id="moff" ${active === 'none' ? 'disabled' : ''}>Disable semantic search</button><button id="mprune">Remove vectors of other models</button></div>
      <div class="faint">Models are never downloaded automatically. Download with <code>brain model pull &lt;name&gt;</code> (shown size), then choose it here.
        Switching models re-embeds under the new model; previous vectors stay until removed. Indexing is incremental and resumable.</div>`;
    const refresh = () => renderModels(box, deps);
    const act = (fn) => async () => { try { await fn(); } catch (err) { toast(err.message, true); } };
    box.querySelectorAll('[data-use]').forEach((b) => (b.onclick = act(async () => { await api('/api/embeddings/config', { method: 'POST', body: { model: b.dataset.use } }); await api('/api/embeddings/sync', { method: 'POST' }); toast(`Using ${b.dataset.use}; indexing started`); poll(); })));
    box.querySelector('#msync').onclick = act(async () => { const r = await api('/api/embeddings/sync', { method: 'POST' }); toast(r.started ? 'Indexing started' : r.reason); poll(); });
    box.querySelector('#mcancel').onclick = act(async () => { await api('/api/embeddings/cancel', { method: 'POST' }); refresh(); });
    box.querySelector('#moff').onclick = act(async () => { await api('/api/embeddings/config', { method: 'POST', body: { model: 'none' } }); refresh(); });
    box.querySelector('#mprune').onclick = act(async () => { const r = await api('/api/embeddings/prune', { method: 'POST' }); toast(`${r.removed} vector(s) removed`); refresh(); });
    async function poll() {
      for (let i = 0; i < 600 && box.isConnected; i++) {
        const s = await api('/api/embeddings', { allowStale: true }).catch(() => null);
        if (!s || !box.isConnected) return;
        const j = s.job; const el = box.querySelector('#mjob');
        if (el) el.textContent = j ? `${j.phase} ${j.done}/${j.total}${j.failed ? `, ${j.failed} failed` : ''}` : 'idle';
        if (!j || j.phase !== 'embedding' && j.phase !== 'scanning') { refresh(); return; }
        await new Promise((r) => setTimeout(r, 700));
      }
    }
  }

  root.SearchView = { mount, renderModels };
})(window);
