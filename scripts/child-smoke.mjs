// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP.
//
// Starts one upstream server exactly as the core does (pinned local browser dependency, or the opted-in terminal package from
// PBT_DESKTOP_COMMANDER; no npx fallback) and lists its tools, with timeouts. Use it to tell which child is failing when the
// unified server does not start. Without PBT_DESKTOP_COMMANDER the terminal is skipped: no legacy provider is configured.
//   node scripts/child-smoke.mjs browser|terminal      (needs `npm run build`)
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { legacyTerminalCommand, upstreamCommand } from '../dist/upstream.js';

const kind = process.argv[2];
if (kind !== 'browser' && kind !== 'terminal') { console.error('usage: node scripts/child-smoke.mjs browser|terminal'); process.exit(2); }
if (kind === 'terminal' && !process.env.PBT_DESKTOP_COMMANDER) { console.log(JSON.stringify({ kind, skipped: 'no legacy terminal provider configured' })); process.exit(0); }
const spec = kind === 'browser' ? upstreamCommand(kind) : legacyTerminalCommand(process.env.PBT_DESKTOP_COMMANDER);
spec.args.push(...(kind === 'browser' ? ['--headless', '--isolated', '--no-usage-statistics'] : ['--no-onboarding']));
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)), CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: '1', DESKTOP_COMMANDER_DISABLE_TELEMETRY: '1' };
const client = new Client({ name: `pbt-${kind}-smoke`, version: '1.0.0' }, { capabilities: {} });
const timeout = (label, ms = 60000) => new Promise((_, reject) => setTimeout(() => reject(new Error(label + '_TIMEOUT')), ms));
const t0 = performance.now();
try {
  await Promise.race([client.connect(new StdioClientTransport({ command: spec.command, args: spec.args, env })), timeout('CONNECT')]);
  const listed = await Promise.race([client.listTools(), timeout('LIST_TOOLS', 15000)]);
  console.log(JSON.stringify({ kind, pass: true, source: spec.source, tools: listed.tools.length, ms: Math.round(performance.now() - t0) }));
} catch (e) {
  console.log(JSON.stringify({ kind, pass: false, source: spec.source, error: e instanceof Error ? e.message : String(e) }));
  process.exitCode = 1;
} finally {
  try { await client.close(); } catch {}
}
process.exit();
