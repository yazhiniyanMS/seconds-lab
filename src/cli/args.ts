export interface Args { _: string[]; flags: Record<string, string | boolean | string[]> }

/** Minimal parser: positionals, --flag value, --flag=value, --bool, repeated flags become arrays. */
export function parseArgs(argv: string[], booleans: string[] = []): Args {
  const out: Args = { _: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { out._.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      let [k, v] = a.slice(2).split(/=(.*)/s, 2) as [string, string | undefined];
      if (v === undefined) {
        if (booleans.includes(k) || i + 1 >= argv.length || argv[i + 1].startsWith('--')) { out.flags[k] = true; continue; }
        v = argv[++i];
      }
      const prev = out.flags[k];
      out.flags[k] = prev === undefined ? v : Array.isArray(prev) ? [...prev, v] : [String(prev), v];
    } else out._.push(a);
  }
  return out;
}

export const str = (a: Args, k: string) => { const v = a.flags[k]; return Array.isArray(v) ? v[v.length - 1] : typeof v === 'string' ? v : undefined; };
export const list = (a: Args, k: string) => { const v = a.flags[k]; return v === undefined || v === true ? undefined : (Array.isArray(v) ? v : [v as string]).flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean); };
export const num = (a: Args, k: string) => { const v = str(a, k); if (v === undefined) return undefined; const n = Number(v); if (!Number.isFinite(n)) throw new Error(`--${k} must be a number`); return n; };
