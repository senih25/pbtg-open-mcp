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
import { legacySessionsNeeded, loadNativeProcess, nativeProcessSupportsStart, nativeSessionsResult, runningProcesses } from '../dist/native-process.js';
import { Router, listedPids } from '../dist/sessions.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(root, 'dist/index.js');
const browserFixture = path.join(root, 'test/fixtures/fake-child.mjs');
const terminalFixture = path.join(root, 'test/fixtures/fake-terminal-process-child.mjs');
const nativeModule = path.join(root, 'test/fixtures/fake-native-process.mjs');
const guardModule = path.join(root, 'test/fixtures/fake-guard.mjs');

const text = result => (result.content ?? []).map(x => x.text ?? '').join('\n');
const startedPid = result => {
  const match = /Process started with PID (-?\d+)/.exec(text(result));
  return match ? Number(match[1]) : undefined;
};
const until = async (fn, timeoutMs = 8000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return Boolean(await fn());
};
const freePort = () => new Promise(resolve => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

function baseEnv(extra = {}) {
  return {
    ...process.env, PBT_TERMINAL_ENV_ALLOW: 'FAKE_TERMINAL_PROCESS_LOG',
    PBT_BROWSER_COMMAND: 'node',
    PBT_BROWSER_ARGS: JSON.stringify([browserFixture]),
    PBT_TERMINAL_COMMAND: 'node',
    PBT_TERMINAL_ARGS: JSON.stringify([terminalFixture]),
    PBT_CHROME_ARGS: '[]',
    PBT_DESKTOP_COMMANDER_ARGS: '[]',
    PBT_NATIVE_FILESYSTEM_MODULE: '',
    PBT_ALLOW_NATIVE_FILESYSTEM_MODULE: '',
    PBT_NATIVE_FILESYSTEM_ROOT: '',
    PBT_NATIVE_PROCESS_MODULE: '',
    PBT_ALLOW_NATIVE_PROCESS_MODULE: '',
    PBT_NATIVE_PROCESS_ROOT: '',
    ...extra
  };
}

async function connectStdio(t, extra = {}) {
  const client = new Client({ name: 'native-process-test', version: '1' }, { capabilities: {} });
  t.after(() => client.close().catch(() => {}));
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env: baseEnv(extra)
  }));
  return client;
}

async function startCore(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-process-core-'));
  const port = await freePort();
  const tokenFile = path.join(dir, 'token');
  const env = baseEnv({
    PBT_LOG_DIR: dir,
    PBT_CORE_PORT: String(port),
    PBT_CORE_TOKEN_FILE: tokenFile,
    PBT_MIN_FREE_MB: '0',
    PBT_MAX_PROCESSES: '1',
    PBT_MAX_SESSION_PROCESSES: '1',
    ...extra
  });
  const proc = spawn(process.execPath, [entry, 'core'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  proc.stderr.on('data', chunk => { stderr += chunk; });
  t.after(async () => { // POSIX: the core's graceful shutdown still writes its log records into dir, so dir goes only after the exit
    if (proc.exitCode === null && proc.signalCode === null) { proc.kill(); if (!(await until(() => proc.exitCode !== null || proc.signalCode !== null, 15000))) proc.kill('SIGKILL'); }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  assert.ok(await until(() => /core ready/.test(stderr), 30000), stderr);
  return {
    proc,
    port,
    token: fs.readFileSync(tokenFile, 'utf8').trim(),
    url: `http://127.0.0.1:${port}/mcp`,
    stderr: () => stderr
  };
}

async function connectHttp(t, core, name) {
  const client = new Client({ name, version: '1' }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL(core.url), {
    requestInit: { headers: { authorization: `Bearer ${core.token}` } }
  });
  await client.connect(transport);
  t.after(() => client.close().catch(() => {}));
  return { client, transport };
}

test('native process loader is disabled by default and fails closed without explicit opt-in', async () => {
  assert.equal(await loadNativeProcess({}), null);
  await assert.rejects(
    () => loadNativeProcess({
      PBT_NATIVE_PROCESS_MODULE: nativeModule,
      PBT_NATIVE_PROCESS_ROOT: root
    }),
    /requires PBT_ALLOW_NATIVE_PROCESS_MODULE=1/
  );
  assert.equal(nativeProcessSupportsStart({ command: process.execPath }), true);
  assert.equal(nativeProcessSupportsStart({ command: process.execPath, timeout_ms: 60_000 }), true);
  assert.equal(nativeProcessSupportsStart({ command: process.execPath, timeout_ms: 60_001 }), false);
  assert.equal(nativeProcessSupportsStart({ command: process.execPath, shell: 'powershell.exe' }), false);
  assert.equal(nativeProcessSupportsStart({ command: process.execPath, verbose_timing: false }), false);
  assert.equal(nativeProcessSupportsStart({ command: process.execPath + ' -i' }), false);
  assert.equal(nativeProcessSupportsStart({ command: 'echo hello' }), false);
});

test('native process module-contract failures remain request failures', async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-process-contract-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));
  const client = await connectStdio(t, {
    PBT_GUARD_MODULE: 'none',
    PBT_NATIVE_PROCESS_MODULE: nativeModule,
    PBT_ALLOW_NATIVE_PROCESS_MODULE: '1',
    PBT_NATIVE_PROCESS_ROOT: workspace,
    FAKE_NATIVE_PROCESS_INVALID_HANDLE: '1',
    FAKE_TERMINAL_PROCESS_LOG: terminalLog
  });

  await assert.rejects(
    () => client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath } }),
    /native process start returned an invalid reserved handle/
  );
  assert.equal(fs.existsSync(terminalLog) ? fs.readFileSync(terminalLog, 'utf8') : '', '', 'contract failure must not fall back to legacy');
});

