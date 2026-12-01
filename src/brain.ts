import type { DatabaseSync } from 'node:sqlite';
import { Vault } from './vault/vault.ts';
import { deviceConfig, indexDir, type DeviceConfig } from './vault/home.ts';
import { openDb } from './index/db.ts';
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

/** Composition root. One Brain per open vault per process. */
export class Brain {
  vault: Vault;
  device: DeviceConfig;
  db: DatabaseSync;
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

  constructor(vault: Vault, opts: { scan?: boolean } = {}) {
    this.vault = vault;
    this.device = deviceConfig();
    this.db = openDb(indexDir(vault.meta.vault_id));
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
    if (opts.scan !== false) this.indexer.scan();
  }

  static resolveVaultPath(explicit?: string): string {
    const p = explicit ?? process.env.BRAIN_VAULT ?? deviceConfig().default_vault;
    if (!p) throw err('NO_VAULT', 'No vault configured. Run `brain init <path>` or set BRAIN_VAULT.');
    return p;
  }

  static open(path?: string, opts: { scan?: boolean } = {}) { return new Brain(Vault.open(Brain.resolveVaultPath(path)), opts); }

  close() { try { this.db.close(); } catch { /* already closed */ } }
}
