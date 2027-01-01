// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP.
//
// Shared core against the classic stdio server, with the real upstream servers and PBT-G on (disposable policy, isolated
// headless Chrome): startup, memory per process, memory per extra client session, idle CPU, call latency (classic stdio,
// core over HTTP, core through the stdio bridge) and the router's own cost per call.   node bench/core.mjs [calls]
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from '../dist/sessions.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), entry = path.join(ROOT, 'dist/index.js');
const N = Number(process.argv[2] || 50);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-core-bench-'));
const port = await new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify({ auditLog: path.join(dir, 'audit.jsonl') }));
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined)), PBT_LOG_DIR: dir, PBT_GUARD_POLICY: path.join(dir, 'policy.json'),
  PBT_CORE_PORT: String(port), PBT_CORE_TOKEN_FILE: path.join(dir, 'core-token'), PBT_MAX_SESSIONS: '64',
  PBT_CHROME_ARGS: '["--headless","--isolated","--no-usage-statistics"]', PBT_DESKTOP_COMMANDER_ARGS: '["--no-onboarding"]' };
const med = xs => [...xs].sort((a, b) => a - b)[xs.length >> 1], p95 = xs => [...xs].sort((a, b) => a - b)[Math.floor(xs.length * 0.95)];
const r1 = x => Math.round(x * 10) / 10;

/** { pid: { rss_mb, private_mb, cpu_s } } for node processes; Windows and Linux. */
function proc(pids) {
  if (process.platform === 'win32') {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', `Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue | ForEach-Object { '{0} {1} {2} {3}' -f $_.Id, $_.WorkingSet64, $_.PrivateMemorySize64, $_.TotalProcessorTime.TotalSeconds }`], { encoding: 'utf8' });
    return Object.fromEntries(out.trim().split(/\r?\n/).map(l => l.split(' ')).map(([id, ws, pv, cpu]) => [id, { rss_mb: r1(ws / 2 ** 20), private_mb: r1(pv / 2 ** 20), cpu_s: Number(cpu.replace(',', '.')) }]));
  }
  if (process.platform === 'linux') return Object.fromEntries(pids.map(id => { const s = fs.readFileSync(`/proc/${id}/status`, 'utf8'), st = fs.readFileSync(`/proc/${id}/stat`, 'utf8').split(') ')[1].split(' ');
    return [id, { rss_mb: r1(Number(/VmRSS:\s+(\d+)/.exec(s)[1]) / 1024), private_mb: null, cpu_s: (Number(st[11]) + Number(st[12])) / 100 }]; }));
  return {};
}
const childPids = stderr => Object.fromEntries([...stderr.matchAll(/(browser|terminal) pid (\d+)/g)].map(m => [m[1], Number(m[2])]));
async function latency(client) {
  const out = {};
  for (const tool of ['terminal_get_config', 'browser_list_pages']) {
    await client.callTool({ name: tool, arguments: {} }); // warm-up (the first browser call launches Chrome)
    const xs = []; for (let i = 0; i < N; i++) { const t = performance.now(); await client.callTool({ name: tool, arguments: {} }); xs.push(performance.now() - t); }
    out[tool] = { p50_ms: r1(med(xs)), p95_ms: r1(p95(xs)) };
  }
  return out;
}

const report = {};
// Classic stdio: one server per client
{
  const t0 = performance.now(), tr = new StdioClientTransport({ command: process.execPath, args: [entry], env, stderr: 'pipe' });
  let err = ''; tr.stderr.on('data', d => { err += d; });
  const c = new Client({ name: 'bench-classic', version: '1' }); await c.connect(tr); await c.listTools();
  report.classic = { startup_ms: Math.round(performance.now() - t0), latency: await latency(c) };
  const k = childPids(err); report.classic.processes = proc([tr.pid, k.browser, k.terminal]);
  await c.close();
}
// Shared core
const core = spawn(process.execPath, [entry, 'core'], { env, stdio: ['ignore', 'ignore', 'pipe'] });
let err = ''; core.stderr.on('data', d => { err += d; });
try {
  const t0 = performance.now();
  while (!/core ready/.test(err)) { if (performance.now() - t0 > 90000) throw new Error(`core did not start: ${err}`); await new Promise(r => setTimeout(r, 25)); }
  const token = fs.readFileSync(env.PBT_CORE_TOKEN_FILE, 'utf8').trim(), url = new URL(`http://127.0.0.1:${port}/mcp`);
  const http = async name => { const c = new Client({ name, version: '1' }); await c.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${token}` } } })); return c; };
  const a = await http('bench-http'); await a.listTools();
  report.core = { startup_ms: Math.round(performance.now() - t0) };
  const k = childPids(err), pids = { core: core.pid, browser: k.browser, terminal: k.terminal };
  const idle0 = proc(Object.values(pids)); await new Promise(r => setTimeout(r, 10000)); const idle1 = proc(Object.values(pids));
  report.core.idle = Object.fromEntries(Object.entries(pids).map(([n, id]) => [n, { ...idle1[id], cpu_percent_10s: r1((idle1[id].cpu_s - idle0[id].cpu_s) / 10 * 100) }]));
  report.core.latency_http = await latency(a);
  const bridged = new Client({ name: 'bench-bridge', version: '1' }), btr = new StdioClientTransport({ command: process.execPath, args: [entry, 'bridge'], env });
  await bridged.connect(btr); report.core.latency_bridge = await latency(bridged);
  report.core.bridge_process = proc([btr.pid])[btr.pid];
  // memory per extra session: 30 more HTTP clients that each list the tools once
  const before = proc([core.pid])[core.pid], extra = [];
  for (let i = 0; i < 30; i++) { const c = await http(`bench-extra-${i}`); await c.listTools(); extra.push(c); }
  global.gc?.(); await new Promise(r => setTimeout(r, 1000));
  const after = proc([core.pid])[core.pid];
  report.core.per_session = { sessions_added: 30, core_rss_mb_before: before.rss_mb, core_rss_mb_after: after.rss_mb, rss_kb_per_session: Math.round((after.rss_mb - before.rss_mb) * 1024 / 30) };
  for (const c of [...extra, a, bridged]) await c.close();
} finally { core.kill(); }
// Router cost per call (in-process, upstream replaced by a resolved promise)
{
  const r = new Router({ maxProcesses: 4, maxSessionProcesses: 4, minFreeMb: 0 }, { running: async () => new Set(), terminate: async () => {}, stopSearch: async () => {}, stopTrace: async () => {} }); r.open('a'); r.open('b');
  const ok = { content: [{ type: 'text', text: 'ok' }] }, M = 100000;
  for (let i = 0; i < 1000; i++) await r.call('a', 'browser_take_snapshot', { pageId: 1 }, async () => ok);
  const t = performance.now(); for (let i = 0; i < M; i++) await r.call('a', 'browser_take_snapshot', { pageId: 1 }, async () => ok);
  report.router_us_per_call = r1((performance.now() - t) * 1000 / M);
}
await new Promise(r => setTimeout(r, 1000));
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
console.log(JSON.stringify(report, null, 2));
