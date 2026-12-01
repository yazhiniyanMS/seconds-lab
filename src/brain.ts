import type { DatabaseSync } from 'node:sqlite';
import { Vault } from './vault/vault.ts';
import { deviceConfig, saveDeviceConfig, indexDir, type DeviceConfig, type EmbeddingConfig } from './vault/home.ts';
import type { SyncProgress } from './search/embeddings.ts';
import { openIndexSafe, openSyncDb } from './index/db.ts';
import { Indexer } from './index/indexer.ts';
import { NeuronStore } from './neurons/store.ts';
import { Graph } from './neurons/graph.ts';
import { Search } from './search/search.ts';
import { EmbeddingIndex, makeProvider } from './search/embeddings.ts';
import { ContextEngine } from './context/context.ts';
import { AuditLog } from './security/audit.ts';
import { Projects } from './projects/projects.ts';
import { Inbox } from './inbox/inbox.ts';
import { err } from './core/errors.ts';
import { GraphQuery } from './graph/query.ts';
import { Sessions } from './projects/sessions.ts';

/** Composition root. One Brain per open vault per process. */
export class Brain {
  vault: Vault;
  device: DeviceConfig;
  db: DatabaseSync;
  /** Set when a corrupt index was moved aside and rebuilt on open (reason). */
  indexRecovered: string | null = null;
  private _syncDb: DatabaseSync | null = null;
  /** Device-local sync state, separate from the disposable index. */
  get syncDb(): DatabaseSync { return (this._syncDb ??= openSyncDb(indexDir(this.vault.meta.vault_id), this.db)); }
  indexer: Indexer;
  neurons: NeuronStore;
  graph: Graph;
  search: Search;
  embeddings: EmbeddingIndex | null;
  context: ContextEngine;
  audit: AuditLog;
  projects: Projects;
  inbox: Inbox;
  gq: GraphQuery;
  sessions: Sessions;

  constructor(vault: Vault, opts: { scan?: boolean } = {}) {
    this.vault = vault;
    this.device = deviceConfig();
    const opened = openIndexSafe(indexDir(vault.meta.vault_id));
    this.db = opened.db; this.indexRecovered = opened.recovered;
    this.indexer = new Indexer(vault, this.db);
    this.neurons = new NeuronStore(vault, this.db, this.indexer);
    this.graph = new Graph(this.db);
    const provider = makeProvider(this.device.embedding);
    this.embeddings = provider ? new EmbeddingIndex(this.db, provider) : null;
    const settings = vault.settings();
    this.search = new Search(this.db, this.graph, settings.ranking, this.embeddings);
    this.context = new ContextEngine(this.db, this.search, settings);
    this.audit = new AuditLog(vault.root, this.device.device_id);
    this.projects = new Projects(this);
    this.inbox = new Inbox(this);
    this.gq = new GraphQuery(this.db);
    this.sessions = new Sessions(this);
    if (opts.scan !== false) this.indexer.scan();
  }

  static resolveVaultPath(explicit?: string): string {
    const p = explicit ?? process.env.BRAIN_VAULT ?? deviceConfig().default_vault;
    if (!p) throw err('NO_VAULT', 'No vault configured. Run `brain init <path>` or set BRAIN_VAULT.');
    return p;
  }

  static open(path?: string, opts: { scan?: boolean } = {}) { return new Brain(Vault.open(Brain.resolveVaultPath(path)), opts); }

  /** Switch the embedding model at runtime (device-local setting). Existing vectors of other models stay until pruned. */
  setEmbedding(cfg: EmbeddingConfig) {
    const provider = makeProvider(cfg);
    this.device = { ...deviceConfig(), embedding: cfg };
    saveDeviceConfig(this.device);
    this.embeddings = provider ? new EmbeddingIndex(this.db, provider) : null;
    this.search.embeddings = this.embeddings;
    this.embedJob = null;
  }

  /** Background embedding job: at most one at a time; progress is polled, cancellation via AbortController. */
  embedJob: { progress: SyncProgress; controller: AbortController; promise: Promise<SyncProgress> } | null = null;
  startEmbedding(): { started: boolean; progress?: SyncProgress; reason?: string } {
    if (!this.embeddings) return { started: false, reason: 'Semantic search is disabled: choose an embedding model first.' };
    if (this.embedJob && this.embedJob.progress.phase === 'embedding') return { started: false, progress: this.embedJob.progress, reason: 'already running' };
    const controller = new AbortController();
    const job = { progress: { done: 0, total: 0, embedded: 0, failed: 0, model: this.embeddings.provider.model, phase: 'scanning' } as SyncProgress, controller, promise: null as any };
    job.promise = this.embeddings.sync({ signal: controller.signal, onProgress: (p) => { job.progress = p; } }).then((p) => (job.progress = p))
      .catch((e) => (job.progress = { ...job.progress, phase: 'error', error: (e as Error).message }));
    this.embedJob = job;
    return { started: true, progress: job.progress };
  }

  close() { try { this.db.close(); } catch { /* already closed */ } try { this._syncDb?.close(); } catch { /* already closed */ } }
}
