/*
 * Graph core: client-side graph model, layouts, spatial index and label placement.
 * Pure logic (no DOM) so it is unit-tested in Node (test/graph-core.test.ts).
 * Loaded as a classic script; exposes `GraphCore` on window/globalThis.
 */
(function (root) {
  'use strict';

  // ---------- visual encoding ----------
  // Shape carries the type category so meaning never depends on colour alone.
  const CATEGORY = {
    person: 'person', organization: 'org', project: 'project',
    decision: 'decision', goal: 'goal', milestone: 'goal', task: 'task',
    problem: 'problem', solution: 'solution', lesson: 'solution',
    event: 'event', meeting: 'event', place: 'event',
    manual: 'doc', note: 'doc', handoff: 'doc',
  };
  const SHAPES = { person: 'circle', org: 'square', project: 'square', decision: 'diamond', goal: 'triangle', task: 'square-sm',
    problem: 'triangle-down', solution: 'hexagon', event: 'circle-sm', doc: 'page', other: 'circle' };
  const category = (type) => CATEGORY[type] || 'other';
  const shapeFor = (type) => SHAPES[category(type)];

  // Edge styles by relationship meaning (dash pattern + emphasis), colour comes from CSS tokens.
  const EDGE_STYLES = {
    depends_on: { dash: [], arrow: true, tone: 'strong' }, requires: { dash: [], arrow: true, tone: 'strong' },
    part_of: { dash: [], arrow: true, tone: 'strong' }, belongs_to: { dash: [], arrow: true, tone: 'strong' },
    created_by: { dash: [], arrow: true, tone: 'normal' }, implemented_in: { dash: [], arrow: true, tone: 'normal' },
    supports: { dash: [], arrow: true, tone: 'ok' }, evidence_for: { dash: [], arrow: true, tone: 'ok' }, achieves: { dash: [], arrow: true, tone: 'ok' }, solves: { dash: [], arrow: true, tone: 'ok' },
    contradicts: { dash: [6, 4], arrow: false, tone: 'err' }, blocks: { dash: [6, 4], arrow: true, tone: 'warn' },
    supersedes: { dash: [2, 3], arrow: true, tone: 'faint' }, replaces: { dash: [2, 3], arrow: true, tone: 'faint' },
    derived_from: { dash: [1, 3], arrow: true, tone: 'normal' }, learned_from: { dash: [1, 3], arrow: true, tone: 'normal' },
    references: { dash: [], arrow: false, tone: 'faint', thin: true },
  };
  const edgeStyle = (rel) => EDGE_STYLES[rel] || { dash: [], arrow: false, tone: 'faint' };

  const nodeRadius = (n) => 4 + Math.min(9, (n.importance || 3) * 0.9 + Math.sqrt(n.degree || 0) * 0.9);

  // ---------- model ----------
  class GraphModel {
    constructor() { this.nodes = new Map(); this.edges = new Map(); this.adj = new Map(); }

    clear() { this.nodes.clear(); this.edges.clear(); this.adj.clear(); }

    /**
     * Merge a server result. Existing nodes keep their positions (stable layout); new nodes are placed
     * near the node that introduced them. `origin` records which expansion brought a node in (for collapse).
     */
    merge(result, origin, rng) {
      const rand = rng || Math.random;
      const added = [];
      const spread = 45 * Math.sqrt(this.nodes.size + result.nodes.length + 1); // keeps initial density bounded
      for (const n of result.nodes) {
        const cur = this.nodes.get(n.id);
        if (cur) { Object.assign(cur, n, { x: cur.x, y: cur.y, pinned: cur.pinned, origin: cur.origin }); continue; }
        const anchor = this.nodes.get(n.via) || this.nodes.get(origin) || null;
        const a = rand() * Math.PI * 2, r = anchor ? 60 + rand() * 50 : spread * Math.sqrt(rand());
        const node = { ...n, x: (anchor ? anchor.x : 0) + Math.cos(a) * r, y: (anchor ? anchor.y : 0) + Math.sin(a) * r, vx: 0, vy: 0,
          settle: 1, pinned: false, origin: origin === undefined ? null : (n.id === origin ? null : origin) };
        this.nodes.set(n.id, node);
        added.push(node);
      }
      for (const e of result.edges) this.edges.set(e.id, e);
      this.rebuildAdjacency();
      return added;
    }

    rebuildAdjacency() {
      this.adj = new Map();
      for (const e of this.edges.values()) {
        if (!this.nodes.has(e.src) || !this.nodes.has(e.dst)) { this.edges.delete(e.id); continue; }
        if (!this.adj.has(e.src)) this.adj.set(e.src, new Set());
        if (!this.adj.has(e.dst)) this.adj.set(e.dst, new Set());
        this.adj.get(e.src).add(e.dst); this.adj.get(e.dst).add(e.src);
      }
    }

    neighbors(id) { return [...(this.adj.get(id) || [])]; }
    edgesOf(id) { return [...this.edges.values()].filter((e) => e.src === id || e.dst === id); }

    /**
     * Collapse: remove nodes introduced by expanding `id` (recursively), except protected ones
     * (pinned, the id itself, and anything in `keep`). Returns removed ids.
     */
    collapse(id, keep) {
      const protect = new Set(keep || []); protect.add(id);
      const removed = [];
      let frontier = [id];
      while (frontier.length) {
        const next = [];
        for (const n of this.nodes.values()) {
          if (frontier.includes(n.origin) && !protect.has(n.id) && !n.pinned) { removed.push(n.id); next.push(n.id); }
        }
        for (const r of next) this.nodes.delete(r);
        frontier = next;
      }
      this.rebuildAdjacency();
      return removed;
    }

    /** Breadth-first hop distance from root over loaded edges (cycle-safe). */
    bfs(rootId, maxDepth, edgeOk) {
      const dist = new Map([[rootId, 0]]);
      let frontier = [rootId];
      for (let d = 1; d <= (maxDepth ?? 99) && frontier.length; d++) {
        const next = [];
        for (const id of frontier) for (const e of this.edges.values()) {
          if (edgeOk && !edgeOk(e)) continue;
          const o = e.src === id ? e.dst : e.dst === id ? e.src : null;
          if (o && !dist.has(o)) { dist.set(o, d); next.push(o); }
        }
        frontier = next;
      }
      return dist;
    }

    /** Ids visible under focus mode and client-side type hiding. Filtering never deletes data. */
    visible(opts) {
      const o = opts || {};
      const focusSet = o.focus ? this.bfs(o.focus, o.focusDepth ?? 1, o.edgeOk) : null;
      const out = new Set();
      for (const n of this.nodes.values()) {
        if (focusSet && !focusSet.has(n.id)) continue;
        if (o.hiddenTypes && o.hiddenTypes.has(n.type) && n.id !== o.focus) continue;
        out.add(n.id);
      }
      return out;
    }

    /** Neighbour of `id` best matching a screen direction (for arrow-key navigation). */
    neighborInDirection(id, dx, dy) {
      const n = this.nodes.get(id);
      if (!n) return null;
      let best = null, bestScore = -Infinity;
      for (const o of this.neighbors(id)) {
        const m = this.nodes.get(o); if (!m) continue;
        const vx = m.x - n.x, vy = m.y - n.y, len = Math.hypot(vx, vy) || 1;
        const cos = (vx * dx + vy * dy) / len;
        if (cos < 0.3) continue;
        const score = cos * 2 - len / 1000;
        if (score > bestScore) { bestScore = score; best = o; }
      }
      return best;
    }
  }

  // ---------- layouts ----------
  /**
   * One force-directed tick with grid-based repulsion. Each node only feels nodes in the 3×3 neighbouring cells,
   * and crowded cells are sampled (every k-th member, force scaled by k), so a tick is O(n) even when dense.
   * Returns the total movement (to detect convergence).
   */
  function forceTick(model, visibleIds, alpha) {
    const CELL = 140, REP = 2600, SPRING = 0.02, LEN = 85, GRAV = 0.0025;
    const nodes = [];
    for (const id of visibleIds) { const n = model.nodes.get(id); if (n) nodes.push(n); }
    const grid = new Map();
    const key = (cx, cy) => cx * 73856093 ^ cy * 19349663;
    for (const n of nodes) { const k = key(Math.floor(n.x / CELL), Math.floor(n.y / CELL)); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(n); }
    for (const a of nodes) {
      const cx = Math.floor(a.x / CELL), cy = Math.floor(a.y / CELL);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const cell = grid.get(key(cx + i, cy + j)); if (!cell) continue;
        const stride = Math.max(1, Math.ceil(cell.length / 24));
        const start = stride > 1 ? Math.floor(Math.random() * stride) : 0;
        for (let q = start; q < cell.length; q += stride) {
          const b = cell[q];
          if (a === b) continue;
          let dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy;
          if (d2 < 0.01) { dx = (Math.random() - 0.5); dy = (Math.random() - 0.5); d2 = 0.5; }
          if (d2 > CELL * CELL) continue;
          const f = REP * stride / d2;
          a.vx += dx * f / Math.sqrt(d2) * 0.5; a.vy += dy * f / Math.sqrt(d2) * 0.5;
        }
      }
    }
    for (const e of model.edges.values()) {
      const a = model.nodes.get(e.src), b = model.nodes.get(e.dst);
      if (!a || !b || !visibleIds.has(a.id) || !visibleIds.has(b.id)) continue;
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, f = (d - LEN) * SPRING;
      a.vx += dx / d * f; a.vy += dy / d * f; b.vx -= dx / d * f; b.vy -= dy / d * f;
    }
    let moved = 0;
    for (const n of nodes) {
      if (n.pinned || n.dragging) { n.vx = n.vy = 0; continue; }
      n.vx -= n.x * GRAV; n.vy -= n.y * GRAV;
      const mobility = Math.max(0.15, n.settle ?? 1) * alpha;
      const sx = Math.max(-12, Math.min(12, n.vx * mobility)), sy = Math.max(-12, Math.min(12, n.vy * mobility));
      n.x += sx; n.y += sy; moved += Math.abs(sx) + Math.abs(sy);
      n.vx *= 0.55; n.vy *= 0.55;
      if (n.settle > 0.15) n.settle *= 0.985;
    }
    return moved;
  }

  /** Concentric rings by hop distance around `rootId`; children placed near their parent's angle. */
  function radialLayout(model, visibleIds, rootId) {
    const dist = model.bfs(rootId, 99);
    const rings = new Map();
    for (const id of visibleIds) { const d = dist.has(id) ? dist.get(id) : 99; if (!rings.has(d)) rings.set(d, []); rings.get(d).push(id); }
    const pos = new Map([[rootId, [0, 0]]]);
    const angle = new Map([[rootId, 0]]);
    const levels = [...rings.keys()].sort((a, b) => a - b);
    for (const d of levels) {
      if (d === 0) continue;
      const ids = rings.get(d);
      const parentAngle = (id) => { for (const p of model.neighbors(id)) if (dist.get(p) === d - 1 && angle.has(p)) return angle.get(p); return Math.PI * 2 * (hash(id) % 1000) / 1000; };
      ids.sort((a, b) => parentAngle(a) - parentAngle(b));
      const R = (d === 99 ? (levels.length) : d) * 150;
      ids.forEach((id, i) => {
        const a = (i / ids.length) * Math.PI * 2 + (d % 2) * 0.2;
        angle.set(id, a); pos.set(id, [Math.cos(a) * R, Math.sin(a) * R]);
      });
    }
    return pos;
  }

  /** Layered top-down tree from `rootId` (BFS layers), ordered to reduce crossings by parent position. */
  function hierarchicalLayout(model, visibleIds, rootId) {
    const dist = model.bfs(rootId, 99);
    const layers = new Map();
    for (const id of visibleIds) { const d = dist.has(id) ? dist.get(id) : -1; if (!layers.has(d)) layers.set(d, []); layers.get(d).push(id); }
    const pos = new Map();
    const order = [...layers.keys()].filter((d) => d >= 0).sort((a, b) => a - b);
    for (const d of order) {
      const ids = layers.get(d);
      const px = (id) => { const xs = model.neighbors(id).filter((p) => dist.get(p) === d - 1 && pos.has(p)).map((p) => pos.get(p)[0]); return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0; };
      ids.sort((a, b) => px(a) - px(b));
      const gap = Math.max(70, Math.min(160, 2400 / ids.length));
      ids.forEach((id, i) => pos.set(id, [(i - (ids.length - 1) / 2) * gap, d * 130]));
    }
    const unreached = layers.get(-1) || [];
    unreached.forEach((id, i) => pos.set(id, [(i - (unreached.length - 1) / 2) * 80, (order.length + 1) * 130]));
    return pos;
  }

  /** Groups by key (project, else type) arranged on a grid; members on a compact spiral. */
  function clusteredLayout(model, visibleIds, keyFn) {
    const groups = new Map();
    for (const id of visibleIds) { const n = model.nodes.get(id); const k = keyFn(n); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(id); }
    const keys = [...groups.keys()].sort((a, b) => groups.get(b).length - groups.get(a).length);
    const cols = Math.ceil(Math.sqrt(keys.length));
    const pos = new Map(), centers = new Map();
    let maxR = 0;
    for (const k of keys) maxR = Math.max(maxR, Math.sqrt(groups.get(k).length) * 22 + 60);
    keys.forEach((k, gi) => {
      const cx = (gi % cols) * maxR * 2.3, cy = Math.floor(gi / cols) * maxR * 2.3;
      centers.set(k, [cx, cy]);
      const ids = groups.get(k).sort((a, b) => (model.nodes.get(b).importance || 0) - (model.nodes.get(a).importance || 0));
      ids.forEach((id, i) => { const r = 22 * Math.sqrt(i), a = i * 2.39996; pos.set(id, [cx + Math.cos(a) * r, cy + Math.sin(a) * r]); });
    });
    return { pos, centers };
  }

  // ---------- spatial index for hit-testing ----------
  function buildIndex(nodes, cell) {
    const C = cell || 40, grid = new Map();
    for (const n of nodes) {
      const k = Math.floor(n.sx / C) + ',' + Math.floor(n.sy / C);
      if (!grid.has(k)) grid.set(k, []); grid.get(k).push(n);
    }
    return {
      hit(x, y, slop) {
        const cx = Math.floor(x / C), cy = Math.floor(y / C);
        let best = null, bd = Infinity;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const n of grid.get((cx + i) + ',' + (cy + j)) || []) {
          const d = Math.hypot(n.sx - x, n.sy - y);
          if (d <= n.sr + (slop || 4) && d < bd) { bd = d; best = n; }
        }
        return best;
      },
    };
  }

  function distToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  // ---------- label placement ----------
  /** Greedy non-overlapping label placement; candidates must be sorted by priority (highest first). */
  function placeLabels(cands, maxLabels) {
    const C = 24, occ = new Set(), out = [];
    for (const c of cands) {
      if (out.length >= (maxLabels || 400)) break;
      const x0 = Math.floor(c.x / C), x1 = Math.floor((c.x + c.w) / C), y0 = Math.floor((c.y - c.h) / C), y1 = Math.floor(c.y / C);
      let free = true;
      for (let i = x0; i <= x1 && free; i++) for (let j = y0; j <= y1; j++) if (occ.has(i + ',' + j)) { free = false; break; }
      if (!free && !c.force) continue;
      for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) occ.add(i + ',' + j);
      out.push(c);
    }
    return out;
  }

  function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); }

  root.GraphCore = { GraphModel, forceTick, radialLayout, hierarchicalLayout, clusteredLayout, buildIndex, distToSegment, placeLabels,
    shapeFor, category, edgeStyle, nodeRadius, hash };
})(typeof window !== 'undefined' ? window : globalThis);
