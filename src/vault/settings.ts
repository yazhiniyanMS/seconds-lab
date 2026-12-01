/** Vault-level (synced) settings. Device-level settings live in ~/.brainos/device.yaml. */
/**
 * A context preset. perTier = max share of the budget per tier (T0..T4). Counts cap how many items of each category
 * may be included regardless of budget. graphDepth = relationship hops followed from included memories.
 */
export interface ContextPreset {
  budget: number; maxTier: number; perTier: number[];
  maxNeurons?: number; maxChunks?: number; maxManuals?: number; maxHistory?: number; graphDepth?: number;
  includeSuperseded?: boolean; exclude?: string[]; description?: string;
}
export interface VaultSettings {
  context: { default_preset: string; presets: Record<string, ContextPreset> };
  ranking: Record<string, number>;
  health: { stale_days: number; project_idle_days: number; proposal_max_age_days: number };
}

export const DEFAULT_SETTINGS: VaultSettings = {
  context: {
    default_preset: 'balanced',
    // perTier = max share of budget each tier may use (T0..T4).
    presets: {
      minimal:     { budget: 800,   maxTier: 2, perTier: [0.15, 0.35, 0.6, 0, 0],       maxNeurons: 6,  maxChunks: 0,  maxManuals: 0, maxHistory: 0, graphDepth: 0, description: 'Status, key decisions and the most relevant memories only.' },
      balanced:    { budget: 2500,  maxTier: 3, perTier: [0.1, 0.25, 0.4, 0.4, 0],     maxNeurons: 12, maxChunks: 4,  maxManuals: 2, maxHistory: 0, graphDepth: 1, description: 'Default for most tasks.' },
      engineering: { budget: 6000,  maxTier: 4, perTier: [0.05, 0.2, 0.35, 0.6, 0.15], maxNeurons: 20, maxChunks: 10, maxManuals: 4, maxHistory: 1, graphDepth: 1, exclude: ['personal'], description: 'Technical work: manuals, decisions, latest handoff; no personal memories.' },
      research:    { budget: 10000, maxTier: 3, perTier: [0.05, 0.1, 0.4, 0.6, 0],     maxNeurons: 30, maxChunks: 20, maxManuals: 6, maxHistory: 0, graphDepth: 2, description: 'Broad recall across memories and documents.' },
      deep:        { budget: 12000, maxTier: 4, perTier: [0.05, 0.15, 0.3, 0.5, 0.4],  maxNeurons: 30, maxChunks: 16, maxManuals: 6, maxHistory: 3, graphDepth: 2, includeSuperseded: true, description: 'Everything relevant, including history.' },
      historical:  { budget: 6000,  maxTier: 4, perTier: [0.05, 0.15, 0.3, 0.2, 0.5],  maxNeurons: 15, maxChunks: 4,  maxManuals: 1, maxHistory: 6, graphDepth: 1, includeSuperseded: true, description: 'Past sessions, superseded decisions and how things changed.' },
    },
  },
  ranking: { lexical: 0.45, semantic: 0.25, entity: 0.15, graph: 0.1, importance: 0.1, recency: 0.05, confidence: 0.05, source: 0.03, priority: 0.05 },
  health: { stale_days: 180, project_idle_days: 60, proposal_max_age_days: 30 },
};
