import { existsSync as __hasGuardExists } from 'node:fs'; const HAS_GUARD = __hasGuardExists(new URL('../guard/index.mjs', import.meta.url));
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP.
// Shared core: one PBT process serving several MCP clients over loopback HTTP (and stdio through the bridge), with
// per-session isolation of pages, traces, processes, searches and cancellation, one PBT-G for everyone, bounded resources.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_INFLIGHT, Router, defaultLimits, listedPids, newPageId, startedPid, startedSearch } from '../dist/sessions.js';
import { readGuardPolicySummary } from '../dist/guard-policy-summary.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(root, 'dist/index.js'), fixture = path.join(root, 'test/fixtures/fake-upstream.mjs');
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
const killIfAlive = pid => { try { if (alive(pid)) process.kill(pid); } catch (e) { if (e?.code !== 'ESRCH') throw e; } };
const until = async (cond, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms; await new Promise(r => setTimeout(r, 50))) if (await cond()) return true; return cond(); };
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const txt = r => r.content.map(c => c.text).join('\n');
const res = t => ({ content: [{ type: 'text', text: t }] });

async function startCore(t, extra = {}, { expectReady = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-core-test-')), port = await freePort();
  const env = { ...process.env, PBT_LOG_DIR: dir, PBT_CORE_PORT: String(port), PBT_CORE_TOKEN_FILE: path.join(dir, 'core-token'), PBT_GUARD_MODULE: 'none', PBT_MIN_FREE_MB: '0',
    PBT_BROWSER_COMMAND: 'node', PBT_BROWSER_ARGS: JSON.stringify([fixture]), PBT_TERMINAL_COMMAND: 'node', PBT_TERMINAL_ARGS: JSON.stringify([fixture]), ...extra };
  const p = spawn(process.execPath, [entry, 'core'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = ''; p.stderr.on('data', d => { err += d; });
  // POSIX: SIGTERM starts a graceful shutdown that still writes its log records into dir, so dir goes only after the exit
  t.after(async () => { if (p.exitCode === null && p.signalCode === null) { p.kill(); if (!(await until(() => p.exitCode !== null || p.signalCode !== null, 15000))) p.kill('SIGKILL'); } fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });
  if (expectReady) assert.ok(await until(() => /core ready/.test(err), 60000), `core did not start: ${err}`);
  return { p, env, dir, port, url: `http://127.0.0.1:${port}`, token: expectReady ? fs.readFileSync(env.PBT_CORE_TOKEN_FILE, 'utf8').trim() : '', stderr: () => err };
}
async function connect(t, core, name = 'test-client', capabilities = {}) {
  const client = new Client({ name, version: '1.0' }, { capabilities });
  const transport = new StreamableHTTPClientTransport(new URL(`${core.url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${core.token}` } } });
  await client.connect(transport); t.after(() => client.close().catch(() => {}));
  return { client, transport, call: (name, args = {}, opts) => client.callTool({ name, arguments: args }, undefined, opts) };
}
const cli = (core, cmd) => spawnSync(process.execPath, [entry, cmd], { env: core.env, encoding: 'utf8', timeout: 30000 });
/** A raw HTTP request (any Host header, any body size) against the core. Resolves to the status code. */
const raw = (core, { method = 'POST', path: p = '/mcp', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: core.port, path: p, method, headers: { host: `127.0.0.1:${core.port}`, ...headers } }, r => { r.resume(); resolve(r.statusCode); });
  req.on('error', e => (e.code === 'ECONNRESET' || e.code === 'EPIPE' ? resolve('reset') : reject(e)));
  req.end(body);
});
const stub = (running = new Set()) => ({ running: async () => running, terminated: [], stopped: [], traces: [],
  async terminate(pid) { this.terminated.push(pid); }, async stopSearch(id) { this.stopped.push(id); }, async stopTrace(pageId) { this.traces.push(pageId); } });
const RECORDING = 'The performance trace is being recorded. Use performance_stop_trace to stop it.';
const traceState = async c => JSON.parse(txt(await c.call('browser_trace_state')));
const coreLog = core => fs.readdirSync(core.dir).filter(f => f.endsWith('.jsonl')).map(f => fs.readFileSync(path.join(core.dir, f), 'utf8')).join('');
const limits = (maxProcesses = 4, maxSessionProcesses = 4) => ({ maxProcesses, maxSessionProcesses, minFreeMb: 0 });

test('router: upstream output formats and machine-derived limits', () => {
  assert.equal(newPageId(res('## Pages\n1: Example (https://example.com)\n7: about:blank [selected] isolatedContext=x')), 7);
  assert.equal(startedPid(res('Process started with PID 4242 (shell: powershell.exe)\nInitial output:\n')), 4242);
  assert.equal(startedPid(res('Node.js session started with PID -1000 (MCP server execution)')), -1000);
  assert.equal(startedSearch(res('Started file search session: search_3_abc\nPattern: "x"')), 'search_3_abc');
  assert.deepEqual([...listedPids(res('PID: 12, Blocked: false, Runtime: 3s\nPID: -1000 (node:local), Timeout: 5ms'))], [12, -1000]);
  assert.deepEqual(defaultLimits({}, 20), { maxProcesses: 5, maxSessionProcesses: 3, minFreeMb: 512 });
  assert.deepEqual(defaultLimits({}, 2), { maxProcesses: 2, maxSessionProcesses: 1, minFreeMb: 512 });
  assert.throws(() => defaultLimits({ PBT_MAX_PROCESSES: '-1' }, 8), /non-negative integer/);
});

test('router: low free memory is a busy condition, not a started process', async () => {
  const r = new Router({ maxProcesses: 4, maxSessionProcesses: 4, minFreeMb: 512 }, stub(), () => 100); r.open('a');
  let ran = false; const out = await r.call('a', 'terminal_start_process', {}, async () => { ran = true; return res(''); });
  assert.equal(ran, false); assert.equal(out.isError, true); assert.equal(out.structuredContent.pbt, 'busy'); assert.match(txt(out), /only 100 MB of memory is free/);
});

test('router: concurrent starts reserve their slot and cannot overshoot the limit', async () => {
  const up = stub(), r = new Router(limits(4, 1), up); r.open('a');
  let n = 100; const start = () => r.call('a', 'terminal_start_process', {}, async () => { await new Promise(x => setTimeout(x, 50)); const pid = n++; up.running().then(s => s.add(pid)); return res(`Process started with PID ${pid} (shell: x)`); });
  const out = await Promise.all([start(), start(), start()]);
  assert.deepEqual(out.map(o => Boolean(o.isError)).sort(), [false, true, true]);
});

