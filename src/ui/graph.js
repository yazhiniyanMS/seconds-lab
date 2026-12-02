/*
 * Graph workspace: canvas renderer, interactions, filters, detail panel, discovery and timeline.
 * Data comes only from the backend graph API (real neurons). See GRAPH_RENDERING.md / GRAPH_INTERACTIONS.md.
 */
(function (root) {
  'use strict';
  const C = root.GraphCore;
  const LAYOUTS = ['force', 'radial', 'hierarchical', 'clustered'];
  const STATUS_ALL = ['active', 'proposed', 'superseded', 'archived', 'expired'];

  function mount(host, deps) {
    const { api, go, toast, md, esc } = deps;
    const $ = (s) => host.querySelector(s);
    const model = new C.GraphModel();
    const S = { // UI state (persisted subset: see persist())
      view: { scope: 'global', value: '' }, layout: 'force', depth: 1, nodeLimit: 300, filters: { statuses: ['active', 'proposed'] },
      hiddenRels: [], hiddenTypes: [], zoom: { x: 0, y: 0, k: 1 }, focus: null, presets: {}, pinned: {},
      selected: null, selectedEdge: null, hover: null, matches: new Set(), focusMode: false, mode: 'graph', diag: false, listView: false,
    };
    const diag = { frame: 0, drawMs: 0, nodesDrawn: 0, edgesDrawn: 0, labels: 0, api: 0, ticks: 0, fps: 0, last: performance.now(), frames: 0 };
    let alpha = 0, raf = 0, dirty = true, facets = null, destroyed = false, saveTimer = 0, layoutTargets = null, lastResult = null;

    host.classList.add('flush');
    host.innerHTML = TEMPLATE;
    const cv = $('#gcanvas'), ctx = cv.getContext('2d');
    const css = getComputedStyle(document.documentElement);
    const tok = (n, d) => (css.getPropertyValue(n).trim() || d);
    const COL = {
      bg: tok('--bg2', '#15171a'), line: tok('--line', '#2a2e34'), fg: tok('--fg', '#d7dae0'), dim: tok('--dim', '#8b919b'), faint: tok('--faint', '#5c626b'),
      acc: tok('--acc', '#7aa2f7'), ok: tok('--ok', '#7dc4a0'), warn: tok('--warn', '#e0b45c'), err: tok('--err', '#e06c75'),
      // Node categories: muted, distinguishable hues; a darker set keeps ≥3:1 against the light background.
      cat: css.getPropertyValue('color-scheme').trim() === 'light'
        ? { person: '#8A6A2E', org: '#56657D', project: '#3F5F96', decision: '#6A5893', goal: '#3F7550', task: '#5A6470', problem: '#9A4F4F',
          solution: '#2F6F69', event: '#7A6640', doc: '#6B7280', other: '#626A73' }
        : { person: '#c9a86a', org: '#9aa5b8', project: '#8aa4d6', decision: '#a996c9', goal: '#86b59a', task: '#8f9aa8', problem: '#c98a8a',
          solution: '#7fb3ad', event: '#b3a07f', doc: '#6f7785', other: '#9097a1' },
    };
    const toneColor = { strong: COL.dim, normal: COL.faint, faint: tok('--line2', '#353D37'), ok: COL.ok, err: COL.err, warn: COL.warn };

    // ---------- data loading ----------
    const fq = () => encodeURIComponent(JSON.stringify(S.filters));
    async function timed(p) { const t = performance.now(); const r = await p; diag.api = Math.round(performance.now() - t); return r; }

    async function loadView(opts) {
      const o = opts || {};
      let r;
      const lim = `limit=${S.nodeLimit}`;
      if (S.focus && o.useFocus) r = await timed(api(`/api/graph/neighborhood?ref=${encodeURIComponent(S.focus)}&depth=${S.depth}&${lim}&filter=${fq()}`));
      else if (S.view.scope !== 'global' && S.view.value) r = await timed(api(`/api/graph/scope?kind=${S.view.scope}&value=${encodeURIComponent(S.view.value)}&${lim}&filter=${fq()}`));
      else r = await timed(api(`/api/graph/overview?${lim}&filter=${fq()}`));
      model.clear();
      model.merge(r, undefined);
      for (const [id, p] of Object.entries(S.pinned)) { const n = model.nodes.get(id); if (n) { n.x = p[0]; n.y = p[1]; n.pinned = true; } }
      lastResult = r;
      status(r);
      if (S.selected && !model.nodes.has(S.selected)) S.selected = null;
      const center = r.center || (S.focus && model.nodes.has(S.focus) ? S.focus : null);
      applyLayout(center || S.selected || topNode());
      if (o.fit !== false) setTimeout(fit, 350);
      renderList();
      if (S.selected) showNode(S.selected); else if (!model.nodes.size) showEmpty();
    }

    function topNode() { let b = null; for (const n of model.nodes.values()) if (!b || n.degree + n.importance > b.degree + b.importance) b = n; return b && b.id; }

    async function expand(id) {
      const r = await timed(api(`/api/graph/neighborhood?ref=${encodeURIComponent(id)}&depth=1&limit=${Math.min(200, S.nodeLimit)}&filter=${fq()}`));
      const added = model.merge(r, id);
      if (S.layout === 'force') kick(0.5); else applyLayout(S.focus || id);
      status(null, `${added.length} node(s) added around ${label(id)}`);
      renderList(); dirty = true;
    }

    function collapse(id) {
      const removed = model.collapse(id, [S.selected]);
      status(null, removed.length ? `${removed.length} node(s) collapsed` : 'Nothing to collapse (nodes were not expanded from here)');
      renderList(); dirty = true;
    }

    // ---------- layout ----------
    function applyLayout(rootId) {
      const vis = visibleSet();
      if (S.layout === 'force') { layoutTargets = null; kick(1); return; }
      const r = rootId && model.nodes.has(rootId) ? rootId : topNode();
      if (!r) return;
      let pos;
      if (S.layout === 'radial') pos = C.radialLayout(model, vis, r);
      else if (S.layout === 'hierarchical') pos = C.hierarchicalLayout(model, vis, r);
      else pos = C.clusteredLayout(model, vis, (n) => n.project || `type:${n.type}`).pos;
      layoutTargets = pos; alpha = 0; dirty = true; loop();
    }
    function kick(a) { alpha = Math.max(alpha, a); diag.ticks = 0; loop(); }

    function visibleSet() {
      return model.visible({ focus: S.focusMode ? S.selected : null, focusDepth: S.depth, hiddenTypes: new Set(S.hiddenTypes), edgeOk: (e) => !S.hiddenRels.includes(e.rel) });
    }

    // ---------- rendering ----------
    function resize() {
      const r = cv.getBoundingClientRect();
      cv.width = Math.max(1, r.width * devicePixelRatio); cv.height = Math.max(1, r.height * devicePixelRatio);
      ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0); dirty = true; loop();
    }
    const W = () => cv.clientWidth, H = () => cv.clientHeight;
    const toScreen = (x, y) => [x * S.zoom.k + S.zoom.x + W() / 2, y * S.zoom.k + S.zoom.y + H() / 2];
    const toWorld = (sx, sy) => [(sx - W() / 2 - S.zoom.x) / S.zoom.k, (sy - H() / 2 - S.zoom.y) / S.zoom.k];

    function loop() { if (!raf && !destroyed) raf = requestAnimationFrame(frame); }
    let index = C.buildIndex([]);
    function frame() {
      raf = 0;
      if (destroyed) return;
      const vis = visibleSet();
      if (alpha > 0.01 && S.layout === 'force') { C.forceTick(model, vis, alpha); alpha *= 0.985; diag.ticks++; if (diag.ticks > 600) alpha = 0; dirty = true; }
      if (layoutTargets) {
        let moving = false;
        for (const [id, [tx, ty]] of layoutTargets) { const n = model.nodes.get(id); if (!n || n.pinned || n.dragging) continue; const dx = tx - n.x, dy = ty - n.y; if (Math.abs(dx) + Math.abs(dy) > 0.5) { n.x += dx * 0.25; n.y += dy * 0.25; moving = true; } }
        if (!moving) layoutTargets = null;
        dirty = true;
      }
      if (dirty) { draw(vis); dirty = false; }
      const now = performance.now(); diag.frames++;
      if (now - diag.last > 500) { diag.fps = Math.round(diag.frames * 1000 / (now - diag.last)); diag.frames = 0; diag.last = now; if (S.diag) renderDiag(vis); }
      if (alpha > 0.01 || layoutTargets || S.diag) loop();
    }

    function draw(vis) {
      const t0 = performance.now();
      const w = W(), h = H(), k = S.zoom.k;
      ctx.clearRect(0, 0, w, h);
      const sel = S.selected, nbr = new Set(sel ? model.neighbors(sel) : []);
      const searching = S.matches.size > 0;
      // Screen positions + viewport culling.
      const drawn = [];
      for (const id of vis) {
        const n = model.nodes.get(id);
        const [sx, sy] = toScreen(n.x, n.y);
        n.sx = sx; n.sy = sy; n.sr = C.nodeRadius(n) * Math.max(0.6, Math.min(1.6, Math.sqrt(k)));
        if (sx < -40 || sy < -40 || sx > w + 40 || sy > h + 40) continue;
        drawn.push(n);
      }
      index = C.buildIndex(drawn);
      // Edges
      let ed = 0;
      const labelEdges = [];
      for (const e of model.edges.values()) {
        if (S.hiddenRels.includes(e.rel) || !vis.has(e.src) || !vis.has(e.dst)) continue;
        const a = model.nodes.get(e.src), b = model.nodes.get(e.dst);
        const out = (x, y) => x < -40 || y < -40 || x > w + 40 || y > h + 40;
        if (out(a.sx, a.sy) && out(b.sx, b.sy)) continue;
        const st = C.edgeStyle(e.rel);
        const focus = sel && (e.src === sel || e.dst === sel);
        const isSel = S.selectedEdge === e.id;
        ctx.globalAlpha = (sel && !focus && !isSel) ? 0.25 : searching ? 0.35 : e.status === 'proposed' ? 0.6 : 0.9;
        ctx.strokeStyle = isSel ? COL.acc : focus ? (st.tone === 'faint' ? COL.dim : toneColor[st.tone] === COL.faint ? COL.dim : toneColor[st.tone]) : toneColor[st.tone];
        ctx.lineWidth = isSel ? 2.2 : focus ? 1.5 : st.thin ? 0.6 : 1;
        ctx.setLineDash(e.status === 'proposed' ? [4, 4] : st.dash);
        ctx.beginPath(); ctx.moveTo(a.sx, a.sy); ctx.lineTo(b.sx, b.sy); ctx.stroke();
        if (st.arrow && k > 0.45) arrow(a, b);
        if ((focus && k > 0.6) || isSel) labelEdges.push(e);
        ed++;
      }
      ctx.setLineDash([]); ctx.globalAlpha = 1;
      // Nodes
      for (const n of drawn) {
        const dim = (sel && n.id !== sel && !nbr.has(n.id) && S.focusMode === false && searching === false) ? 0.55 : searching && !S.matches.has(n.id) ? 0.25 : 1;
        const faded = n.status === 'superseded' || n.status === 'archived' || n.status === 'expired';
        ctx.globalAlpha = dim * (faded ? 0.45 : 1);
        shape(n, COL.cat[C.category(n.type)] || COL.cat.other, n.status !== 'active');
        ctx.globalAlpha = 1;
        if (n.id === sel) ring(n, COL.fg, 2, 4);
        else if (n.id === S.hover) ring(n, COL.dim, 1.5, 3);
        if (S.matches.has(n.id)) ring(n, COL.acc, 1.5, 6);
        if (n.pinned) { ctx.fillStyle = COL.dim; ctx.fillRect(n.sx + n.sr - 1, n.sy - n.sr - 3, 3, 3); }
      }
      // Labels (priority: selected > hover > matches > neighbours > importance), collision-avoided.
      ctx.font = '11px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'; ctx.textBaseline = 'middle';
      const cands = [];
      for (const n of drawn) {
        const pri = n.id === sel ? 1e6 : n.id === S.hover ? 9e5 : S.matches.has(n.id) ? 8e5 : nbr.has(n.id) ? 7e5 : n.importance * 100 + n.degree;
        const show = pri >= 7e5 || drawn.length <= 60 || k >= 1.1 || (k >= 0.6 && n.importance >= 4) || (k >= 0.35 && n.importance >= 5 && n.degree >= 3);
        if (!show) continue;
        const text = n.label.length > 40 ? n.label.slice(0, 38) + '…' : n.label;
        cands.push({ n, text, pri, x: n.sx + n.sr + 4, y: n.sy + 6, w: ctx.measureText(text).width, h: 12, force: pri >= 9e5 });
      }
      cands.sort((a, b) => b.pri - a.pri);
      const placed = C.placeLabels(cands, 500);
      for (const c of placed) {
        ctx.fillStyle = COL.bg; ctx.globalAlpha = 0.75; ctx.fillRect(c.x - 2, c.n.sy - 7, c.w + 4, 14); ctx.globalAlpha = 1;
        ctx.fillStyle = c.pri >= 7e5 ? COL.fg : COL.dim; ctx.fillText(c.text, c.x, c.n.sy);
      }
      ctx.font = '10px ui-monospace, Menlo, monospace'; ctx.fillStyle = COL.faint;
      for (const e of labelEdges.slice(0, 60)) {
        const a = model.nodes.get(e.src), b = model.nodes.get(e.dst);
        ctx.fillText(e.rel.replace(/_/g, ' ') + (e.status === 'proposed' ? '?' : ''), (a.sx + b.sx) / 2 + 3, (a.sy + b.sy) / 2 - 6);
      }
      diag.nodesDrawn = drawn.length; diag.edgesDrawn = ed; diag.labels = placed.length; diag.drawMs = Math.round((performance.now() - t0) * 10) / 10;
      $('#gempty').hidden = model.nodes.size > 0;
    }

    function arrow(a, b) {
      const ang = Math.atan2(b.sy - a.sy, b.sx - a.sx), r = b.sr + 2, x = b.sx - Math.cos(ang) * r, y = b.sy - Math.sin(ang) * r;
      ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(x, y);
      ctx.lineTo(x - Math.cos(ang - 0.4) * 6, y - Math.sin(ang - 0.4) * 6); ctx.lineTo(x - Math.cos(ang + 0.4) * 6, y - Math.sin(ang + 0.4) * 6);
      ctx.closePath(); ctx.fillStyle = ctx.strokeStyle; ctx.fill();
    }
    function shape(n, color, dashed) {
      const { sx: x, sy: y } = n, r = n.sr, s = C.shapeFor(n.type);
      ctx.beginPath();
      if (s === 'square' || s === 'square-sm') { const q = s === 'square' ? r * 0.9 : r * 0.7; ctx.rect(x - q, y - q, q * 2, q * 2); }
      else if (s === 'diamond') { ctx.moveTo(x, y - r * 1.15); ctx.lineTo(x + r * 1.15, y); ctx.lineTo(x, y + r * 1.15); ctx.lineTo(x - r * 1.15, y); ctx.closePath(); }
      else if (s === 'triangle') { ctx.moveTo(x, y - r * 1.15); ctx.lineTo(x + r, y + r * 0.8); ctx.lineTo(x - r, y + r * 0.8); ctx.closePath(); }
      else if (s === 'triangle-down') { ctx.moveTo(x, y + r * 1.15); ctx.lineTo(x + r, y - r * 0.8); ctx.lineTo(x - r, y - r * 0.8); ctx.closePath(); }
      else if (s === 'hexagon') { for (let i = 0; i < 6; i++) { const a = Math.PI / 3 * i; ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r); } ctx.closePath(); }
      else if (s === 'page') { ctx.rect(x - r * 0.75, y - r, r * 1.5, r * 2); }
      else ctx.arc(x, y, s === 'circle-sm' ? r * 0.75 : r, 0, Math.PI * 2);
      if (s === 'page') { ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.setLineDash(dashed ? [3, 2] : []); ctx.stroke(); ctx.setLineDash([]); return; }
      if (dashed) { ctx.fillStyle = COL.bg; ctx.fill(); ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.setLineDash([3, 2]); ctx.stroke(); ctx.setLineDash([]); }
      else { ctx.fillStyle = color; ctx.fill(); }
      if (s === 'person') { ctx.beginPath(); ctx.arc(x, y, r + 2.5, 0, Math.PI * 2); ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.stroke(); }
    }
    function ring(n, color, w, pad) { ctx.beginPath(); ctx.arc(n.sx, n.sy, n.sr + pad, 0, Math.PI * 2); ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke(); }

    function fit() {
      const vis = [...visibleSet()].map((id) => model.nodes.get(id));
      if (!vis.length) return;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const n of vis) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); }
      const k = Math.max(0.08, Math.min(2.2, Math.min(W() / (x1 - x0 + 160), H() / (y1 - y0 + 160))));
      S.zoom = { k, x: -(x0 + x1) / 2 * k, y: -(y0 + y1) / 2 * k };
      dirty = true; loop(); persist();
    }
    function zoomBy(f, cx, cy) {
      const sx = cx ?? W() / 2, sy = cy ?? H() / 2;
      const [wx, wy] = toWorld(sx, sy);
      S.zoom.k = Math.max(0.05, Math.min(5, S.zoom.k * f));
      S.zoom.x = sx - W() / 2 - wx * S.zoom.k; S.zoom.y = sy - H() / 2 - wy * S.zoom.k;
      dirty = true; loop(); persist();
    }
    function centerOn(id) {
      const n = model.nodes.get(id); if (!n) return;
      S.zoom.x = -n.x * S.zoom.k; S.zoom.y = -n.y * S.zoom.k; dirty = true; loop();
    }

    // ---------- selection & detail panel ----------
    const label = (id) => (model.nodes.get(id) || {}).label || id;
    function select(id, opts) {
      S.selected = id; S.selectedEdge = null; dirty = true; loop();
      if (!id) { showEmpty(); announce('Selection cleared'); return; }
      if ((opts || {}).center) centerOn(id);
      showNode(id);
      const n = model.nodes.get(id);
      announce(`Selected ${n ? n.label : id}${n ? `, ${n.type}, ${model.neighbors(id).length} loaded relationships` : ''}`);
      highlightList();
    }

    async function focusRef(ref, opts) {
      // Navigate to a node anywhere in the brain: load its neighbourhood if it is not on screen.
      if (!model.nodes.has(ref)) {
        const r = await timed(api(`/api/graph/neighborhood?ref=${encodeURIComponent(ref)}&depth=${S.depth}&limit=${Math.min(S.nodeLimit, 200)}&filter=${fq()}`));
        model.merge(r, (opts || {}).keep ? S.selected : undefined);
        if (S.layout === 'force') kick(0.6); else applyLayout(ref);
        renderList();
      }
      select(ref, { center: true });
    }

    function showEmpty() {
      const n = model.nodes.size;
      $('#gside').innerHTML = n ? '<div class="g-empty-panel">Select a node to inspect it. Double-click to expand, right-click for actions. <kbd>/</kbd> search, <kbd>?</kbd> shortcuts.</div>'
        : '<div class="g-empty-panel">No nodes match. ' + filterSummary() + '</div>';
    }

    async function showNode(id) {
      const side = $('#gside');
      side.innerHTML = '<div class="faint">Loading…</div>';
      let d;
      try { d = await api(`/api/graph/node?ref=${encodeURIComponent(id)}`); } catch (e) { side.innerHTML = `<div class="err">${esc(e.message)}</div>`; return; }
      if (S.selected !== id) return;
      if (d.kind === 'doc') { side.innerHTML = docPanel(d); bindPanel(d); return; }
      side.innerHTML = neuronPanel(d);
      bindPanel(d);
    }

    function relRows(d) {
      const groups = {};
      for (const r of d.relationships) (groups[r.rel] = groups[r.rel] || []).push(r);
      return Object.entries(groups).map(([rel, rs]) => `<div class="g-relgroup"><div class="g-reltitle">${esc(rel.replace(/_/g, ' '))} <span class="faint">${rs.length}</span></div>${rs.map((r) => `
        <div class="g-rel" data-other="${esc(r.other)}">
          <span class="faint mono">${r.direction === 'out' ? '→' : '←'}</span>
          <a class="g-go" data-gref="${esc(r.other)}" title="${esc(r.other)}">${esc(r.otherLabel || r.other)}</a>${r.otherType ? `<span class="g-type">${esc(r.otherType)}</span>` : ''}
          ${r.status === 'proposed' ? '<span class="tag warn" title="Unconfirmed relationship">proposed</span>' : ''}${r.resolved ? '' : '<span class="tag err">unresolved</span>'}
          <span class="g-relact">${r.editable ? `${r.status === 'proposed' ? `<button class="g-btn g-confirm" data-rel="${esc(r.rel)}" data-dst="${esc(r.other)}">Confirm</button>` : ''}<button class="g-btn g-unlink" data-rel="${esc(r.rel)}" data-dst="${esc(r.other)}" title="Remove relationship">Unlink</button>` : `<span class="faint" title="${r.direction === 'in' ? 'Edit on the source neuron' : 'Derived from ' + r.origin + ' (edit the text)'}">${r.direction === 'in' ? 'incoming' : r.origin}</span>`}</span>
        </div>`).join('')}</div>`).join('') || '<div class="faint">No relationships.</div>';
    }

    function neuronPanel(d) {
      const n = d.neuron;
      const meta = [n.type, n.status, `importance ${n.importance}`, `confidence ${n.confidence}`, n.privacy !== 'normal' ? n.privacy : null].filter(Boolean);
      const prov = (n.provenance || []).map((p) => `<div class="mono faint">${esc(String(p.at).slice(0, 16).replace('T', ' '))} ${esc(p.by)}${p.agent ? ':' + esc(p.agent) : ''}${p.via ? ' — ' + esc(p.via) : ''}</div>`).join('');
      const list = (xs) => (xs && xs.length ? xs.map((x) => `<span class="tag">${esc(x)}</span>`).join('') : '<span class="faint">—</span>');
      return `
        <div class="g-head"><div class="g-title">${esc(n.title)}</div>
          <div class="g-meta">${meta.map(esc).join(' · ')}</div>
          <div class="g-meta mono">${esc(n.id)} <button class="g-btn g-copy" title="Copy ID">Copy</button></div></div>
        <div class="g-actions">
          <button class="g-btn" data-act="expand" title="Load direct connections (E)">Expand</button><button class="g-btn" data-act="collapse" title="Remove nodes expanded from here (C)">Collapse</button>
          <button class="g-btn" data-act="focus" title="Show only this neighbourhood (F)">${S.focusMode ? 'Unfocus' : 'Focus'}</button><button class="g-btn" data-act="related" title="Search for related knowledge">Find related</button>
          <button class="g-btn" data-act="edit">Edit</button><button class="g-btn" data-act="open" title="Open the Markdown file">Source</button>
          ${n.status === 'archived' ? '' : '<button class="g-btn danger" data-act="archive">Archive</button>'}
        </div>
        <div class="g-sec md g-content">${n.content ? md(n.content) : '<p class="faint">No content.</p>'}</div>
        <form class="g-edit" hidden>
          <input name="title" value="${esc(n.title)}" aria-label="Title">
          <textarea name="content" rows="7" aria-label="Content">${esc(n.content)}</textarea>
          <div class="g-row"><label>Status <select name="status">${STATUS_ALL.map((s) => `<option ${s === n.status ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
            <label>Importance <input name="importance" type="number" min="1" max="5" value="${n.importance}"></label>
            <label>Confidence <input name="confidence" type="number" step="0.05" min="0" max="1" value="${n.confidence}"></label></div>
          <label>Tags <input name="tags" value="${esc((n.tags || []).join(', '))}"></label>
          <label>Topics <input name="topics" value="${esc((n.topics || []).join(', '))}"></label>
          <label>Aliases <input name="aliases" value="${esc((n.aliases || []).join(', '))}"></label>
          <div class="g-row"><button class="g-btn primary" type="submit">Save</button><button class="g-btn" type="button" data-act="cancel">Cancel</button><span class="faint">Saved to the Markdown file; previous version kept in history.</span></div>
        </form>
        <div class="g-sec"><div class="g-kv">
          <div>Project</div><div>${d.project ? `<a data-act="project" data-v="${esc(d.project.slug)}">${esc(d.project.slug)}</a>` : '—'}</div>
          <div>Entity</div><div>${esc(n.entity || '—')}</div>
          <div>Aliases</div><div>${list(n.aliases)}</div><div>Tags</div><div>${list(n.tags)}</div><div>Topics</div><div>${list(n.topics)}</div>
          <div>Source</div><div>${esc(n.source || '—')}${n.source_ref ? ` <span class="mono faint">${esc(n.source_ref)}</span>` : ''}</div>
          <div>Created</div><div class="mono">${esc(String(n.created).slice(0, 16).replace('T', ' '))}</div><div>Updated</div><div class="mono">${esc(String(n.updated).slice(0, 16).replace('T', ' '))}</div>
          ${n.valid_from || n.valid_to ? `<div>Valid</div><div class="mono">${esc(n.valid_from || '…')} → ${esc(n.valid_to || '…')}</div>` : ''}
          ${n.superseded_by ? `<div>Superseded by</div><div><a class="g-go" data-gref="${esc(n.superseded_by)}">${esc(n.superseded_by)}</a></div>` : ''}
        </div></div>
        ${d.manuals.length ? `<div class="g-sec"><div class="g-label">Manuals</div>${d.manuals.map((m) => `<div><a data-act="vault" data-v="${esc(m.other.slice(4))}">${esc(m.otherLabel)}</a></div>`).join('')}</div>` : ''}
        <div class="g-sec"><div class="g-label">Relationships <span class="faint">${d.relationships.length}</span></div>${relRows(d)}
          <form class="g-addrel"><select name="rel" aria-label="Relationship type">${REL_TYPES.map((r) => `<option>${r}</option>`).join('')}</select>
            <input name="dst" placeholder="Target: search by name…" autocomplete="off" aria-label="Relationship target"><button class="g-btn" type="submit">Link</button>
            <div class="g-sugg" hidden></div></form></div>
        <div class="g-sec"><div class="g-label">Provenance</div>${prov || '<span class="faint">none</span>'}</div>
        <div class="g-sec"><div class="g-label">History <span class="faint">${d.history.length} previous version(s)</span></div>
          ${d.history.map((h) => `<div><a data-act="version" data-v="${esc(h.at)}" class="mono">${esc(h.at)}</a></div>`).join('')}<pre class="g-version" hidden></pre></div>`;
    }

    function docPanel(d) {
      return `<div class="g-head"><div class="g-title">${esc(d.title)}</div><div class="g-meta">${esc(d.docKind)}${d.project ? ' · ' + esc(d.project) : ''}${d.generated ? ' · generated' : ''}${d.last_verified ? ' · verified ' + esc(String(d.last_verified).slice(0, 10)) : ''}</div>
        <div class="g-meta mono">${esc(d.path)}</div></div>
        <div class="g-actions"><button class="g-btn" data-act="expand">Expand</button><button class="g-btn" data-act="collapse">Collapse</button><button class="g-btn" data-act="focus">${S.focusMode ? 'Unfocus' : 'Focus'}</button>
          <button class="g-btn" data-act="vault" data-v="${esc(d.path)}">Open</button>${d.docKind === 'project' && d.project ? `<button class="g-btn" data-act="project" data-v="${esc(d.project)}">Project brain</button>` : ''}</div>
        ${d.sources ? `<div class="g-sec"><div class="g-label">Cited sources</div>${d.sources.map((s) => `<div class="mono faint">${esc(s)}</div>`).join('')}</div>` : ''}
        <div class="g-sec"><div class="g-label">Sections</div>${d.sections.map((s) => `<div>${esc(s.heading)} <span class="faint">${s.chars} chars</span></div>`).join('')}</div>
        <div class="g-sec md g-content">${md(d.preview)}</div>
        <div class="g-sec"><div class="g-label">Relationships</div>${relRows(d)}</div>`;
    }

    function bindPanel(d) {
      const side = $('#gside');
      const id = d.ref;
      side.querySelectorAll('.g-go').forEach((a) => (a.onclick = (e) => { e.preventDefault(); focusRef(a.dataset.gref, { keep: true }); }));
      side.querySelectorAll('[data-act]').forEach((b) => (b.onclick = act(async (e) => {
        e.preventDefault();
        const a = b.dataset.act;
        if (a === 'expand') await expand(id);
        else if (a === 'collapse') collapse(id);
        else if (a === 'focus') toggleFocus();
        else if (a === 'related') { $('#gq').value = d.neuron ? d.neuron.title : d.title; await runSearch(); }
        else if (a === 'open') go('vault', d.neuron.path);
        else if (a === 'vault') go('vault', b.dataset.v);
        else if (a === 'project') { S.view = { scope: 'project', value: b.dataset.v }; syncControls(); await loadView(); persist(); }
        else if (a === 'edit') { side.querySelector('.g-edit').hidden = false; side.querySelector('.g-content').hidden = true; }
        else if (a === 'cancel') { side.querySelector('.g-edit').hidden = true; side.querySelector('.g-content').hidden = false; }
        else if (a === 'archive') {
          if (!await ui.ask(`Archive "${d.neuron.title}"? The file moves to archive/deleted and can be restored from Discover → Archived.`)) return;
          await api('/api/neuron/' + id, { method: 'DELETE' }); toast('Archived');
          model.nodes.delete(id); model.rebuildAdjacency(); select(null); renderList();
        } else if (a === 'version') { const v = await api(`/api/neuron/${id}/version/${b.dataset.v}`); const pre = side.querySelector('.g-version'); pre.hidden = false; pre.textContent = v.text; }
      })));
      const copy = side.querySelector('.g-copy');
      if (copy) copy.onclick = () => { navigator.clipboard?.writeText(id).then(() => toast('ID copied'), () => toast(id)); };
      const form = side.querySelector('.g-edit');
      if (form) form.onsubmit = act(async (e) => {
        e.preventDefault();
        const f = new FormData(form), csv = (k) => String(f.get(k) || '').split(',').map((s) => s.trim()).filter(Boolean);
        await api('/api/neuron/' + id, { method: 'PATCH', body: { expected_updated: d.neuron.updated, patch: { title: f.get('title'), content: f.get('content'), status: f.get('status'),
          importance: Number(f.get('importance')), confidence: Number(f.get('confidence')), tags: csv('tags'), topics: csv('topics'), aliases: csv('aliases') } } });
        toast('Saved');
        const n = model.nodes.get(id); if (n) { n.label = String(f.get('title')); n.status = String(f.get('status')); n.importance = Number(f.get('importance')); }
        dirty = true; loop(); showNode(id);
      });
      side.querySelectorAll('.g-unlink').forEach((b) => (b.onclick = act(async () => {
        await api('/api/graph/edge', { method: 'DELETE', body: { src: id, rel: b.dataset.rel, dst: b.dataset.dst } });
        model.edges.delete(`${id}|${b.dataset.rel}|${b.dataset.dst}`); model.rebuildAdjacency(); dirty = true; loop(); toast('Relationship removed'); showNode(id);
      })));
      side.querySelectorAll('.g-confirm').forEach((b) => (b.onclick = act(async () => {
        await api('/api/graph/edge', { method: 'PATCH', body: { src: id, rel: b.dataset.rel, dst: b.dataset.dst, status: 'confirmed' } });
        const e = model.edges.get(`${id}|${b.dataset.rel}|${b.dataset.dst}`); if (e) e.status = 'confirmed'; dirty = true; loop(); showNode(id);
      })));
      const addrel = side.querySelector('.g-addrel');
      if (addrel) {
        let target = null;
        const inp = addrel.querySelector('input'), box = addrel.querySelector('.g-sugg');
        inp.oninput = debounce(async () => {
          target = null;
          if (!inp.value.trim()) { box.hidden = true; return; }
          const r = await api('/api/graph/search?q=' + encodeURIComponent(inp.value));
          const opts = [...r.suggestions, ...r.results].filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i && x.id !== id).slice(0, 8);
          box.innerHTML = opts.map((o) => `<div class="g-sopt" data-id="${esc(o.id)}"><span class="g-type">${esc(o.type)}</span>${esc(o.label)}</div>`).join('') || '<div class="faint">No match</div>';
          box.hidden = false;
          box.querySelectorAll('.g-sopt').forEach((o) => (o.onclick = () => { target = o.dataset.id; inp.value = o.textContent; box.hidden = true; }));
        }, 180);
        addrel.onsubmit = act(async (e) => {
          e.preventDefault();
          if (!target) { toast('Pick a target from the suggestions', true); return; }
          const rel = addrel.querySelector('select').value;
          await api('/api/graph/edge', { method: 'POST', body: { src: id, rel, dst: target } });
          if (!model.nodes.has(target)) await expand(id);
          else { model.edges.set(`${id}|${rel}|${target}`, { id: `${id}|${rel}|${target}`, src: id, dst: target, rel, status: 'confirmed', origin: 'frontmatter', editable: true }); model.rebuildAdjacency(); }
          dirty = true; loop(); toast('Linked'); showNode(id);
        });
      }
    }

    function showEdge(e) {
      S.selectedEdge = e.id; S.selected = null; dirty = true; loop();
      const side = $('#gside');
      side.innerHTML = `<div class="g-head"><div class="g-title">${esc(label(e.src))} <span class="faint">—${esc(e.rel)}→</span> ${esc(label(e.dst))}</div>
        <div class="g-meta">${esc(e.status)} · origin ${esc(e.origin)}${e.created ? ' · added ' + esc(String(e.created).slice(0, 10)) : ''}</div></div>
        <div class="g-sec"><a class="g-go" data-gref="${esc(e.src)}">Go to source</a> · <a class="g-go" data-gref="${esc(e.dst)}">Go to target</a></div>
        ${e.note ? `<div class="g-sec">${esc(e.note)}</div>` : ''}
        ${e.editable ? `<form class="g-sec g-edgeform"><label>Relationship <select name="rel">${REL_TYPES.map((r) => `<option ${r === e.rel ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
          <div class="g-row"><button class="g-btn primary">Save</button>${e.status === 'proposed' ? '<button class="g-btn" type="button" data-x="confirm">Confirm</button>' : ''}<button class="g-btn danger" type="button" data-x="delete">Delete</button></div></form>`
          : `<div class="g-sec faint">This relationship comes from ${esc(e.origin === 'wikilink' ? 'a [[wikilink]] in the text' : e.origin === 'field' ? 'a metadata field (people / superseded_by)' : 'a document link')}; edit the source text to change it.</div>`}`;
      side.querySelectorAll('.g-go').forEach((a) => (a.onclick = (ev) => { ev.preventDefault(); focusRef(a.dataset.gref); }));
      const f = side.querySelector('.g-edgeform');
      if (!f) return;
      f.onsubmit = act(async (ev) => {
        ev.preventDefault();
        const newRel = f.querySelector('select').value;
        if (newRel === e.rel) return;
        const r = await api('/api/graph/edge', { method: 'PATCH', body: { src: e.src, rel: e.rel, dst: e.dst, newRel } });
        model.edges.delete(e.id); const ne = { ...e, id: r.id, rel: newRel }; model.edges.set(ne.id, ne); model.rebuildAdjacency(); showEdge(ne); toast('Relationship updated');
      });
      f.querySelectorAll('[data-x]').forEach((b) => (b.onclick = act(async () => {
        if (b.dataset.x === 'delete') { await api('/api/graph/edge', { method: 'DELETE', body: { src: e.src, rel: e.rel, dst: e.dst } }); model.edges.delete(e.id); model.rebuildAdjacency(); select(null); toast('Relationship deleted'); }
        else { await api('/api/graph/edge', { method: 'PATCH', body: { src: e.src, rel: e.rel, dst: e.dst, status: 'confirmed' } }); e.status = 'confirmed'; showEdge(e); }
        dirty = true; loop();
      })));
    }

    // ---------- search ----------
    async function runSearch() {
      const q = $('#gq').value.trim();
      if (!q) { S.matches = new Set(); $('#gresults').innerHTML = ''; dirty = true; loop(); return; }
      const r = await timed(api('/api/graph/search?q=' + encodeURIComponent(q)));
      const items = [...r.results, ...r.suggestions.filter((s) => !r.results.some((x) => x.id === s.id))].slice(0, 25);
      S.matches = new Set(items.map((i) => i.id));
      $('#gresults').innerHTML = items.length ? items.map((i, k) => `<div class="g-res" tabindex="0" role="option" data-id="${esc(i.id)}" data-k="${k}"><span class="g-type">${esc(i.type)}</span><span class="g-reslabel">${esc(i.label)}</span>${i.project ? `<span class="faint"> ${esc(i.project)}</span>` : ''}${model.nodes.has(i.id) ? '' : '<span class="faint" title="Not loaded; selecting loads its neighbourhood"> +</span>'}</div>`).join('')
        : `<div class="faint">No matches for “${esc(q)}”. Search covers titles, content, aliases, tags, projects and people.</div>`;
      $('#gresults').querySelectorAll('.g-res').forEach((el) => {
        el.onclick = act(() => focusRef(el.dataset.id));
        el.onkeydown = (e) => { if (e.key === 'Enter') el.click(); if (e.key === 'ArrowDown') el.nextElementSibling?.focus(); if (e.key === 'ArrowUp') (el.previousElementSibling || $('#gq')).focus(); };
      });
      dirty = true; loop();
    }

    // ---------- filters ----------
    function filterSummary() {
      const f = S.filters, parts = [];
      if (f.types?.length) parts.push(`types: ${f.types.join(', ')}`);
      if (f.projects?.length) parts.push(`project: ${f.projects.join(', ')}`);
      if (f.people?.length) parts.push(`person: ${f.people.join(', ')}`);
      if (f.tags?.length) parts.push(`tag: ${f.tags.join(', ')}`);
      if (f.topics?.length) parts.push(`topic: ${f.topics.join(', ')}`);
      if (f.rels?.length) parts.push(`relations: ${f.rels.join(', ')}`);
      if (f.minImportance) parts.push(`importance ≥ ${f.minImportance}`);
      if (f.minConfidence) parts.push(`confidence ≥ ${f.minConfidence}`);
      if (f.statuses && f.statuses.join() !== 'active,proposed') parts.push(`status: ${f.statuses.join(', ')}`);
      if (f.since || f.until) parts.push(`updated ${f.since || '…'} → ${f.until || '…'}`);
      if (f.sources?.length) parts.push(`source: ${f.sources.join(', ')}`);
      return parts.length ? `Active filters: ${esc(parts.join(' · '))}. <a href="#" class="g-clearlink">Clear filters</a>` : 'The vault has no neurons yet — create memories first.';
    }

    function renderFilters() {
      const f = facets; if (!f) return;
      const chk = (name, items, sel) => items.map((i) => `<label class="g-chk"><input type="checkbox" name="${name}" value="${esc(i.k)}" ${sel?.includes(i.k) ? 'checked' : ''}> ${esc(i.k)} <span class="faint">${i.c}</span></label>`).join('');
      const F = S.filters;
      $('#gfilters').innerHTML = `
        <details open><summary>Types</summary><div class="g-chks">${chk('types', [...f.types, ...f.docKinds], F.types)}</div></details>
        <details><summary>Relationships</summary><div class="g-chks">${chk('rels', f.rels, F.rels)}</div>
          <div class="faint g-hint">Checked = only these relationships are traversed. Visibility toggles: <span class="g-relvis">${f.rels.map((r) => `<label class="g-chk"><input type="checkbox" name="relvis" value="${esc(r.k)}" ${S.hiddenRels.includes(r.k) ? '' : 'checked'}> ${esc(r.k)}</label>`).join('')}</span></div></details>
        <details><summary>Status & quality</summary><div class="g-chks">${chk('statuses', STATUS_ALL.map((s) => ({ k: s, c: (f.statuses.find((x) => x.k === s) || {}).c || 0 })), F.statuses)}</div>
          <label>Min importance <input type="number" name="minImportance" min="1" max="5" value="${F.minImportance || ''}"></label>
          <label>Min confidence <input type="number" name="minConfidence" min="0" max="1" step="0.1" value="${F.minConfidence || ''}"></label>
          <div class="g-chks">${chk('sources', f.sources.filter((s) => s.k), F.sources)}</div></details>
        <details><summary>Project, person, tag, topic</summary>
          <label>Project <select name="projects"><option value="">any</option>${f.projects.map((p) => `<option ${F.projects?.[0] === p.k ? 'selected' : ''}>${esc(p.k)}</option>`).join('')}</select></label>
          <label>Person <select name="people"><option value="">any</option>${f.people.map((p) => `<option ${F.people?.[0] === p.k ? 'selected' : ''}>${esc(p.k)}</option>`).join('')}</select></label>
          <label>Tag <input name="tags" list="gtags" value="${esc((F.tags || []).join(', '))}"></label><datalist id="gtags">${f.tags.map((t) => `<option value="${esc(t.k)}">`).join('')}</datalist>
          <label>Topic <input name="topics" list="gtopics" value="${esc((F.topics || []).join(', '))}"></label><datalist id="gtopics">${f.topics.map((t) => `<option value="${esc(t.k)}">`).join('')}</datalist></details>
        <details><summary>Date range (updated)</summary><label>From <input type="date" name="since" value="${esc(F.since || '')}"></label><label>To <input type="date" name="until" value="${esc(F.until || '')}"></label></details>
        <div class="g-row"><button class="g-btn primary" id="gapply">Apply</button><button class="g-btn" id="gclear">Clear</button></div>
        <div class="g-row"><select id="gpreset" aria-label="Saved presets"><option value="">Presets…</option>${Object.keys(S.presets).map((p) => `<option>${esc(p)}</option>`).join('')}</select>
          <button class="g-btn" id="gsavep" title="Save current filters, view, layout and depth">Save</button><button class="g-btn" id="gdelp" title="Delete selected preset">Delete</button></div>`;
      $('#gapply').onclick = act(async () => { readFilters(); await loadView(); persist(); });
      $('#gclear').onclick = act(clearFilters);
      $('#gfilters').querySelectorAll('input[name=relvis]').forEach((c) => (c.onchange = () => {
        S.hiddenRels = [...$('#gfilters').querySelectorAll('input[name=relvis]:not(:checked)')].map((x) => x.value); dirty = true; loop(); persist();
      }));
      $('#gsavep').onclick = async () => { const name = await ui.askText('Preset name'); if (!name) return; readFilters(); S.presets[name] = { filters: structuredClone(S.filters), view: { ...S.view }, layout: S.layout, depth: S.depth, hiddenRels: [...S.hiddenRels] }; persist(true); renderFilters(); toast(`Preset “${name}” saved`); };
      $('#gdelp').onclick = () => { const p = $('#gpreset').value; if (!p) return; delete S.presets[p]; persist(true); renderFilters(); };
      $('#gpreset').onchange = act(async () => { const p = S.presets[$('#gpreset').value]; if (!p) return; Object.assign(S, { filters: structuredClone(p.filters || {}), view: p.view || S.view, layout: p.layout || S.layout, depth: p.depth || S.depth, hiddenRels: p.hiddenRels || [] }); syncControls(); renderFilters(); await loadView(); persist(); });
      indicator();
    }

    function readFilters() {
      const root = $('#gfilters'), vals = (n) => [...root.querySelectorAll(`input[name=${n}]:checked`)].map((x) => x.value);
      const csv = (n) => String(root.querySelector(`[name=${n}]`).value || '').split(',').map((s) => s.trim()).filter(Boolean);
      const one = (n) => { const v = root.querySelector(`[name=${n}]`).value; return v ? [v] : undefined; };
      const num = (n) => { const v = root.querySelector(`[name=${n}]`).value; return v === '' ? undefined : Number(v); };
      const nz = (a) => (a && a.length ? a : undefined);
      S.filters = { types: nz(vals('types')), rels: nz(vals('rels')), statuses: nz(vals('statuses')) || ['active', 'proposed'], sources: nz(vals('sources')), minImportance: num('minImportance'), minConfidence: num('minConfidence'),
        projects: one('projects'), people: one('people'), tags: nz(csv('tags')), topics: nz(csv('topics')), since: root.querySelector('[name=since]').value || undefined, until: root.querySelector('[name=until]').value || undefined };
      indicator();
    }
    async function clearFilters() { S.filters = { statuses: ['active', 'proposed'] }; S.hiddenRels = []; S.hiddenTypes = []; renderFilters(); await loadView(); persist(); }
    function indicator() {
      const f = S.filters, n = ['types', 'rels', 'sources', 'projects', 'people', 'tags', 'topics'].filter((k) => f[k]?.length).length + ['minImportance', 'minConfidence', 'since', 'until'].filter((k) => f[k]).length + (f.statuses && f.statuses.join() !== 'active,proposed' ? 1 : 0);
      $('#gfcount').textContent = n ? `${n} active` : ''; $('#gfcount').className = n ? 'tag acc' : '';
    }

    // ---------- discovery, archived ----------
    async function renderDiscover() {
      const box = $('#gdisc');
      box.innerHTML = '<div class="faint">Computing…</div>';
      const [d, arch] = await Promise.all([api('/api/graph/discovery' + (S.view.scope === 'project' && S.view.value ? `?project=${encodeURIComponent(S.view.value)}` : '')), api('/api/archived')]);
      box.innerHTML = d.sections.map((s) => `<details ${['hubs', 'missing-links', 'gaps'].includes(s.key) ? 'open' : ''}><summary>${esc(s.title)} <span class="faint">${s.items.length}</span>${s.kind === 'suggestion' ? ' <span class="tag warn">suggestion</span>' : ''}</summary>
        <div class="faint g-hint">${esc(s.explanation)}</div>${s.items.map((i) => `<div class="g-ditem">${i.ref ? `<a class="g-go" data-gref="${esc(i.ref)}" data-refs="${esc((i.refs || []).join(','))}">${esc(i.label)}</a>` : esc(i.label)} <span class="faint">${esc(i.evidence)}</span></div>`).join('') || '<div class="faint">None.</div>'}</details>`).join('')
        + `<details><summary>Archived <span class="faint">${arch.length}</span></summary>${arch.map((a) => `<div class="g-ditem">${esc(a.title)} <span class="faint">${esc(a.type)} · ${esc(a.archived_at.slice(0, 10))}</span> <button class="g-btn g-restore" data-path="${esc(a.path)}">Restore</button></div>`).join('') || '<div class="faint">None.</div>'}</details>`
        + `<div class="faint g-hint">${d.ms} ms · computed from graph queries, not AI</div>`;
      box.querySelectorAll('.g-go').forEach((a) => (a.onclick = act(async (e) => { e.preventDefault(); const refs = a.dataset.grefs ? a.dataset.grefs.split(',').filter(Boolean) : []; S.matches = new Set(refs); await focusRef(a.dataset.gref); })));
      box.querySelectorAll('.g-restore').forEach((b) => (b.onclick = act(async () => { const n = await api('/api/restore', { method: 'POST', body: { path: b.dataset.path } }); toast(`Restored “${n.title}”`); await focusRef(n.id); renderDiscover(); })));
    }

    // ---------- timeline ----------
    async function renderTimeline() {
      const tl = $('#gtimeline');
      const since = $('#tlsince').value, until = $('#tluntil').value, kinds = [...tl.querySelectorAll('input[name=tlk]:checked')].map((c) => c.value);
      const proj = S.view.scope === 'project' ? S.view.value : '';
      const r = await timed(api(`/api/graph/timeline?bucket=${$('#tlbucket').value}&limit=400${since ? '&since=' + since : ''}${until ? '&until=' + until : ''}${proj ? '&project=' + encodeURIComponent(proj) : ''}${kinds.length ? '&kinds=' + kinds.join(',') : ''}`));
      const max = Math.max(1, ...r.buckets.map((b) => Object.values(b.counts).reduce((s, x) => s + x, 0)));
      $('#tlchart').innerHTML = r.buckets.length ? r.buckets.map((b) => { const tot = Object.values(b.counts).reduce((s, x) => s + x, 0); return `<div class="tl-bar" title="${esc(b.at)}: ${tot} event(s) — ${esc(Object.entries(b.counts).map(([k, v]) => `${k} ${v}`).join(', '))}" data-at="${esc(b.at)}">${TL_KINDS.map((k) => b.counts[k] ? `<i class="tl-${k}" style="height:${b.counts[k] / max * 100}%"></i>` : '').join('')}</div>`; }).join('')
        : '<div class="faint">No events in this range.</div>';
      $('#tlchart').querySelectorAll('.tl-bar').forEach((b) => (b.onclick = () => { $('#tlsince').value = b.dataset.at; renderTimeline(); }));
      $('#tllist').innerHTML = `<div class="faint">${r.events.length} of ${r.total} event(s) · ${r.ms} ms${proj ? ' · project ' + esc(proj) : ''}. Historical versions stay in each memory's history; only current records are graph nodes.</div>`
        + r.events.map((e) => `<div class="tl-ev"><span class="mono faint">${esc(e.at.slice(0, 16).replace('T', ' '))}</span><span class="tag tl-${e.kind}">${e.kind}</span><a class="g-go" data-gref="${esc(e.ref)}">${esc(e.label)}</a>${e.detail ? ` <span class="faint">${esc(e.detail)}</span>` : ''}${e.project ? ` <span class="faint">· ${esc(e.project)}</span>` : ''}</div>`).join('');
      $('#tllist').querySelectorAll('.g-go').forEach((a) => (a.onclick = act(async (ev) => { ev.preventDefault(); setMode('graph'); await focusRef(a.dataset.gref); })));
    }
    function setMode(m) {
      S.mode = m;
      $('#gstage').hidden = m !== 'graph'; $('#gtimeline').hidden = m !== 'timeline';
      host.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
      if (m === 'timeline') renderTimeline(); else { resize(); }
    }

    // ---------- accessible list view ----------
    function renderList() {
      const box = $('#glist');
      if (!S.listView) { box.hidden = true; return; }
      box.hidden = false;
      const vis = [...visibleSet()].map((id) => model.nodes.get(id)).sort((a, b) => (a.hop ?? 9) - (b.hop ?? 9) || b.importance - a.importance).slice(0, 500);
      box.innerHTML = `<div class="faint">${vis.length} node(s) in view — arrow keys to move, Enter to select</div>` + vis.map((n) => `<div class="g-li" role="option" tabindex="-1" data-id="${esc(n.id)}" aria-selected="${n.id === S.selected}"><span class="g-type">${esc(n.type)}</span>${esc(n.label)} <span class="faint">${model.neighbors(n.id).length} links</span></div>`).join('');
      box.querySelectorAll('.g-li').forEach((el) => {
        el.onclick = () => select(el.dataset.id, { center: true });
        el.onkeydown = (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); el.nextElementSibling?.focus(); } if (e.key === 'ArrowUp') { e.preventDefault(); el.previousElementSibling?.focus(); } if (e.key === 'Enter') el.click(); };
      });
    }
    function highlightList() { $('#glist').querySelectorAll('.g-li').forEach((el) => el.setAttribute('aria-selected', String(el.dataset.id === S.selected))); }

    // ---------- misc UI ----------
    function status(r, msg) {
      const vis = visibleSet().size;
      $('#gstatus').textContent = msg || (r ? `${model.nodes.size} nodes · ${model.edges.size} edges${r.total ? ` · ${r.total} neurons match the filters` : ''}${r.truncated ? ' · limited — raise the node limit or narrow filters' : ''} · ${r.ms} ms` : `${vis} visible`);
    }
    function renderDiag(vis) {
      $('#gdiag').hidden = !S.diag;
      if (!S.diag) return;
      const mem = performance.memory ? ` · heap ${Math.round(performance.memory.usedJSHeapSize / 1048576)} MB` : '';
      $('#gdiag').textContent = `${diag.fps} fps · draw ${diag.drawMs} ms · nodes ${diag.nodesDrawn}/${vis.size} drawn (${model.nodes.size} loaded) · edges ${diag.edgesDrawn}/${model.edges.size} · labels ${diag.labels} · api ${diag.api} ms · sim ${alpha > 0.01 ? 'running' : 'idle'}${mem}`;
    }
    function announce(t) { $('#glive').textContent = t; }
    function toggleFocus() { S.focusMode = !S.focusMode && !!S.selected; if (S.focusMode) applyLayout(S.selected); dirty = true; loop(); renderList(); if (S.selected) showNode(S.selected); status(null, S.focusMode ? `Focus: ${label(S.selected)} (depth ${S.depth})` : 'Focus off'); }
    function act(fn) { return async (...a) => { try { await fn(...a); } catch (e) { if (e.message !== 'stale' && !destroyed) toast(e.message, true); } }; }
    function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

    function persist(now) {
      clearTimeout(saveTimer);
      const save = () => {
        const pinned = {};
        for (const n of model.nodes.values()) if (n.pinned) pinned[n.id] = [Math.round(n.x), Math.round(n.y)];
        S.pinned = { ...Object.fromEntries(Object.entries(S.pinned).filter(([id]) => !model.nodes.has(id))), ...pinned };
        api('/api/graph/state', { method: 'PUT', body: { version: 1, view: S.view, layout: S.layout, depth: S.depth, nodeLimit: S.nodeLimit, filters: S.filters, hiddenRels: S.hiddenRels,
          zoom: S.zoom, focus: S.selected, presets: S.presets, pinned: S.pinned } }).catch(() => {});
      };
      if (now) save(); else saveTimer = setTimeout(save, 800);
    }

    function syncControls() {
      $('#gscope').value = S.view.scope; $('#glayout').value = S.layout; $('#gdepth').value = String(S.depth); $('#glimit').value = String(S.nodeLimit);
      const sv = $('#gscopev');
      const opts = S.view.scope === 'project' ? facets.projects.map((p) => p.k) : S.view.scope === 'person' ? facets.people.map((p) => p.k) : S.view.scope === 'topic' ? [...facets.topics, ...facets.tags].map((t) => t.k) : [];
      sv.hidden = S.view.scope === 'global';
      sv.innerHTML = `<option value="">choose…</option>` + [...new Set(opts)].map((o) => `<option ${o === S.view.value ? 'selected' : ''}>${esc(o)}</option>`).join('');
    }

    // ---------- events ----------
    let down = null;
    cv.addEventListener('mousedown', (e) => {
      cv.focus();
      const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      const n = index.hit(x, y);
      down = { x, y, n, zx: S.zoom.x, zy: S.zoom.y, moved: false };
      if (n) n.dragging = true;
    });
    window.addEventListener('mousemove', onMove);
    function onMove(e) {
      const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      if (down) {
        if (Math.abs(x - down.x) + Math.abs(y - down.y) > 3) down.moved = true;
        if (!down.moved) return;
        if (down.n) { const [wx, wy] = toWorld(x, y); down.n.x = wx; down.n.y = wy; down.n.pinned = true; if (S.layout === 'force') kick(0.15); }
        else { S.zoom.x = down.zx + (x - down.x); S.zoom.y = down.zy + (y - down.y); }
        dirty = true; loop(); return;
      }
      if (e.target !== cv) return;
      const n = index.hit(x, y);
      const id = n ? n.id : null;
      if (id !== S.hover) { S.hover = id; dirty = true; loop(); cv.style.cursor = id ? 'pointer' : 'grab'; }
      const tip = $('#gtip');
      if (n) { tip.hidden = false; tip.style.left = (x + 14) + 'px'; tip.style.top = (y + 10) + 'px'; tip.innerHTML = `<b>${esc(n.label)}</b><br><span class="faint">${esc(n.type)}${n.project ? ' · ' + esc(n.project) : ''} · ${n.degree} links · imp ${n.importance}${n.status !== 'active' ? ' · ' + esc(n.status) : ''}</span>`; }
      else tip.hidden = true;
    }
    window.addEventListener('mouseup', onUp);
    function onUp(e) {
      if (!down) return;
      const d = down; down = null;
      if (d.n) d.n.dragging = false;
      if (d.moved) { persist(); return; }
      if (e.target !== cv) return;
      if (d.n) select(d.n.id);
      else {
        let best = null, bd = 6;
        for (const ed of model.edges.values()) {
          const a = model.nodes.get(ed.src), b = model.nodes.get(ed.dst);
          if (!a || !b || a.sx === undefined || S.hiddenRels.includes(ed.rel)) continue;
          const dd = C.distToSegment(d.x, d.y, a.sx, a.sy, b.sx, b.sy);
          if (dd < bd) { bd = dd; best = ed; }
        }
        if (best) showEdge(best); else select(null);
      }
    }
    cv.addEventListener('dblclick', act(async (e) => { const r = cv.getBoundingClientRect(); const n = index.hit(e.clientX - r.left, e.clientY - r.top); if (n) { select(n.id); await expand(n.id); } }));
    cv.addEventListener('wheel', (e) => { e.preventDefault(); const r = cv.getBoundingClientRect(); zoomBy(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    cv.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const r = cv.getBoundingClientRect(), n = index.hit(e.clientX - r.left, e.clientY - r.top);
      if (!n) return hideMenu();
      select(n.id);
      openMenu(n, e.clientX - r.left, e.clientY - r.top);
    });
    function openMenu(n, x, y) {
      const m = $('#gmenu');
      const items = [['open', 'Open details', 'Enter'], ['edit', 'Edit'], ['expand', 'Expand', 'E'], ['collapse', 'Collapse', 'C'], ['focus', S.focusMode ? 'Exit focus' : 'Focus', 'F'],
        ['link', 'Add relationship'], ['pin', n.pinned ? 'Unpin position' : 'Pin position', 'P'], ['copy', 'Copy ID'], ['history', 'View history'], ...(n.kind === 'neuron' ? [['page', 'Open full page']] : [['vault', 'Open document']])];
      m.innerHTML = items.map(([k, l, s]) => `<div role="menuitem" tabindex="-1" data-k="${k}">${esc(l)}${s ? `<kbd>${s}</kbd>` : ''}</div>`).join('');
      m.style.left = Math.min(x, W() - 190) + 'px'; m.style.top = Math.min(y, H() - items.length * 26 - 10) + 'px'; m.hidden = false;
      m.querySelector('[role=menuitem]').focus();
      m.querySelectorAll('[data-k]').forEach((it) => (it.onclick = act(async () => {
        hideMenu();
        const k = it.dataset.k;
        if (k === 'open') showNode(n.id);
        else if (k === 'edit') { await showNode(n.id); $('#gside').querySelector('[data-act=edit]')?.click(); }
        else if (k === 'expand') await expand(n.id);
        else if (k === 'collapse') collapse(n.id);
        else if (k === 'focus') toggleFocus();
        else if (k === 'link') { await showNode(n.id); $('#gside').querySelector('.g-addrel input')?.focus(); }
        else if (k === 'pin') { n.pinned = !n.pinned; if (!n.pinned) delete S.pinned[n.id]; persist(); kick(0.2); }
        else if (k === 'copy') navigator.clipboard?.writeText(n.id).then(() => toast('ID copied'));
        else if (k === 'history') { await showNode(n.id); $('#gside').querySelector('.g-version')?.parentElement.scrollIntoView(); }
        else if (k === 'page') go('neuron', n.id);
        else if (k === 'vault') go('vault', n.id.slice(4));
      })));
      m.onkeydown = (e) => {
        const its = [...m.querySelectorAll('[role=menuitem]')], i = its.indexOf(document.activeElement);
        if (e.key === 'ArrowDown') { e.preventDefault(); its[(i + 1) % its.length].focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); its[(i - 1 + its.length) % its.length].focus(); }
        else if (e.key === 'Enter') { e.preventDefault(); document.activeElement.click(); } else if (e.key === 'Escape') { hideMenu(); cv.focus(); }
      };
    }
    function hideMenu() { $('#gmenu').hidden = true; }

    function onKey(e) {
      if (S.mode !== 'graph') return;
      const tag = (e.target.tagName || '').toLowerCase();
      if (['input', 'textarea', 'select'].includes(tag)) { if (e.key === 'Escape') e.target.blur(); return; }
      if (e.key === '/' || ((e.metaKey || e.ctrlKey) && e.key === 'f')) { e.preventDefault(); $('#gq').focus(); $('#gq').select(); return; }
      if (e.key === 'Escape') { if (!$('#gmenu').hidden) hideMenu(); else if (S.focusMode) toggleFocus(); else if (S.matches.size) { S.matches = new Set(); $('#gq').value = ''; $('#gresults').innerHTML = ''; dirty = true; loop(); } else select(null); return; }
      if (e.key === '?') { $('#ghelp').hidden = !$('#ghelp').hidden; return; }
      if (e.key === '+' || e.key === '=') return zoomBy(1.25);
      if (e.key === '-') return zoomBy(0.8);
      if (e.key === '0') return fit();
      if (!S.selected) { if (e.key.startsWith('Arrow') || e.key === 'Enter') { const t = topNode(); if (t) { e.preventDefault(); select(t, { center: true }); } } return; }
      const dirs = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
      if (dirs[e.key]) { e.preventDefault(); const nb = model.neighborInDirection(S.selected, ...dirs[e.key]); if (nb) select(nb, { center: true }); else status(null, 'No connected node in that direction'); return; }
      if (e.key === 'Enter') { e.preventDefault(); return e.shiftKey ? go('neuron', S.selected) : act(() => expand(S.selected))(); }
      if (e.key === 'e') return act(() => expand(S.selected))();
      if (e.key === 'c') return collapse(S.selected);
      if (e.key === 'f') return toggleFocus();
      if (e.key === 'p') { const n = model.nodes.get(S.selected); if (n) { n.pinned = !n.pinned; persist(); dirty = true; loop(); } }
    }
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', resize);
    document.addEventListener('click', (e) => { if (!e.target.closest('#gmenu')) hideMenu(); if (e.target.classList?.contains('g-clearlink')) { e.preventDefault(); clearFilters(); } });

    $('#gq').addEventListener('input', debounce(act(runSearch), 220));
    $('#gq').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('#gresults .g-res')?.click(); } if (e.key === 'ArrowDown') { e.preventDefault(); $('#gresults .g-res')?.focus(); } });
    $('#gscope').onchange = () => { S.view = { scope: $('#gscope').value, value: '' }; syncControls(); if (S.view.scope === 'global') act(loadView)(); persist(); };
    $('#gscopev').onchange = act(async () => { S.view.value = $('#gscopev').value; if (S.view.value) await loadView(); persist(); });
    $('#glayout').onchange = () => { S.layout = $('#glayout').value; applyLayout(S.selected || (lastResult && lastResult.center)); persist(); };
    $('#gdepth').onchange = () => { S.depth = Number($('#gdepth').value); if (S.focusMode) { dirty = true; loop(); } persist(); };
    $('#glimit').onchange = act(async () => { S.nodeLimit = Number($('#glimit').value); await loadView(); persist(); });
    $('#greset').onclick = act(async () => { if (!await ui.ask('Reset graph view, filters and pinned positions? Saved presets are kept.')) return; await api('/api/graph/state', { method: 'DELETE' }); Object.assign(S, { view: { scope: 'global', value: '' }, layout: 'force', depth: 1, nodeLimit: 300, filters: { statuses: ['active', 'proposed'] }, hiddenRels: [], pinned: {}, focusMode: false, selected: null }); syncControls(); renderFilters(); await loadView(); });
    $('#gfit').onclick = fit; $('#gzin').onclick = () => zoomBy(1.25); $('#gzout').onclick = () => zoomBy(0.8);
    $('#grelayout').onclick = () => { for (const n of model.nodes.values()) { n.pinned = false; n.settle = 1; } S.pinned = {}; applyLayout(S.selected); persist(); };
    $('#gdiagbtn').onclick = () => { S.diag = !S.diag; $('#gdiag').hidden = !S.diag; loop(); };
    $('#glistbtn').onclick = () => { S.listView = !S.listView; renderList(); };
    host.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
    host.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => { host.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b)); $('#gside').hidden = b.dataset.tab !== 'details'; $('#gdisc').hidden = b.dataset.tab !== 'discover'; if (b.dataset.tab === 'discover') act(renderDiscover)(); }));
    $('#tlgo').onclick = act(renderTimeline);

    // ---------- boot ----------
    (async () => {
      try {
        const [st, f] = await Promise.all([api('/api/graph/state'), api('/api/graph/facets')]);
        facets = f;
        Object.assign(S, { view: st.view || S.view, layout: st.layout || S.layout, depth: st.depth || S.depth, nodeLimit: st.nodeLimit || S.nodeLimit, filters: st.filters || S.filters,
          hiddenRels: st.hiddenRels || [], presets: st.presets || {}, pinned: st.pinned || {} });
        if (st.zoom) S.zoom = st.zoom;
        syncControls(); renderFilters(); resize();
        if (deps.arg) { S.focus = deps.arg; S.view = { scope: 'global', value: '' }; syncControls(); await loadView({ useFocus: true }); select(deps.arg, { center: true }); }
        else { await loadView({ fit: !st.zoom }); if (st.focus && model.nodes.has(st.focus)) select(st.focus); }
        $('#gtotal').textContent = `${f.totals.neurons} neurons · ${f.totals.edges} relationships in vault`;
      } catch (e) { $('#gside').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
    })();

    return function unmount() {
      destroyed = true; cancelAnimationFrame(raf); persist(true);
      window.removeEventListener('keydown', onKey); window.removeEventListener('resize', resize);
      window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp);
      host.classList.remove('flush');
    };
  }

  const REL_TYPES = ['related_to', 'depends_on', 'part_of', 'belongs_to', 'supports', 'contradicts', 'supersedes', 'replaces', 'derived_from', 'caused_by', 'solves', 'blocks', 'requires',
    'achieves', 'evidence_for', 'implemented_in', 'created_by', 'collaborates_with', 'learned_from', 'located_at', 'pursues', 'references'];
  const TL_KINDS = ['created', 'updated', 'decision', 'milestone', 'link', 'superseded', 'handoff'];

  const TEMPLATE = `
  <h1 class="vh">Knowledge graph</h1>
  <div class="g-wrap">
    <aside class="g-left" aria-label="Graph controls">
      <div class="g-row"><span class="g-h">Graph</span><span class="g-modes" role="tablist"><button class="g-btn on" data-mode="graph" role="tab">Graph</button><button class="g-btn" data-mode="timeline" role="tab">Timeline</button></span></div>
      <label class="g-field"><span>View</span><select id="gscope" aria-label="Graph view scope"><option value="global">Global brain</option><option value="project">Project brain</option><option value="person">Person brain</option><option value="topic">Topic brain</option></select>
        <select id="gscopev" aria-label="Scope value" hidden></select></label>
      <div class="g-search"><input id="gq" placeholder="Search graph  ( / )" autocomplete="off" aria-label="Search the graph" aria-controls="gresults"><div id="gresults" role="listbox"></div></div>
      <div class="g-row g-ctl"><label>Layout <select id="glayout"><option>force</option><option>radial</option><option>hierarchical</option><option>clustered</option></select></label>
        <label>Depth <select id="gdepth"><option>1</option><option>2</option><option>3</option><option>4</option></select></label>
        <label>Limit <select id="glimit"><option>100</option><option>300</option><option>1000</option><option>2500</option><option>5000</option></select></label></div>
      <div class="g-row"><span class="g-h2">Filters</span><span id="gfcount"></span></div>
      <div id="gfilters" class="g-filters"></div>
      <div class="faint g-hint" id="gtotal"></div>
    </aside>
    <section class="g-center">
      <div class="g-toolbar">
        <span id="gstatus" class="faint" aria-live="polite"></span>
        <span class="g-tools"><button class="g-btn" id="gzout" title="Zoom out (−)" aria-label="Zoom out">−</button><button class="g-btn" id="gzin" title="Zoom in (+)" aria-label="Zoom in">+</button><button class="g-btn" id="gfit" title="Fit to view (0)">Fit</button>
          <button class="g-btn" id="grelayout" title="Unpin all and re-run layout">Re-layout</button><button class="g-btn" id="glistbtn" title="Accessible list of nodes">List</button><button class="g-btn" id="gdiagbtn" title="Rendering diagnostics">Diagnostics</button><button class="g-btn" id="greset" title="Reset graph state">Reset</button></span>
      </div>
      <div id="gstage" class="g-stage">
        <canvas id="gcanvas" tabindex="0" role="application" aria-label="Knowledge graph. Arrow keys move between connected nodes, Enter expands, F focuses, slash searches, question mark lists shortcuts."></canvas>
        <div id="gempty" class="g-empty" hidden>No nodes to show. Adjust filters or choose another view.</div>
        <div id="gtip" class="g-tip" hidden></div>
        <div id="gmenu" class="g-menu" role="menu" hidden></div>
        <div id="gdiag" class="g-diag mono" hidden></div>
        <div id="glist" class="g-list" role="listbox" aria-label="Nodes in view" hidden></div>
        <div id="ghelp" class="g-help" hidden><b>Keyboard</b><div><kbd>/</kbd> search · <kbd>Esc</kbd> clear / close · <kbd>Enter</kbd> expand · <kbd>Shift+Enter</kbd> full page</div>
          <div><kbd>←↑→↓</kbd> move to connected node · <kbd>E</kbd> expand · <kbd>C</kbd> collapse · <kbd>F</kbd> focus · <kbd>P</kbd> pin</div><div><kbd>+</kbd>/<kbd>−</kbd> zoom · <kbd>0</kbd> fit · <kbd>?</kbd> this help</div>
          <div class="faint">Mouse: drag empty space to pan, wheel to zoom, drag a node to move (pins it), double-click to expand, right-click for actions, click an edge to inspect it.</div></div>
        <div class="g-legend faint">○ person · ■ project · ◆ decision · ▲ goal · ▼ problem · ⬡ solution/lesson · ▯ document · dashed = proposed/inactive</div>
      </div>
      <div id="gtimeline" class="g-timeline" hidden>
        <div class="g-row"><label>From <input type="date" id="tlsince"></label><label>To <input type="date" id="tluntil"></label><label>Bucket <select id="tlbucket"><option>day</option><option selected>week</option><option>month</option></select></label>
          ${TL_KINDS.map((k) => `<label class="g-chk"><input type="checkbox" name="tlk" value="${k}" checked><span class="tag tl-${k}">${k}</span></label>`).join('')}<button class="g-btn primary" id="tlgo">Apply</button></div>
        <div id="tlchart" class="tl-chart"></div><div id="tllist" class="tl-list"></div>
      </div>
    </section>
    <aside class="g-right" aria-label="Details">
      <div class="g-tabs" role="tablist"><button class="g-btn on" data-tab="details" role="tab">Details</button><button class="g-btn" data-tab="discover" role="tab">Discover</button></div>
      <div id="gside" class="g-side"></div><div id="gdisc" class="g-side" hidden></div>
    </aside>
  </div>
  <div id="glive" class="sr-only" aria-live="polite"></div>`;

  root.GraphView = { mount };
})(window);