test('explicit native process route owns only the verified process subset', async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-process-route-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  const nativeLog = path.join(workspace, 'native.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));
  const client = await connectStdio(t, {
    PBT_GUARD_MODULE: 'none',
    PBT_NATIVE_PROCESS_MODULE: nativeModule,
    PBT_ALLOW_NATIVE_PROCESS_MODULE: '1',
    PBT_NATIVE_PROCESS_ROOT: workspace,
    FAKE_TERMINAL_PROCESS_LOG: terminalLog,
    FAKE_NATIVE_PROCESS_LOG: nativeLog
  });

  const tools = (await client.listTools()).tools;
  assert.match(tools.find(x => x.name === 'terminal_start_process').description, /^\[PBT Router\]/);
  assert.equal(tools.find(x => x.name === 'terminal_kill_process'), undefined);
  assert.match(tools.find(x => x.name === 'terminal_list_sessions').description, /^\[Native Host\]/);
  assert.match(tools.find(x => x.name === 'terminal_get_config').description, /^\[PBT Router\]/);

  const start = await client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath } });
  const pid = startedPid(start);
  assert.ok(pid <= -1_000_000_000 && pid > -2_000_000_000);

  const read = await client.callTool({ name: 'terminal_read_process_output', arguments: { pid } });
  assert.equal(text(read), `[Native Host process ${pid}: active, all 1 buffered output lines]\n\nnative-output`); // raw text, not JSON

  const listed = await client.callTool({ name: 'terminal_list_sessions', arguments: {} });
  assert.match(text(listed), new RegExp(`PID: ${pid} \\(Native Host\\)`));

  const kill = await client.callTool({ name: 'terminal_kill_process', arguments: { pid } });
  assert.equal(kill.isError, true);
  assert.equal(kill.structuredContent?.pbt, 'retired');
  assert.match(text(kill), /is retired/);

  const interacted = await client.callTool({
    name: 'terminal_interact_with_process',
    arguments: { pid, input: 'x', wait_for_prompt: false }
  });
  assert.equal(JSON.parse(text(interacted)).source, 'native');

  const config = await client.callTool({ name: 'terminal_get_config', arguments: {} });
  assert.equal(config.structuredContent?.config?.product, 'personal-browser-terminal-mcp');

  const stopped = await client.callTool({ name: 'terminal_force_terminate', arguments: { pid } });
  assert.equal(JSON.parse(text(stopped)).source, 'native');

  const legacyCalls = fs.existsSync(terminalLog) ? fs.readFileSync(terminalLog, 'utf8').trim().split('\n').filter(Boolean) : [];
  assert.ok(!legacyCalls.includes('get_config'));
  for (const name of ['start_process', 'read_process_output', 'interact_with_process', 'force_terminate', 'kill_process', 'list_sessions']) {
    assert.ok(!legacyCalls.includes(name), `${name} must not double-dispatch to legacy`);
  }
});