test('router: a session has at most MAX_INFLIGHT calls in progress; others are unaffected', async () => {
  const r = new Router(limits(), stub()); r.open('a'); r.open('b');
  let release; const gate = new Promise(x => { release = x; });
  const pending = Array.from({ length: MAX_INFLIGHT }, () => r.call('a', 'terminal_echo', {}, () => gate.then(() => res('ok'))));
  const busy = await r.call('a', 'terminal_echo', {}, async () => res('ok'));
  assert.equal(busy.structuredContent.pbt, 'busy');
  assert.equal(txt(await r.call('b', 'terminal_echo', {}, async () => res('b-ok'))), 'b-ok');
  release(); await Promise.all(pending);
  assert.equal(txt(await r.call('a', 'terminal_echo', {}, async () => res('again'))), 'again');
});

test('router: what a call creates after its session ended is stopped, not left ownerless', async () => {
  const up = stub(), r = new Router(limits(), up); r.open('a');
  const late = (name, out) => r.call('a', name, {}, async () => { r.close('a'); return res(out); });
  await late('terminal_start_process', 'Process started with PID 777 (shell: x)');
  r.open('a'); await late('terminal_start_search', 'Started file search session: search_9_x');
  r.open('a'); await r.call('a', 'browser_performance_start_trace', { pageId: 7, autoStop: false }, async () => { r.close('a'); return res(RECORDING); });
  assert.deepEqual([up.terminated, up.stopped, up.traces], [[777], ['search_9_x'], [7]]);
  r.open('a'); assert.equal(txt(await r.call('a', 'terminal_echo', {}, async () => res('x'))), 'x', 'a reopened session works');
  assert.equal((await r.call('zz', 'terminal_echo', {}, async () => res('x'))).structuredContent.pbt, 'session_closed');
});

test('router: a manual trace is returned for cleanup when its session closes; an autoStop trace is never owned', async () => {
  const r = new Router(limits(), stub()); r.open('a'); r.open('b');
  await r.call('a', 'browser_performance_start_trace', { pageId: 3, autoStop: true }, async () => res('trace done'));
  assert.equal(r.owned('a').trace, false);
  assert.equal(r.close('a').tracePageId, undefined);
  r.open('a'); await r.call('a', 'browser_performance_start_trace', { pageId: 3, autoStop: false }, async () => res(RECORDING));
  assert.equal(r.owned('a').trace, true);
  for (const name of ['browser_performance_start_trace', 'browser_performance_stop_trace'])
    assert.equal((await r.call('b', name, { pageId: 1 }, async () => res('upstream reached'))).structuredContent.pbt, 'isolation', name);
  assert.equal(r.close('a').tracePageId, 3); assert.equal(r.close('a').tracePageId, undefined, 'idempotent');
  assert.equal(txt(await r.call('b', 'browser_performance_start_trace', { pageId: 1, autoStop: false }, async () => res(RECORDING))), RECORDING, 'free once its owner is gone');
});

test('router: a finished process leaves its owner, so a reused PID is not treated as owned', async () => {
  const running = new Set([4242]), r = new Router(limits(), stub(running)); r.open('a'); r.open('b');
  await r.call('a', 'terminal_start_process', {}, async () => res('Process started with PID 4242 (shell: x)'));
  assert.match(txt(await r.call('b', 'terminal_kill_process', { pid: 4242 }, async () => res('killed'))), /belongs to another client session/);
  running.delete(4242); // finished; the OS may hand 4242 to an unrelated process
  await r.call('b', 'terminal_start_process', {}, async () => res('Process started with PID 5000 (shell: x)')); // ownership is reconciled here
  assert.equal(txt(await r.call('b', 'terminal_kill_process', { pid: 4242 }, async () => res('killed'))), 'killed');
});

