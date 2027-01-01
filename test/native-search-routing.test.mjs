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
import { isNativeSearchId, loadNativeSearch, nativeSearchSupportsStart } from '../dist/native-search.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entry = path.join(root, 'dist/index.js');
const browserFixture = path.join(root, 'test/fixtures/fake-child.mjs');
const terminalFixture = path.join(root, 'test/fixtures/fake-terminal-search-child.mjs');
const nativeModule = path.join(root, 'test/fixtures/fake-native-search.mjs');
const guardModule = path.join(root, 'test/fixtures/fake-search-guard.mjs');

const text = result => (result.content ?? []).map(x => x.text ?? '').join('\n');
const startedSearch = result => /^Started .*session: (\S+)/m.exec(text(result))?.[1];
const logLines = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean) : [];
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
    ...process.env, PBT_TERMINAL_ENV_ALLOW: 'FAKE_TERMINAL_SEARCH_LOG',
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
    PBT_NATIVE_SEARCH_MODULE: '',
    PBT_ALLOW_NATIVE_SEARCH_MODULE: '',
    PBT_NATIVE_SEARCH_ROOT: '',
    ...extra
  };
}

async function connectStdio(t, extra = {}) {
  const client = new Client({ name: 'native-search-test', version: '1' }, { capabilities: {} });
  t.after(() => client.close().catch(() => {}));
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env: baseEnv(extra)
  }));
  return client;
}

async function startCore(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-search-core-'));
  const port = await freePort();
  const tokenFile = path.join(dir, 'token');
  const env = baseEnv({
    PBT_LOG_DIR: dir,
    PBT_CORE_PORT: String(port),
    PBT_CORE_TOKEN_FILE: tokenFile,
    PBT_MIN_FREE_MB: '0',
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

test('native search loader is disabled by default and fails closed without explicit opt-in', async () => {
  assert.equal(await loadNativeSearch({}), null);
  await assert.rejects(
    () => loadNativeSearch({
      PBT_NATIVE_SEARCH_MODULE: nativeModule,
      PBT_NATIVE_SEARCH_ROOT: root
    }),
    /requires PBT_ALLOW_NATIVE_SEARCH_MODULE=1/
  );
  assert.equal(nativeSearchSupportsStart({ searchType: 'content', path: 'C:\\work\\book.xlsx' }), false);
  assert.equal(nativeSearchSupportsStart({ searchType: 'content', filePattern: '*.txt|*.docx' }), false);
  assert.equal(nativeSearchSupportsStart({ searchType: 'content', filePattern: '*.txt' }), true);
  assert.equal(nativeSearchSupportsStart({ searchType: 'files', pattern: '*.xlsx' }), true);
});

test('native search module-contract failures remain request failures', async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-search-contract-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));
  const client = await connectStdio(t, {
    PBT_GUARD_MODULE: 'none',
    PBT_NATIVE_SEARCH_MODULE: nativeModule,
    PBT_ALLOW_NATIVE_SEARCH_MODULE: '1',
    PBT_NATIVE_SEARCH_ROOT: workspace,
    FAKE_NATIVE_SEARCH_INVALID_ID: '1',
    FAKE_TERMINAL_SEARCH_LOG: terminalLog
  });

  await assert.rejects(
    () => client.callTool({ name: 'terminal_start_search', arguments: { path: workspace, pattern: 'x' } }),
    /native search start returned an invalid reserved session id/
  );
  assert.deepEqual(logLines(terminalLog), [], 'contract failure must not fall back to legacy');
});

test('explicit native search route owns start/read/stop without legacy double-dispatch', async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-search-route-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  const nativeLog = path.join(workspace, 'native.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));

  const client = await connectStdio(t, {
    PBT_GUARD_MODULE: 'none',
    PBT_NATIVE_SEARCH_MODULE: nativeModule,
    PBT_ALLOW_NATIVE_SEARCH_MODULE: '1',
    PBT_NATIVE_SEARCH_ROOT: workspace,
    FAKE_TERMINAL_SEARCH_LOG: terminalLog,
    FAKE_NATIVE_SEARCH_LOG: nativeLog
  });

  const tools = (await client.listTools()).tools;
  for (const name of ['terminal_start_search', 'terminal_get_more_search_results', 'terminal_stop_search']) {
    assert.match(tools.find(x => x.name === name).description, /^\[PBT Router\]/, name);
  }
  assert.match(tools.find(x => x.name === 'terminal_get_config').description, /^\[PBT Router\]/);

  const start = await client.callTool({ name: 'terminal_start_search', arguments: { path: workspace, pattern: 'x' } });
  const id = startedSearch(start);
  assert.ok(isNativeSearchId(id));

  const read = await client.callTool({ name: 'terminal_get_more_search_results', arguments: { sessionId: id } });
  assert.ok(text(read).startsWith('Search session: ' + id + '\n'));
  assert.match(text(read), /Total results found:/);

  const stopped = await client.callTool({ name: 'terminal_stop_search', arguments: { sessionId: id } });
  assert.equal(text(stopped), 'Search session ' + id + ' terminated successfully.');

  const config = await client.callTool({ name: 'terminal_get_config', arguments: {} });
  assert.equal(config.structuredContent?.config?.product, 'personal-browser-terminal-mcp');

  assert.deepEqual(logLines(terminalLog), []);
  assert.deepEqual(logLines(nativeLog).filter(x => x.startsWith('call:')), [
    'call:terminal_start_search',
    'call:terminal_get_more_search_results',
    'call:terminal_stop_search'
  ]);
});

