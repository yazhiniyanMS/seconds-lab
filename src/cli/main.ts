#!/usr/bin/env node
import { resolve, basename, join } from 'node:path';
import { copyFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { Vault } from '../vault/vault.ts';
import { Brain } from '../brain.ts';
import { deviceConfig, saveDeviceConfig, appHome } from '../vault/home.ts';
import { BrainError } from '../core/errors.ts';
import { parseArgs, str, list, num, type Args } from './args.ts';
import { healthReport } from '../health/health.ts';
import { syncStatus, findConflicts, resolveConflict, lineDiff, type Resolution } from '../sync/sync.ts';
import { backup, restore, exportJsonl } from '../backup/backup.ts';
import { createHandoff } from '../projects/handoff.ts';
import { resume, interruptedSessions } from '../projects/resume.ts';
import { ENTRY_TYPES, type EntryType } from '../projects/sessions.ts';
import { manualFreshness } from '../projects/manuals.ts';
import { generateManuals, GENERATORS, type GeneratorName } from '../projects/generators.ts';
import { importRepo, reindexProject, removeProject, codeSummary } from '../projects/lifecycle.ts';
import { mcpConfigs } from '../mcp/config.ts';
import { TOOL_NAMES } from '../mcp/server.ts';
import { watchVault } from '../sync/watcher.ts';
import { makeProvider, EmbeddingIndex, discoverModels, MODEL_PROFILES } from '../search/embeddings.ts';
import { spawnSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { homedir } from 'node:os';
import { VERSION } from '../version.ts';
import { seedExample } from '../examples/demo.ts';
/** Open a URL in the default browser without a shell (no injection through the URL). */
const openUrl = (url: string) => { const [c, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]]; try { spawn(c as string, args as string[], { stdio: 'ignore', detached: true }).unref(); } catch { /* no browser: the URL is printed */ } };
import { setupSync, startPairing, checkPairing, approvePairing, joinPairing, revokeDevice, recoverFromRelay } from '../sync/pairing.ts';
import { SyncEngine } from '../sync/engine.ts';
import { SyncService } from '../sync/service.ts';
import { DeviceRegistry } from '../sync/devices.ts';
const ask = async (q: string) => { const rl = createInterface({ input: process.stdin, output: process.stdout }); try { return (await rl.question(q)).trim(); } finally { rl.close(); } };
import { indexDir } from '../vault/home.ts';
import { rmSync } from 'node:fs';

const USER = { by: 'user' as const };
const BOOL = ['dry-run', 'llm', 'fix', 'open-registration', 'version', 'example', 'no-open', 'open', 'show-token', 'json', 'force', 'default', 'done', 'undo', 'proposed', 'superseded', 'git', 'sensitive', 'help', 'yes', 'reanalyze', 'no-manuals', 'prune'];

const HELP = `brain — local-first personal memory OS

Get started
  brain start [--dir ~/BrainVault] [--example] [--no-open]   create a vault if there is none, open the app in your browser
  brain doctor [--fix]                        check the installation and the vault
  brain --version

Vault
  brain init <dir> [--name N] [--default] [--example]   create a vault (--example: add fictional sample data)
  brain use <dir>                             set default vault for this device
  brain status                                vault, index and sync summary
Search & context
  brain search "<query>" [--mode hybrid|keyword|semantic] [--page N] [--project P] [--kind neuron,manual] [--type decision] [--limit N] [--json]
    query syntax: "exact phrase" prefix* -exclude project:X type:decision person:"Name" tag:T topic:T source:agent status:active since:2026-01 is:superseded
  brain context [project] --task "<task>" [--preset minimal|balanced|engineering|research|deep|historical] [--budget N]
    [--max-neurons N --max-chunks N --max-manuals N --max-history N --graph-depth N] [--include REF] [--exclude REF] [--exclude-category C] [--json]
Memories (neurons)
  brain memory add --type T --title "…" [--content "…"] [--project P] [--tag t] [--importance 1-5] [--confidence 0-1] [--privacy sensitive]
  brain memory list [--type T] [--project P]   |  brain memory get <id>  |  brain memory history <id>
  brain memory edit <id> [--title …] [--content …] [--status …] [--importance N]
  brain memory link <src> <rel> <dst>         |  brain memory archive <id>
  brain graph <ref> [--depth N]
Projects
  brain project create <slug> [--name N] [--description D] [--repo PATH]
  brain project list | status <slug> | status-set <slug> "<state>" [--next "…"]... | task <slug> --add "…" | --done "<match>"
  brain handoff <slug> --objective "…" [--completed "…"]... [--next "…"]... [--unfinished "…"]... [--agent A]
  brain resume <project or phrase> [--task T]   (staleness, recommendations, context)
  brain session list [--project P] | interrupted | show <id> | start <project> --objective "…" | log <id> --type progress|decision|blocker|next|… --text "…" | end <id> [--summary S] | recover <id>
Manuals
  brain project import <repo> [--slug S] | reindex <slug> | remove <slug> --yes     brain code <slug> [symbol]
  brain manual generate <slug> [--only overview,architecture,api,development,history] [--reanalyze] | search "<q>" | freshness
Inbox & maintenance
  brain inbox list | approve <id> | reject <id> [--reason R] | process [--project P] [--llm] | consolidate | suggest [--only links|contradictions]
  brain import <file|dir>...                  copy files into inbox/raw (originals preserved)
  brain health [--json]
Sync, backup
  brain sync status | conflicts | diff <conflict-path> | resolve <conflict-path> --keep original|conflict|both
  brain sync setup <relay-url> | pair | join "<payload>" <dir> | now | devices | revoke <dev> | rename <dev> <name> | relay <url>
  brain sync recover --relay URL --vault-id V --dir D [--key K]      brain relay [--port 7900] [--host 0.0.0.0] [--data DIR] [--registration-token T]
  brain relay backup [--data DIR] [--out FILE] | restore <archive> --data NEWDIR | stats [--data DIR]
  brain backup [--out DIR]  |  brain restore <archive.tar.gz> <new-dir>  |  brain export --jsonl FILE
  brain index rebuild | status  |  brain watch
Semantic search (local models only)
  brain today                                 next actions, goal momentum, insights (with evidence)
  brain review [--week YYYY-MM-DD] [--dry-run]  weekly review → reviews/<year>-W<nn>.md
  brain token create <name> [--write none|propose|direct] [--projects a,b] [--days N] | list | revoke <id|name>
  brain plugin list | test <name> | enable <name> | disable <name> | run <name>      brain automation list | run <name|action>
  brain doctor [--fix]      system integrity: index, sync state, interrupted writes, key permissions, disk, backups
  brain model list | pull <name> | use <name>|none | extractor <name>|none | prune     brain embed [--prune]
AI interoperability
  brain mcp config | serve | tools            |  brain audit [--limit N]
  brain api [--port 7878]                      local HTTP API + desktop UI
Global: --vault DIR (or BRAIN_VAULT)`;

function out(a: Args, v: unknown, human?: () => void) {
  if (a.flags.json || !human) console.log(JSON.stringify(v, null, 2)); else human();
}

async function main(argv: string[]) {
  const a = parseArgs(argv, BOOL);
  const [cmd, sub, ...rest] = a._;
  if (a.flags.version || cmd === 'version') { console.log(`brainos ${VERSION} (node ${process.versions.node})`); return; }
  if (!cmd || cmd === 'help' || a.flags.help) { console.log(HELP); return; }
  const vaultArg = str(a, 'vault');

  if (cmd === 'init') {
    if (!sub) throw new BrainError('USAGE', 'brain init <dir>');
    const v = Vault.create(sub, str(a, 'name'));
    if (a.flags.example) { const b = Brain.open(v.root); seedExample(b); b.close(); }
    const cfg = deviceConfig();
    if (a.flags.default || !cfg.default_vault) { cfg.default_vault = v.root; saveDeviceConfig(cfg); }
    console.log(`Created vault ${v.meta.name} at ${v.root}${cfg.default_vault === v.root ? ' (default)' : ''}`);
    return;
  }
  if (cmd === 'use') {
    const v = Vault.open(sub);
    const cfg = deviceConfig(); cfg.default_vault = v.root; saveDeviceConfig(cfg);
    console.log(`Default vault: ${v.root}`); return;
  }
  if (cmd === 'sync' && sub === 'join') {
    if (!rest[0] || !rest[1]) throw new BrainError('USAGE', 'brain sync join "<pairing payload>" <empty-folder> [--type phone|laptop|desktop|tablet]');
    const r = await joinPairing(rest[0], rest[1], { deviceType: str(a, 'type') ?? 'desktop',
      confirm: async (sas) => (await ask(`Confirmation code on this device: ${sas}\nDoes the other device show the same code? [y/N] `)).toLowerCase().startsWith('y') });
    console.log(`Joined. Vault synced to ${r.root} (${r.initial.applied} files). Device ${r.device}.`);
    const cfg = deviceConfig(); if (!cfg.default_vault) { cfg.default_vault = r.root; saveDeviceConfig(cfg); }
    return;
  }
  if (cmd === 'sync' && sub === 'recover') {
    const relay = str(a, 'relay'), vid = str(a, 'vault-id'), dir = str(a, 'dir');
    if (!relay || !vid || !dir) throw new BrainError('USAGE', 'brain sync recover --relay URL --vault-id v_… --dir <empty-folder> [--key XXXX-…]');
    const key = str(a, 'key') ?? await ask('Recovery key: ');
    const r = await recoverFromRelay(relay, vid, key, dir);
    console.log(`Recovered vault into ${r.root} as new device ${r.device} (${r.report.applied} changes applied).`);
    return;
  }
  if (cmd === 'relay' && ['backup', 'restore', 'stats'].includes(sub ?? '')) {
    const A = await import('../sync/relay-admin.ts');
    const data = resolve(str(a, 'data') ?? join(appHome(), 'relay'));
    if (sub === 'backup') { const r = A.backupRelay(data, str(a, 'out') ?? `relay-backup-${new Date().toISOString().slice(0, 10)}.tar.gz`); console.log(`Backup ${r.file} (${(r.bytes / 1048576).toFixed(1)} MiB)`); }
    else if (sub === 'restore') { if (!rest[0]) throw new BrainError('USAGE', 'brain relay restore <archive> --data <new-folder>'); console.log(`Restored; ${JSON.stringify(A.restoreRelay(rest[0], data))}`); }
    else console.log(JSON.stringify(A.relayStats(data), null, 1));
    return;
  }
  if (cmd === 'relay') {
    const { createRelay } = await import('../sync/relay.ts');
    const host = str(a, 'host') ?? '127.0.0.1', registrationToken = str(a, 'registration-token') ?? process.env.BRAINOS_RELAY_TOKEN;
    const local = ['127.0.0.1', 'localhost', '::1'].includes(host);
    if (!local && !registrationToken && a.flags['open-registration'] !== true) throw new BrainError('UNSAFE_RELAY', 'A relay reachable from the network needs --registration-token T (or BRAINOS_RELAY_TOKEN), otherwise anyone can store data on it. Pass --open-registration to allow that deliberately.');
    const r = createRelay({ dataDir: resolve(str(a, 'data') ?? join(appHome(), 'relay')), port: num(a, 'port') ?? 7900, host, quotaMB: num(a, 'quota-mb'), registrationToken });
    const u = await r.listen();
    console.log(`BrainOS relay listening on ${u} (stores ciphertext only). Data: ${str(a, 'data') ?? join(appHome(), 'relay')}`);
    if (registrationToken) console.log('New vaults need the registration token (brain sync setup <url> --relay-token T).');
    if (!local) console.log('Listening on all interfaces: put it behind HTTPS (reverse proxy) when reachable from the internet.');
    await new Promise(() => {});
  }
  if (cmd === 'restore') {
    if (!sub || !rest[0]) throw new BrainError('USAGE', 'brain restore <archive> <new-dir>');
    const r = restore(resolve(sub), rest[0]);
    console.log(`Restored ${r.files} files to ${r.root} (verified against manifest)`); return;
  }

  let startOpen = false;
  if (cmd === 'start') {
    // First-run friendly: use the configured vault, or create one (default ~/BrainVault), then open the app.
    let root = vaultArg ?? process.env.BRAIN_VAULT ?? deviceConfig().default_vault;
    if (!root) {
      root = resolve(str(a, 'dir') ?? join(homedir(), 'BrainVault'));
      if (existsSync(join(root, 'system', 'vault.yaml'))) console.log(`Using the existing vault at ${root}`);
      else if (existsSync(root) && readdirSync(root).some((f) => !f.startsWith('.'))) throw new BrainError('NOT_EMPTY', `${root} exists and is not a BrainOS vault. Choose another folder: brain start --dir <folder>`);
      else {
        const v = Vault.create(root, str(a, 'name'));
        if (a.flags.example) { const b = Brain.open(v.root); seedExample(b); b.close(); }
        console.log(`Created your vault at ${v.root}${a.flags.example ? ' with example data' : ''}. It is a plain folder of Markdown files; back it up like any folder.`);
      }
      const cfg = deviceConfig(); cfg.default_vault = root; saveDeviceConfig(cfg);
    }
    startOpen = a.flags['no-open'] !== true;
    a._[0] = 'ui';
    return main2(a, root, startOpen);
  }
  return main2(a, vaultArg, startOpen);
}

async function main2(a: Args, vaultArg: string | undefined, openBrowser: boolean) {
  const [cmd, sub, ...rest] = a._;
  const brain = Brain.open(vaultArg);
  try {
    switch (cmd) {
      case 'status': {
        const g = brain.graph.stats();
        const s = syncStatus(brain);
        out(a, { vault: brain.vault.root, name: brain.vault.meta.name, ...g, projects: brain.projects.list().length, inbox: brain.inbox.list().length,
          semantic: brain.embeddings ? brain.embeddings.coverage() : 'disabled', sync: { tool: s.sync_tool, conflicts: s.conflicts }, device: s.device_name, index: indexDir(brain.vault.meta.vault_id) }, () => {
          console.log(`Vault     ${brain.vault.meta.name}  ${brain.vault.root}`);
          console.log(`Memories  ${g.neurons} neurons, ${g.documents} documents, ${g.edges} links (${g.unresolved} unresolved)`);
          console.log(`Projects  ${brain.projects.list().length}   Inbox ${brain.inbox.list().length} pending`);
          console.log(`Semantic  ${brain.embeddings ? JSON.stringify(brain.embeddings.coverage()) : 'disabled (keyword + graph ranking only)'}`);
          console.log(`Sync      ${s.sync_tool}, ${s.conflicts} conflict(s); device ${s.device_name}`);
        });
        break;
      }
      case 'search': {
        const q = [sub, ...rest].filter(Boolean).join(' ');
        if (!q) throw new BrainError('USAGE', 'brain search "<query>"');
        const limit = num(a, 'limit') ?? 10;
        const r = await brain.search.search(q, { project: str(a, 'project'), kinds: list(a, 'kind'), types: list(a, 'type'), limit, offset: ((num(a, 'page') ?? 1) - 1) * limit,
          mode: str(a, 'mode') as any, privacy: a.flags.sensitive ? ['public', 'normal', 'sensitive'] : undefined, includeSuperseded: !!a.flags.superseded, includeProposed: !!a.flags.proposed });
        out(a, r, () => {
          if (!r.hits.length) console.log('No relevant results.');
          for (const h of r.hits) console.log(`${h.score.toFixed(3)}  ${h.ref}\n       ${h.kind}${h.type ? `/${h.type}` : ''}${h.project ? ` [${h.project}]` : ''}  ${h.title}${h.heading ? ` › ${h.heading}` : ''}\n       ${h.snippet}\n       why: ${h.why.join('; ')}`);
          const mark = (s: string, hl: [number, number][]) => { let o = '', p = 0; for (const [x, y] of hl) { o += s.slice(p, x) + '\x1b[1m' + s.slice(x, y) + '\x1b[0m'; p = y; } return o + s.slice(p); };
          void mark;
          console.log(`\n${r.hits.length} of ${r.total} result(s), ${r.candidates} candidates, ${r.ms} ms, mode ${r.mode}, semantic: ${r.semantic}${r.semanticCoverage ? ` (${r.semanticCoverage.embedded}/${r.semanticCoverage.total} embedded)` : ''}${r.cached ? ', cached' : ''}`);
        });
        break;
      }
      case 'context': {
        const task = str(a, 'task');
        if (!task) throw new BrainError('USAGE', 'brain context [project] --task "<task>"');
        const p = await brain.context.build({ task, project: sub, person: str(a, 'person'), preset: str(a, 'preset'), budget: num(a, 'budget'), maxTier: num(a, 'tier'),
          maxNeurons: num(a, 'max-neurons'), maxChunks: num(a, 'max-chunks'), maxManuals: num(a, 'max-manuals'), maxHistory: num(a, 'max-history'), graphDepth: num(a, 'graph-depth'),
          include: list(a, 'include'), exclude: list(a, 'exclude'), excludeCategories: list(a, 'exclude-category') as any, mode: str(a, 'mode') as any });
        out(a, p, () => {
          console.log(p.text);
          console.error(`\n--- ${p.items.length} items, ${p.used}/${p.budget} tokens (est.), ${p.omitted.length} omitted, ${p.ms} ms`);
          for (const i of p.items) console.error(`  T${i.tier} ${String(i.tokens).padStart(5)}t ${i.ref}  ${i.why.join('; ')}${i.truncated ? ' [truncated]' : ''}`);
          for (const o of p.omitted.slice(0, 10)) console.error(`  omitted ${o.ref}: ${o.reason}`);
        });
        break;
      }
      case 'memory': return memoryCmd(brain, a, sub, rest);
      case 'graph': {
        if (!sub) throw new BrainError('USAGE', 'brain graph <ref>');
        const g = brain.graph.neighborhood(sub, num(a, 'depth') ?? 1, num(a, 'limit') ?? 40, { includeProposed: true });
        out(a, g, () => { for (const n of g.nodes) console.log(`${n.id}  ${n.label}  (${n.type ?? n.kind})`); for (const e of g.edges) console.log(`  ${e.src} -${e.rel}${e.status === 'proposed' ? '?' : ''}-> ${e.dst}`); });
        break;
      }
      case 'project': return projectCmd(brain, a, sub, rest);
      case 'code': {
        const s = codeSummary(brain, sub ?? '', rest.join(' ') || undefined);
        if (!s) throw new BrainError('NOT_ANALYZED', `Project ${sub} has no analysis. Run: brain project reindex ${sub}`);
        out(a, s, () => {
          console.log(`${s.analysis.files} files analysed at ${s.analysis.head ?? '(no git)'} (${s.analysis.analyzed_at}, ${s.analysis.ms} ms)`);
          for (const l of s.langs as any[]) console.log(`  ${String(l.lang).padEnd(12)} ${String(l.files).padStart(5)} files ${String(l.lines ?? 0).padStart(8)} lines`);
          for (const x of s.symbols as any[]) console.log(`${x.exported ? '+' : ' '} ${x.kind.padEnd(9)} ${x.name.padEnd(28)} ${x.path}:${x.line}`);
        });
        break;
      }
      case 'handoff': {
        if (!sub) throw new BrainError('USAGE', 'brain handoff <slug> --objective "…"');
        const r = createHandoff(brain, { project: sub, agent: str(a, 'agent') ?? 'user', objective: str(a, 'objective') ?? '', completed: list(a, 'completed'),
          unfinished: list(a, 'unfinished'), next_actions: list(a, 'next'), decisions: list(a, 'decision'), problems: list(a, 'problem'), files_modified: list(a, 'file'), test_results: str(a, 'tests') });
        console.log(`Handoff written: ${r.path}`); break;
      }
      case 'session': {
        const who = str(a, 'agent') ?? 'user';
        if (!sub || sub === 'list') {
          const l = brain.sessions.list({ project: str(a, 'project'), status: str(a, 'status'), limit: num(a, 'limit') ?? 20 });
          out(a, l, () => { if (!l.length) console.log('No sessions.'); for (const s of l) console.log(`${s.id}  ${s.status.padEnd(11)} ${s.project.padEnd(16)} ${s.agent.padEnd(12)} ${String(s.updated).slice(0, 16)}  ${s.objective}`); });
        } else if (sub === 'interrupted') {
          const l = interruptedSessions(brain, num(a, 'hours') ?? 6);
          out(a, l, () => { if (!l.length) console.log('No interrupted sessions.'); for (const s of l) console.log(`${s.id}  ${s.project}  ${s.agent}  idle since ${String(s.updated).slice(0, 16)}  ${s.objective}`); });
        } else if (sub === 'show') {
          const s = brain.sessions.get(rest[0]);
          out(a, s, () => console.log(brain.vault.read(s.path).replace(/^---[\s\S]*?\n---\n/, '')));
        } else if (sub === 'start') {
          const s = brain.sessions.start(rest[0], { objective: str(a, 'objective') ?? '', agent: who, provider: str(a, 'provider'), model: str(a, 'model'), state: str(a, 'state') });
          out(a, s, () => console.log(`Started ${s.id} on ${s.project}. Log with: brain session log ${s.id} --type progress --text "…"`));
        } else if (sub === 'log') {
          const type = (str(a, 'type') ?? 'progress') as EntryType;
          if (!ENTRY_TYPES.includes(type)) throw new BrainError('USAGE', `--type ${ENTRY_TYPES.join('|')}`);
          const texts = list(a, 'text') ?? (rest.slice(1).length ? [rest.slice(1).join(' ')] : []);
          const s = brain.sessions.update(rest[0], { entries: texts.map((text) => ({ type, text })), state: str(a, 'state') }, who);
          console.log(`${s.id}: ${s.entries.length} entries`);
        } else if (sub === 'end' || sub === 'handoff') {
          const r = brain.sessions.handoff(rest[0], { summary: str(a, 'summary'), next_actions: list(a, 'next') }, who);
          console.log(`Session ${r.session.id} ${r.session.status}; handoff ${r.handoff}`);
        } else if (sub === 'recover') {
          const r = brain.sessions.recover(rest[0], who);
          console.log(`Recovered ${r.session.id} (interrupted); handoff ${r.handoff}`);
        } else throw new BrainError('USAGE', 'brain session list|interrupted|show|start|log|end|recover');
        break;
      }
      case 'resume': {
        if (!sub) throw new BrainError('USAGE', 'brain resume <project or phrase>');
        const r = await resume(brain, [sub, ...rest].join(' '), { task: str(a, 'task'), context: !!a.flags.json });
        out(a, r, () => {
          for (const f of r.findings) console.log(`${f.severity === 'warn' ? '!' : '·'} ${f.message}`);
          console.log(`\n## Recommended next\n${r.recommendations.map((x, i) => `${i + 1}. ${x.action}  — ${x.reason}`).join('\n')}\n`);
          console.log(`# ${r.project.name} (${r.project.status})\n\n${r.status.trim()}\n\n## Open tasks\n${r.open_tasks.map((t) => `- [ ] ${t.text}`).join('\n') || '_none_'}`);
          console.log(`\n## Latest handoff\n${r.latest_handoff ? `${r.latest_handoff.path}\n${(r.latest_handoff as any).body}` : '_none_'}`);
        });
        break;
      }
      case 'manual': {
        if (sub === 'generate') {
          const only = (list(a, 'only') ?? [...GENERATORS]) as GeneratorName[];
          for (const g of only) if (!(GENERATORS as readonly string[]).includes(g)) throw new BrainError('USAGE', `--only: ${GENERATORS.join(',')}`);
          const r = generateManuals(brain, rest[0], only, { reanalyze: !!a.flags.reanalyze });
          out(a, r, () => { for (const x of r) console.log(`${x.action.padEnd(9)} ${x.generator.padEnd(13)} ${x.path} (${x.sources} cited sources)`); });
        }
        else if (sub === 'freshness') { const r = manualFreshness(brain); out(a, r, () => { if (!r.length) console.log('No generated manuals.'); for (const m of r) console.log(`${m.status.padEnd(12)} ${m.path}${m.changed.length ? `  changed: ${m.changed.slice(0, 5).join(', ')}${m.changed.length > 5 ? ` +${m.changed.length - 5}` : ''}` : ''}${m.missing.length ? `  missing: ${m.missing.join(', ')}` : ''}${m.commits_since ? `  (${m.commits_since} commit(s) since verification)` : ''}`); }); }
        else if (sub === 'search') { const r = await brain.search.search(rest.join(' '), { kinds: ['manual'], project: str(a, 'project') }); out(a, r.hits, () => { for (const h of r.hits) console.log(`${h.score.toFixed(3)} ${h.ref}\n      ${h.snippet}`); if (!r.hits.length) console.log('No relevant manual sections.'); }); }
        else throw new BrainError('USAGE', 'brain manual generate|freshness|search');
        break;
      }
      case 'inbox': {
        if (!sub || sub === 'list') { const ps = brain.inbox.list(); out(a, ps, () => { if (!ps.length) console.log('Inbox empty.'); for (const p of ps) console.log(`${p.id}  [${p.kind}] ${p.title}\n    by ${p.provenance.by}${p.provenance.agent ? ':' + p.provenance.agent : ''}${p.reason ? ` — ${p.reason}` : ''}${p.duplicates?.length ? `\n    possible duplicates: ${p.duplicates.map((d) => `${d.id} (${d.similarity})`).join(', ')}` : ''}${p.conflicts?.length ? `\n    conflicts with: ${p.conflicts.map((c) => c.id).join(', ')}` : ''}`); }); }
        else if (sub === 'approve') { const r = brain.inbox.approve(rest[0], {}, USER); out(a, r, () => console.log(`Approved ${rest[0]}`)); }
        else if (sub === 'reject') { brain.inbox.reject(rest[0], str(a, 'reason')); console.log(`Rejected ${rest[0]}`); }
        else if (sub === 'process') {
          const useLlm = a.flags.llm === true, llm = useLlm ? brain.device.extractor : undefined;
          if (useLlm && llm?.provider !== 'ollama') throw new BrainError('NO_EXTRACTOR', 'No local extraction model set. brain model extractor <name> (e.g. qwen2.5:1.5b)');
          const r = await brain.inbox.processRawSmart({ project: str(a, 'project'), llm });
          out(a, r, () => console.log(`Processed ${r.files} file(s): ${r.proposals} proposal(s) (${r.llm_proposals} from the local model, ${r.llm_dropped_unsupported} unsupported dropped), ${r.skipped_duplicates} duplicate(s) skipped${r.llm_errors.length ? `\nModel errors (rules still ran): ${r.llm_errors.join('; ')}` : ''}`));
        }
        else if (sub === 'suggest') {
          const { suggestLinks, suggestSupersessions } = await import('../memory/suggest.ts');
          const only = str(a, 'only');
          const l = only === 'contradictions' ? null : suggestLinks(brain, { project: str(a, 'project'), limit: num(a, 'limit') });
          const c = only === 'links' ? null : suggestSupersessions(brain, { project: str(a, 'project') });
          const m = only ? 0 : brain.inbox.suggestConsolidation();
          out(a, { links: l, contradictions: c, merges: m }, () => console.log(`${l ? `${l.proposals} link proposal(s) (mentions ${l.signals.mention}, semantic ${l.signals.semantic}, lexical ${l.signals.lexical}; semantic: ${l.semantic})\n` : ''}${c ? `${c.proposals} possible contradiction(s)\n` : ''}${only ? '' : `${m} merge proposal(s)\n`}Review them with: brain inbox list`));
        }
        else if (sub === 'consolidate') { const n = brain.inbox.suggestConsolidation(); console.log(`${n} merge proposal(s) created`); }
        else throw new BrainError('USAGE', 'brain inbox list|approve|reject|process [--llm]|consolidate|suggest [--only links|contradictions]');
        break;
      }
      case 'import': {
        const paths = [sub, ...rest].filter(Boolean);
        let n = 0;
        const copy = (p: string) => {
          if (statSync(p).isDirectory()) { for (const f of readdirSync(p)) copy(join(p, f)); return; }
          if (!/\.(md|txt|markdown)$/i.test(p)) { console.error(`skip (unsupported type): ${p}`); return; }
          let target = brain.vault.path(`inbox/raw/${basename(p)}`);
          if (existsSync(target)) target = brain.vault.path(`inbox/raw/${Date.now()}-${basename(p)}`);
          copyFileSync(p, target); n++;
        };
        for (const p of paths) copy(resolve(p));
        console.log(`Copied ${n} file(s) to inbox/raw. Run \`brain inbox process\` to extract candidate memories.`);
        break;
      }
      case 'today': {
        const { today } = await import('../intelligence/intelligence.ts');
        const t = await today(brain);
        out(a, t, () => {
          console.log(`Today ${t.date}\n\nNext actions`);
          for (const n of t.next_actions) console.log(`  • [${n.project}] ${n.action}\n      ${n.reason}${n.evidence.length ? ` — ${n.evidence.slice(0, 2).join(', ')}` : ''}`);
          if (!t.next_actions.length) console.log('  (none recorded: add tasks or a handoff to a project)');
          console.log(`\nGoals: ${t.goals.moving.length} moving, ${t.goals.quiet.length} quiet, ${t.goals.stalled.length} stalled`);
          for (const g of t.goals.stalled) console.log(`  ▼ ${g.title} (last activity ${g.last_activity?.slice(0, 10) ?? 'never'})`);
          if (t.inbox.pending) console.log(`\nMemory inbox: ${t.inbox.pending} to review`);
          for (const s of t.interrupted_sessions) console.log(`Interrupted session: ${s.objective} (${s.project ?? ''})`);
          if (t.insights.length) { console.log('\nWorth attention'); for (const i of t.insights) console.log(`  ${i.severity === 'warn' ? '!' : '·'} ${i.message}\n      → ${i.suggestion}`); }
        });
        break;
      }
      case 'review': {
        const { weeklyReview } = await import('../intelligence/intelligence.ts');
        const r = await weeklyReview(brain, { date: str(a, 'week') ? new Date(str(a, 'week')!) : undefined, write: a.flags['dry-run'] !== true });
        out(a, r, () => { if (a.flags['dry-run'] === true) console.log(r.body); else console.log(r.written ? `Wrote ${r.path} (${JSON.stringify(r.stats)})` : `${r.path}: ${r.note ?? 'not written'}`); });
        break;
      }
      case 'token': {
        const K = await import('../api/keys.ts');
        if (sub === 'create') {
          if (!rest[0]) throw new BrainError('USAGE', 'brain token create <name> [--write none|propose|direct] [--projects a,b] [--read-projects a,b] [--sensitive] [--days N]');
          const r = K.createKey(rest[0], { write: str(a, 'write') as any, projects: list(a, 'projects'), read_projects: list(a, 'read-projects'), sensitive: a.flags.sensitive === true, days: num(a, 'days') });
          out(a, { key: r.key, ...r.record }, () => console.log(`API key for "${r.record.name}" (acts as agent ${r.record.agent}; write: ${r.record.capability.write}; projects: ${r.record.capability.projects.join(',')})\n\n    ${r.key}\n\nShown once. Use it as "Authorization: Bearer <key>" on http://127.0.0.1:<port>/v1/… while brain ui runs (docs/INTEGRATIONS.md).`));
        } else if (sub === 'revoke') { console.log(K.revokeKey(rest[0]) ? `Revoked ${rest[0]}` : `No key ${rest[0]}`); }
        else { const ks = K.listKeys(); out(a, ks, () => { if (!ks.length) console.log('No API keys. brain token create <name>'); for (const k of ks) console.log(`${k.id}  ${k.name.padEnd(16)} write:${k.capability.write.padEnd(8)} projects:${k.capability.projects.join(',')}${k.expires ? `  expires ${k.expires.slice(0, 10)}` : ''}${k.last_used ? `  used ${k.last_used.slice(0, 16)}` : ''}`); }); }
        break;
      }
      case 'plugin': {
        const P = await import('../automation/automation.ts');
        if (sub === 'enable' || sub === 'disable') { P.enablePlugin(rest[0], sub === 'enable'); console.log(`${sub === 'enable' ? 'Enabled' : 'Disabled'} plugin ${rest[0]}${sub === 'enable' ? ' (pinned to its current code; changes require enabling again)' : ''}`); }
        else if (sub === 'test') {
          const r = await P.testPlugin(rest[0]);
          out(a, r, () => {
            console.log(`Manifest ${r.manifest_ok ? 'valid' : 'INVALID'}${r.problems.map((p) => `\n  ✗ ${p}`).join('')}`);
            for (const x of r.results) console.log(`${x.ok ? '✓' : '✗'} event ${x.event}: exit ${x.code}, ${x.ms} ms, ${x.proposals_created} proposal(s)${x.stdout.trim() ? `\n    out: ${x.stdout.trim().slice(0, 300)}` : ''}${x.stderr.trim() ? `\n    err: ${x.stderr.trim().slice(0, 300)}` : ''}`);
            if ((r as any).denied) console.log(`! ${(r as any).denied} call(s) denied by the plugin's declared permissions`);
          });
          if (!r.manifest_ok || r.results.some((x: any) => !x.ok)) process.exitCode = 1;
        }
        else if (sub === 'run') {
          const { startApi } = await import('../api/server.ts');
          const s = await startApi(brain, { port: 0 });
          try { const r = await P.runPlugin(rest[0], { type: 'manual' }, s.base); out(a, r, () => { process.stdout.write(r.stdout); if (r.stderr) process.stderr.write(r.stderr); console.log(`\n[plugin ${rest[0]}: exit ${r.code}, ${r.ms} ms]`); }); if (!r.ok) process.exitCode = 1; }
          finally { await s.close(); }
        } else { const ps = P.listPlugins(); out(a, ps, () => { console.log(`Plugins folder: ${P.pluginsDir()}`); if (!ps.length) console.log('No plugins installed.'); for (const p of ps as any[]) console.log(`${p.enabled ? '●' : '○'} ${p.name.padEnd(18)} ${p.error ?? p.description}${p.changed_since_enabled ? '  (CHANGED since enabled — review, then enable again)' : ''}`); }); }
        break;
      }
      case 'automation': {
        const P = await import('../automation/automation.ts');
        if (sub === 'run') {
          const { automations } = P.loadAutomations(brain);
          const target = automations.find((x) => x.name === rest[0])?.run ?? rest[0];
          const { startApi } = await import('../api/server.ts');
          const s = await startApi(brain, { port: 0 });
          try { const r = await s.automations.runAction(target, { type: 'manual' }, rest[0]); out(a, r, () => console.log(`${r.ok ? 'OK' : 'FAILED'} ${r.action} (${r.ms} ms)\n${JSON.stringify(r.detail, null, 1).slice(0, 4000)}`)); if (!r.ok) process.exitCode = 1; }
          finally { await s.close(); }
        } else {
          const r = P.loadAutomations(brain);
          out(a, r, () => { if (!r.automations.length) console.log('No automations. Add system/automations.yaml to the vault (docs/INTEGRATIONS.md).'); for (const x of r.automations) console.log(`${x.enabled ? '●' : '○'} ${x.name.padEnd(20)} ${(x.every ? `every ${x.every}` : x.at ? `daily at ${x.at}` : `on ${x.on}`).padEnd(18)} → ${x.run}`); for (const e of r.errors) console.log(`✗ ${e}`); });
        }
        break;
      }
      case 'doctor': {
        const { doctor } = await import('../health/doctor.ts');
        const r = doctor(brain, { fix: a.flags.fix === true });
        out(a, r, () => { for (const x of r.checks) console.log(`${{ ok: '✓', warn: '!', error: '✗', fixed: '↻' }[x.status]} ${x.check.padEnd(20)} ${x.message}${x.fix ? `\n  → ${x.fix}` : ''}`); console.log(r.ok ? '\nNo errors.' : '\nErrors found.'); });
        if (!r.ok) process.exitCode = 1;
        break;
      }
      case 'health': {
        const r = healthReport(brain);
        out(a, r, () => {
          if (!r.findings.length) console.log('No issues found.');
          for (const f of r.findings) console.log(`${f.severity.toUpperCase().padEnd(5)} ${f.check.padEnd(16)} ${f.message}\n      → ${f.suggestion}`);
          console.log(`\n${r.findings.length} finding(s): ${Object.entries(r.summary).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`);
        });
        break;
      }
      case 'sync': {
        const eng = new SyncEngine(brain);
        if (sub === 'setup') {
          if (!rest[0]) throw new BrainError('USAGE', 'brain sync setup <relay-url>');
          const r = await setupSync(brain, rest[0], { deviceType: str(a, 'type'), relayToken: str(a, 'relay-token') ?? process.env.BRAINOS_RELAY_TOKEN });
          console.log(`Encrypted sync set up. ${r.first_sync.pushed} files uploaded (encrypted).\n\nRECOVERY KEY (shown once — store it offline with the vault id ${brain.vault.meta.vault_id}; it can restore the vault if every device is lost):\n\n    ${r.recoveryKey}\n`);
          break;
        }
        if (sub === 'now') { const r = await eng.syncNow(); out(a, r, () => console.log(`Pushed ${r.pushed}, applied ${r.applied}, conflicts ${r.conflicts.length}${r.conflicts.length ? ` (${r.conflicts.join(', ')})` : ''}, ${r.ms} ms${r.errors.length ? `\nRejected: ${r.errors.join('; ')}` : ''}`)); break; }
        if (sub === 'relay') { eng.setMeta('relay', new URL(rest[0]).toString().replace(/\/$/, '')); console.log(`Relay: ${eng.meta('relay')}`); break; }
        if (sub === 'devices') { const s = eng.status(); out(a, s.devices, () => { for (const d of s.devices) console.log(`${d.self ? '*' : ' '} ${d.device_id}  ${(d.revoked ? 'REVOKED' : 'active').padEnd(7)}  ${d.type.padEnd(8)} ${d.name}  (${d.os})  added ${d.added.slice(0, 10)}`); }); break; }
        if (sub === 'revoke') { await revokeDevice(brain, rest[0]); console.log(`Revoked ${rest[0]}. It can no longer sync. Data already on that device cannot be erased remotely.`); break; }
        if (sub === 'rename') { new DeviceRegistry(brain).rename(rest[0], rest.slice(1).join(' ')); await eng.syncNow().catch(() => {}); console.log('Renamed'); break; }
        if (sub === 'pair') {
          const p = await startPairing(brain);
          const QR = (await import('qrcode')).default;
          console.log(await QR.toString(p.payload, { type: 'terminal', small: true }));
          console.log(`Pairing code ${p.code} (expires in 10 minutes). On the new device run:\n  brain sync join "${p.payload}" <empty-folder>\nWaiting for the device…`);
          let c: any;
          for (let i = 0; i < 400; i++) { c = await checkPairing(brain, p.pairing_id); if (c.status === 'joined') break; await new Promise((r) => setTimeout(r, 1500)); }
          if (c.status !== 'joined') throw new BrainError('TIMEOUT', 'No device joined');
          const ok = (await ask(`${c.joiner.name ?? c.joiner.id} (${c.joiner.type}, ${c.joiner.os}) wants to join.\nConfirmation code: ${c.sas}\nDoes the new device show the same code? [y/N] `)).toLowerCase().startsWith('y');
          await approvePairing(brain, p.pairing_id, ok ? c.sas : 'mismatch');
          console.log('Device approved; it will now download the vault.');
          break;
        }
        if (!sub || sub === 'status') { const s = syncStatus(brain); out(a, s, () => { const { conflict_list, ...rest2 } = s; for (const [k, v] of Object.entries(rest2)) console.log(`${k.padEnd(14)} ${Array.isArray(v) ? v.join(', ') : v}`); void conflict_list; }); }
        else if (sub === 'conflicts') { const c = findConflicts(brain); out(a, c, () => { if (!c.length) console.log('No conflicts.'); for (const x of c) console.log(`${x.kind}${x.tool ? `/${x.tool}` : ''}: ${x.conflict}${x.original ? `  (original ${x.original})` : ''}${x.paths ? `  paths: ${x.paths.join(', ')}` : ''}`); }); }
        else if (sub === 'diff') {
          const c = findConflicts(brain).find((x) => x.conflict === rest[0]);
          if (!c?.original && !c?.paths) throw new BrainError('NOT_FOUND', 'No such conflict');
          const orig = c.original ?? c.paths![0];
          for (const d of lineDiff(brain.vault.read(orig), brain.vault.read(rest[0]))) if (d.op !== ' ') console.log(`${d.op} ${d.line}`);
        } else if (sub === 'resolve') {
          const keep = str(a, 'keep');
          const how = ({ original: 'keep-original', conflict: 'keep-conflict', both: 'keep-both' } as Record<string, Resolution>)[keep ?? ''];
          if (!how) throw new BrainError('USAGE', '--keep original|conflict|both');
          const c = findConflicts(brain).find((x) => x.conflict === rest[0]);
          const r = resolveConflict(brain, rest[0], how, c?.original ?? c?.paths?.[0]);
          out(a, r, () => console.log(`Kept ${r.kept.join(', ')}; archived ${r.archived.join(', ')}`));
        } else throw new BrainError('USAGE', 'brain sync status|conflicts|diff|resolve');
        break;
      }
      case 'backup': { const r = backup(brain.vault, str(a, 'out') ?? join(appHome(), 'backups')); console.log(`Backup ${r.file} (${r.files} files, ${(r.bytes / 1024).toFixed(0)} KiB)`); break; }
      case 'export': { const f = str(a, 'jsonl'); if (!f) throw new BrainError('USAGE', 'brain export --jsonl FILE'); const r = exportJsonl(brain, resolve(f)); console.log(`Exported ${r.neurons} neurons to ${f}`); break; }
      case 'index': {
        if (sub === 'rebuild') {
          brain.close();
          const dir = indexDir(brain.vault.meta.vault_id);
          for (const f of readdirSync(dir)) if (f.startsWith('index.db')) rmSync(join(dir, f));
          const b2 = Brain.open(vaultArg, { scan: false });
          const s = b2.indexer.scan({ force: true });
          b2.close();
          console.log(`Rebuilt index: ${s.indexed} files in ${s.ms} ms${s.errors.length ? `, ${s.errors.length} error(s)` : ''}`);
          return;
        }
        const s = brain.indexer.scan();
        out(a, { ...s, ...brain.graph.stats() }, () => console.log(`Index up to date: ${s.scanned} files scanned, ${s.indexed} re-indexed, ${s.removed} removed (${s.ms} ms)`));
        break;
      }
      case 'embed': {
        const p = makeProvider(brain.device.embedding);
        if (!p) { console.log('Semantic search is disabled. Choose a model: `brain model list`, then `brain model use nomic-embed-text`.'); break; }
        const ac = new AbortController();
        process.on('SIGINT', () => { ac.abort(); });
        const idx = new EmbeddingIndex(brain.db, p);
        const r = await idx.sync({ signal: ac.signal, onProgress: (x) => { if (process.stderr.isTTY) process.stderr.write(`\r${x.phase} ${x.done}/${x.total} (${x.failed} failed) ${Math.round(x.ms / 1000)}s   `); } });
        if (process.stderr.isTTY) process.stderr.write('\n');
        const cov = idx.coverage();
        console.log(`${r.phase}: embedded ${r.embedded} changed item(s), ${r.failed} failed, ${(r.ms / 1000).toFixed(1)} s with ${p.model}. Coverage ${cov.embedded}/${cov.total}, ${(cov.bytes / 1048576).toFixed(1)} MiB of vectors.${r.error ? ` Last error: ${r.error}` : ''}`);
        if (a.flags.prune) console.log(`Pruned ${idx.prune()} vector(s) from other models.`);
        break;
      }
      case 'model': {
        if (!sub || sub === 'list' || sub === 'status') {
          const d = await discoverModels(brain.device.embedding?.endpoint);
          out(a, { active: brain.device.embedding, runtime: d, recommended: MODEL_PROFILES, coverage: brain.embeddings?.coverage() }, () => {
            console.log(`Active: ${brain.device.embedding?.provider === 'ollama' ? brain.device.embedding.model : 'none (keyword + graph ranking only)'}`);
            if (brain.embeddings) { const c = brain.embeddings.coverage(); console.log(`Coverage: ${c.embedded}/${c.total} items, ${(c.bytes / 1048576).toFixed(1)} MiB`); }
            console.log(d.available ? `Local runtime (Ollama) models:\n${d.models.map((m) => `  ${m.embedding ? '✓' : ' '} ${m.name.padEnd(24)} ${String(m.sizeMB).padStart(5)} MB  ${m.digest}`).join('\n') || '  (none)'}` : `Local runtime: ${d.error}`);
            console.log(`Recommended (download size, dims, context):\n${Object.entries(MODEL_PROFILES).map(([k, v]) => `  ${k.padEnd(20)} ${String(v.sizeMB).padStart(5)} MB  ${v.dims}d  ${v.ctx} tok  ${v.note}`).join('\n')}`);
          });
        } else if (sub === 'extractor') {
          const m = rest[0];
          if (!m) { console.log(`Extraction model: ${brain.device.extractor?.provider === 'ollama' ? brain.device.extractor.model : 'none (rules only)'}`); break; }
          if (m !== 'none') { const d = await discoverModels(); const found = d.models.find((x) => x.name === m.replace(/:latest$/, '')); if (!found) throw new BrainError('MODEL_MISSING', `${m} is not installed locally. Download it explicitly: brain model pull ${m}`); if (found.embedding) throw new BrainError('VALIDATION', `${m} is an embedding model; extraction needs a chat model (e.g. qwen2.5:1.5b)`); }
          const cfg = deviceConfig(); cfg.extractor = m === 'none' ? { provider: 'none' } : { provider: 'ollama', model: m }; saveDeviceConfig(cfg);
          console.log(m === 'none' ? 'Extraction: rules only' : `Extraction model: ${m} (used by brain inbox process --llm; results are proposals)`);
        } else if (sub === 'use') {
          const m = rest[0];
          if (!m) throw new BrainError('USAGE', 'brain model use <name>|none');
          if (m !== 'none') { const d = await discoverModels(); if (!d.models.some((x) => x.name === m.replace(/:latest$/, ''))) throw new BrainError('MODEL_MISSING', `${m} is not installed locally. Download it explicitly: brain model pull ${m}`); }
          brain.setEmbedding(m === 'none' ? { provider: 'none' } : { provider: 'ollama', model: m });
          console.log(m === 'none' ? 'Semantic search disabled.' : `Using ${m}. Run \`brain embed\` to index (incremental, resumable, Ctrl-C to cancel).`);
        } else if (sub === 'pull') {
          const m = rest[0];
          if (!m || !/^[\w.:-]+$/.test(m)) throw new BrainError('USAGE', 'brain model pull <name>');
          const prof = MODEL_PROFILES[m];
          console.log(`Downloading ${m}${prof ? ` (~${prof.sizeMB} MB)` : ''} with Ollama. This is the only command that downloads models.`);
          const r = spawnSync('ollama', ['pull', m], { stdio: 'inherit' });
          if (r.status !== 0) throw new BrainError('MODEL_PULL_FAILED', `ollama pull ${m} failed${r.error ? `: ${r.error.message}` : ''}. Is Ollama installed? https://ollama.com`);
        } else if (sub === 'prune') {
          console.log(`Removed ${brain.embeddings?.prune() ?? 0} vector(s) from inactive models.`);
        } else throw new BrainError('USAGE', 'brain model list|use <name>|pull <name>|prune');
        break;
      }
      case 'config': {
        if (sub === 'embedding') {
          const cfg = deviceConfig();
          cfg.embedding = rest[0] === 'none' ? { provider: 'none' } : { provider: 'ollama', model: rest[1] ?? 'nomic-embed-text', endpoint: str(a, 'endpoint') };
          saveDeviceConfig(cfg);
          console.log(`Embedding provider: ${JSON.stringify(cfg.embedding)}. Run \`brain embed\`.`);
        } else out(a, { device: deviceConfig(), vault_settings: brain.vault.settings() });
        break;
      }
      case 'watch': {
        console.log(`Watching ${brain.vault.root} (Ctrl-C to stop)`);
        watchVault(brain, { onChange: (p) => console.log(`${new Date().toLocaleTimeString()} re-indexed: ${p.join(', ') || '(periodic scan)'}`) });
        await new Promise(() => {});
        break;
      }
      case 'mcp': {
        if (sub === 'serve') { brain.close(); await import('../mcp/stdio.ts'); return; }
        if (sub === 'tools') { console.log(TOOL_NAMES.join('\n')); break; }
        if (sub === 'http') {
          const { startMcpHttp } = await import('../mcp/http.ts');
          const s = await startMcpHttp(brain, num(a, 'port') ?? 7890);
          console.log(`MCP Streamable HTTP: ${s.url} (loopback only; token: brain mcp config)`);
          watchVault(brain);
          await new Promise(() => {});
        }
        const { mcpToken } = await import('../mcp/http.ts');
        const c = mcpConfigs(brain.vault.root, { token: a.flags['show-token'] ? mcpToken() : undefined, httpUrl: str(a, 'url') });
        out(a, c, () => {
          console.log(`# Claude Code (stdio)\n${c.claude_code.command}\n# ${c.claude_code.note}\n`);
          console.log(`# Claude Code (HTTP; needs \`brain ui\` or \`brain mcp http\` running)\n${c.claude_code.http_command}\n`);
          console.log(`# Claude Desktop (${c.claude_desktop.file})\n${JSON.stringify(c.claude_desktop.json, null, 2)}\n`);
          console.log(`# Codex (${c.codex.file})\n${c.codex.toml}# ${c.codex.note}\n`);
          console.log(`# Cursor (${c.cursor.file})\n${JSON.stringify(c.cursor.json, null, 2)}\n`);
          console.log(`# VS Code (${c.vscode.file})\n${JSON.stringify(c.vscode.json, null, 2)}\n`);
          console.log(`# Any HTTP-capable MCP client\n${JSON.stringify(c.http_json, null, 2)}\n`);
          console.log(`# Verified end-to-end:\n${Object.values(c.verified).map((v) => `#  - ${v}`).join('\n')}`);
        });
        break;
      }
      case 'audit': { const r = brain.audit.recent(num(a, 'limit') ?? 30); out(a, r, () => { for (const e of r) console.log(`${e.at} ${e.actor.padEnd(16)} ${e.outcome.padEnd(8)} ${e.action} ${e.target ?? ''}${e.detail ? ` (${e.detail})` : ''}`); }); break; }
      case 'api': case 'ui': {
        const { startApi } = await import('../api/server.ts');
        const s = await startApi(brain, { port: num(a, 'port') ?? 7878 });
        console.log(`BrainOS UI: ${s.url}\n(local only; the token in the URL fragment authorizes this browser session)`);
        if (openBrowser || a.flags.open === true) openUrl(s.url);
        // Keep embeddings fresh and devices in sync in the background (both incremental).
        watchVault(brain, { onChange: (paths) => {
          if (brain.embeddings) brain.startEmbedding(); s.sync.poke();
          if (paths.some((p) => p.startsWith('inbox/raw/'))) void s.automations.emit('inbox.raw', { paths: paths.filter((p) => p.startsWith('inbox/raw/')) });
          if (paths.some((p) => p.startsWith('inbox/proposals/'))) void s.automations.emit('proposal.created', { paths: paths.filter((p) => p.startsWith('inbox/proposals/')) });
          void s.automations.emit('note.changed', { paths: paths.slice(0, 200) });
        } });
        if (s.sync.configured()) s.sync.start();
        s.automations.start();
        // Embedded in the macOS app: exit when the app process goes away (even if it crashed), so no server is orphaned.
        const parent = Number(process.env.BRAINOS_PARENT_PID ?? 0);
        if (parent > 1) setInterval(() => { try { process.kill(parent, 0); } catch { process.exit(0); } }, 2000).unref();
        process.on('SIGTERM', () => { void s.close().finally(() => process.exit(0)); });
        if (brain.embeddings) brain.startEmbedding();
        await new Promise(() => {});
        break;
      }
      default: throw new BrainError('USAGE', `Unknown command: ${cmd}. Run \`brain help\`.`);
    }
  } finally {
    if (!['api', 'ui', 'watch'].includes(cmd) && !(cmd === 'mcp' && sub === 'http')) brain.close();
  }
}

function memoryCmd(brain: Brain, a: Args, sub: string | undefined, rest: string[]) {
  switch (sub) {
    case 'add': {
      const n = brain.neurons.create({ type: str(a, 'type') ?? 'fact', title: str(a, 'title') ?? '', content: str(a, 'content'), project: str(a, 'project'), entity: str(a, 'entity'),
        tags: list(a, 'tag'), topics: list(a, 'topic'), people: list(a, 'person'), importance: num(a, 'importance'), confidence: num(a, 'confidence'), source: str(a, 'source'),
        privacy: str(a, 'privacy') as any, valid_to: str(a, 'valid-to'), expires: str(a, 'expires') }, USER);
      out(a, n, () => console.log(`Saved ${n.id}: ${brain.neurons.pathOf(n.id)}`));
      break;
    }
    case 'list': case undefined: {
      const rows = brain.neurons.list({ type: str(a, 'type'), project: str(a, 'project'), status: str(a, 'status'), limit: num(a, 'limit') });
      out(a, rows, () => { for (const r of rows) console.log(`${r.id}  ${r.type.padEnd(11)} ${r.status === 'active' ? '' : `(${r.status}) `}${r.title}${r.project ? ` [${r.project}]` : ''}`); });
      break;
    }
    case 'get': { const n = brain.neurons.get(rest[0]); out(a, { ...n, graph: brain.graph.edgesOf(n.id) }, () => console.log(brain.vault.read(n.path))); break; }
    case 'edit': {
      const patch: Record<string, unknown> = {};
      for (const k of ['title', 'content', 'status', 'entity', 'privacy', 'valid_to', 'expires']) if (str(a, k) !== undefined) patch[k] = str(a, k);
      for (const k of ['importance', 'confidence', 'priority']) if (num(a, k) !== undefined) patch[k] = num(a, k);
      if (list(a, 'tag')) patch.tags = list(a, 'tag');
      const n = brain.neurons.update(rest[0], patch, USER);
      console.log(`Updated ${n.id}`); break;
    }
    case 'link': { if (rest.length < 3) throw new BrainError('USAGE', 'brain memory link <src> <rel> <dst>'); brain.neurons.link(rest[0], rest[1], rest[2], USER); console.log('Linked'); break; }
    case 'unlink': { brain.neurons.unlink(rest[0], rest[1], rest[2], USER); console.log('Unlinked'); break; }
    case 'history': { const h = brain.neurons.history(rest[0]); out(a, h, () => { if (!h.length) console.log('No previous versions.'); for (const v of h) console.log(`${v.at}  ${v.path}`); }); break; }
    case 'archive': { console.log(`Archived to ${brain.neurons.archive(rest[0])}`); break; }
    case 'supersede': { brain.neurons.supersede(rest[0], rest[1], USER); console.log(`${rest[0]} superseded by ${rest[1]}`); break; }
    default: throw new BrainError('USAGE', 'brain memory add|list|get|edit|link|unlink|history|archive|supersede');
  }
}

function projectCmd(brain: Brain, a: Args, sub: string | undefined, rest: string[]) {
  switch (sub) {
    case 'create': {
      const p = brain.projects.create({ slug: rest[0], name: str(a, 'name'), description: str(a, 'description'), repo_path: str(a, 'repo') ? resolve(str(a, 'repo')!) : undefined,
        repo_url: str(a, 'repo-url'), stack: list(a, 'stack'), goals: list(a, 'goal'), people: list(a, 'person'), priority: num(a, 'priority') });
      console.log(`Created project ${p.slug} at projects/${p.slug}/`); break;
    }
    case 'import': {
      if (!rest[0]) throw new BrainError('USAGE', 'brain project import <repo-path> [--slug S] [--name N] [--no-manuals]');
      const r = importRepo(brain, rest[0], { slug: str(a, 'slug'), name: str(a, 'name'), manuals: !a.flags['no-manuals'] });
      out(a, r, () => { console.log(`Imported ${r.name} as ${r.slug}: ${r.analysis.files} files, ${r.analysis.symbols} symbols, ${r.analysis.resolved}/${r.analysis.imports} imports resolved (${r.analysis.ms} ms). Repository was only read.`); for (const m of r.manuals) console.log(`  ${m.action.padEnd(9)} ${m.path}`); });
      break;
    }
    case 'reindex': { const r = reindexProject(brain, rest[0]); out(a, r, () => { console.log(`Re-analysed ${r.analysis.files} files (${r.analysis.ms} ms)`); for (const m of r.manuals) console.log(`  ${m.action.padEnd(9)} ${m.path}`); }); break; }
    case 'remove': {
      if (a.flags.yes !== true) throw new BrainError('USAGE', `This moves projects/${rest[0]} to archive/deleted (restorable). Re-run with --yes to confirm.`);
      const r = removeProject(brain, rest[0]); console.log(`Archived to ${r.archived_to}. The repository itself was not touched.`); break;
    }
    case 'list': case undefined: { const ps = brain.projects.list(); out(a, ps, () => { if (!ps.length) console.log('No projects.'); for (const p of ps) console.log(`${p.slug.padEnd(20)} ${p.status.padEnd(9)} ${p.name}`); }); break; }
    case 'status': {
      const s = brain.projects.status(rest[0]);
      out(a, s, () => {
        console.log(`# ${s.meta.name}  (${s.meta.status})\n${s.status.trim()}\n\nOpen tasks (${s.open_tasks.length}, ${s.done_tasks} done):\n${s.open_tasks.map((t) => `  - [ ] ${t.text}`).join('\n') || '  none'}`);
        console.log(`\nRecent decisions:\n${(s.decisions as any[]).map((d) => `  - ${d.title}${d.status !== 'active' ? ` (${d.status})` : ''}`).join('\n') || '  none'}`);
        console.log(`\nHandoffs:\n${s.handoffs.map((h) => `  - ${h.date?.slice(0, 16)} ${h.agent}: ${h.path}`).join('\n') || '  none'}`);
        if (s.git) console.log(`\nGit: ${'error' in s.git ? s.git.error : `${s.git.branch} @ ${s.git.head}, ${s.git.dirty.length} uncommitted`}`);
      });
      break;
    }
    case 'status-set': { brain.projects.setStatus(rest[0], rest[1] ?? str(a, 'state') ?? '', list(a, 'next')); console.log('Status updated'); break; }
    case 'task': {
      const add = str(a, 'add'), done = str(a, 'done'), undo = str(a, 'undo');
      const ts = brain.projects.updateTask(rest[0], add ? { add } : { match: done ?? undo, done: !undo });
      for (const t of ts) console.log(`${t.done ? '[x]' : '[ ]'} ${t.text}`); break;
    }
    default: throw new BrainError('USAGE', 'brain project create|list|status|status-set|task');
  }
}

main(process.argv.slice(2)).catch((e) => {
  if (e instanceof BrainError) { console.error(`error [${e.code}]: ${e.message}`); if (Array.isArray(e.details)) for (const d of e.details) console.error(`  - ${d}`); process.exit(e.code === 'USAGE' ? 2 : 1); }
  console.error(e); process.exit(1);
});