test('core: HTTP surface — bearer token, no browser origins, loopback Host only, 404 elsewhere, bounded body', { timeout: 90000 }, async t => {
  const core = await startCore(t), auth = { authorization: `Bearer ${core.token}` }, json = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  assert.equal(await raw(core, { headers: json }), 401, 'missing token');
  assert.equal(await raw(core, { method: 'GET', path: '/status', headers: { authorization: 'Bearer wrong' } }), 401, 'wrong token');
  assert.equal(await raw(core, { method: 'GET', path: '/status', headers: { authorization: `Bearer ${core.token}x` } }), 401, 'token plus a suffix');
  for (const origin of ['https://evil.example', 'null', 'not a url', ''])
    assert.equal(await raw(core, { method: 'GET', path: '/status', headers: { ...auth, origin } }), 403, `Origin: ${JSON.stringify(origin)}`);
  assert.equal(await raw(core, { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' } }), 403, 'CORS preflight');
  assert.equal(await raw(core, { method: 'GET', path: '/status', headers: { ...auth, host: `evil.example:${core.port}` } }), 403, 'DNS-rebinding Host');
  assert.equal(await raw(core, { method: 'GET', path: '/status', headers: { ...auth, host: `localhost:${core.port}` } }), 200, 'localhost Host is loopback');
  for (const p of ['/', '/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server', '/register', '/authorize', '/mcp/x'])
    assert.equal(await raw(core, { method: 'GET', path: p }), 404, p);
  assert.ok((await raw(core, { method: 'OPTIONS', headers: auth })) >= 400, 'no CORS answer for OPTIONS');
  assert.equal(await raw(core, { method: 'GET', headers: { ...auth, accept: 'text/event-stream' } }), 400, 'GET without a session');
  const a = await connect(t, core, 'a');
  const ping = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
  assert.equal(await raw(core, { headers: { ...json, ...auth, 'mcp-session-id': '00000000-0000-4000-8000-000000000000', 'mcp-protocol-version': '2025-06-18' }, body: ping }), 404, 'unknown session id');
  assert.equal(await raw(core, { headers: { ...json, 'mcp-session-id': a.transport.sessionId }, body: ping }), 401, 'a real session id without the token');
  assert.ok([413, 'reset'].includes(await raw(core, { headers: { ...json, ...auth }, body: Buffer.alloc(17 * 2 ** 20, 32) })), 'body over 16 MiB');
  assert.equal((await a.call('terminal_get_config')).structuredContent?.config?.product, 'personal-browser-terminal-mcp', 'rejections left the session intact');
  const st = cli(core, 'status');
  assert.ok(!st.stdout.includes(core.token) && !st.stdout.includes(a.transport.sessionId), 'status shows neither the token nor full session ids');
  assert.match(fs.readFileSync(fs.readdirSync(core.dir).filter(f => f.endsWith('.jsonl')).map(f => path.join(core.dir, f))[0], 'utf8'), /"event":"auth_rejected"/);
  for (const f of fs.readdirSync(core.dir).filter(f => f.endsWith('.jsonl'))) assert.ok(!fs.readFileSync(path.join(core.dir, f), 'utf8').includes(core.token), 'no token in diagnostics');
});

test('core: reports form and URL elicitation per session without conflating modes', async t => {
  const core = await startCore(t);
  const form = await connect(t, core, 'form-client', { elicitation: { form: {} } });
  const url = await connect(t, core, 'url-client', { elicitation: { url: {} } });
  const both = await connect(t, core, 'dual-client', { elicitation: { form: {}, url: {} } });
  const legacy = await connect(t, core, 'legacy-empty-client', { elicitation: {} });
  const none = await connect(t, core, 'no-elicitation-client');

  const readModes = async client => {
    const result = await client.call('terminal_get_config');
    return result.structuredContent?.config?.approvalClient?.elicitation;
  };
  assert.deepEqual(await readModes(form), { declared: true, form: true, url: false });
  assert.deepEqual(await readModes(url), { declared: true, form: false, url: true });
  assert.deepEqual(await readModes(both), { declared: true, form: true, url: true });
  assert.deepEqual(await readModes(legacy), { declared: true, form: true, url: false });
  assert.deepEqual(await readModes(none), { declared: false, form: false, url: false });

  const log = coreLog(core);
  assert.match(log, /"event":"session_open"/);
  assert.match(log, /"event":"client_capabilities"/);
  assert.match(log, /"elicitation":\{"declared":true,"form":false,"url":true\}/);
});

test('core: Profile 18 tab tools are exposed only by shared Core and use the authenticated extension bridge', { timeout: 90000 }, async t => {
  const bridgePort = await freePort();
  let tabCreates = 0;
  const bridge = http.createServer(async (req, res) => {
    assert.equal(req.headers.host, `127.0.0.1:${bridgePort}`);
    assert.match(req.headers.authorization ?? '', /^Bearer .{32,}$/);
    if (req.url === '/list') {
      assert.equal(req.method, 'GET');
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, tabs: [{ id: 41, title: 'Profile 18 test', url: 'https://example.test/', active: true }] }));
      return;
    }
    assert.equal(req.url, '/browser');
    assert.equal(req.method, 'POST');
    let raw = ''; req.setEncoding('utf8'); for await (const chunk of req) raw += chunk;
    const call = JSON.parse(raw);
    if (call.tool === 'browser_list_pages') {
      assert.deepEqual(call.arguments, {});
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ pages: [{ pageId: 41, title: 'Profile 18 test', url: 'https://example.test/' }] }));
    } else if (call.tool === 'browser_new_page') {
      tabCreates++;
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ pageId: 88, title: 'Extension-owned page', url: call.arguments.url }));
    } else if (['browser_click_at','browser_pointer','browser_drag_at'].includes(call.tool)) {
      assert.equal(call.arguments.pageId, 88);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ pageId: 88, dispatched: true, tool: call.tool }));
    } else { res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'unexpected browser tool' })); }
  });
  await new Promise((resolve, reject) => { bridge.once('error', reject); bridge.listen(bridgePort, '127.0.0.1', resolve); });
  t.after(() => new Promise(resolve => bridge.close(resolve)));
  const core = await startCore(t, { PBT_EXTENSION_BRIDGE_PORT: String(bridgePort), PBT_BROWSER_MODE: 'normal-profile-extension', PBT_CHROME_ARGS: '["--browser-url=http://127.0.0.1:9222"]' });
  const client = await connect(t, core, 'profile-18-client');
  const tools = (await client.client.listTools()).tools;
  for (const name of ['extension_tabs_list', 'extension_tabs_create', 'extension_tabs_activate', 'extension_tabs_navigate', 'extension_tabs_close'])
    assert.ok(tools.some(tool => tool.name === name), name);
  assert.equal((await fetch(core.url + '/status', { headers: { authorization: 'Bearer ' + core.token } }).then(r => r.json())).browserMode, 'normal-profile-extension');
  const result = await client.call('extension_tabs_list');
  assert.equal(result.structuredContent.tabs[0].id, 41);
  assert.equal(result.structuredContent.tabs[0].title, 'Profile 18 test');
  const pages = await client.call('browser_list_pages');
  assert.equal(pages.structuredContent.pages[0].pageId, 41);
  for (const isolatedContext of ['qa-profile', true, false, null, '']) {
    const denied = await client.call('browser_new_page', { url: 'https://example.test/isolated', isolatedContext });
    assert.equal(denied.isError, true);
    assert.equal(denied.structuredContent.pbt, 'unsupported_context');
  }
  assert.equal(tabCreates, 0, 'unsupported isolation must not reach even an older extension');
  const created = await client.call('browser_new_page', { url: 'https://example.test/owned' });
  assert.equal(created.structuredContent.pageId, 88);
  assert.equal(tabCreates, 1);
  const click = await client.call('browser_click_at', { pageId: 88, x: 12, y: 20 });
  assert.equal(click.structuredContent.dispatched, true);
  assert.equal(click.structuredContent.tool, 'browser_click_at');
  const pointer = await client.call('browser_pointer', { pageId: 88, x: 12, y: 20, action: 'move' });
  assert.equal(pointer.structuredContent.tool, 'browser_pointer');
  const drag = await client.call('browser_drag_at', { pageId: 88, fromX: 10, fromY: 10, toX: 20, toY: 20 });
  assert.equal(drag.structuredContent.tool, 'browser_drag_at');
});

test('core: clients get separate sessions, the same tools, and share one lazily activated terminal child', { timeout: 90000 }, async t => {
  const core = await startCore(t);
  const a = await connect(t, core, 'claude-code'), b = await connect(t, core, 'codex');
  assert.ok(a.transport.sessionId && b.transport.sessionId && a.transport.sessionId !== b.transport.sessionId);
  const [ta, tb] = await Promise.all([a.client.listTools(), b.client.listTools()]);
  assert.ok(ta.tools.some(x => x.name === 'browser_new_page')); assert.deepEqual(ta.tools.map(x => x.name), tb.tools.map(x => x.name));
  assert.equal(core.stderr().match(/browser pid \d+/g)?.length, 1, 'browser child starts eagerly once');
  assert.equal(core.stderr().match(/terminal pid \d+/g)?.length ?? 0, 0, 'tools/list does not start the terminal child');
  assert.match(txt(await a.call('terminal_list_directory', { path: '.', ms: 0 })), /slept 0/);
  assert.equal(core.stderr().match(/terminal pid \d+/g)?.length, 1, 'first legacy-backed call starts exactly one shared terminal child');
  const st = cli(core, 'status'); assert.equal(st.status, 0, st.stderr);
  const s = JSON.parse(st.stdout);
  assert.equal(s.mode, 'core'); assert.equal(s.ready, true); assert.equal(s.url, `${core.url}/mcp`);
  assert.deepEqual(s.sessions.map(x => x.client.name).sort(), ['claude-code', 'codex']);
});

