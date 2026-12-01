import { writeFileSync, renameSync, mkdirSync, openSync, fsyncSync, closeSync, unlinkSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { randomBytes } from 'node:crypto';

const TMP_MARK = '.brain-tmp-';

/**
 * Crash-safe write: write to a sibling temp file, fsync, then rename over the target.
 * A reader (or a sync tool) never sees a half-written file.
 */
export function atomicWrite(path: string, data: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `${TMP_MARK}${basename(path)}.${randomBytes(4).toString('hex')}`);
  const fd = openSync(tmp, 'w', 0o644);
  try {
    writeFileSync(fd, data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
}

/** Remove temp files left by interrupted writes (older than maxAgeMs). Returns removed paths. */
export function recoverInterruptedWrites(dir: string, maxAgeMs = 60_000): string[] {
  const removed: string[] = [];
  const walk = (d: string) => {
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git') walk(p); }
      else if (e.name.startsWith(TMP_MARK)) {
        try { if (Date.now() - statSync(p).mtimeMs > maxAgeMs) { unlinkSync(p); removed.push(p); } } catch { /* raced */ }
      }
    }
  };
  walk(dir);
  return removed;
}

export const isTempFile = (name: string) => name.startsWith(TMP_MARK);