test('unsupported native start semantics use the explicit legacy compatibility route', async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-process-hybrid-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  const nativeLog = path.join(workspace, 'native.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));
  const client = await connectStdio(t, {
    PBT_GUARD_MODULE: 'none',
    PBT_NATIVE_PROCESS_MODULE: nativeModule,
    PBT_ALLOW_NATIVE_PROCESS_MODULE: '1',
    PBT_NATIVE_PROCESS_ROOT: workspace,
    FAKE_TERMINAL_PROCESS_LOG: terminalLog,
    FAKE_NATIVE_PROCESS_LOG: nativeLog
  });

  const starts = [
    { command: `${process.execPath} -i` },
    { command: process.execPath, shell: 'powershell.exe' },
    { command: process.execPath, verbose_timing: false },
    { command: process.execPath, timeout_ms: 60_001 },
    { command: 'echo hello | more' }
  ];
  for (const args of starts) {
    const result = await client.callTool({ name: 'terminal_start_process', arguments: args });
    assert.equal(startedPid(result), 4242);
  }

  const read = await client.callTool({ name: 'terminal_read_process_output', arguments: { pid: 4242, offset: -10 } });
  assert.equal(JSON.parse(text(read)).source, 'legacy');
  const interacted = await client.callTool({ name: 'terminal_interact_with_process', arguments: { pid: 4242, input: 'x' } });
  assert.equal(JSON.parse(text(interacted)).source, 'legacy');
  const stopped = await client.callTool({ name: 'terminal_force_terminate', arguments: { pid: 4242 } });
  assert.equal(JSON.parse(text(stopped)).source, 'legacy');

  const legacyCalls = fs.readFileSync(terminalLog, 'utf8').trim().split('\n');
  assert.equal(legacyCalls.filter(x => x === 'start_process').length, starts.length);
  assert.ok(legacyCalls.includes('read_process_output'));
  assert.ok(legacyCalls.includes('interact_with_process'));
  assert.ok(legacyCalls.includes('force_terminate'));
  assert.equal(fs.existsSync(nativeLog) ? fs.readFileSync(nativeLog, 'utf8') : '', '');
});

test('stdio hybrid: a legacy-started process is listed with the native handles, and only once the legacy child started', async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-process-hybrid-list-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));
  const client = await connectStdio(t, {
    PBT_GUARD_MODULE: 'none', PBT_NATIVE_PROCESS_MODULE: nativeModule, PBT_ALLOW_NATIVE_PROCESS_MODULE: '1', PBT_NATIVE_PROCESS_ROOT: workspace,
    FAKE_TERMINAL_PROCESS_LOG: terminalLog
  });
  const legacyLog = () => fs.existsSync(terminalLog) ? fs.readFileSync(terminalLog, 'utf8').trim().split('\n').filter(Boolean) : [];
  const nativePid = startedPid(await client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath } }));
  assert.deepEqual([...listedPids(await client.callTool({ name: 'terminal_list_sessions', arguments: {} }))], [nativePid]);
  assert.deepEqual(legacyLog(), [], 'no legacy child: native listing only');
  assert.equal(startedPid(await client.callTool({ name: 'terminal_start_process', arguments: { command: 'echo hybrid' } })), 4242);
  assert.deepEqual([...listedPids(await client.callTool({ name: 'terminal_list_sessions', arguments: {} }))].sort(), [4242, nativePid].sort());
  await client.callTool({ name: 'terminal_force_terminate', arguments: { pid: 4242 } });
  assert.deepEqual([...listedPids(await client.callTool({ name: 'terminal_list_sessions', arguments: {} }))], [nativePid]);
  assert.deepEqual(legacyLog(), ['start_process', 'list_sessions', 'force_terminate', 'list_sessions']);
});