test('core: without a legacy provider a process start is answered as not configured; nothing is owned or started', { timeout: 90000 }, async t => {
  const core = await startCore(t, { PBT_TERMINAL_COMMAND: '', PBT_TERMINAL_ARGS: '', PBT_DESKTOP_COMMANDER: '' });
  const a = await connect(t, core, 'a');
  const r = await a.call('terminal_start_process', { command: 'x', timeout_ms: 100 }); // the router's limit check asks the provider's sessions first
  assert.equal(r.isError, true);
  assert.deepEqual(r.structuredContent, { pbt: 'provider_unconfigured', tool: 'terminal_start_process' });
  assert.deepEqual(JSON.parse(cli(core, 'status').stdout).sessions.find(s => s.client.name === 'a').processes, []);
  assert.doesNotMatch(core.stderr(), /terminal pid/);
});

test('core: the token never reaches the upstream servers; a token file others can read is refused', { timeout: 90000 }, async t => {
  const core = await startCore(t, { PBT_CORE_TOKEN: 'x'.repeat(43) });
  const a = await connect(t, core);
  assert.equal(JSON.parse(txt(await a.call('terminal_get_file_info'))).token, false); assert.equal(JSON.parse(txt(await a.call('browser_env_token'))).token, false);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-loose-')), file = path.join(dir, 'core-token'); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(file, 'y'.repeat(43), { mode: 0o644 }); // inherits the temp directory's ACL on Windows
  if (process.platform !== 'win32') fs.chmodSync(file, 0o644);
  const loose = spawnSync(process.execPath, [entry, 'core'], { env: { ...core.env, PBT_CORE_PORT: String(await freePort()), PBT_CORE_TOKEN_FILE: file }, encoding: 'utf8', timeout: 60000 });
  assert.equal(loose.status, 1); assert.match(loose.stderr, /is not owner-only/); assert.doesNotMatch(loose.stderr, /(browser|terminal) pid/);
});

test('core: each child gets an allowlisted environment; secrets and code-loading variables stay behind', { timeout: 90000 }, async t => {
  const canary = `pbt-canary-${process.pid}-${Date.now()}`; // test-only values, never a real key
  const core = await startCore(t, { CONTROL_PLANE_API_KEY: canary, MCP_PROXY_API_KEY: canary, PBT_CANARY_SECRET: canary, NODE_OPTIONS: '--no-deprecation',
    PBT_BROWSER_HINT: 'browser-only', PBT_BROWSER_ENV_ALLOW: 'PBT_BROWSER_HINT', PBT_TEST_OPT_IN: 'yes', MY_API_KEY: canary, PBT_TERMINAL_ENV_ALLOW: 'pbt_test_opt_in, MY_API_KEY' });
  const a = await connect(t, core);
  const terminal = JSON.parse(txt(await a.call('terminal_get_file_info'))), browser = JSON.parse(txt(await a.call('browser_env_token')));
  const has = (names, name) => names.some(n => process.platform === 'win32' ? n.toUpperCase() === name.toUpperCase() : n === name);
  for (const [child, seen] of [['terminal', terminal], ['browser', browser]]) {
    for (const name of ['CONTROL_PLANE_API_KEY', 'MCP_PROXY_API_KEY', 'PBT_CANARY_SECRET', 'PBT_CORE_TOKEN', 'NODE_OPTIONS', 'PBT_TERMINAL_ENV_ALLOW'])
      assert.ok(!has(seen.names, name), `${name} must not reach the ${child} child`);
    assert.ok(has(seen.names, 'PATH') && (process.platform !== 'win32' || has(seen.names, 'SystemRoot')), `${child} keeps its essentials`);
  }
  assert.equal(browser.canary, false);
  assert.ok(has(browser.names, 'PBT_BROWSER_HINT'), 'opted-in browser variable reached browser only');
  assert.ok(!has(terminal.names, 'PBT_BROWSER_HINT'), 'browser-only value cannot reach terminal');
  if (process.platform === 'win32') assert.ok(has(terminal.names, 'PBT_TEST_OPT_IN'), 'an opt-in matches case-insensitively on Windows');
  else assert.ok(!has(terminal.names, 'PBT_TEST_OPT_IN'), 'an opt-in matches case-sensitively on POSIX');
  assert.ok(!has(browser.names, 'PBT_TEST_OPT_IN'), 'an opt-in reaches only the child it names');
  assert.ok(has(terminal.names, 'MY_API_KEY') && terminal.canary, 'an explicitly allowed secret-looking name is passed');
  const events = fs.readdirSync(core.dir).filter(f => f.startsWith('pbt-') && f.endsWith('.jsonl'))
    .flatMap(f => fs.readFileSync(path.join(core.dir, f), 'utf8').trim().split('\n').map(l => JSON.parse(l))).filter(e => e.event === 'child_env');
  const logged = Object.fromEntries(events.map(e => [e.child, e]));
  assert.deepEqual(logged.terminal.opt_in, ['pbt_test_opt_in', 'MY_API_KEY']); assert.deepEqual(logged.terminal.sensitive_opt_in, ['MY_API_KEY']);
  assert.deepEqual(logged.browser.opt_in, ['PBT_BROWSER_HINT']);
  for (const [name, seen] of [['browser', browser], ['terminal', terminal]]) {
    // Windows normalizes process.env key casing on child startup; compare names by OS semantics.
    const canonicalNames = names => names.filter(n => !n.startsWith('='))
      .map(n => process.platform === 'win32' ? n.toUpperCase() : n).sort();
    const loggedNames = canonicalNames(logged[name].names), actualNames = canonicalNames(seen.names);
    assert.equal(new Set(loggedNames).size, loggedNames.length, name + ' logged environment has no duplicate names');
    assert.equal(new Set(actualNames).size, actualNames.length, name + ' child environment has no duplicate names');
    assert.deepEqual(loggedNames, actualNames, name + ' logged environment names equal the actual child environment');
  }
  assert.ok(!JSON.stringify(events).includes(canary), 'the log carries names, never values');
});