test('Office content search is guarded first, then refused as retired on neither route', async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-search-office-route-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  const nativeLog = path.join(workspace, 'native.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));

  const client = await connectStdio(t, {
    PBT_GUARD_MODULE: guardModule,
    PBT_NATIVE_SEARCH_MODULE: nativeModule,
    PBT_ALLOW_NATIVE_SEARCH_MODULE: '1',
    PBT_NATIVE_SEARCH_ROOT: workspace,
    FAKE_TERMINAL_SEARCH_LOG: terminalLog,
    FAKE_NATIVE_SEARCH_LOG: nativeLog
  });

  const denied = await client.callTool({
    name: 'terminal_start_search',
    arguments: { path: workspace, pattern: 'deny', searchType: 'content', filePattern: '*.xlsx' }
  });
  assert.equal(denied.isError, true);
  assert.match(text(denied), /guard blocked terminal_start_search/);
  assert.deepEqual(logLines(terminalLog), []);
  assert.deepEqual(logLines(nativeLog), []);

  for (const args of [{ path: workspace, pattern: 'needle', searchType: 'content', filePattern: '*.txt|*.docx' },
    { path: path.join(workspace, 'book.XLSX'), pattern: 'needle', searchType: 'content' }]) {
    const r = await client.callTool({ name: 'terminal_start_search', arguments: args });
    assert.equal(r.isError, true);
    assert.deepEqual(r.structuredContent, { pbt: 'retired', tool: 'terminal_start_search', target: 'office' });
  }
  // a file-name search for Office files is not a content search: it stays on the native route
  startedSearch(await client.callTool({ name: 'terminal_start_search', arguments: { path: workspace, pattern: '*.xlsx' } }));

  assert.deepEqual(logLines(terminalLog), []);
  assert.deepEqual(logLines(nativeLog), ['call:terminal_start_search']);
});

test('reserved native search ids never fall through to the legacy child', async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-search-reserved-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));

  const client = await connectStdio(t, {
    PBT_GUARD_MODULE: 'none',
    FAKE_TERMINAL_SEARCH_LOG: terminalLog
  });
  const result = await client.callTool({
    name: 'terminal_get_more_search_results',
    arguments: { sessionId: 'search_pbtn_missing' }
  });
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent?.pbt, 'native_search_unavailable');
  assert.deepEqual(logLines(terminalLog), []);
});

test('native search failures and PBT-G denials do not fall back to legacy', async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-search-guard-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  const nativeLog = path.join(workspace, 'native.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));

  const client = await connectStdio(t, {
    PBT_GUARD_MODULE: guardModule,
    PBT_NATIVE_SEARCH_MODULE: nativeModule,
    PBT_ALLOW_NATIVE_SEARCH_MODULE: '1',
    PBT_NATIVE_SEARCH_ROOT: workspace,
    FAKE_TERMINAL_SEARCH_LOG: terminalLog,
    FAKE_NATIVE_SEARCH_LOG: nativeLog
  });

  const denied = await client.callTool({
    name: 'terminal_start_search',
    arguments: { path: workspace, pattern: 'deny' }
  });
  assert.equal(denied.isError, true);
  assert.match(text(denied), /guard blocked terminal_start_search/);
  assert.deepEqual(logLines(nativeLog), []);
  assert.deepEqual(logLines(terminalLog), []);

  const nativeFailure = await client.callTool({
    name: 'terminal_get_more_search_results',
    arguments: { sessionId: 'search_pbtn_unknown' }
  });
  assert.equal(nativeFailure.isError, true);
  assert.equal(text(nativeFailure), 'Error: unknown native search\nguarded', 'PBT-G remains outside the normalized provider failure');
  assert.deepEqual(logLines(terminalLog), []);
});

