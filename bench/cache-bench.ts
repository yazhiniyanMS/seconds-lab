/** Measures the search + context caches on a vault: cold vs warm, hybrid with the active local model. */
const vault = process.argv[2];
const { Brain } = await import('../src/brain.ts');
const b = Brain.open(vault);
const qs = ['photo privacy', 'thumbnail cache size', 'robot gait simulation', 'commit style', 'face clustering on device', 'backup restore', 'leg motor torque', 'publish paper', 'heic decoding', 'local first tools'];
const med = (xs: number[]) => xs.sort((a, c) => a - c)[Math.floor(xs.length / 2)];
const cold: number[] = [], warm: number[] = [], ccold: number[] = [], cwarm: number[] = [];
for (const q of qs) {
  let t = performance.now(); await b.search.search(q); cold.push(performance.now() - t);
  t = performance.now(); await b.search.search(q); warm.push(performance.now() - t);
  t = performance.now(); await b.context.build({ task: q }); ccold.push(performance.now() - t);
  t = performance.now(); await b.context.build({ task: q }); cwarm.push(performance.now() - t);
}
console.log(JSON.stringify({ semantic: b.embeddings?.provider.model ?? 'off', search_cold_ms: +med(cold).toFixed(2), search_warm_ms: +med(warm).toFixed(3), context_cold_ms: +med(ccold).toFixed(2), context_warm_ms: +med(cwarm).toFixed(3) }));
b.close();
