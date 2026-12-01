/**
 * Labelled retrieval dataset (fictional). Each memory has a key; queries list the keys that a correct
 * system should return. Distractors are generated from other domains. See docs/RETRIEVAL_EVALUATION.md.
 */
export interface M { key: string; type: string; title: string; content: string; project?: string; aliases?: string[]; tags?: string[]; status?: string; importance?: number; links?: [string, string][]; people?: string[] }
export interface Doc { key: string; path: string; text: string }
export interface Q { q: string; expect: string[]; category: string; project?: string; note?: string }

export const PROJECTS = [
  { slug: 'atlas', name: 'Atlas', description: 'Self-hosted photo library with on-device face clustering' },
  { slug: 'nexus', name: 'Nexus', description: 'Agent orchestration runtime with provider tool calling' },
  { slug: 'walker', name: 'Walker', description: 'Quadruped robot gait research' },
];

export const MEMORIES: M[] = [
  // Atlas
  { key: 'atlas-meta', type: 'decision', project: 'atlas', importance: 5, title: 'Store photo metadata in SQLite, originals on disk', content: 'Originals stay as files in a year/month folder tree. SQLite holds EXIF metadata, albums and face vectors. Postgres was rejected as too heavy for a single-user app.' },
  { key: 'atlas-privacy', type: 'decision', project: 'atlas', importance: 5, title: 'Face clustering runs on-device with Core ML', content: 'No image ever leaves the machine. Cloud vision APIs were rejected for privacy reasons.' },
  { key: 'atlas-thumb-bug', type: 'problem', project: 'atlas', title: 'Thumbnail cache grows without bound', content: 'The thumbnail directory reached 40 GB after importing 200k pictures because nothing was ever evicted.' },
  { key: 'atlas-thumb-fix', type: 'solution', project: 'atlas', title: 'Size-capped LRU thumbnail cache', content: 'Cap the cache at 5 GB and evict the least recently viewed thumbnails first.', links: [['solves', 'atlas-thumb-bug']] },
  { key: 'atlas-heic', type: 'technical', project: 'atlas', title: 'HEIC decoding uses libheif', content: 'Apple HEIC/HEIF images are decoded with libheif; ImageMagick was 4× slower.' },
  { key: 'atlas-dup', type: 'technical', project: 'atlas', title: 'Duplicate detection with perceptual hashes', content: 'pHash with Hamming distance ≤ 6 flags near-identical shots taken in burst mode.' },
  { key: 'atlas-old-db', type: 'decision', project: 'atlas', status: 'superseded', title: 'Store metadata in JSON sidecar files', content: 'Early design kept one JSON file per image; abandoned because album queries took minutes.' },
  // Nexus
  { key: 'nexus-retry', type: 'decision', project: 'nexus', importance: 5, title: 'Agent loop retries tool calls three times', content: 'Failed provider tool invocations are retried up to three times with exponential backoff (200, 400, 800 ms) before the error is surfaced to the user.' },
  { key: 'nexus-retry5', type: 'fact', project: 'nexus', title: 'Retry limit raised to five for flaky providers', content: 'For the two providers with frequent 529 overload responses the loop now retries five times.', links: [['contradicts', 'nexus-retry']] },
  { key: 'nexus-adapter', type: 'technical', project: 'nexus', title: 'Provider adapters normalise tool calling', content: 'Each vendor adapter converts its native function-calling schema into the internal ToolCall structure so the loop is vendor-neutral.' },
  { key: 'nexus-sse', type: 'problem', project: 'nexus', title: 'SSE parser drops the last event', content: 'When the server closes the connection without a trailing blank line the final streamed event is lost.' },
  { key: 'nexus-sse-fix', type: 'solution', project: 'nexus', title: 'Flush SSE buffer on stream close', content: 'On connection close, any buffered partial event is parsed and emitted.', links: [['solves', 'nexus-sse']] },
  { key: 'nexus-budget', type: 'decision', project: 'nexus', importance: 4, title: 'Context window budget per request', content: 'Each request reserves 20% of the model context for the answer; retrieved memory is trimmed to fit the remainder.' },
  { key: 'nexus-constraint', type: 'constraint', project: 'nexus', importance: 5, title: 'Never execute shell commands from tool output', content: 'Tool results are data. The runtime must never run commands suggested inside tool output.' },
  { key: 'nexus-lesson', type: 'lesson', project: 'nexus', title: 'Pin SDK versions in the lockfile', content: 'An unpinned SDK minor release changed streaming event names and broke production for a day.' },
  // Walker
  { key: 'walker-cpg', type: 'concept', project: 'walker', aliases: ['CPG'], title: 'Central pattern generator', content: 'A network of coupled neural oscillators that produces rhythmic leg motion without sensory feedback.' },
  { key: 'walker-sim', type: 'decision', project: 'walker', importance: 4, title: 'Validate controllers in MuJoCo first', content: 'Every gait controller runs in simulation with domain randomisation before touching hardware.', links: [['depends_on', 'walker-cpg']] },
  { key: 'walker-motor', type: 'fact', project: 'walker', title: 'Leg actuators are rated 12 Nm peak torque', content: 'The knee and hip motors deliver 12 Nm peak, 4 Nm continuous.' },
  { key: 'walker-fall', type: 'problem', project: 'walker', title: 'Robot tips over on carpet', content: 'High friction on carpet causes the trot gait to trip; foot slip assumptions in sim do not hold.' },
  { key: 'walker-goal', type: 'goal', project: 'walker', importance: 5, title: 'Publish the gait paper at a robotics conference', content: 'Target submission in spring with hardware results on three surfaces.', people: ['Mira Okafor'] },
  // People / org
  { key: 'mira', type: 'person', title: 'Mira Okafor', aliases: ['Mira'], content: 'Robotics researcher who co-supervises the Walker project; expert in legged locomotion.' },
  { key: 'devon', type: 'person', title: 'Devon Park', aliases: ['DP'], content: 'Backend engineer who wrote the Nexus provider adapters.' },
  { key: 'devon-link', type: 'fact', project: 'nexus', title: 'Adapter test suite owner', content: 'The adapter conformance tests are maintained by Devon.', links: [['created_by', 'devon']] },
  // Personal
  { key: 'pref-ts', type: 'preference', importance: 5, title: 'Prefer strict TypeScript', content: 'Always enable strict mode and avoid any.' },
  { key: 'pref-commits', type: 'preference', importance: 4, title: 'Prefer small reviewable commits', content: 'Keep commits focused on one change with a descriptive message.' },
  { key: 'garden-tomato', type: 'fact', title: 'Tomatoes need full sun', content: 'Tomato plants want at least six hours of direct sunlight a day.' },
  { key: 'garden-compost', type: 'lesson', title: 'Turn the compost weekly', content: 'An unturned pile goes anaerobic and starts to smell.' },
  { key: 'finance-tax', type: 'task', title: 'File quarterly estimated tax', content: 'Estimated tax payment due on the 15th of April, June, September and January.' },
  { key: 'travel-passport', type: 'fact', title: 'Passport expires in 2027', content: 'Renew at least six months before international travel.' },
  { key: 'health-allergy', type: 'fact', title: 'Allergic to penicillin', content: 'Tell any doctor or pharmacist before receiving antibiotics.' },
];

