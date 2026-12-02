import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { err } from '../core/errors.ts';
import { appHome } from '../vault/home.ts';
import { atomicWrite } from '../core/atomic.ts';

/**
 * AI provider management. Providers are device-local (never synced, never in the vault). API keys are write-only:
 * stored in the macOS Keychain (service "BrainOS AI") or, elsewhere / for tests, a 0600 file, and never returned by any API.
 * Only adapters that are fully implemented are listed in KINDS.
 */
export const KINDS = {
  anthropic: { label: 'Anthropic Claude API', endpoint: 'https://api.anthropic.com', needsKey: true, cloud: true, auth: 'API key', auth_note: 'Anthropic authenticates API use with an API key from console.anthropic.com. A Claude.ai (Pro/Max) subscription login cannot be used by other applications, so BrainOS does not offer one.' },
  openai: { label: 'OpenAI API', endpoint: 'https://api.openai.com/v1', needsKey: true, cloud: true, auth: 'API key', auth_note: 'OpenAI authenticates API use with an API key from platform.openai.com. A ChatGPT subscription login cannot be used by other applications, so BrainOS does not offer one.' },
  gemini: { label: 'Google Gemini API', endpoint: 'https://generativelanguage.googleapis.com', needsKey: true, cloud: true, auth: 'API key', auth_note: 'Google AI Studio issues API keys for the Gemini API (aistudio.google.com). Google OAuth exists for Google Cloud and Vertex AI, but it is not offered here, so BrainOS uses an API key and does not present it as a sign-in.' },
  ollama: { label: 'Ollama (local)', endpoint: 'http://127.0.0.1:11434', needsKey: false, cloud: false, auth: 'None (local)', auth_note: 'Ollama runs on this computer and needs no account. Models are pulled with `ollama pull <model>`.' },
  lmstudio: { label: 'LM Studio (local)', endpoint: 'http://127.0.0.1:1234/v1', needsKey: false, cloud: false, auth: 'None (local)', auth_note: 'Start the LM Studio local server (Developer tab) and load a model.' },
  'openai-compatible': { label: 'OpenAI-compatible endpoint', endpoint: '', needsKey: false, cloud: false, auth: 'Optional API key', auth_note: 'Any server that implements /models and /chat/completions (vLLM, LiteLLM, OpenRouter, llama.cpp…). Add a key only if the server requires one.' },
} as const;
export type ProviderKind = keyof typeof KINDS;
export interface Provider { id: string; name: string; kind: ProviderKind; endpoint: string; model?: string; allow_cloud?: boolean; enabled: boolean; key_hint?: string; status?: { ok: boolean; at: string; code?: string; error?: string } }
export interface AiConfig { providers: Provider[]; default?: string; features: { ask?: string; extract?: string }; feature_models?: { ask?: string; extract?: string }; auto?: { sessions?: boolean } }

const cfgPath = () => join(appHome(), 'ai-providers.json');
const secPath = () => join(appHome(), 'ai-secrets.json');
export function loadConfig(): AiConfig { try { return { providers: [], features: {}, ...(JSON.parse(readFileSync(cfgPath(), 'utf8'))) }; } catch { return { providers: [], features: {} }; } }
function saveConfig(c: AiConfig) { atomicWrite(cfgPath(), JSON.stringify(c, null, 2)); try { chmodSync(cfgPath(), 0o600); } catch { /* best effort */ } }