test('core: an allow variable naming a code-loading variable stops startup', { timeout: 90000 }, async t => {
  const core = await startCore(t, { PBT_TERMINAL_ENV_ALLOW: 'JAVA_HOME node_options' }, { expectReady: false });
  assert.ok(await until(() => core.p.exitCode !== null, 60000), 'core must exit');
  assert.notEqual(core.p.exitCode, 0); assert.match(core.stderr(), /PBT_TERMINAL_ENV_ALLOW cannot pass node_options/); assert.doesNotMatch(core.stderr(), /(browser|terminal) pid/);
  const exits = coreLog(core).trim().split('\n').filter(Boolean).map(JSON.parse).filter(e => e.event === 'exit');
  assert.ok(exits.some(e => e.reason === 'startup_failed:config'), 'invalid allowlist logs startup_failed:config');
});

test('core: a second core on the same port reports the running one and starts nothing', { timeout: 90000 }, async t => {
  const core = await startCore(t);
  const second = spawnSync(process.execPath, [entry, 'core'], { env: core.env, encoding: 'utf8', timeout: 30000 });
  assert.equal(second.status, 0); assert.match(second.stderr, /core already running: pid \d+/); assert.doesNotMatch(second.stderr, /(browser|terminal) pid/);
  const start = cli(core, 'start'); assert.equal(start.status, 0); assert.match(start.stdout, /already running/);
});

test('core: concurrent calls from two sessions are answered on their own session', { timeout: 90000 }, async t => {
  const core = await startCore(t);
  const a = await connect(t, core, 'a'), b = await connect(t, core, 'b');
  const calls = Array.from({ length: 2 * (MAX_INFLIGHT - 1) }, (_, i) => [i % 2 ? a : b, `${i % 2 ? 'a' : 'b'}-${i}`]); // within each session's in-flight limit
  const out = await Promise.all(calls.map(([c, v]) => c.call(v.startsWith('a') ? 'terminal_get_config' : 'browser_echo', { value: v })));
  out.forEach((r, i) => {
    if (calls[i][1].startsWith('a')) assert.equal(r.structuredContent?.config?.currentClient?.name, 'a');
    else assert.equal(JSON.parse(txt(r)).value, calls[i][1]);
  });
});

test('core: pages and processes belong to the session that opened them', { timeout: 90000 }, async t => {
  const core = await startCore(t);
  const a = await connect(t, core, 'a'), b = await connect(t, core, 'b');
  const pageId = newPageId(await a.call('browser_new_page', { url: 'about:blank#a' }));
  assert.match(txt(await a.call('browser_take_snapshot', { pageId })), new RegExp(`snapshot of page ${pageId}`));
  for (const [tool, args] of [['browser_take_snapshot', { pageId }], ['browser_close_page', { pageId }]]) {
    const r = await b.call(tool, args); assert.equal(r.isError, true, tool); assert.match(txt(r), /PBT session isolation: page \d+ belongs to another client session/);
  }
  assert.match(txt(await b.call('browser_take_snapshot', { pageId: 1 })), /snapshot of page 1/, 'unowned pages (the user\'s own tabs) stay usable');
  const pid = startedPid(await a.call('terminal_start_process', { command: 'python -i', timeout_ms: 100 }));
  t.after(() => killIfAlive(pid));
  for (const [tool, args] of [['terminal_read_process_output', { pid }], ['terminal_interact_with_process', { pid, input: 'x' }], ['terminal_force_terminate', { pid }]]) {
    const r = await b.call(tool, args); assert.equal(r.isError, true, tool); assert.match(txt(r), /process \d+ belongs to another client session/);
  }
  const retiredKill = await b.call('terminal_kill_process', { pid });
  assert.equal(retiredKill.isError, true, 'terminal_kill_process');
  assert.equal(retiredKill.structuredContent?.pbt, 'retired');
  assert.match(txt(retiredKill), /is retired/);
  assert.ok(alive(pid), 'another session could not stop it');
  assert.match(txt(await a.call('terminal_read_process_output', { pid })), /output of/);
  const st = JSON.parse(cli(core, 'status').stdout).sessions.find(s => s.client.name === 'a');
  assert.deepEqual([st.pages, st.processes], [[pageId], [pid]]);
  await a.call('browser_close_page', { pageId });
  assert.match(txt(await b.call('browser_take_snapshot', { pageId })), /snapshot of page/, 'a closed page is no longer owned');
});

test('core: search sessions and the manual performance trace belong to their session', { timeout: 90000 }, async t => {
  const core = await startCore(t);
  const a = await connect(t, core, 'a'), b = await connect(t, core, 'b');
  const search = startedSearch(await a.call('terminal_start_search', { path: '.', pattern: 'x' }));
  for (const tool of ['terminal_get_more_search_results', 'terminal_stop_search'])
    assert.match(txt(await b.call(tool, { sessionId: search })), /PBT session isolation: search \S+ belongs to another client session/, tool);
  assert.match(txt(await a.call('terminal_get_more_search_results', { sessionId: search })), /results/);
  const pageId = newPageId(await a.call('browser_new_page', { url: 'about:blank#trace' }));
  assert.match(txt(await a.call('browser_performance_start_trace', { pageId, autoStop: false })), /being recorded/);
  assert.match(txt(await b.call('browser_performance_stop_trace', { pageId: 1 })), /the running performance trace belongs to another client session/);
  for (const autoStop of [false, true]) { // a foreign start is refused by PBT, not left to the upstream server
    const r = await b.call('browser_performance_start_trace', { pageId: 1, autoStop });
    assert.equal(r.structuredContent?.pbt, 'isolation', `autoStop ${autoStop}`); assert.match(txt(r), /belongs to another client session/);
  }
  assert.deepEqual(await traceState(b), { running: pageId, lastStop: null }, "the owner's trace is intact");
  assert.match(txt(await a.call('browser_performance_stop_trace', { pageId })), /trace stopped/);
  assert.match(txt(await b.call('browser_performance_start_trace', { pageId: 1, autoStop: false })), /being recorded/, 'free again once stopped');
});

test('core: a manual trace is stopped upstream when its session disconnects', { timeout: 90000 }, async t => {
  const core = await startCore(t);
  const a = await connect(t, core, 'a'), b = await connect(t, core, 'b');
  const pageId = newPageId(await a.call('browser_new_page', { url: 'about:blank#a' }));
  assert.match(txt(await a.call('browser_performance_start_trace', { pageId, autoStop: false })), /being recorded/);
  await a.transport.terminateSession();
  assert.ok(await until(async () => (await traceState(b)).running === null), 'upstream trace stopped');
  assert.equal((await traceState(b)).lastStop, pageId, 'stopped on the page it was recording');
  assert.match(txt(await b.call('browser_performance_start_trace', { pageId: 1, autoStop: false })), /being recorded/);
  assert.match(coreLog(core), /"event":"session_cleanup"[^\n]*"trace":"stopped"/);
});

