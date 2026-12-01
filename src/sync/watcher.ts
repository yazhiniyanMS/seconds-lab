import { watch, type FSWatcher } from 'node:fs';
import { isTempFile } from '../core/atomic.ts';
import type { Brain } from '../brain.ts';

/**
 * Watches the vault and re-indexes changed files (debounced). Uses recursive fs.watch (macOS, Windows, Linux on Node >= 20).
 * Events can be lost under heavy load or on network filesystems, so a periodic incremental scan backs it up.
 */
export function watchVault(brain: Brain, opts: { debounceMs?: number; fullScanMs?: number; onChange?: (paths: string[]) => void } = {}): () => void {
  const pending = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  const flush = () => {
    timer = undefined;
    const paths = [...pending]; pending.clear();
    const st = brain.indexer.scan(); // incremental: only changed files are parsed
    if (st.indexed || st.removed) opts.onChange?.(paths);
  };
  let w: FSWatcher | undefined;
  try {
    w = watch(brain.vault.root, { recursive: true }, (_ev, name) => {
      if (!name) return;
      const n = String(name).split(/[\\/]/);
      if (n.some((p) => p.startsWith('.') || isTempFile(p)) || n[0] === 'system' || n[0] === 'archive') return;
      if (!/\.(md|markdown|txt|pdf)$/i.test(String(name))) return;
      pending.add(String(name));
      clearTimeout(timer);
      timer = setTimeout(flush, opts.debounceMs ?? 300);
    });
  } catch { /* recursive watch unsupported: rely on periodic scan */ }
  const periodic = setInterval(flush, opts.fullScanMs ?? 60_000);
  periodic.unref?.();
  return () => { w?.close(); clearInterval(periodic); clearTimeout(timer); };
}