/* ---- secrets: Keychain on macOS, 0600 file otherwise ---- */
const useKeychain = () => process.platform === 'darwin' && process.env.BRAINOS_SECRETS !== 'file';
const useSecretTool = () => process.platform === 'linux' && process.env.BRAINOS_SECRETS !== 'file' && !!whichSync('secret-tool');
const useDpapi = () => process.platform === 'win32' && process.env.BRAINOS_SECRETS !== 'file';
function whichSync(bin: string): string | null { try { return execFileSync(process.platform === 'win32' ? 'where' : '/usr/bin/which', [bin], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().split('\n')[0].trim() || null; } catch { return null; } }
const ps = (script: string, input?: string) => execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], { input, stdio: ['pipe', 'pipe', 'ignore'] }).toString().trim();
/**
 * Credential storage: macOS Keychain (`security`), Linux Secret Service (`secret-tool`, libsecret), Windows DPAPI (the file holds
 * only ciphertext bound to the Windows user), otherwise a 0600 file. The macOS path is exercised on this Mac; the Linux and Windows
 * paths are implemented against the platform tools' documented behaviour and have NOT been run on those systems.
 */
export const secrets = {
  set(id: string, value: string) {
    if (useKeychain()) { execFileSync('security', ['add-generic-password', '-U', '-s', 'BrainOS AI', '-a', id, '-w', value], { stdio: 'ignore' }); return; }
    if (useSecretTool()) { execFileSync('secret-tool', ['store', '--label', `BrainOS AI ${id}`, 'service', 'BrainOS AI', 'account', id], { input: value, stdio: ['pipe', 'ignore', 'ignore'] }); return; }
    let m: Record<string, string> = {}; try { m = JSON.parse(readFileSync(secPath(), 'utf8')); } catch { /* new */ }
    m[id] = useDpapi() ? 'dpapi:' + ps('Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes([Console]::In.ReadLine()),$null,"CurrentUser"))', value + '\n') : value;
    writeFileSync(secPath(), JSON.stringify(m), { mode: 0o600 }); try { chmodSync(secPath(), 0o600); } catch { /* best effort */ }
  },
  get(id: string): string | undefined {
    if (useKeychain()) { try { return execFileSync('security', ['find-generic-password', '-s', 'BrainOS AI', '-a', id, '-w'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || undefined; } catch { return undefined; } }
    if (useSecretTool()) { try { return execFileSync('secret-tool', ['lookup', 'service', 'BrainOS AI', 'account', id], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || undefined; } catch { return undefined; } }
    let v: string | undefined; try { v = JSON.parse(readFileSync(secPath(), 'utf8'))[id]; } catch { return undefined; }
    if (v?.startsWith('dpapi:') && useDpapi()) { try { return ps('Add-Type -AssemblyName System.Security; [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String([Console]::In.ReadLine()),$null,"CurrentUser"))', v.slice(6) + '\n') || undefined; } catch { return undefined; } }
    return v;
  },
  delete(id: string) {
    if (useKeychain()) { try { execFileSync('security', ['delete-generic-password', '-s', 'BrainOS AI', '-a', id], { stdio: 'ignore' }); } catch { /* absent */ } return; }
    if (useSecretTool()) { try { execFileSync('secret-tool', ['clear', 'service', 'BrainOS AI', 'account', id], { stdio: 'ignore' }); } catch { /* absent */ } return; }
    try { const m = JSON.parse(readFileSync(secPath(), 'utf8')); delete m[id]; writeFileSync(secPath(), JSON.stringify(m), { mode: 0o600 }); } catch { /* absent */ }
  },
  /** Where credentials are kept on this machine (shown in the UI). */
  backend: (): string => (useKeychain() ? 'macOS Keychain' : useSecretTool() ? 'Linux Secret Service (libsecret)' : useDpapi() ? 'Windows DPAPI (encrypted file)' : 'a private file readable only by you (0600)'),
};

/** Public view of a provider: never includes the key. */
export const publicProvider = (p: Provider) => ({ ...p, has_key: !!secrets.get(p.id), cloud: isCloud(p), label: KINDS[p.kind].label, auth: KINDS[p.kind].auth, auth_note: KINDS[p.kind].auth_note });
export const listProviders = () => { const c = loadConfig(); return { providers: c.providers.map(publicProvider), default: c.default ?? null, features: c.features, feature_models: c.feature_models ?? {}, secret_store: secrets.backend(), auto: c.auto ?? {}, kinds: Object.entries(KINDS).map(([k, v]) => ({ kind: k, ...v })) }; };

const isLoopback = (endpoint: string) => { try { const h = new URL(endpoint).hostname; return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]'; } catch { return false; } };
/** Cloud = the endpoint is not on this computer. (BRAINOS_AI_FORCE_CLOUD=1 makes every provider count as cloud; used by tests to exercise consent.) */
export function isCloud(p: Provider): boolean { return process.env.BRAINOS_AI_FORCE_CLOUD === '1' || !isLoopback(p.endpoint); }

export function saveProvider(input: Partial<Provider> & { name?: string; kind?: string; api_key?: string }): ReturnType<typeof publicProvider> {
  const c = loadConfig();
  const existing = input.id ? c.providers.find((p) => p.id === input.id) : undefined;
  if (input.id && !existing) throw err('NOT_FOUND', `No provider ${input.id}`);
  const kind = (existing?.kind ?? input.kind) as ProviderKind;
  if (!kind || !(kind in KINDS)) throw err('VALIDATION', `kind must be one of ${Object.keys(KINDS).join(', ')}`);
  const name = String(input.name ?? existing?.name ?? '').trim(); if (!name || name.length > 60) throw err('VALIDATION', 'A name (up to 60 characters) is required');
  const endpoint = String(input.endpoint ?? existing?.endpoint ?? KINDS[kind].endpoint).trim().replace(/\/+$/, '');
  try { const u = new URL(endpoint); if (!/^https?:$/.test(u.protocol)) throw 0; } catch { throw err('VALIDATION', 'Endpoint must be an http(s) URL'); }
  const p: Provider = { id: existing?.id ?? `prov_${Math.random().toString(36).slice(2, 10)}`, name, kind, endpoint, model: (input.model ?? existing?.model) || undefined, allow_cloud: input.allow_cloud ?? existing?.allow_cloud ?? false, enabled: input.enabled ?? existing?.enabled ?? true };
  if (!existing && endpoint.startsWith('http://') && !isLoopback(endpoint)) throw err('VALIDATION', 'Remote endpoints must use https://');
  if (input.api_key) { if (input.api_key.length > 500) throw err('VALIDATION', 'API key is too long'); secrets.set(p.id, input.api_key); p.key_hint = '…' + input.api_key.slice(-4); p.status = undefined; if (!existing) p.enabled = input.enabled ?? p.enabled; else if (input.enabled === undefined) p.enabled = true; }
  else if (existing) { p.key_hint = existing.key_hint; p.status = existing.status; }
  c.providers = existing ? c.providers.map((x) => (x.id === p.id ? p : x)) : [...c.providers, p];
  if (!c.default) c.default = p.id;
  saveConfig(c); return publicProvider(p);
}
export function removeProvider(id: string) {
  const c = loadConfig(); if (!c.providers.some((p) => p.id === id)) throw err('NOT_FOUND', `No provider ${id}`);
  c.providers = c.providers.filter((p) => p.id !== id); if (c.default === id) c.default = c.providers[0]?.id;
  for (const k of ['ask', 'extract'] as const) if (c.features[k] === id) delete c.features[k];
  secrets.delete(id); saveConfig(c);
}
export function setDefaults(d: { default?: string; features?: { ask?: string; extract?: string }; models?: { ask?: string; extract?: string }; auto?: { sessions?: boolean } }) {
  const c = loadConfig(), ok = (id?: string) => !id || c.providers.some((p) => p.id === id);
  if (!ok(d.default) || !ok(d.features?.ask) || !ok(d.features?.extract)) throw err('VALIDATION', 'Unknown provider');
  if (d.models) { for (const k of ['ask', 'extract'] as const) if (d.models[k] !== undefined) { const m = String(d.models[k]).trim(); if (m.length > 120) throw err('VALIDATION', 'Model name is too long'); c.feature_models = { ...c.feature_models, [k]: m || undefined }; } }
  if (d.auto) c.auto = { ...c.auto, sessions: !!d.auto.sessions };
  if (d.default) c.default = d.default; if (d.features) c.features = { ...c.features, ...d.features };
  saveConfig(c); return listProviders();
}
export const getProvider = (id?: string, feature?: 'ask' | 'extract', allowDisabled = false): Provider => {
  const c = loadConfig(), pid = id ?? (feature ? c.features[feature] : undefined) ?? c.default, p = c.providers.find((x) => x.id === pid);
  if (!p) throw err('AI_NO_PROVIDER', 'No AI provider is connected. Connect one under AI Connections → Connect AI (Anthropic, OpenAI, Gemini, Ollama, LM Studio…).');
  if (!p.enabled && !allowDisabled) throw err('AI_DISABLED', `Provider "${p.name}" is disabled`);
  return p;
};

/* ---- adapters (real HTTP requests) ---- */
export interface ChatMsg { role: 'system' | 'user' | 'assistant'; content: string }
interface CallOpts { signal?: AbortSignal; timeoutMs?: number }
/** Wraps every provider call so that an echoed credential can never reach a message, log or response. */
async function http(p: Provider, path: string, init: RequestInit, o: CallOpts) {
  try { return await http_(p, path, init, o); }
  catch (e: any) { const k = secrets.get(p.id); if (k && typeof e?.message === 'string' && e.message.includes(k)) e.message = e.message.split(k).join('[redacted]'); throw e; }
}
async function http_(p: Provider, path: string, init: RequestInit, o: CallOpts) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(new Error('timeout')), o.timeoutMs ?? 60_000);
  o.signal?.addEventListener('abort', () => ctl.abort(new Error('cancelled')), { once: true });
  try {
    const r = await fetch(p.endpoint + path, { ...init, signal: ctl.signal });
    const text = await r.text(); let j: any; try { j = JSON.parse(text); } catch { j = undefined; }
    if (r.status === 401 || r.status === 403) throw err('AI_AUTH', `${KINDS[p.kind].label} rejected the credentials (HTTP ${r.status}). Check the API key.`);
    if (r.status === 404) throw err('AI_MODEL', `Not found (HTTP 404): ${j?.error?.message ?? j?.error ?? 'the model or endpoint does not exist'}`);
    if (r.status === 429) throw err('AI_RATE_LIMIT', 'The provider is rate limiting requests. Try again shortly.');
    if (!r.ok) throw err('AI_ERROR', `Provider error (HTTP ${r.status}): ${String(j?.error?.message ?? j?.error ?? text).slice(0, 300)}`);
    if (j === undefined) throw err('AI_ERROR', 'The provider returned a response that is not JSON');
    return j;
  } catch (e: any) {
    if (e?.code?.startsWith?.('AI_')) throw e;
    const reason = ctl.signal.reason?.message ?? '';
    if (reason === 'cancelled' || o.signal?.aborted) throw err('AI_CANCELLED', 'Request cancelled');
    if (reason === 'timeout') throw err('AI_TIMEOUT', `The provider did not answer within ${Math.round((o.timeoutMs ?? 60000) / 1000)} s`);
    throw err('AI_UNREACHABLE', `Cannot reach ${p.endpoint}: ${e?.cause?.code ?? e?.message ?? e}`);
  } finally { clearTimeout(t); }
}
const hdr = (p: Provider, key?: string): Record<string, string> => p.kind === 'gemini' ? { 'x-goog-api-key': key ?? '', 'content-type': 'application/json' } : p.kind === 'anthropic' ? { 'x-api-key': key ?? '', 'anthropic-version': '2023-06-01', 'content-type': 'application/json' } : { ...(key ? { authorization: `Bearer ${key}` } : {}), 'content-type': 'application/json' };
const keyOf = (p: Provider) => { const k = secrets.get(p.id); if (KINDS[p.kind].needsKey && !k) throw err('AI_AUTH', `No API key saved for "${p.name}"`); return k; };

export async function listModels(p: Provider, o: CallOpts = {}): Promise<string[]> {
  const key = keyOf(p);
  if (p.kind === 'gemini') { const j = await http(p, '/v1beta/models?pageSize=200', { headers: hdr(p, key) }, { ...o, timeoutMs: o.timeoutMs ?? 15_000 }); return (j.models ?? []).filter((m: any) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent')).map((m: any) => String(m.name).replace(/^models\//, '')).sort(); }
  if (p.kind === 'ollama') return ((await http(p, '/api/tags', { headers: hdr(p, key) }, { ...o, timeoutMs: o.timeoutMs ?? 10_000 })).models ?? []).map((m: any) => m.name).sort();
  const j = await http(p, p.kind === 'anthropic' ? '/v1/models' : '/models', { headers: hdr(p, key) }, { ...o, timeoutMs: o.timeoutMs ?? 15_000 });
  return (j.data ?? []).map((m: any) => m.id).filter(Boolean).sort();
}
/** A real request: lists models and reports what came back. Success is never assumed. */
export async function testProvider(p: Provider, o: CallOpts & { chat?: boolean } = {}) {
  const r = await testProvider_(p, o); if (p.id !== 'probe') markStatus(p.id, r.ok, r.ok ? undefined : { code: (r as any).code, message: (r as any).error }); return r;
}
async function testProvider_(p: Provider, o: CallOpts & { chat?: boolean } = {}) {
  const t0 = Date.now();
  try {
    const models = await listModels(p, o); const model_ok = p.model ? models.includes(p.model) : null;
    if (o.chat) { // a real generation request, so a wrong model or a missing quota shows up now and not in the assistant
      if (!p.model) throw err('AI_MODEL', 'Choose a model first'); const r = await chat(p, [{ role: 'user', content: 'Reply with the single word: ok' }], { ...o, maxTokens: 16, timeoutMs: o.timeoutMs ?? 60_000 });
      return { ok: true, ms: Date.now() - t0, models, model_ok, chat_ok: true, reply: r.text.trim().slice(0, 80), model: r.model };
    }
    return { ok: true, ms: Date.now() - t0, models, model_ok };
  }
  catch (e: any) { return { ok: false, ms: Date.now() - t0, code: e.code ?? 'AI_ERROR', error: e.message }; }
}
export async function chat(p: Provider, messages: ChatMsg[], o: CallOpts & { model?: string; maxTokens?: number; json?: boolean } = {}): Promise<{ text: string; model: string }> {
  try { const r = await chat_(p, messages, o); markStatus(p.id, true); return r; }
  catch (e: any) { if (['AI_AUTH', 'AI_UNREACHABLE', 'AI_MODEL', 'AI_ERROR', 'AI_RATE_LIMIT'].includes(e?.code)) markStatus(p.id, false, e); throw e; }
}
async function chat_(p: Provider, messages: ChatMsg[], o: CallOpts & { model?: string; maxTokens?: number; json?: boolean } = {}): Promise<{ text: string; model: string }> {
  const model = o.model || p.model; if (!model) throw err('AI_MODEL', `Choose a model for "${p.name}" first`);
  const key = keyOf(p), sys = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n'), rest = messages.filter((m) => m.role !== 'system');
  if (p.kind === 'gemini') {
    const j = await http(p, `/v1beta/models/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: hdr(p, key), body: JSON.stringify({ ...(sys ? { systemInstruction: { parts: [{ text: sys }] } } : {}), contents: rest.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })), generationConfig: { temperature: 0.2, ...(o.maxTokens ? { maxOutputTokens: o.maxTokens } : {}), ...(o.json ? { responseMimeType: 'application/json' } : {}) } }) }, o);
    return { text: (j.candidates?.[0]?.content?.parts ?? []).map((x: any) => x.text ?? '').join(''), model };
  }
  if (p.kind === 'anthropic') {
    const j = await http(p, '/v1/messages', { method: 'POST', headers: hdr(p, key), body: JSON.stringify({ model, max_tokens: o.maxTokens ?? 1500, ...(sys ? { system: sys } : {}), messages: rest }) }, o);
    return { text: (j.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join(''), model: j.model ?? model };
  }
  if (p.kind === 'ollama') {
    const j = await http(p, '/api/chat', { method: 'POST', headers: hdr(p, key), body: JSON.stringify({ model, messages, stream: false, ...(o.json ? { format: 'json' } : {}), options: { temperature: 0.2 } }) }, o);
    return { text: j.message?.content ?? '', model: j.model ?? model };
  }
  const j = await http(p, '/chat/completions', { method: 'POST', headers: hdr(p, key), body: JSON.stringify({ model, messages, temperature: 0.2, ...(o.maxTokens ? { max_tokens: o.maxTokens } : {}) }) }, o);
  return { text: j.choices?.[0]?.message?.content ?? '', model: j.model ?? model };
}

/** Provider and model for a task. Order: explicit choice → per-task setting → the provider's own model. */
export function resolveFeature(feature: 'ask' | 'extract', explicit?: { provider?: string; model?: string }) {
  const c = loadConfig(), p = getProvider(explicit?.provider, feature);
  const per = c.feature_models?.[feature]; const useFeatureModel = !explicit?.provider || explicit.provider === (c.features[feature] ?? c.default);
  return { provider: p, model: explicit?.model || (useFeatureModel ? per : undefined) || p.model };
}
/** Remember the outcome of the latest real request so the UI can show Connected / Needs reconnect from evidence. */
export function markStatus(id: string, ok: boolean, e?: { code?: string; message?: string }) {
  const c = loadConfig(), p = c.providers.find((x) => x.id === id); if (!p) return;
  p.status = ok ? { ok: true, at: new Date().toISOString() } : { ok: false, at: new Date().toISOString(), code: e?.code, error: String(e?.message ?? '').slice(0, 200) };
  saveConfig(c);
}
/** Disconnect = forget the credential and stop using the provider; the entry stays so reconnecting is one step. Memories and settings are untouched. */
export function disconnectProvider(id: string) {
  const c = loadConfig(), p = c.providers.find((x) => x.id === id); if (!p) throw err('NOT_FOUND', `No provider ${id}`);
  secrets.delete(id); p.key_hint = undefined; p.enabled = false; p.status = { ok: false, at: new Date().toISOString(), code: 'DISCONNECTED', error: 'Disconnected' };
  saveConfig(c); return publicProvider(p);
}
/** Probe the local model servers BrainOS supports on this computer. Only loopback addresses are ever contacted. */
export async function detectLocal(extra: string[] = []) {
  const cands = [{ kind: 'ollama', endpoint: 'http://127.0.0.1:11434' }, { kind: 'lmstudio', endpoint: 'http://127.0.0.1:1234/v1' }, ...extra.filter((e) => isLoopback(e)).map((e) => ({ kind: /11434|ollama/.test(e) ? 'ollama' : 'openai-compatible', endpoint: e }))];
  return Promise.all(cands.map(async (c) => {
    const fake: Provider = { id: 'probe', name: 'probe', kind: c.kind as ProviderKind, endpoint: c.endpoint, enabled: true };
    try { const models = await listModels(fake, { timeoutMs: 1500 }); return { ...c, found: true, models, identity: await identity(fake) }; } catch { return { ...c, found: false, models: [] as string[], identity: null as string | null }; }
  }));
}
/** What the provider's API tells us about the account. Most key-based APIs expose nothing, and we say so instead of inventing it. */
export async function identity(p: Provider): Promise<string | null> {
  if (p.kind === 'ollama') { try { const j = await http(p, '/api/version', { headers: hdr(p, undefined) }, { timeoutMs: 3000 }); return j.version ? `Ollama ${j.version} at ${p.endpoint}` : null; } catch { return null; } }
  return null;
}
