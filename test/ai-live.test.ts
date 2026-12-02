/* LIVE provider checks: run only when a real provider is available (local Ollama on :11434, or ANTHROPIC_API_KEY / OPENAI_API_KEY set).
   Otherwise each test is skipped and says why; they never count as passing evidence. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshBrain } from './helpers.ts';
import { saveProvider, testProvider, getProvider, chat } from '../src/ai/providers.ts';

process.env.BRAINOS_SECRETS = 'file'; freshBrain('ai-live');
const ollama = await fetch('http://127.0.0.1:11434/api/tags').then((r) => r.ok ? r.json() : null).catch(() => null) as any;
test('live: Ollama connects and answers', { skip: ollama?.models?.length ? false : 'Ollama is not running or has no models' }, async () => {
  const p = saveProvider({ name: 'Live Ollama', kind: 'ollama', model: ollama.models[0].name });
  const t = await testProvider(getProvider(p.id)); assert.equal(t.ok, true);
  const r = await chat(getProvider(p.id), [{ role: 'user', content: 'Reply with the single word: ok' }], { timeoutMs: 120000 }); assert.ok(r.text.length > 0);
});
for (const [kind, env, model] of [['anthropic', 'ANTHROPIC_API_KEY', process.env.ANTHROPIC_MODEL ?? ''], ['openai', 'OPENAI_API_KEY', process.env.OPENAI_MODEL ?? '']] as const)
  test(`live: ${kind} connects with ${env}`, { skip: process.env[env] ? false : `${env} is not set` }, async () => {
    const p = saveProvider({ name: `Live ${kind}`, kind, api_key: process.env[env], model: model || undefined });
    const t: any = await testProvider(getProvider(p.id)); assert.equal(t.ok, true, t.error); assert.ok(t.models.length > 0);
  });
