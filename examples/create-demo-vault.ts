/**
 * Creates an example vault with a realistic small dataset: `node examples/create-demo-vault.ts <dir>`
 * (same as `brain init <dir> --example`). Everything here is fictional sample data.
 */
import { resolve } from 'node:path';
import { Vault } from '../src/vault/vault.ts';
import { Brain } from '../src/brain.ts';
import { seedExample } from '../src/examples/demo.ts';

const dir = resolve(process.argv[2] ?? 'demo-vault');
Vault.create(dir, 'Demo Brain');
const b = Brain.open(dir);
seedExample(b);
console.log(`Demo vault at ${dir}: ${JSON.stringify(b.graph.stats())}`);
b.close();