test('stdio legacy-only: the listing reaches the legacy child only after it started', async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-legacy-list-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));
  const client = await connectStdio(t, { PBT_GUARD_MODULE: 'none', FAKE_TERMINAL_PROCESS_LOG: terminalLog });
  assert.equal(text(await client.callTool({ name: 'terminal_list_sessions', arguments: {} })), 'No active sessions');
  assert.equal(fs.existsSync(terminalLog), false, 'nothing reached the legacy child');
  assert.equal(startedPid(await client.callTool({ name: 'terminal_start_process', arguments: { command: 'echo legacy' } })), 4242);
  assert.match(text(await client.callTool({ name: 'terminal_list_sessions', arguments: {} })), /^PID: 4242/);
  assert.deepEqual(fs.readFileSync(terminalLog, 'utf8').trim().split('\n'), ['start_process', 'list_sessions']);
});

test('reserved native process handles never fall through when the native module is unavailable', async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-process-reserved-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));
  const client = await connectStdio(t, {
    PBT_GUARD_MODULE: 'none',
    FAKE_TERMINAL_PROCESS_LOG: terminalLog
  });
  const pid = -1_500_000_123;
  for (const name of ['terminal_read_process_output', 'terminal_interact_with_process', 'terminal_force_terminate']) {
    const args = name === 'terminal_interact_with_process' ? { pid, input: 'x' } : { pid };
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, true, name);
    assert.equal(result.structuredContent?.pbt, 'native_process_unavailable', name);
  }
  const kill = await client.callTool({ name: 'terminal_kill_process', arguments: { pid } });
  assert.equal(kill.isError, true);
  assert.equal(kill.structuredContent?.pbt, 'retired');
  assert.equal(fs.existsSync(terminalLog) ? fs.readFileSync(terminalLog, 'utf8') : '', '');
});

test('PBT-G guard remains outside the native process route', async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-process-guard-'));
  const nativeLog = path.join(workspace, 'native.log');
  const terminalLog = path.join(workspace, 'legacy.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));
  const client = await connectStdio(t, {
    PBT_GUARD_MODULE: guardModule,
    PBT_NATIVE_PROCESS_MODULE: nativeModule,
    PBT_ALLOW_NATIVE_PROCESS_MODULE: '1',
    PBT_NATIVE_PROCESS_ROOT: workspace,
    FAKE_NATIVE_PROCESS_LOG: nativeLog,
    FAKE_TERMINAL_PROCESS_LOG: terminalLog
  });

  const blocked = await client.callTool({
    name: 'terminal_start_process',
    arguments: { command: process.execPath, value: 'deny' }
  });
  assert.equal(blocked.isError, true);
  assert.match(text(blocked), /guard blocked terminal_start_process/);
  assert.equal(fs.existsSync(nativeLog) ? fs.readFileSync(nativeLog, 'utf8') : '', '');
  assert.equal(fs.existsSync(terminalLog) ? fs.readFileSync(terminalLog, 'utf8') : '', '');

  const blockedLegacy = await client.callTool({
    name: 'terminal_start_process',
    arguments: { command: 'echo hello', value: 'deny' }
  });
  assert.equal(blockedLegacy.isError, true);
  assert.match(text(blockedLegacy), /guard blocked terminal_start_process/);
  assert.equal(fs.existsSync(terminalLog) ? fs.readFileSync(terminalLog, 'utf8') : '', '');

  const allowed = await client.callTool({
    name: 'terminal_start_process',
    arguments: { command: process.execPath }
  });
  const pid = startedPid(allowed);
  assert.ok(Number.isSafeInteger(pid));
  assert.equal(allowed.content.at(-1).text, 'guarded');
  await client.callTool({ name: 'terminal_force_terminate', arguments: { pid } });
});

test('without process opt-in the same tool remains on the legacy child', async t => {
  const client = await connectStdio(t, { PBT_GUARD_MODULE: 'none' });
  const tools = (await client.listTools()).tools;
  assert.match(tools.find(x => x.name === 'terminal_start_process').description, /^\[Desktop Commander MCP\]/);
  const result = await client.callTool({ name: 'terminal_start_process', arguments: { command: 'legacy command' } });
  assert.equal(startedPid(result), 4242);
});

