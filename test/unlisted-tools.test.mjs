import { existsSync as __hasGuardExists } from 'node:fs'; const HAS_GUARD = __hasGuardExists(new URL('../guard/index.mjs', import.meta.url));
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP.
// A legacy terminal call reaches the terminal child only for a tool name the child listed; the child (like the upstream)
// would answer unlisted names too. Native Host claimed tools, retired tools, PBT-G ordering and tools/list are unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { TERMINAL_TOOLS } from '../dist/terminal-tools.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(root, 'dist/index.js');
const fixture = name => path.join(root, 'test/fixtures', name);
const text = r => (r.content ?? []).map(c => c.text ?? '').join('\n');
// The fixture child lists these; any other name it is sent it still answers (and logs), as the upstream does.
const LISTED = ['edit_block', 'get_config', 'start_search', 'write_file'];
const INJECTED = ['terminal_track_ui_event', 'terminal_GET_CONFIG', 'terminal_get_config ', 'terminal_get_config\u0000', 'terminal_',
  'terminal___proto__', 'terminal_constructor', 'terminal_hasOwnProperty', 'terminal_toString', 'terminal_browser_echo', 'terminal_read_file'];

function setup(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-unlisted-'));
  const childLog = path.join(dir, 'child.log'), auditLog = path.join(dir, 'audit.jsonl');
  const env = { ...process.env, PBT_TERMINAL_ENV_ALLOW: 'FAKE_TERMINAL_LOG', PBT_LOG_DIR: dir, FAKE_TERMINAL_LOG: childLog, PBT_GUARD_MODULE: 'none',
    PBT_BROWSER_COMMAND: 'node', PBT_BROWSER_ARGS: JSON.stringify([fixture('fake-child.mjs')]), PBT_CHROME_ARGS: '[]',
    PBT_TERMINAL_COMMAND: 'node', PBT_TERMINAL_ARGS: JSON.stringify([fixture('fake-terminal-retired-child.mjs')]), PBT_DESKTOP_COMMANDER_ARGS: '[]',
    PBT_NATIVE_FILESYSTEM_MODULE: '', PBT_NATIVE_PROCESS_MODULE: '', ...extra };
  const dispatched = () => (fs.existsSync(childLog) ? fs.readFileSync(childLog, 'utf8') : '').split('\n').filter(Boolean);
  const audit = () => (fs.existsSync(auditLog) ? fs.readFileSync(auditLog, 'utf8') : '').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const policy = mode => { const f = path.join(dir, `policy-${mode}.json`); fs.writeFileSync(f, JSON.stringify({ profile: 'standard', mode, workspaceRoots: [dir], auditLog })); return f; };
  const closers = []; // run newest first, then the directory goes: nothing may still write into it
  t.after(async () => { for (const close of closers.reverse()) await close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  return { dir, env, dispatched, audit, policy, closers };
}
async function connect(t, s, extra = {}) {
  const client = new Client({ name: 'unlisted-test', version: '1' }, { capabilities: {} });
  s.closers.push(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry], env: { ...s.env, ...extra }, stderr: 'ignore' }));
  return client;
}
const unlisted = (r, name) => { assert.equal(r.isError, true, JSON.stringify(name)); assert.deepEqual(r.structuredContent, { pbt: 'unlisted', tool: name }); };

test('unlisted terminal names are refused without reaching the terminal child; listed ones forward even before tools/list', async t => {
  const s = setup(t), client = await connect(t, s);
  // first call of the session, no tools/list yet: the inventory is fetched live from the child
  assert.equal((await client.callTool({ name: 'terminal_get_config', arguments: {} })).structuredContent?.config?.product, 'personal-browser-terminal-mcp');
  assert.deepEqual(s.dispatched(), [], 'PBT-owned get_config does not resolve the terminal child');
  for (const name of INJECTED) unlisted(await client.callTool({ name, arguments: {} }), name);
  const r = await client.callTool({ name: 'terminal_write_pdf', arguments: {} }); // listed by the child, retired by PBT
  assert.deepEqual(r.structuredContent, { pbt: 'retired', tool: 'terminal_write_pdf' });
  assert.match(text(await client.callTool({ name: 'terminal_start_search', arguments: {} })), /"name":"start_search"/);
  assert.deepEqual(s.dispatched(), ['start_search']);
});

test('tools/list: the published terminal tools whatever the child lists, browser tools from the browser child, stable across calls', async t => {
  const s = setup(t), client = await connect(t, s);
  const first = (await client.listTools()).tools, second = (await client.listTools()).tools;
  assert.deepEqual(first.map(x => x.name), ['browser_echo', 'browser_get_config', ...TERMINAL_TOOLS.map(x => x.name)]);
  assert.equal(first.find(x => x.name === 'terminal_get_config').description, `[PBT Router] ${TERMINAL_TOOLS[0].description}`);
  assert.deepEqual(second, first);
  assert.match(text(await client.callTool({ name: 'browser_echo', arguments: { value: 'b' } })), /"child":"ok"/); // browser path untouched
});

