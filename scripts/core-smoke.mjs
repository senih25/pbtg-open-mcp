// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP.
//
// Shared core with the real upstream servers: a disposable core (free loopback port, temp token, policy and audit, isolated
// headless Chrome) serves three clients at once (two over HTTP, one through the stdio bridge). Checks one core and one pair
// of children, per-session pages and processes, parallel calls, and the same PBT-G decision for every client.
//   node scripts/core-smoke.mjs            (needs `npm run build`)
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.env.PBT_DESKTOP_COMMANDER) { console.error('core-smoke needs the legacy provider: set PBT_DESKTOP_COMMANDER (README, "Legacy terminal provider")'); process.exit(1); }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), entry = path.join(root, 'dist/index.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-core-smoke-'));
const port = await new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify({ auditLog: path.join(dir, 'audit.jsonl'), workspaceRoots: [path.join(dir, 'ws')] }));
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)), PBT_CORE_PORT: String(port), PBT_CORE_TOKEN_FILE: path.join(dir, 'core-token'),
  PBT_LOG_DIR: dir, PBT_GUARD_POLICY: path.join(dir, 'policy.json'), PBT_CHROME_ARGS: '["--headless","--isolated"]', PBT_DESKTOP_COMMANDER_ARGS: '["--no-onboarding"]' };
const core = spawn(process.execPath, [entry, 'core'], { env, stdio: ['ignore', 'ignore', 'pipe'] });
let err = ''; core.stderr.on('data', d => { err += d; });
const txt = r => r.content.map(c => c.text ?? '').join('\n');
const checks = {}, check = (name, ok) => { checks[name] = Boolean(ok); };
try {
  for (let i = 0; i < 240 && !/core ready/.test(err); i++) await new Promise(r => setTimeout(r, 250));
  if (!/core ready/.test(err)) throw new Error(`core did not start: ${err.slice(-500)}`);
  const token = fs.readFileSync(env.PBT_CORE_TOKEN_FILE, 'utf8').trim(), url = `http://127.0.0.1:${port}`;
  const http = async name => { const c = new Client({ name, version: '1.0' }, { capabilities: {} }); await c.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } })); return c; };
  const bridged = new Client({ name: 'bridge-client', version: '1.0' }, { capabilities: {} });
  const [a, b] = await Promise.all([http('http-client-a'), http('http-client-b'), bridged.connect(new StdioClientTransport({ command: process.execPath, args: [entry, 'bridge'], env }))]);
  const clients = [a, b, bridged], call = (c, name, args = {}) => c.callTool({ name, arguments: args });
  const inventories = await Promise.all(clients.map(c => c.listTools()));
  const expectedInventory = inventories[0]?.tools.length ?? 0;
  check('all clients see the same complete tool inventory', expectedInventory >= 47 && inventories.every(i => i.tools.length === expectedInventory));
  const sharedTools = ['extension_tabs_list', 'extension_tabs_create', 'extension_tabs_activate', 'extension_tabs_navigate', 'extension_tabs_close'];
  check('shared extension tab tools are exposed', sharedTools.every(name => inventories.every(i => i.tools.some(t => t.name === name))));
  // pages: each client opens its own; a foreign page is refused, its own works
  const pages = [];
  for (const c of clients) pages.push(Number(/^(\d+): .* \[selected\]/m.exec(txt(await call(c, 'browser_new_page', { url: 'about:blank' })))?.[1]));
  check('three distinct pages', new Set(pages).size === 3 && pages.every(Number.isInteger));
  check('own page snapshot works', !(await call(a, 'browser_take_snapshot', { pageId: pages[0] })).isError);
  check('foreign page refused', /PBT session isolation/.test(txt(await call(b, 'browser_take_snapshot', { pageId: pages[0] }))));
  check('foreign page close refused', /PBT session isolation/.test(txt(await call(bridged, 'browser_close_page', { pageId: pages[1] }))));
  // processes: owned per session
  const started = txt(await call(a, 'terminal_start_process', { command: process.platform === 'win32' ? 'ping -n 30 127.0.0.1' : 'sleep 30', timeout_ms: 1000 }));
  const pid = Number(/Process started with PID (\d+)/.exec(started)?.[1]);
  check('process started', Number.isInteger(pid));
  check('foreign terminate refused', /PBT session isolation/.test(txt(await call(b, 'terminal_force_terminate', { pid }))));
  check('foreign output read refused', /PBT session isolation/.test(txt(await call(bridged, 'terminal_read_process_output', { pid }))));
  check('owner terminates', !(await call(a, 'terminal_force_terminate', { pid })).isError);
  // parallel read-only calls across sessions
  const par = await Promise.all(Array.from({ length: 12 }, (_, i) => call(clients[i % 3], i % 2 ? 'terminal_get_config' : 'browser_list_pages')));
  check('12 parallel calls ok', par.every(r => !r.isError));
  // one policy for every client
  const blocked = await Promise.all(clients.map(c => call(c, 'terminal_start_process', { command: 'shutdown /s /t 0', timeout_ms: 100 })));
  check('PBT-G blocks for every client', blocked.every(r => /^PBT-G blocked/.test(txt(r))));
  const status = await (await fetch(`${url}/status`, { headers: { authorization: `Bearer ${token}` } })).json();
  check('one core, three sessions', status.sessions.length === 3 && (err.match(/(browser|terminal) pid \d+/g) ?? []).length === 2);
  for (const c of clients) await c.close();
  console.log(JSON.stringify({ pass: Object.values(checks).every(Boolean), checks, core_rss_mb: status.rss_mb, sessions: status.sessions.map(s => s.client.name) }, null, 2));
  process.exitCode = Object.values(checks).every(Boolean) ? 0 : 1;
} catch (e) {
  console.log(JSON.stringify({ pass: false, checks, error: e instanceof Error ? e.message : String(e) }));
  process.exitCode = 1;
} finally {
  core.kill();
  await new Promise(r => setTimeout(r, 1000));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
