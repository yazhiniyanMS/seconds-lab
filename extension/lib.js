// Shared, DOM-free logic (also unit-tested in Node: test/extension.test.ts).
export const DEFAULT_API = 'http://127.0.0.1:7878';

/** Build a memory proposal from a page capture. Everything is a proposal: the user reviews it in the Memory Inbox. */
export function buildProposal({ url, title, selection, note, kind }) {
  const clean = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  const host = (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } })();
  const sel = String(selection ?? '').trim().slice(0, 8000);
  const noteText = String(note ?? '').trim().slice(0, 2000);
  const heading = clean(title, 140) || host || 'Web page';
  const lines = [];
  if (noteText) lines.push(noteText, '');
  if (sel) lines.push(...sel.split('\n').map((l) => `> ${l}`), '');
  lines.push(`Source: ${url}`);
  const type = kind === 'link' ? 'resource' : sel ? 'observation' : 'resource';
  return {
    type,
    title: sel && !noteText ? `“${clean(sel, 90)}” — ${host}` : heading,
    content: lines.join('\n').slice(0, 19000),
    source: `browser:${host}`,
    source_ref: url,
    confidence: 0.9,
    reason: kind === 'link' ? 'Link saved from the browser' : sel ? 'Selection saved from the browser' : 'Page saved from the browser',
  };
}

export class BrainClient {
  constructor(key, api = DEFAULT_API, f = globalThis.fetch) { this.key = key; this.api = api.replace(/\/$/, ''); this.f = f; }
  async req(method, path, body) {
    const r = await this.f(this.api + path, { method, headers: { authorization: `Bearer ${this.key}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.message || j.error || `HTTP ${r.status}`);
    return j;
  }
  whoami() { return this.req('GET', '/v1/whoami'); }
  async call(tool, args) { return (await this.req('POST', `/v1/tools/${tool}`, args)).result; }
  search(query, limit = 8) { return this.call('memory_search', { query, limit }); }
  propose(p) { const { reason, ...memory } = p; return this.call('memory_propose', { ...memory, reason }); }
  context(task) { return this.call('memory_context', { task, preset: 'minimal' }); }
}