test('core limits, isolation and session cleanup include native process handles', { timeout: 60000 }, async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-process-core-root-'));
  const nativeLog = path.join(workspace, 'native.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));
  const core = await startCore(t, {
    PBT_GUARD_MODULE: 'none',
    PBT_NATIVE_PROCESS_MODULE: nativeModule,
    PBT_ALLOW_NATIVE_PROCESS_MODULE: '1',
    PBT_NATIVE_PROCESS_ROOT: workspace,
    FAKE_NATIVE_PROCESS_LOG: nativeLog
  });
  const a = await connectHttp(t, core, 'native-a');
  const b = await connectHttp(t, core, 'native-b');

  const first = await a.client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath } });
  const pid = startedPid(first);
  assert.ok(pid <= -1_000_000_000);

  const foreign = await b.client.callTool({ name: 'terminal_read_process_output', arguments: { pid } });
  assert.equal(foreign.isError, true);
  assert.match(text(foreign), /belongs to another client session/);

  const busy = await b.client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath } });
  assert.equal(busy.isError, true);
  assert.equal(busy.structuredContent?.pbt, 'busy');

  await a.transport.terminateSession();
  await a.client.close();
  assert.ok(await until(() => fs.existsSync(nativeLog) && fs.readFileSync(nativeLog, 'utf8').includes(`cleanup:${pid}`)));

  const second = await b.client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath } });
  const secondPid = startedPid(second);
  assert.ok(secondPid <= -1_000_000_000);
  await b.client.callTool({ name: 'terminal_force_terminate', arguments: { pid: secondPid } });
});

test('session inventory fallback: legacy listing only without the native module or for an owned non-native PID', async () => {
  const native = -1_500_000_001;
  assert.equal(legacySessionsNeeded(false, []), true, 'legacy-only mode lists the legacy child');
  assert.equal(legacySessionsNeeded(true, []), false);
  assert.equal(legacySessionsNeeded(true, [native, native - 1]), false, 'native-only ownership');
  assert.equal(legacySessionsNeeded(true, [native, 4242]), true, 'mixed ownership falls back');
  assert.equal(legacySessionsNeeded(true, [-1]), true, 'outside the reserved native range');
  assert.deepEqual([...listedPids(nativeSessionsResult([native, native - 1]))], [native, native - 1], 'the router parses the native listing');
  assert.equal(nativeSessionsResult([]).content[0].text, 'No active sessions');
  // the core's running set: the legacy listing is called only when legacy sessions can exist, and then merged
  let legacyCalls = 0; const legacy = async () => { legacyCalls++; return new Set([4242]); };
  const mod = { running: () => new Set([native]) };
  assert.deepEqual([...await runningProcesses(mod, [native], legacy)], [native]); assert.equal(legacyCalls, 0, 'native-only: no legacy call');
  assert.deepEqual([...await runningProcesses(mod, [native, 4242], legacy)].sort(), [native, 4242].sort()); assert.equal(legacyCalls, 1, 'mixed: merged');
  assert.deepEqual([...await runningProcesses(null, [], legacy)], [4242]); assert.equal(legacyCalls, 2, 'legacy-only');
  // Router.pids(): what live sessions own, as recorded from start results; a closed session's PIDs leave it
  const running = new Set([4242, native]);
  const router = new Router({ maxProcesses: 4, maxSessionProcesses: 4, minFreeMb: 0 }, { running: async () => running });
  router.open('a'); router.open('b');
  const started = pid => async () => ({ content: [{ type: 'text', text: `Process started with PID ${pid}` }] });
  await router.call('a', 'terminal_start_process', {}, started(4242));
  await router.call('b', 'terminal_start_process', {}, started(native));
  assert.deepEqual(router.pids().sort(), [4242, native].sort());
  assert.equal(legacySessionsNeeded(true, router.pids()), true);
  router.close('a');
  assert.deepEqual(router.pids(), [native]);
  assert.equal(legacySessionsNeeded(true, router.pids()), false);
});

