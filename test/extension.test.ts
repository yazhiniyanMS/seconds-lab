import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { freshBrain } from './helpers.ts';
import { startApi } from '../src/api/server.ts';
import { createKey } from '../src/api/keys.ts';
// @ts-expect-error plain JS module shared with the extension
import { BrainClient, buildProposal } from '../extension/lib.js';

const b = freshBrain();
const s = await startApi(b, { port: 0 });
after(async () => { await s.close(); b.close(); });
const EXT = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';

test('manifest: Manifest V3, minimal permissions, only local hosts, every referenced file exists', () => {
  const m = JSON.parse(readFileSync('extension/manifest.json', 'utf8'));
  assert.equal(m.manifest_version, 3);
  assert.deepEqual([...m.permissions].sort(), ['activeTab', 'contextMenus', 'scripting', 'storage']);
  assert.ok(!m.permissions.includes('tabs') && !m.permissions.includes('history') && !m.permissions.includes('cookies'));
  assert.deepEqual(m.host_permissions, ['http://127.0.0.1/*', 'http://localhost/*']);
  assert.ok(!JSON.stringify(m).includes('<all_urls>') && !m.content_scripts, 'no content scripts, no blanket host access');
  for (const f of [m.background.service_worker, m.action.default_popup, m.options_ui.page, 'lib.js', 'popup.js', 'options.js']) assert.ok(existsSync(`extension/${f}`), f);
  assert.match(m.content_security_policy.extension_pages, /script-src 'self'/);
});

test('proposal building: selection quoted, source recorded, length-capped, no HTML interpretation', () => {
  const p = buildProposal({ url: 'https://www.example.com/a?b=1', title: '  Local-first   software ', selection: 'Line one\nLine two', note: 'Read this' });
  assert.equal(p.title, 'Local-first software'); assert.equal(p.type, 'observation');
  assert.match(p.content, /^Read this\n\n> Line one\n> Line two\n\nSource: https:\/\/www\.example\.com\/a\?b=1$/);
  assert.equal(p.source, 'browser:example.com'); assert.equal(p.source_ref, 'https://www.example.com/a?b=1');
  assert.equal(buildProposal({ url: 'https://x.org/l', title: 'l', kind: 'link' }).type, 'resource');
  assert.ok(buildProposal({ url: 'https://x.org', title: 'x'.repeat(5000), selection: 'y'.repeat(50000) }).content.length < 19001);
});

test('extension origin: CORS preflight + key-authenticated capture on /v1; refused on /api and for ordinary web origins', async () => {
  const { key } = createKey('browser', { write: 'propose' });
  const pre = await fetch(`${s.base}/v1/tools/memory_propose`, { method: 'OPTIONS', headers: { origin: EXT, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' } });
  assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), EXT);
  const c = new BrainClient(key, s.base, (u: string, i: any) => fetch(u, { ...i, headers: { ...i.headers, origin: EXT } }));
  assert.equal((await c.whoami()).capability.write, 'propose');
  const r = await c.propose(buildProposal({ url: 'https://example.com/post', title: 'A post about sync', selection: 'CRDTs are one option', note: 'compare with version vectors' }));
  assert.ok(JSON.stringify(r).length > 2);
  const p = b.inbox.list().find((x) => /sync/.test(x.title))!;
  assert.ok(p, 'arrived as a proposal in the Memory Inbox'); assert.equal(p.neuron?.source_ref, 'https://example.com/post');
  assert.ok((await c.search('version vectors')).results !== undefined);
  // not allowed: UI API from an extension, and arbitrary websites against /v1
  assert.equal((await fetch(`${s.base}/api/status`, { headers: { origin: EXT, authorization: `Bearer ${s.token}` } })).status, 403);
  assert.equal((await fetch(`${s.base}/v1/whoami`, { headers: { origin: 'https://evil.example', authorization: `Bearer ${key}` } })).status, 403);
  assert.equal((await fetch(`${s.base}/v1/whoami`, { headers: { origin: EXT } })).status, 401, 'still needs a key');
});
