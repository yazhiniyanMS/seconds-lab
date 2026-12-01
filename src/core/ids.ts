import { randomBytes, createHash } from 'node:crypto';

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'; // Crockford base32, lowercase

/** Time-sortable, collision-resistant id: 10 chars of ms timestamp + 10 random chars. */
export function newId(prefix = 'n'): string {
  let t = Date.now();
  let time = '';
  for (let i = 0; i < 10; i++) { time = ALPHABET[t % 32] + time; t = Math.floor(t / 32); }
  const rnd = randomBytes(10);
  let r = '';
  for (const b of rnd) r += ALPHABET[b % 32];
  return `${prefix}_${time}${r}`;
}

export const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

export function slugify(s: string, max = 60): string {
  const slug = s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/, '');
  return slug || 'untitled';
}

export const nowIso = () => new Date().toISOString();
