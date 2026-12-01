import { randomBytes } from 'node:crypto';
import { err } from '../core/errors.ts';
import { signB64, sha256hex } from './crypto.ts';

/** HTTP client for the relay. Every authenticated request is signed by this device's Ed25519 key. */
export class RelayClient {
  url: string; vaultId: string; deviceId: string; signPriv: string;
  constructor(url: string, vaultId: string, deviceId: string, signPriv: string) {
    this.url = url.replace(/\/$/, ''); this.vaultId = vaultId; this.deviceId = deviceId; this.signPriv = signPriv;
    const u = new URL(this.url);
    if (u.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) && !/^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(u.hostname))
      throw err('INSECURE_RELAY', 'Use https:// for relays outside this machine or local network');
  }
  static authHeader(method: string, path: string, body: Buffer, deviceId: string, signPriv: string) {
    const ts = Date.now(), nonce = randomBytes(12).toString('hex');
    const sig = signB64(signPriv, `${method}\n${path}\n${ts}\n${nonce}\n${sha256hex(body)}`);
    return `BrainSig device=${deviceId},ts=${ts},nonce=${nonce},sig=${sig}`;
  }
  async req(method: string, path: string, body?: unknown, opts: { raw?: Buffer; auth?: boolean; json?: boolean; headers?: Record<string, string> } = {}): Promise<any> {
    const buf = opts.raw ?? Buffer.from(body === undefined ? '' : JSON.stringify(body));
    const headers: Record<string, string> = { 'content-type': opts.raw ? 'application/octet-stream' : 'application/json' };
    Object.assign(headers, opts.headers ?? {});
    if (opts.auth !== false) headers.authorization = RelayClient.authHeader(method, path, buf, this.deviceId, this.signPriv);
    let res: Response;
    try { res = await fetch(this.url + path, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : new Uint8Array(buf), signal: AbortSignal.timeout(30_000) }); }
    catch (e) { throw err('RELAY_UNREACHABLE', `Relay unreachable: ${(e as Error).message}`); }
    if (res.status === 404 && method === 'HEAD') return null;
    if (!res.ok) { let m = ''; try { const j = await res.json() as any; m = [j.error, j.message].filter(Boolean).join(': '); } catch { /* ignore */ } throw err(res.status === 401 || res.status === 403 ? 'RELAY_AUTH' : 'RELAY_ERROR', `Relay ${res.status}: ${m}`); }
    if (method === 'HEAD') return true;
    return opts.json === false ? Buffer.from(await res.arrayBuffer()) : res.json();
  }
  v(path: string) { return `/v1/vaults/${this.vaultId}${path}`; }
}
