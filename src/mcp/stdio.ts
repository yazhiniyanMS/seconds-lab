#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Brain } from '../brain.ts';
import { createMcpServer } from './server.ts';

/** STDIO entry point. Vault from --vault, BRAIN_VAULT, or the device default. Logs go to stderr only. */
const i = process.argv.indexOf('--vault');
const vault = i > 0 ? process.argv[i + 1] : undefined;
const a = process.argv.indexOf('--agent');
const brain = Brain.open(vault);
const server = createMcpServer(brain, { agent: a > 0 ? process.argv[a + 1] : undefined });
await server.connect(new StdioServerTransport());
process.stderr.write(`brainos MCP server ready (vault ${brain.vault.root})\n`);
const shutdown = () => { brain.close(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.stdin.on('close', shutdown);
