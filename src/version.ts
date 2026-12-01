import { readFileSync } from 'node:fs';

/** Application version from package.json (single source of truth). */
export const VERSION: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
