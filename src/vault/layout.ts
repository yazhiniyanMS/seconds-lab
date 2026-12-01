/** Canonical vault layout. Every directory is plain files; nothing requires this app to read. */
export const VAULT_DIRS = [
  'brain/identity', 'brain/preferences', 'brain/people', 'brain/places', 'brain/goals', 'brain/events',
  'brain/concepts', 'brain/relationships', 'brain/neurons',
  'projects', 'manuals/computing', 'manuals/programming', 'manuals/ai', 'manuals/workflows', 'manuals/research',
  'knowledge', 'inbox/raw', 'inbox/proposals', 'archive/imported', 'archive/conflicts', 'archive/deleted',
  'attachments', 'templates', 'system/history', 'system/audit',
];

/** Where each neuron type is stored by default (relative to vault). Unknown types go to brain/neurons/<type>. */
export const TYPE_FOLDERS: Record<string, string> = {
  person: 'brain/people', place: 'brain/places', goal: 'brain/goals', event: 'brain/events',
  concept: 'brain/concepts', relationship: 'brain/relationships', preference: 'brain/preferences', identity: 'brain/identity',
};

/** Directories never indexed as knowledge. */
export const IGNORED_DIRS = new Set(['.git', 'node_modules', '.obsidian', '.stfolder', '.stversions', '.trash', 'system', 'archive']);