test('core: a manual trace is stopped when its session expires or is evicted', { timeout: 90000 }, async t => {
  const idle = await startCore(t, { PBT_SESSION_IDLE_MS: '1500' });
  const a = await connect(t, idle, 'idle'), b = await connect(t, idle, 'active');
  assert.match(txt(await a.call('browser_performance_start_trace', { pageId: 1, autoStop: false })), /being recorded/);
  assert.ok(await until(async () => (await traceState(b)).running === null, 6000), 'idle expiry stopped the trace');
  assert.match(coreLog(idle), /"event":"session_cleanup"[^\n]*"reason":"idle"[^\n]*"trace":"stopped"/);
  const full = await startCore(t, { PBT_MAX_SESSIONS: '1', PBT_SESSION_EVICT_MS: '0' });
  const c = await connect(t, full, 'evicted');
  assert.match(txt(await c.call('browser_performance_start_trace', { pageId: 1, autoStop: false })), /being recorded/);
  const d = await connect(t, full, 'newcomer'); // evicts c
  assert.deepEqual(await traceState(d), { running: null, lastStop: 1 }, 'eviction stopped the trace');
  assert.match(txt(await d.call('browser_performance_start_trace', { pageId: 1, autoStop: false })), /being recorded/);
});

// Two windows: the start answers while the ending session is still draining (its normal cleanup stops the trace), or only
// after the 2 s drain bound (the router stops what arrives for a session that no longer exists).
for (const [delay, path_, evidence] of [[800, 'drain', /"event":"session_cleanup"[^\n]*"trace":"stopped"/], [2600, 'late answer', /"event":"trace_cleanup"[^\n]*"result":"stopped"/]]) {
  test(`core: a manual trace whose start outlives its session is stopped (${path_})`, { timeout: 90000 }, async t => {
    const core = await startCore(t);
    const a = await connect(t, core, 'a'), b = await connect(t, core, 'b');
    a.call('browser_performance_start_trace', { pageId: 1, autoStop: false, delay }).catch(() => {}); // its answer never arrives
    await new Promise(r => setTimeout(r, 200));
    await a.transport.terminateSession();
    assert.ok(await until(async () => { const s = await traceState(b); return s.running === null && s.lastStop === 1; }, delay + 6000), 'no trace left running');
    assert.match(txt(await b.call('browser_performance_start_trace', { pageId: 1, autoStop: false })), /being recorded/);
    assert.match(coreLog(core), evidence);
  });
}

test('core: cancelling a call in one session leaves the other session\'s call running', { timeout: 90000 }, async t => {
  const core = await startCore(t);
  const a = await connect(t, core, 'a'), b = await connect(t, core, 'b');
  const ctl = new AbortController();
  const slowA = a.call('terminal_list_directory', { ms: 1500 }, { signal: ctl.signal }), slowB = b.call('terminal_list_directory', { ms: 600 });
  setTimeout(() => ctl.abort(), 100);
  await assert.rejects(slowA, /abort/i);
  assert.match(txt(await slowB), /slept 600/);
});

test('core: one client leaving ends only its session and stops only its processes', { timeout: 90000 }, async t => {
  const core = await startCore(t);
  const a = await connect(t, core, 'a'), b = await connect(t, core, 'b');
  const pa = startedPid(await a.call('terminal_start_process', { command: 'x', timeout_ms: 100 }));
  const pb = startedPid(await b.call('terminal_start_process', { command: 'y', timeout_ms: 100 }));
  t.after(() => { for (const p of [pa, pb]) killIfAlive(p); });
  await a.transport.terminateSession(); await a.client.close();
  assert.ok(await until(() => !alive(pa)), 'the leaving session\'s process was stopped');
  assert.ok(alive(pb), 'the other session\'s process is untouched');
  assert.equal((await b.call('terminal_get_config')).structuredContent?.config?.product, 'personal-browser-terminal-mcp');
  assert.equal(JSON.parse(cli(core, 'status').stdout).sessions.length, 1);
  assert.equal(core.p.exitCode, null, 'core keeps running');
});

test('core: a process that starts after its session ended is stopped', { timeout: 90000 }, async t => {
  const core = await startCore(t);
  const a = await connect(t, core, 'a'), b = await connect(t, core, 'b');
  a.call('terminal_start_process', { command: 'slow', timeout_ms: 100 }).catch(() => {}); // its answer never arrives: the session is gone
  await new Promise(r => setTimeout(r, 200));
  await a.transport.terminateSession();
  assert.match(txt(await b.call('terminal_list_directory', { ms: 900 })), /slept/); // the upstream start has finished by now
  assert.ok(await until(async () => /No active sessions/.test(txt(await b.call('terminal_list_sessions')))), 'no process left behind');
});

test('core: global and per-session process limits are structured busy results', { timeout: 90000 }, async t => {
  const core = await startCore(t, { PBT_MAX_PROCESSES: '2', PBT_MAX_SESSION_PROCESSES: '1' });
  const a = await connect(t, core, 'a'), b = await connect(t, core, 'b'), c = await connect(t, core, 'c');
  const pid = startedPid(await a.call('terminal_start_process', { command: 'x', timeout_ms: 100 }));
  const second = await a.call('terminal_start_process', { command: 'x', timeout_ms: 100 });
  assert.equal(second.structuredContent.pbt, 'busy'); assert.match(txt(second), /this session runs 1 processes \(limit 1\)/);
  const burst = await Promise.all([1, 2, 3].map(() => b.call('terminal_start_process', { command: 'slow', timeout_ms: 100 })));
  assert.equal(burst.filter(r => !r.isError).length, 1, 'concurrent starts of one session cannot overshoot its limit');
  const full = await c.call('terminal_start_process', { command: 'y', timeout_ms: 100 });
  assert.match(txt(full), /PBT busy: 2 PBT processes are running \(limit 2\)/);
  await a.call('terminal_force_terminate', { pid });
  assert.ok(startedPid(await c.call('terminal_start_process', { command: 'y', timeout_ms: 100 })), 'capacity is available again');
});

