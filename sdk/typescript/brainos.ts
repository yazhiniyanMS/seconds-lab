/**
 * BrainOS integration SDK (TypeScript / JavaScript, no dependencies; Node ≥ 18, Deno, Bun, browsers with fetch).
 * Talks to the local integration API (/v1) with a scoped key from `brain token create <name>`.
 *
 *   const brain = new BrainOS({ key: process.env.BRAINOS_KEY! });
 *   const hits = await brain.search('thumbnail cache');
 *   await brain.remember({ type: 'decision', title: 'Use SQLite for metadata' }, { provider: 'my-app', origin: 'user_provided' });
 *
 * Every tool in GET /v1/tools can be called with brain.call(name, args); the helpers below are thin wrappers.
 * Writes are attributed to the key's agent and may be queued for review, depending on the key's write mode.
 */
export interface BrainOSOptions { key: string; url?: string; fetch?: typeof fetch }
export interface Attribution { provider?: string; model?: string; session_id?: string; origin?: 'user_provided' | 'observed' | 'imported' | 'inferred' | 'generated'; evidence?: string[] }
export class BrainOSError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

export class BrainOS {
  readonly url: string; private key: string; private f: typeof fetch;
  constructor(o: BrainOSOptions) {
    this.key = o.key; this.f = o.fetch ?? fetch;
    this.url = (o.url ?? (typeof process !== 'undefined' ? process.env?.BRAINOS_API : undefined) ?? 'http://127.0.0.1:7878').replace(/\/$/, '');
  }
  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await this.f(this.url + path, { method, headers: { authorization: `Bearer ${this.key}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new BrainOSError(r.status, j.error ?? 'HTTP_ERROR', j.message ?? `HTTP ${r.status}`);
    return j as T;
  }
  whoami() { return this.req<{ agent: string; name: string; capability: Record<string, unknown>; expires: string | null }>('GET', '/v1/whoami'); }
  async tools() { return (await this.req<{ tools: { name: string; description: string; input_schema: unknown; read_only: boolean }[] }>('GET', '/v1/tools')).tools; }
  async call<T = any>(tool: string, args: Record<string, unknown> = {}): Promise<T> { return (await this.req<{ result: T }>('POST', `/v1/tools/${tool}`, args)).result; }

  search(query: string, opts: { project?: string; limit?: number } = {}) { return this.call('memory_search', { query, ...opts }); }
  context(task: string, opts: { project?: string; preset?: string; budget?: number } = {}) { return this.call('memory_context', { task, ...opts }); }
  get(ref: string) { return this.call('memory_get', { ref }); }
  remember(memory: { type: string; title: string; content?: string; project?: string; tags?: string[]; confidence?: number }, attribution: Attribution = {}) { return this.call('memory_create', { ...memory, attribution }); }
  propose(memory: { type: string; title: string; content?: string; project?: string }, reason = 'Proposed through the BrainOS SDK') { return this.call('memory_propose', { ...memory, reason }); }
  resume(project: string) { return this.call('project_resume', { project }); }
}