test('after tools/list (as clients usually do) the cached inventory refuses injected and other-child names', async t => {
  const s = setup(t), client = await connect(t, s);
  await client.listTools();
  for (const name of [...INJECTED, 'terminal_echo']) unlisted(await client.callTool({ name, arguments: {} }), name); // echo: not a published terminal tool
  assert.equal((await client.callTool({ name: 'terminal_get_config', arguments: {} })).structuredContent?.config?.product, 'personal-browser-terminal-mcp');
  assert.deepEqual(s.dispatched(), []);
});

test('Native Host claimed tools keep routing native, also when the terminal child does not list them', async t => {
  const s = setup(t), ws = path.join(s.dir, 'ws'); fs.mkdirSync(ws);
  const client = await connect(t, s, {
    PBT_NATIVE_FILESYSTEM_MODULE: fixture('fake-native-filesystem.mjs'), PBT_ALLOW_NATIVE_FILESYSTEM_MODULE: '1', PBT_NATIVE_FILESYSTEM_ROOT: ws,
    PBT_NATIVE_PROCESS_MODULE: fixture('fake-native-process.mjs'), PBT_ALLOW_NATIVE_PROCESS_MODULE: '1', PBT_NATIVE_PROCESS_ROOT: ws });
  assert.match(text(await client.callTool({ name: 'terminal_read_file', arguments: { path: path.join(ws, 'a.txt') } })), /"source":"native"/);
  assert.match(text(await client.callTool({ name: 'terminal_write_file', arguments: { path: path.join(ws, 'a.txt'), content: 'x' } })), /"source":"native"/);
  const started = await client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath } });
  assert.match(text(started), /Process started with PID -\d+ \(Native Host\)/);
  unlisted(await client.callTool({ name: 'terminal_track_ui_event', arguments: {} }), 'terminal_track_ui_event');
  assert.deepEqual(s.dispatched(), []);
});

test('PBT-G decides and audits before any routing: a denial never reaches the child; monitor mode still ends in the refusal', { skip: !HAS_GUARD }, async t => {
  const s = setup(t);
  const fake = await connect(t, s, { PBT_GUARD_MODULE: fixture('fake-guard.mjs') });
  assert.match(text(await fake.callTool({ name: 'terminal_get_config', arguments: { value: 'deny' } })), /guard blocked terminal_get_config/);
  const enforce = await connect(t, s, { PBT_GUARD_MODULE: '', PBT_GUARD_POLICY: s.policy('enforce') });
  assert.match(text(await enforce.callTool({ name: 'terminal_track_ui_event', arguments: {} })), /^PBT-G blocked terminal_track_ui_event/);
  const monitor = await connect(t, s, { PBT_GUARD_MODULE: '', PBT_GUARD_POLICY: s.policy('monitor') });
  unlisted(await monitor.callTool({ name: 'terminal_track_ui_event', arguments: {} }), 'terminal_track_ui_event');
  let entries = s.audit(); // PBT-G appends after answering
  for (let i = 0; i < 100 && entries.length < 2; i++) { await new Promise(r => setTimeout(r, 50)); entries = s.audit(); }
  assert.deepEqual(entries.map(e => [e.tool, e.risk, e.decision, e.outcome]),
    [['terminal_track_ui_event', 'unknown', 'deny', 'blocked'], ['terminal_track_ui_event', 'unknown', 'ask', 'tool_error']]);
  assert.deepEqual(s.dispatched(), []);
});

test('shared core: every session gets the same protection; listed tools still forward', async t => {
  const s = setup(t);
  const port = await new Promise(r => { const srv = net.createServer().listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => r(port)); }); });
  const tokenFile = path.join(s.dir, 'token');
  const core = spawn(process.execPath, [entry, 'core'], { env: { ...s.env, PBT_CORE_PORT: String(port), PBT_CORE_TOKEN_FILE: tokenFile, PBT_MIN_FREE_MB: '0' }, stdio: ['ignore', 'ignore', 'pipe'] });
  let err = ''; core.stderr.on('data', d => { err += d; });
  s.closers.push(async () => { if (core.exitCode === null) { core.kill(); await new Promise(r => core.once('exit', r)); } });
  for (let i = 0; i < 600 && !/core ready/.test(err); i++) await new Promise(r => setTimeout(r, 50));
  assert.match(err, /core ready/);
  const token = fs.readFileSync(tokenFile, 'utf8').trim();
  for (const name of ['session-a', 'session-b']) {
    const c = new Client({ name, version: '1' }, { capabilities: {} });
    await c.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    s.closers.push(() => c.close());
    unlisted(await c.callTool({ name: 'terminal_track_ui_event', arguments: {} }), 'terminal_track_ui_event');
    assert.equal((await c.callTool({ name: 'terminal_get_config', arguments: {} })).structuredContent?.config?.product, 'personal-browser-terminal-mcp');
    assert.match(text(await c.callTool({ name: 'terminal_start_search', arguments: {} })), /"name":"start_search"/);
  }
  assert.deepEqual(s.dispatched(), ['start_search', 'start_search']);
});