test('core: at the session limit an idle session makes room, an active one is never displaced', { timeout: 90000 }, async t => {
  const core = await startCore(t, { PBT_MAX_SESSIONS: '1', PBT_SESSION_EVICT_MS: '0' });
  const a = await connect(t, core, 'health-check'), b = await connect(t, core, 'real-client');
  await assert.rejects(a.call('terminal_get_config', { value: 'x' }), /404|Session not found/);
  assert.equal((await b.call('terminal_get_config')).structuredContent?.config?.product, 'personal-browser-terminal-mcp');
  const busy = await startCore(t, { PBT_MAX_SESSIONS: '1' }); // default: only sessions idle for 60 s are evicted
  await connect(t, busy, 'active');
  await assert.rejects(connect(t, busy, 'second'), /503|PBT busy: 1 client sessions are active/);
  const working = await startCore(t, { PBT_MAX_SESSIONS: '1', PBT_SESSION_EVICT_MS: '0' }); // idle by request time, but a call is running
  const w = await connect(t, working, 'waiting'), long = w.call('terminal_list_directory', { ms: 1500 });
  await new Promise(r => setTimeout(r, 200));
  await assert.rejects(connect(t, working, 'newcomer'), /503|PBT busy/);
  assert.match(txt(await long), /slept 1500/, 'a session with a call in progress is not evicted');
});

test('core: an idle session expires with its processes; an active one stays', { timeout: 90000 }, async t => {
  const core = await startCore(t, { PBT_SESSION_IDLE_MS: '1500' });
  const a = await connect(t, core, 'idle'), b = await connect(t, core, 'active');
  const pid = startedPid(await a.call('terminal_start_process', { command: 'x', timeout_ms: 100 })); t.after(() => killIfAlive(pid));
  const deadline = Date.now() + 4500;
  while (Date.now() < deadline) { await b.call('terminal_get_config', { value: 'keepalive' }); await new Promise(r => setTimeout(r, 300)); }
  assert.ok(await until(() => !alive(pid)), 'expired session\'s process stopped');
  assert.deepEqual(JSON.parse(cli(core, 'status').stdout).sessions.map(s => s.client.name), ['active']);
  await assert.rejects(a.call('terminal_get_config', { value: 'x' }), /404|Session not found/);
});

test('core: PBT-G decides the same for every client and audits each session separately', { timeout: 90000, skip: !HAS_GUARD }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-core-guard-')), audit = path.join(dir, 'audit.jsonl'), policy = path.join(dir, 'policy.json');
  fs.writeFileSync(policy, JSON.stringify({ auditLog: audit, workspaceRoots: [path.join(dir, 'ws')] }));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const core = await startCore(t, { PBT_GUARD_MODULE: '', PBT_GUARD_POLICY: policy });
  const names = ['claude-code', 'codex-mcp-client', 'github-copilot-developer', 'gemini-cli-mcp-client'];
  const clients = await Promise.all(names.map(n => connect(t, core, n)));
  assert.match(clients[0].client.getInstructions() ?? '', /PBT-G\/\d/);
  for (const c of clients) {
    const r = await c.call('terminal_start_process', { command: 'shutdown /s /t 0', timeout_ms: 100 });
    assert.equal(r.isError, true); assert.match(txt(r), /^PBT-G blocked terminal_start_process: command matches blocked pattern/);
  }
  let entries = [];
  assert.ok(await until(() => (entries = fs.existsSync(audit) ? fs.readFileSync(audit, 'utf8').trim().split('\n').map(JSON.parse) : []).length >= 4));
  assert.deepEqual(entries.map(e => e.client.split('/')[0]), names);
  assert.ok(entries.every(e => e.decision === 'deny' && e.outcome === 'blocked' && e.risk === 'exec' && e.tool === 'terminal_start_process'));
  assert.equal(new Set(entries.map(e => e.session)).size, 4, 'one audit identity per session');
});

test('bridge: a stdio client uses the shared core; its exit ends only its own session', { timeout: 90000 }, async t => {
  const core = await startCore(t);
  const other = await connect(t, core, 'http-client');
  const client = new Client({ name: 'stdio-only-client', version: '1.0' }, { capabilities: {} });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, 'bridge'], env: core.env }));
  assert.ok((await client.listTools()).tools.some(x => x.name === 'terminal_get_config'));
  assert.equal((await client.callTool({ name: 'terminal_get_config', arguments: {} })).structuredContent?.config?.currentClient?.name, 'stdio-only-client');
  const names = () => JSON.parse(cli(core, 'status').stdout).sessions.map(s => s.client.name).sort();
  assert.deepEqual(names(), ['http-client', 'stdio-only-client']);
  await client.close();
  assert.ok(await until(() => names().length === 1), 'bridge session ended with its client');
  assert.equal((await other.call('terminal_get_config')).structuredContent?.config?.product, 'personal-browser-terminal-mcp');
  assert.equal(core.stderr().match(/(browser|terminal) pid \d+/g).length, 1, 'the bridge started no children of its own and PBT-owned get_config did not activate terminal');
});

test('bridge and lifecycle commands fail closed without a core; stop ends a running core and its sessions\' processes', { timeout: 90000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-nocore-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, PBT_CORE_PORT: String(await freePort()), PBT_CORE_TOKEN_FILE: path.join(dir, 'core-token') };
  const bridge = spawnSync(process.execPath, [entry, 'bridge'], { env, encoding: 'utf8', input: '', timeout: 15000 });
  assert.equal(bridge.status, 1); assert.match(bridge.stderr, /no PBT core on http:\/\/127\.0\.0\.1:\d+.*Refusing to run without it/);
  assert.equal(spawnSync(process.execPath, [entry, 'status'], { env, encoding: 'utf8' }).status, 3);
  const core = await startCore(t);
  const a = await connect(t, core, 'a');
  const pid = startedPid(await a.call('terminal_start_process', { command: 'x', timeout_ms: 100 })); t.after(() => killIfAlive(pid));
  const b = await connect(t, core, 'b'), inFlight = [a, b].map(c => c.call('terminal_list_directory', { ms: 20000 }).catch(e => e)); // shutdown while calls are running
  await new Promise(r => setTimeout(r, 200));
  const t0 = Date.now(), stop = cli(core, 'stop'); assert.equal(stop.status, 0, stop.stderr); assert.match(stop.stderr, /stopped/);
  assert.ok((await Promise.all(inFlight)).every(r => r instanceof Error), 'in-flight calls end with an error');
  assert.ok(Date.now() - t0 < 10000, `in-flight calls were answered at shutdown, not left to the client timeout (${Date.now() - t0} ms)`);
  assert.ok(await until(() => core.p.exitCode !== null)); assert.equal(core.p.exitCode, 0);
  assert.ok(await until(() => !alive(pid)), 'shutdown stopped the sessions\' processes');
});

