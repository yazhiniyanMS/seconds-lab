/** Vault-level (synced) settings. Device-level settings live in ~/.brainos/device.yaml. */
export interface ContextPreset { budget: number; maxTier: number; perTier: number[] }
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
      minimal:     { budget: 800,   maxTier: 2, perTier: [0.15, 0.35, 0.6, 0, 0] },
      balanced:    { budget: 2500,  maxTier: 3, perTier: [0.1, 0.25, 0.4, 0.4, 0] },
      engineering: { budget: 6000,  maxTier: 3, perTier: [0.05, 0.2, 0.35, 0.6, 0] },
      deep:        { budget: 12000, maxTier: 4, perTier: [0.05, 0.15, 0.3, 0.5, 0.4] },
      historical:  { budget: 6000,  maxTier: 4, perTier: [0.05, 0.15, 0.3, 0.2, 0.5] },
    },
  },
  ranking: { lexical: 0.45, semantic: 0.25, entity: 0.15, graph: 0.1, importance: 0.1, recency: 0.05, confidence: 0.05, source: 0.03, priority: 0.05 },
  health: { stale_days: 180, project_idle_days: 60, proposal_max_age_days: 30 },
};
