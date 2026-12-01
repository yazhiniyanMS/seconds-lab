import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { secretFile, deviceConfig } from '../vault/home.ts';
import { tokenOk } from '../api/token.ts';
import { createMcpServer } from './server.ts';
import type { Brain } from '../brain.ts';

/** Separate bearer token for MCP-over-HTTP clients (not the UI token). Stored outside the vault, mode 0600. */
export function mcpToken(): string {
  const p = secretFile('mcp-token');
  if (existsSync(p)) return readFileSync(p, 'utf8').trim();
  const t = randomBytes(32).toString('base64url');
  writeFileSync(p, t, { mode: 0o600 }); chmodSync(p, 0o600);
  return t;
}

const MAX_BODY = 1024 * 1024, MAX_SESSIONS = 32, RATE = 240; // requests per 10 s per process

/**
 * Streamable HTTP transport (MCP spec 2025-03-26+) for the canonical Brain. Loopback only, bearer token, Host/Origin
 * checks (DNS rebinding), body limit, rate limit, bounded session count. Agent identity: X-Brain-Agent header, else
 * the client's declared name.
 */
export function mcpHttpHandler(brain: Brain) {
  const token = mcpToken();
  const sessions = new Map<string, { transport: StreamableHTTPServerTransport; last: number }>();
  let windowStart = Date.now(), count = 0;
  const json = (res: ServerResponse, code: number, body: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const gc = () => { const now = Date.now(); for (const [id, s] of sessions) if (now - s.last > 30 * 60_000) { s.transport.close().catch(() => {}); sessions.delete(id); } };

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (deviceConfig().mcp?.http_enabled === false) return json(res, 503, { error: 'MCP_HTTP_DISABLED', message: 'Enable MCP over HTTP in AI Connections' });
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) return json(res, 421, { error: 'BAD_HOST' });
    const origin = req.headers.origin;
    if (origin && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(origin)) return json(res, 403, { error: 'BAD_ORIGIN' });
    if (!tokenOk(req.headers.authorization?.replace(/^Bearer\s+/i, ''), token)) return json(res, 401, { error: 'UNAUTHORIZED', message: 'MCP bearer token required (see brain mcp config)' });
    const now = Date.now();
    if (now - windowStart > 10_000) { windowStart = now; count = 0; }
    if (++count > RATE) return json(res, 429, { error: 'RATE_LIMITED' });
    let body: unknown;
    if (req.method === 'POST') {
      const chunks: Buffer[] = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > MAX_BODY) return json(res, 413, { error: 'BODY_TOO_LARGE' }); chunks.push(c); }
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'); } catch { return json(res, 400, { jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null }); }
    }
    const sid = req.headers['mcp-session-id'] as string | undefined;
    let s = sid ? sessions.get(sid) : undefined;
    if (!s) {
      if (req.method !== 'POST' || !isInitializeRequest(body)) return json(res, 400, { jsonrpc: '2.0', error: { code: -32000, message: sid ? 'Unknown or expired session' : 'No session: send initialize first' }, id: null });
      gc();
      if (sessions.size >= MAX_SESSIONS) return json(res, 503, { error: 'TOO_MANY_SESSIONS' });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID(), onsessioninitialized: (id) => { sessions.set(id, { transport, last: Date.now() }); } });
      transport.onclose = () => { if (transport.sessionId) sessions.delete(transport.sessionId); };
      const agentHeader = req.headers['x-brain-agent'];
      const server = createMcpServer(brain, { agent: typeof agentHeader === 'string' ? agentHeader : undefined });
      await server.connect(transport);
      s = { transport, last: Date.now() };
    }
    s.last = Date.now();
    await s.transport.handleRequest(req as any, res, body);
  };
}

/** Standalone MCP HTTP server (`brain mcp http`). */
export async function startMcpHttp(brain: Brain, port = 7890): Promise<{ server: Server; url: string; close: () => Promise<void> }> {
  const handle = mcpHttpHandler(brain);
  const server = createServer((req, res) => {
    if (!(req.url ?? '').startsWith('/mcp')) { res.writeHead(404).end(); return; }
    handle(req, res).catch((e) => { if (!res.headersSent) { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'INTERNAL', message: (e as Error).message })); } });
  });
  await new Promise<void>((r, j) => { server.once('error', j); server.listen(port, '127.0.0.1', () => r()); });
  const p = (server.address() as any).port;
  return { server, url: `http://127.0.0.1:${p}/mcp`, close: () => new Promise((r) => server.close(() => r())) };
}