test('without search opt-in the same search tools remain on the legacy child', async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-search-legacy-positive-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));
  const client = await connectStdio(t, { PBT_GUARD_MODULE: 'none', FAKE_TERMINAL_SEARCH_LOG: terminalLog });
  const tools = (await client.listTools()).tools;
  assert.match(tools.find(x => x.name === 'terminal_start_search').description, /^\[Desktop Commander MCP\]/);
  const start = await client.callTool({ name: 'terminal_start_search', arguments: { path: '.', pattern: 'x' } });
  const id = startedSearch(start);
  assert.match(id, /^search_legacy_/);
  const read = await client.callTool({ name: 'terminal_get_more_search_results', arguments: { sessionId: id } });
  assert.equal(JSON.parse(text(read)).source, 'legacy');
  assert.deepEqual(logLines(terminalLog), ['start_search', 'get_more_search_results'], 'legacy fixture executed both search calls');
});

test('core native searches are session-owned and session close cleans them natively', { timeout: 60000 }, async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-search-core-root-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  const nativeLog = path.join(workspace, 'native.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));

  const core = await startCore(t, {
    PBT_GUARD_MODULE: 'none',
    PBT_NATIVE_SEARCH_MODULE: nativeModule,
    PBT_ALLOW_NATIVE_SEARCH_MODULE: '1',
    PBT_NATIVE_SEARCH_ROOT: workspace,
    FAKE_TERMINAL_SEARCH_LOG: terminalLog,
    FAKE_NATIVE_SEARCH_LOG: nativeLog
  });
  const a = await connectHttp(t, core, 'search-a');
  const b = await connectHttp(t, core, 'search-b');

  const start = await a.client.callTool({ name: 'terminal_start_search', arguments: { path: workspace, pattern: 'x' } });
  const id = startedSearch(start);
  assert.ok(isNativeSearchId(id));

  for (const name of ['terminal_get_more_search_results', 'terminal_stop_search']) {
    const foreign = await b.client.callTool({ name, arguments: { sessionId: id } });
    assert.equal(foreign.isError, true, name);
    assert.match(text(foreign), /belongs to another client session/);
  }
  assert.match(text(await a.client.callTool({ name: 'terminal_get_more_search_results', arguments: { sessionId: id } })), /Total results found:/);

  await a.transport.terminateSession();
  await a.client.close();
  assert.ok(await until(() => logLines(nativeLog).includes('cleanup:' + id)), 'session cleanup reached native provider');
  assert.ok(!logLines(terminalLog).includes('stop_search'), 'native cleanup never reached legacy child');
});

test('a native search start that outlives its core session is cleaned when its answer arrives', { timeout: 60000 }, async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-search-late-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  const nativeLog = path.join(workspace, 'native.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));

  const core = await startCore(t, {
    PBT_GUARD_MODULE: 'none',
    PBT_NATIVE_SEARCH_MODULE: nativeModule,
    PBT_ALLOW_NATIVE_SEARCH_MODULE: '1',
    PBT_NATIVE_SEARCH_ROOT: workspace,
    FAKE_TERMINAL_SEARCH_LOG: terminalLog,
    FAKE_NATIVE_SEARCH_LOG: nativeLog
  });
  const a = await connectHttp(t, core, 'late-search');
  a.client.callTool({ name: 'terminal_start_search', arguments: { path: workspace, pattern: 'slow' } }).catch(() => {});
  await new Promise(resolve => setTimeout(resolve, 200));
  await a.transport.terminateSession();
  await a.client.close();

  assert.ok(await until(() => logLines(nativeLog).some(x => x.startsWith('cleanup:search_pbtn_')), 10000), 'late search was cleaned natively');
  assert.ok(!logLines(terminalLog).includes('stop_search'), 'late native cleanup never reached legacy child');
});

test('core shutdown drains native search sessions through the native module', { timeout: 60000 }, async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-search-shutdown-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  const nativeLog = path.join(workspace, 'native.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5 }));

  const core = await startCore(t, {
    PBT_GUARD_MODULE: 'none',
    PBT_NATIVE_SEARCH_MODULE: nativeModule,
    PBT_ALLOW_NATIVE_SEARCH_MODULE: '1',
    PBT_NATIVE_SEARCH_ROOT: workspace,
    FAKE_TERMINAL_SEARCH_LOG: terminalLog,
    FAKE_NATIVE_SEARCH_LOG: nativeLog
  });
  const a = await connectHttp(t, core, 'shutdown-search');
  const start = await a.client.callTool({ name: 'terminal_start_search', arguments: { path: workspace, pattern: 'x' } });
  const id = startedSearch(start);
  assert.ok(isNativeSearchId(id));

  await fetch(core.url.replace(/\/mcp$/, '/shutdown'), {
    method: 'POST',
    headers: { authorization: 'Bearer ' + core.token }
  }).catch(() => {});
  assert.ok(await until(() => logLines(nativeLog).includes('shutdown'), 10000), 'global shutdown reached native search module');
  assert.ok(await until(() => core.proc.exitCode !== null, 10000), core.stderr());
  assert.ok(!logLines(terminalLog).includes('stop_search'), 'global native shutdown never reached legacy search cleanup');
});