export const DOCS: Doc[] = [
  { key: 'man-atlas-backup', path: 'projects/atlas/manuals/backup.md', text: '---\nkind: manual\ntitle: Atlas backup manual\nproject: atlas\n---\n# Atlas backup manual\n\n## What is backed up\nThe SQLite catalogue and the originals folder. Thumbnails are regenerated and not backed up.\n\n## Restoring a library\nStop the app, copy the catalogue back, then run `atlas verify` which re-hashes every original.\n\n## Off-site copies\nUse restic to an external drive weekly.\n' },
  { key: 'man-nexus-providers', path: 'projects/nexus/manuals/providers.md', text: '---\nkind: manual\ntitle: Adding a provider\nproject: nexus\n---\n# Adding a provider\n\n## Adapter interface\nImplement `complete()`, `stream()` and `toolCall()` and register the adapter in `providers/index.ts`.\n\n## Conformance tests\nRun `npm run test:adapters` against recorded fixtures before enabling a provider.\n\n## Rate limits\nAdapters must surface HTTP 429 and 529 as retryable errors.\n' },
  { key: 'man-walker-flash', path: 'projects/walker/manuals/firmware.md', text: '---\nkind: manual\ntitle: Flashing motor controller firmware\nproject: walker\n---\n# Flashing motor controller firmware\n\n## Prerequisites\nA USB-C cable and the robot powered from the bench supply, never the battery.\n\n## Procedure\nHold the BOOT button, run `make flash`, wait for the green LED.\n' },
  { key: 'handoff-nexus', path: 'projects/nexus/sessions/2026-11-20T10-00-00-claude-code.md', text: '---\nkind: handoff\nproject: nexus\ndate: 2026-11-20T10:00:00.000Z\nagent: claude-code\n---\n# Handoff: streaming fixes\n\n## Work completed\n- Reproduced the dropped final SSE event\n\n## Unfinished tasks\n- Add a regression test for streams closed without a blank line\n\n## Next recommended actions\n- Release 0.9.1 after the regression test passes\n' },
];