test('hybrid core mode counts, lists and cleans a legacy fallback process before admitting a native start', { timeout: 60000 }, async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-hybrid-process-core-'));
  const nativeLog = path.join(workspace, 'native.log'), terminalLog = path.join(workspace, 'legacy.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));
  const core = await startCore(t, {
    PBT_GUARD_MODULE: 'none', PBT_NATIVE_PROCESS_MODULE: nativeModule, PBT_ALLOW_NATIVE_PROCESS_MODULE: '1', PBT_NATIVE_PROCESS_ROOT: workspace,
    FAKE_NATIVE_PROCESS_LOG: nativeLog, FAKE_TERMINAL_PROCESS_LOG: terminalLog
  });
  const a = await connectHttp(t, core, 'hybrid-a'), b = await connectHttp(t, core, 'hybrid-b');

  const legacyPid = startedPid(await a.client.callTool({ name: 'terminal_start_process', arguments: { command: 'echo legacy' } }));
  assert.equal(legacyPid, 4242);
  assert.deepEqual([...listedPids(await a.client.callTool({ name: 'terminal_list_sessions', arguments: {} }))], [4242]);
  const busy = await b.client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath } });
  assert.equal(busy.isError, true);
  assert.equal(busy.structuredContent?.pbt, 'busy');

  await a.transport.terminateSession(); await a.client.close();
  assert.ok(await until(() => fs.existsSync(terminalLog) && fs.readFileSync(terminalLog, 'utf8').includes('force_terminate')), 'legacy fallback cleaned by legacy provider');
  const nativePid = startedPid(await b.client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath } }));
  assert.ok(nativePid <= -1_000_000_000 && nativePid > -2_000_000_000);
  assert.deepEqual([...listedPids(await b.client.callTool({ name: 'terminal_list_sessions', arguments: {} }))], [nativePid]);
  await b.client.callTool({ name: 'terminal_force_terminate', arguments: { pid: nativePid } });

  const legacyCalls = fs.readFileSync(terminalLog, 'utf8').trim().split('\n');
  assert.ok(legacyCalls.includes('start_process'));
  assert.ok(legacyCalls.includes('list_sessions'));
  assert.ok(legacyCalls.includes('force_terminate'));
  assert.ok(fs.readFileSync(nativeLog, 'utf8').includes('call:terminal_start_process'));
});

test('native core mode: limits, isolation, listing and cleanup never reach the legacy session listing', { timeout: 60000 }, async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-sessions-core-'));
  const nativeLog = path.join(workspace, 'native.log'), terminalLog = path.join(workspace, 'legacy.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));
  const core = await startCore(t, {
    PBT_GUARD_MODULE: 'none', PBT_NATIVE_PROCESS_MODULE: nativeModule, PBT_ALLOW_NATIVE_PROCESS_MODULE: '1', PBT_NATIVE_PROCESS_ROOT: workspace,
    FAKE_NATIVE_PROCESS_LOG: nativeLog, FAKE_TERMINAL_PROCESS_LOG: terminalLog
  });
  const a = await connectHttp(t, core, 'sessions-a'), b = await connectHttp(t, core, 'sessions-b');
  const pid = startedPid(await a.client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath } }));
  assert.ok(pid <= -1_000_000_000);
  assert.equal((await b.client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath } })).structuredContent?.pbt, 'busy');
  assert.match(text(await b.client.callTool({ name: 'terminal_read_process_output', arguments: { pid } })), /belongs to another client session/);
  for (const c of [a, b]) assert.deepEqual([...listedPids(await c.client.callTool({ name: 'terminal_list_sessions', arguments: {} }))], [pid]); // global listing
  await a.transport.terminateSession(); await a.client.close();
  assert.ok(await until(() => fs.existsSync(nativeLog) && fs.readFileSync(nativeLog, 'utf8').includes(`cleanup:${pid}`)));
  assert.deepEqual([...listedPids(await b.client.callTool({ name: 'terminal_list_sessions', arguments: {} }))], [], 'the cleaned handle left the listing');
  const second = startedPid(await b.client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath } }));
  assert.ok(second <= -1_000_000_000, 'the global limit admits a new start after cleanup');
  assert.deepEqual([...listedPids(await b.client.callTool({ name: 'terminal_list_sessions', arguments: {} }))], [second]);
  assert.equal((await b.client.callTool({ name: 'terminal_get_config', arguments: {} })).structuredContent?.config?.product, 'personal-browser-terminal-mcp');
  const nativeCalls = fs.readFileSync(nativeLog, 'utf8').trim().split('\n').filter(l => l.startsWith('call:'));
  assert.deepEqual(nativeCalls, ['call:terminal_start_process', 'call:terminal_start_process'], 'one native dispatch per accepted start');
  assert.equal(fs.existsSync(terminalLog) ? fs.readFileSync(terminalLog, 'utf8') : '', '', 'PBT-owned config never reached the legacy child');
});

