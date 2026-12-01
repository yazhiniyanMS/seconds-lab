/**
 * Release build: compile src/*.ts → dist/*.js and copy the UI assets. Development runs the .ts sources directly;
 * the published package must ship JavaScript because Node does not strip types inside node_modules.
 */
import { rmSync, cpSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

rmSync('dist', { recursive: true, force: true });
const r = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'], { stdio: 'inherit' });
if (r.status !== 0) process.exit(r.status ?? 1);
cpSync('src/ui', 'dist/ui', { recursive: true, filter: (p) => !p.endsWith('.ts') });
console.log('Built dist/');
