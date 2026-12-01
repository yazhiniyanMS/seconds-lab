#!/usr/bin/env node
// Launcher. A source checkout runs the TypeScript sources directly (Node >= 24 strips types), so edits apply
// immediately. The published package ships only compiled dist/ (Node does not strip types inside node_modules).
import { existsSync } from 'node:fs';
const src = new URL('../src/cli/main.ts', import.meta.url);
await import(existsSync(src) ? src.href : new URL('../dist/cli/main.js', import.meta.url).href);