test('legacy-only core mode still counts and lists the legacy child sessions', { timeout: 60000 }, async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-legacy-sessions-core-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));
  const core = await startCore(t, { PBT_GUARD_MODULE: 'none', FAKE_TERMINAL_PROCESS_LOG: terminalLog });
  const a = await connectHttp(t, core, 'legacy-a');
  const tools = (await a.client.listTools()).tools;
  assert.match(tools.find(x => x.name === 'terminal_list_sessions').description, /^\[Desktop Commander MCP\]/);
  assert.equal(startedPid(await a.client.callTool({ name: 'terminal_start_process', arguments: { command: 'legacy command' } })), 4242);
  assert.match(text(await a.client.callTool({ name: 'terminal_list_sessions', arguments: {} })), /PID: 4242/);
  assert.deepEqual(fs.readFileSync(terminalLog, 'utf8').trim().split('\n'), ['list_sessions', 'start_process', 'list_sessions'], 'limit check, start, listing');
});

test('native core mode: a finished, swept native handle is cleaned natively, never sent to the legacy child', { timeout: 60000 }, async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-swept-core-'));
  const nativeLog = path.join(workspace, 'native.log'), terminalLog = path.join(workspace, 'legacy.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));
  const core = await startCore(t, {
    PBT_GUARD_MODULE: 'none', PBT_NATIVE_PROCESS_MODULE: nativeModule, PBT_ALLOW_NATIVE_PROCESS_MODULE: '1', PBT_NATIVE_PROCESS_ROOT: workspace,
    FAKE_NATIVE_PROCESS_LOG: nativeLog, FAKE_TERMINAL_PROCESS_LOG: terminalLog
  });
  const a = await connectHttp(t, core, 'swept-a'), b = await connectHttp(t, core, 'swept-b');
  const pid = startedPid(await a.client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath, timeout_ms: 100 } }));
  assert.ok(await until(async () => listedPids(await b.client.callTool({ name: 'terminal_list_sessions', arguments: {} })).size === 0), 'the process ended and was swept');
  const sweptRead = await a.client.callTool({ name: 'terminal_read_process_output', arguments: { pid } });
  assert.equal(sweptRead.isError, true);
  assert.match(text(sweptRead), /^Error: unknown native process$/);
  await a.transport.terminateSession(); await a.client.close();
  assert.ok(await until(() => fs.existsSync(nativeLog) && fs.readFileSync(nativeLog, 'utf8').includes(`cleanup:${pid}`)), 'session cleanup went to the native module');
  assert.equal(fs.existsSync(terminalLog) ? fs.readFileSync(terminalLog, 'utf8') : '', '', 'nothing reached the legacy child');
});

test('PBT-G decides before the native session listing is answered', async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-sessions-guard-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));
  const client = await connectStdio(t, {
    PBT_GUARD_MODULE: guardModule, PBT_NATIVE_PROCESS_MODULE: nativeModule, PBT_ALLOW_NATIVE_PROCESS_MODULE: '1', PBT_NATIVE_PROCESS_ROOT: workspace,
    FAKE_TERMINAL_PROCESS_LOG: terminalLog
  });
  const blocked = await client.callTool({ name: 'terminal_list_sessions', arguments: { value: 'deny' } });
  assert.equal(blocked.isError, true); assert.match(text(blocked), /guard blocked terminal_list_sessions/); assert.doesNotMatch(text(blocked), /active sessions/);
  const allowed = await client.callTool({ name: 'terminal_list_sessions', arguments: {} });
  assert.match(allowed.content[0].text, /No active sessions/); assert.equal(allowed.content.at(-1).text, 'guarded', 'answered inside the guard');
  assert.equal(fs.existsSync(terminalLog) ? fs.readFileSync(terminalLog, 'utf8') : '', '');
});
