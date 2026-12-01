import { parse, stringify } from 'yaml';

export interface Parsed<T = Record<string, unknown>> { data: T; body: string; hasFrontmatter: boolean }

const FM = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/** Parse YAML frontmatter. Invalid YAML is reported, not silently dropped. */
export function parseFrontmatter<T = Record<string, unknown>>(text: string): Parsed<T> & { error?: string } {
  const m = FM.exec(text);
  if (!m) return { data: {} as T, body: text, hasFrontmatter: false };
  try {
    const data = (parse(m[1]) ?? {}) as T;
    if (typeof data !== 'object' || Array.isArray(data)) return { data: {} as T, body: text, hasFrontmatter: false, error: 'frontmatter is not a mapping' };
    return { data, body: text.slice(m[0].length), hasFrontmatter: true };
  } catch (e) {
    return { data: {} as T, body: text, hasFrontmatter: false, error: (e as Error).message };
  }
}

/** Serialize frontmatter, dropping undefined/null/empty-array keys for readable files. */
export function serializeFrontmatter(data: Record<string, unknown>, body: string): string {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    clean[k] = v;
  }
  const yaml = stringify(clean, { lineWidth: 0 }).trimEnd();
  const b = body.startsWith('\n') ? body : '\n' + body;
  return `---\n${yaml}\n---\n${b.endsWith('\n') ? b : b + '\n'}`;
}
