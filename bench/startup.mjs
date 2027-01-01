// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP.
//
// Time from process start to the first tools/list of the unified server (PBT-G on), with the upstream servers started
// from the pinned local dependencies versus through npx (warm cache).   node bench/startup.mjs [rounds]
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROUNDS = Number(process.argv[2] || 3);
const deps = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).dependencies;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-startup-'));
fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify({ auditLog: path.join(dir, 'audit.jsonl') }));
const base = { PBT_GUARD_POLICY: path.join(dir, 'policy.json'), PBT_CHROME_ARGS: '["--headless","--isolated"]', PBT_DESKTOP_COMMANDER_ARGS: '["--no-onboarding"]' };
const modes = {
  local: {},
  npx: { PBT_BROWSER_COMMAND: 'npx', PBT_BROWSER_ARGS: JSON.stringify(['-y', `chrome-devtools-mcp@${deps['chrome-devtools-mcp']}`]) },
};
const times = { local: [], npx: [] };
for (let r = 0; r < ROUNDS; r++) for (const [mode, extra] of Object.entries(modes)) {
  const t = performance.now();
  const c = new Client({ name: 'pbt-startup', version: '1' });
  await c.connect(new StdioClientTransport({ command: 'node', args: [path.join(ROOT, 'dist/index.js')], stderr: 'ignore', env: { ...process.env, ...base, ...extra } }));
  const n = (await c.listTools()).tools.length;
  times[mode].push(performance.now() - t);
  if (n !== 50) throw new Error(`${mode}: ${n} tools`);
  await c.close();
}
const med = xs => [...xs].sort((a, b) => a - b)[xs.length >> 1];
for (const [mode, xs] of Object.entries(times)) console.log(`${mode.padEnd(5)} median ${Math.round(med(xs))} ms  (${xs.map(Math.round).join(', ')} ms)`);
// Regression budget (not a hardware-independent release blocker): local startup median <= 1.5 s.
console.log(med(times.local) <= 1500 ? 'local startup within budget (<= 1.5 s)' : 'local startup OVER budget (> 1.5 s): investigate for a regression');