test('bridge: reinitializes a definitively expired core session without restarting the shared guard or retrying ambiguous failures', { timeout: 90000 }, async t => {
  const core = await startCore(t, { PBT_SESSION_IDLE_MS: '1000' });
  const bridge = new StdioClientTransport({ command: process.execPath, args: [entry, 'bridge'], env: core.env, stderr: 'pipe' });
  const client = new Client({ name: 'bridge-recovery-test', version: '1.0' }, { capabilities: {} });
  await client.connect(bridge);
  t.after(() => client.close().catch(() => {}));
  const call = () => client.callTool({ name: 'terminal_get_config', arguments: { origin: 'llm' } });
  const before = await call();
  assert.equal(before.structuredContent?.config?.product, 'personal-browser-terminal-mcp');
  const prior = JSON.parse(cli(core, 'status').stdout);
  assert.equal(prior.sessions.filter(s => s.client.name === 'bridge-recovery-test').length, 1);
  assert.ok(await until(() => {
    const status = cli(core, 'status');
    return status.status === 0 && !JSON.parse(status.stdout).sessions.some(s => s.client.name === 'bridge-recovery-test');
  }, 9000), 'core must expire only the bridge session');
  const after = await call();
  assert.equal(after.structuredContent?.config?.product, 'personal-browser-terminal-mcp');
  const recovered = JSON.parse(cli(core, 'status').stdout);
  assert.equal(recovered.pid, prior.pid, 'shared core was not restarted');
  assert.equal(recovered.sessions.filter(s => s.client.name === 'bridge-recovery-test').length, 1, 'one fresh session');
  assert.match(coreLog(core), /"event":"session_close".*"reason":"idle"/);
});


test('guard policy summary: strict v2 allowlist, unavailable states and fail-closed validation', () => {
  assert.deepEqual(readGuardPolicySummary(null), { available: false, reason: 'API_UNAVAILABLE' });
  assert.deepEqual(readGuardPolicySummary({ getPolicySummary() { throw new Error('sensitive path detail'); } }),
    { available: false, reason: 'SUMMARY_READ_FAILED' });
  const valid = {
    available: true, schemaVersion: 2, source: 'in-memory-guard-instance',
    profile: 'strict', mode: 'enforce', askFallback: 'deny',
    loadedAt: '2026-11-10T10:00:00.000Z',
    fingerprint: 'sha256:' + 'a'.repeat(64),
    fingerprintScope: 'effective-enforcement-policy-v2',
    policyPath: 'C:\\\\private\\\\policy.json', token: 'must-not-leak'
  };
  const out = readGuardPolicySummary({ getPolicySummary: () => valid });
  assert.deepEqual(out, {
    available: true, schemaVersion: 2, source: 'in-memory-guard-instance',
    profile: 'strict', mode: 'enforce', askFallback: 'deny',
    loadedAt: '2026-11-10T10:00:00.000Z',
    fingerprint: 'sha256:' + 'a'.repeat(64),
    fingerprintScope: 'effective-enforcement-policy-v2'
  });
  assert.ok(Object.isFrozen(out));
  for (const patch of [
    { schemaVersion: 1 }, { askFallback: 'ask' },
    { fingerprintScope: 'metadata-only' }, { fingerprint: 'sha256:bad' },
    { loadedAt: 'not-a-date' }, { profile: 'root' }, { mode: 'disabled' }
  ]) {
    const candidate = { ...valid, ...patch };
    assert.deepEqual(readGuardPolicySummary({ getPolicySummary: () => candidate }),
      { available: false, reason: patch.schemaVersion === 1 ? 'UNSUPPORTED_SCHEMA' : 'SUMMARY_INVALID' });
  }
  const incomplete = { ...valid };
  delete incomplete.fingerprint;
  assert.deepEqual(readGuardPolicySummary({ getPolicySummary: () => incomplete }),
    { available: false, reason: 'SUMMARY_INCOMPLETE' });
  assert.deepEqual(readGuardPolicySummary({ getPolicySummary: () => ({ ...valid, source: 'disk' }) }),
    { available: false, reason: 'PROVENANCE_UNVERIFIED' });
  assert.deepEqual(readGuardPolicySummary({ getPolicySummary: () => ({ available: false, reason: 'SUMMARY_INCOMPLETE' }) }),
    { available: false, reason: 'SUMMARY_INCOMPLETE' });
  assert.deepEqual(readGuardPolicySummary({ getPolicySummary: () => ({ available: false, reason: 'secret detail' }) }),
    { available: false, reason: 'SUMMARY_INVALID' });
});

test('core /status forwards only the validated summary from its loaded Guard instance', { timeout: 90000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-guard-summary-module-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const modulePath = path.join(dir, 'guard-summary.mjs');
  fs.writeFileSync(modulePath, `
    const summary = Object.freeze({
      available: true, schemaVersion: 2, source: 'in-memory-guard-instance',
      profile: 'strict', mode: 'enforce', askFallback: 'deny',
      loadedAt: '2026-11-10T10:00:00.000Z',
      fingerprint: 'sha256:' + 'b'.repeat(64),
      fingerprintScope: 'effective-enforcement-policy-v2',
      secretPath: 'C:/must/not/appear'
    });
    export async function createGuard() {
      return {
        product: 'PBT-G/TEST',
        instructions: 'test guard',
        async call(_name, _args, run) { return run(); },
        getPolicySummary() { return summary; }
      };
    }
  `);
  const core = await startCore(t, { PBT_GUARD_MODULE: modulePath });
  const status = JSON.parse(cli(core, 'status').stdout);
  assert.equal(status.guard, 'PBT-G/TEST');
  assert.deepEqual(status.guardPolicySummary, {
    available: true, schemaVersion: 2, source: 'in-memory-guard-instance',
    profile: 'strict', mode: 'enforce', askFallback: 'deny',
    loadedAt: '2026-11-10T10:00:00.000Z',
    fingerprint: 'sha256:' + 'b'.repeat(64),
    fingerprintScope: 'effective-enforcement-policy-v2'
  });
  assert.doesNotMatch(JSON.stringify(status.guardPolicySummary), /secretPath|must\/not\/appear/);
});

test('core /status explicitly reports API_UNAVAILABLE when PBT-G has no summary getter', { timeout: 90000 }, async t => {
  const core = await startCore(t);
  const status = JSON.parse(cli(core, 'status').stdout);
  assert.deepEqual(status.guardPolicySummary, { available: false, reason: 'API_UNAVAILABLE' });
});