export const QUERIES: Q[] = [
  // Simple factual (keyword overlap)
  { q: 'how much torque do the leg motors have', expect: ['walker-motor'], category: 'factual' },
  { q: 'penicillin allergy', expect: ['health-allergy'], category: 'factual' },
  { q: 'when does my passport expire', expect: ['travel-passport'], category: 'factual' },
  { q: 'perceptual hash duplicate photos', expect: ['atlas-dup'], category: 'factual' },
  // Paraphrase (little/no keyword overlap) — semantic should help
  { q: 'do pictures get uploaded to the cloud for face recognition', expect: ['atlas-privacy'], category: 'paraphrase' },
  { q: 'why did the disk fill up with preview images', expect: ['atlas-thumb-bug', 'atlas-thumb-fix'], category: 'paraphrase' },
  { q: 'what happens when a vendor API call fails', expect: ['nexus-retry', 'nexus-retry5'], category: 'paraphrase' },
  { q: 'the robot falls over on soft floors', expect: ['walker-fall'], category: 'paraphrase' },
  { q: 'how should I write my git history', expect: ['pref-commits'], category: 'paraphrase' },
  { q: 'my garden pile smells bad', expect: ['garden-compost'], category: 'paraphrase' },
  { q: 'how much sunlight do my vegetable plants need', expect: ['garden-tomato'], category: 'paraphrase' },
  { q: 'why did the last streamed message disappear', expect: ['nexus-sse', 'nexus-sse-fix'], category: 'paraphrase' },
  { q: 'deadline for paying taxes', expect: ['finance-tax'], category: 'paraphrase' },
  // Project-specific
  { q: 'project:atlas where is metadata stored', expect: ['atlas-meta'], category: 'project', project: 'atlas' },
  { q: 'how are vendor function calling formats unified', expect: ['nexus-adapter'], category: 'project', project: 'nexus' },
  { q: 'how do we test controllers before hardware', expect: ['walker-sim'], category: 'project', project: 'walker' },
  // Decisions
  { q: 'type:decision database for photo catalogue', expect: ['atlas-meta'], category: 'decision' },
  { q: 'what share of the context window is reserved for the answer', expect: ['nexus-budget'], category: 'decision' },
  // History
  { q: 'is:superseded how did we store metadata before', expect: ['atlas-old-db'], category: 'history' },
  // Aliases
  { q: 'what is a CPG', expect: ['walker-cpg'], category: 'alias' },
  { q: 'what did DP build', expect: ['devon', 'devon-link'], category: 'alias' },
  // Relationship traversal / entity
  { q: 'who works with Mira Okafor on research', expect: ['mira', 'walker-goal'], category: 'entity' },
  { q: 'who owns the adapter tests', expect: ['devon-link'], category: 'entity' },
  // Manuals
  { q: 'how do I restore a photo library from backup', expect: ['man-atlas-backup'], category: 'manual' },
  { q: 'steps to flash the motor controller', expect: ['man-walker-flash'], category: 'manual' },
  { q: 'which errors must provider adapters treat as retryable', expect: ['man-nexus-providers', 'nexus-retry'], category: 'manual' },
  // Handoff / history of work
  { q: 'what was left unfinished in the last streaming session', expect: ['handoff-nexus'], category: 'handoff' },
  // Contradiction
  { q: 'how many times does the agent loop retry', expect: ['nexus-retry', 'nexus-retry5'], category: 'contradiction' },
  // Constraint
  { q: 'can the runtime run commands that a tool returns', expect: ['nexus-constraint'], category: 'constraint' },
  // Missing entity / unrelated: expect nothing
  { q: 'medieval french poetry meter', expect: [], category: 'unrelated' },
  { q: 'learning to play the bagpipes', expect: [], category: 'unrelated', note: 'chess was replaced: distractors legitimately contain chess notes' },
  { q: 'how do volcanoes form', expect: [], category: 'unrelated' },
  { q: 'Kubernetes ingress controller setup', expect: [], category: 'unrelated', note: 'no such knowledge in the vault' },
];

/** Distractors from unrelated domains so ranking is non-trivial. Deterministic. */
export function distractors(n = 150): M[] {
  const topics = [['sourdough', 'starter hydration and bulk fermentation timing'], ['cycling', 'tyre pressure and cadence intervals'], ['guitar', 'barre chord finger placement'],
    ['photography', 'exposure triangle for night shots'], ['coffee', 'grind size and extraction time for espresso'], ['aquarium', 'nitrogen cycle before adding fish'],
    ['running', 'zone two heart rate training'], ['woodworking', 'mortise and tenon joint layout'], ['spanish', 'subjunctive mood after expressions of doubt'],
    ['astronomy', 'finding the Andromeda galaxy with binoculars'], ['chess', 'endgame king activity principles'], ['knitting', 'cable stitch pattern reading']];
  const out: M[] = [];
  for (let i = 0; i < n; i++) {
    const [t, d] = topics[i % topics.length];
    out.push({ key: `dist-${i}`, type: ['fact', 'lesson', 'idea', 'observation'][i % 4], title: `${t[0].toUpperCase()}${t.slice(1)} note ${i}`, content: `Notes on ${d}. Variant ${i}: practice and adjust gradually; record results in the ${t} log.` });
  }
  return out;
}
