import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { TERMINAL_TOOLS } from '../dist/terminal-tools.js';
import { seedWindowsDesktopCommanderHome } from './fixtures/desktop-commander-home.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const entry = path.join(root, 'dist/index.js');
const browserFixture = path.join(root, 'test/fixtures/fake-child.mjs');
const browserProtocolFixture = path.join(root, 'test/fixtures/fake-browser-protocol-child.mjs');
const terminalFixture = path.join(root, 'test/fixtures/fake-lazy-terminal-child.mjs');
const nativeFs = path.join(root, 'test/fixtures/fake-native-filesystem.mjs');
const guard = path.join(root, 'test/fixtures/fake-guard.mjs');
const shutdownGuard = path.join(root, 'test/fixtures/fake-shutdown-guard.mjs');

const lines = file => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean) : [];
const text = result => (result.content ?? []).map(x => x.text ?? '').join('\n');
const waitFor = async (fn, timeoutMs = 4000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  return Boolean(await fn());
};
const alive = pid => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};

function envFor(dir, extra = {}) {
  return {
    ...process.env, PBT_TERMINAL_ENV_ALLOW: 'FAKE_LAZY_TERMINAL_LOG DC_FLAG_URL',
    PBT_LOG_DIR: dir,
    PBT_BROWSER_COMMAND: 'node',
    PBT_BROWSER_ARGS: JSON.stringify([browserFixture]),
    PBT_CHROME_ARGS: '[]',
    PBT_TERMINAL_COMMAND: 'node',
    PBT_TERMINAL_ARGS: JSON.stringify([terminalFixture]),
    PBT_DESKTOP_COMMANDER: '',
    PBT_DESKTOP_COMMANDER_ARGS: '[]',
    PBT_GUARD_MODULE: 'none',
    FAKE_LAZY_TERMINAL_LOG: path.join(dir, 'terminal.log'),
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

async function connect(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-lazy-terminal-'));
  const client = new Client({ name: 'lazy-terminal-test', version: '1' }, { capabilities: {} });
  const env = envFor(dir, extra);
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry], env }));
  t.after(async () => {
    await client.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  return { client, dir, log: env.FAKE_LAZY_TERMINAL_LOG };
}

test('startup and tools/list do not start the legacy terminal child', async t => {
  const { client, log } = await connect(t);
  assert.deepEqual(lines(log), []);
  const tools = await client.listTools();
  assert.ok(tools.tools.some(x => x.name === 'terminal_get_config'));
  assert.deepEqual(lines(log), []);
});

test('native-only filesystem calls do not start the legacy terminal child', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-fs-root-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const { client, log } = await connect(t, {
    PBT_NATIVE_FILESYSTEM_MODULE: nativeFs,
    PBT_ALLOW_NATIVE_FILESYSTEM_MODULE: '1',
    PBT_NATIVE_FILESYSTEM_ROOT: dir
  });
  await client.listTools();
  const result = await client.callTool({ name: 'terminal_read_file', arguments: { path: path.join(dir, 'x.txt') } });
  assert.equal(JSON.parse(text(result)).source, 'native');
  assert.deepEqual(lines(log), []);
});

test('PBT-owned get_config returns locally without starting the legacy terminal child', async t => {
  const { client, log } = await connect(t);
  const result = await client.callTool({ name: 'terminal_get_config', arguments: {} });
  assert.equal(result.isError, undefined);
  const config = result.structuredContent?.config;
  assert.equal(config.product, 'personal-browser-terminal-mcp');
  assert.equal(config.version, packageVersion);
  assert.equal(config.currentClient.name, 'lazy-terminal-test');
  assert.equal(config.currentClient.version, '1');
  assert.equal(config.fileReadLineLimit, 1000);
  assert.equal(config.fileWriteLineLimit, 50);
  assert.equal(config.mode, 'stdio');
  assert.equal(config.providers.filesystem, 'legacy-deferred');
  assert.equal(config.providers.process, 'legacy-deferred');
  assert.equal(config.providers.search, 'legacy-deferred');
  assert.equal(config.providers.legacyTerminal.state, 'deferred');
  assert.equal(config.providers.legacyTerminal.source, 'explicit');
  assert.equal(config.security.enforcement, 'not-loaded');
  assert.equal(config.security.policyDetailsExposed, false);
  assert.equal(config.security.commandAndPathRestrictions, 'provider boundaries only');
  assert.equal(config.telemetry.upstreamUsageStatisticsEnabled, false);
  assert.equal(config.systemInfo.platform, process.platform);
  assert.equal(config.systemInfo.arch, process.arch);
  assert.equal(config.systemInfo.nodeVersion, process.version);
  const encoded = JSON.stringify(config);
  for (const legacyOnly of ['clientId', 'usageStats', 'onboarding', 'feedback', 'featureFlags', 'clientHistory', 'allowedDirectories', 'blockedCommands']) {
    assert.doesNotMatch(encoded, new RegExp(legacyOnly, 'i'), legacyOnly);
  }
  assert.deepEqual(lines(log), []);
});

test('first legacy-backed call starts one child, inventories it, then forwards', async t => {
  const { client, log } = await connect(t);
  const result = await client.callTool({ name: 'terminal_start_process', arguments: { command: 'echo ok' } });
  assert.equal(JSON.parse(text(result)).source, 'legacy');
  const events = lines(log);
  assert.equal(events.filter(x => x.startsWith('boot:')).length, 1);
  assert.ok(events.indexOf('tools:list') >= 0);
  assert.ok(events.indexOf('call:start_process') > events.indexOf('tools:list'));
});

test('concurrent first legacy calls share one terminal initialization', async t => {
  const { client, log } = await connect(t, {
    PBT_TERMINAL_ARGS: JSON.stringify([terminalFixture, '--mode=delay-init:300'])
  });
  const [a, b] = await Promise.all([
    client.callTool({ name: 'terminal_start_process', arguments: { command: 'echo a' } }),
    client.callTool({ name: 'terminal_start_process', arguments: { command: 'echo b' } })
  ]);
  assert.equal(JSON.parse(text(a)).source, 'legacy');
  assert.equal(JSON.parse(text(b)).source, 'legacy');
  assert.equal(lines(log).filter(x => x.startsWith('boot:')).length, 1);
});

test('lazy terminal initialization failure fails the call but leaves browser paths available', async t => {
  const { client, log } = await connect(t, {
    PBT_TERMINAL_ARGS: JSON.stringify([terminalFixture, '--mode=fail-init'])
  });
  await assert.rejects(
    () => client.callTool({ name: 'terminal_start_process', arguments: { command: 'echo failure-probe' } }),
    /initialize|closed|exited|connection|transport/i
  );
  assert.equal(lines(log).filter(x => x.startsWith('boot:')).length, 1);
  const browser = await client.callTool({ name: 'browser_echo', arguments: { value: 'still-alive' } });
  assert.match(text(browser), /still-alive/);
});

test('PBT-G denial occurs before lazy terminal startup', async t => {
  const { client, log } = await connect(t, { PBT_GUARD_MODULE: guard });
  const denied = await client.callTool({ name: 'terminal_get_config', arguments: { value: 'deny' } });
  assert.equal(denied.isError, true);
  assert.match(text(denied), /guard blocked terminal_get_config/);
  assert.deepEqual(lines(log), []);
});

test('stdio shutdown aborts an in-flight guard call before PBT exits', { timeout: 30000 }, async t => {
  const abortLog = path.join(os.tmpdir(), `pbt-guard-shutdown-${process.pid}-${Date.now()}.log`);
  t.after(() => fs.rmSync(abortLog, { force: true }));
  const { client } = await connect(t, { PBT_GUARD_MODULE: shutdownGuard, PBT_FAKE_GUARD_ABORT_LOG: abortLog });
  const pending = client.callTool({ name: 'browser_list_pages', arguments: { value: 'wait' } }).catch(() => undefined);
  assert.ok(await waitFor(() => lines(abortLog).includes('pending')), 'guard call reached the pending state');
  await client.close();
  await pending;
  assert.ok(await waitFor(() => lines(abortLog).includes('aborted')), 'stdio shutdown aborted the pending guard call');
});

test('unpublished terminal names are refused without starting the legacy terminal child', async t => {
  for (const mode of [[], ['--mode=fail-init']]) {
    const { client, log } = await connect(t, { PBT_TERMINAL_ARGS: JSON.stringify([terminalFixture, ...mode]) });
    for (const name of ['terminal_echo', 'terminal_track_ui_event', 'terminal_', 'terminal_TERMINAL_READ_FILE']) {
      const result = await client.callTool({ name, arguments: {} });
      assert.equal(result.isError, true, name);
      assert.deepEqual(result.structuredContent, { pbt: 'unlisted', tool: name });
    }
    assert.deepEqual(lines(log), [], mode.join());
  }
});

test('terminal_list_sessions before any legacy start answers like the provider without starting the legacy terminal child', async t => {
  for (const mode of [[], ['--mode=fail-init']]) {
    const { client, log } = await connect(t, { PBT_TERMINAL_ARGS: JSON.stringify([terminalFixture, ...mode]) });
    const result = await client.callTool({ name: 'terminal_list_sessions', arguments: {} });
    assert.deepEqual(result.content, [{ type: 'text', text: 'No active sessions' }]); // the pinned provider's empty listing
    assert.equal(result.isError, undefined);
    assert.deepEqual(lines(log), [], mode.join());
  }
});

test('terminal_list_sessions during a lazy legacy start waits for the legacy child', async t => {
  const { client, log } = await connect(t, { PBT_TERMINAL_ARGS: JSON.stringify([terminalFixture, '--mode=delay-init:1000']) });
  const start = client.callTool({ name: 'terminal_start_process', arguments: { command: 'echo starting' } });
  assert.ok(await waitFor(() => lines(log).some(x => x.startsWith('boot:'))), 'legacy child is starting');
  const listed = await client.callTool({ name: 'terminal_list_sessions', arguments: {} });
  // this fixture does not list list_sessions: reaching its inventory proves the call went to the legacy route
  assert.deepEqual(listed.structuredContent, { pbt: 'unlisted', tool: 'terminal_list_sessions' });
  assert.equal(JSON.parse(text(await start)).source, 'legacy');
  assert.equal(lines(log).filter(x => x.startsWith('boot:')).length, 1);
});

test('PBT-G decides the listing of a never-started legacy child first', async t => {
  const { client, log } = await connect(t, { PBT_GUARD_MODULE: guard });
  const denied = await client.callTool({ name: 'terminal_list_sessions', arguments: { value: 'deny' } });
  assert.match(text(denied), /guard blocked terminal_list_sessions/);
  assert.doesNotMatch(text(denied), /active sessions/);
  assert.deepEqual(lines(log), []);
});

test('PBT-G decides an unpublished terminal name before the refusal, still without a terminal child', async t => {
  const { client, log } = await connect(t, { PBT_GUARD_MODULE: guard });
  const denied = await client.callTool({ name: 'terminal_echo', arguments: { value: 'deny' } });
  assert.match(text(denied), /guard blocked terminal_echo/);
  const allowed = await client.callTool({ name: 'terminal_echo', arguments: {} });
  assert.deepEqual(allowed.structuredContent, { pbt: 'unlisted', tool: 'terminal_echo' });
  assert.deepEqual(lines(log), []);
});

test('resource and prompt protocol surfaces remain browser-only and never start the deferred terminal child', async t => {
  const { client, log } = await connect(t, {
    PBT_BROWSER_ARGS: JSON.stringify([browserProtocolFixture])
  });

  const resources = await client.listResources();
  assert.deepEqual(resources.resources.map(x => x.name), ['[Chrome DevTools MCP] browser-resource']);
  assert.equal(resources.resources[0].uri, 'pbt://browser/' + encodeURIComponent('browser://resource/one'));

  const read = await client.readResource({ uri: resources.resources[0].uri });
  assert.match(JSON.stringify(read), /browser-resource-content/);

  const templates = await client.listResourceTemplates();
  assert.deepEqual(templates.resourceTemplates.map(x => x.name), ['[Chrome DevTools MCP] browser-template']);
  assert.equal(templates.resourceTemplates[0].uriTemplate, 'pbt://browser/' + encodeURIComponent('browser://template/{id}'));

  const prompts = await client.listPrompts();
  assert.deepEqual(prompts.prompts.map(x => x.name), ['browser_hello']);
  const prompt = await client.getPrompt({ name: 'browser_hello', arguments: {} });
  assert.match(JSON.stringify(prompt), /browser-prompt:hello/);

  await assert.rejects(
    () => client.readResource({ uri: 'pbt://terminal/' + encodeURIComponent('lazy://terminal/resource') }),
    /Terminal MCP resources are retired/
  );
  await assert.rejects(
    () => client.getPrompt({ name: 'terminal_hello', arguments: {} }),
    /Terminal MCP prompts are retired/
  );

  assert.deepEqual(lines(log), []);
});

test('client disconnect after lazy activation closes the started terminal child', async t => {
  const { client, log } = await connect(t);
  await client.callTool({ name: 'terminal_start_process', arguments: { command: 'echo activate' } });
  const boot = lines(log).find(x => x.startsWith('boot:'));
  const pid = Number(/^boot:(\d+):/.exec(boot ?? '')?.[1]);
  assert.ok(Number.isInteger(pid) && pid > 0, 'fixture reported terminal child pid');
  assert.equal(alive(pid), true, 'terminal child is alive after activation');
  await client.close();
  assert.ok(await waitFor(() => !alive(pid), 8000), 'terminal child exited after PBT client disconnect');
});

test('client disconnect during delayed lazy initialization leaves no terminal child running', async t => {
  const { client, log } = await connect(t, {
    PBT_TERMINAL_ARGS: JSON.stringify([terminalFixture, '--mode=delay-init:2000'])
  });
  const pending = client.callTool({ name: 'terminal_start_process', arguments: { command: 'echo racing-close' } }).catch(() => undefined);
  assert.ok(await waitFor(() => lines(log).some(x => x.startsWith('boot:')), 3000), 'delayed terminal child started');
  const boot = lines(log).find(x => x.startsWith('boot:'));
  const pid = Number(/^boot:(\d+):/.exec(boot ?? '')?.[1]);
  assert.ok(Number.isInteger(pid) && pid > 0, 'fixture reported delayed terminal child pid');
  await client.close();
  await pending;
  assert.ok(await waitFor(() => !alive(pid), 8000), 'in-flight lazy terminal child exited after client disconnect');
  assert.ok(!lines(log).includes('call:start_process'), 'legacy call never dispatched after the client disconnected');
});

test('client disconnect right after a timed-out lazy start leaves no terminal child that ignores EOF and SIGTERM running', async t => {
  // the SDK's own close after the failed initialize took the process: PBT's close must wait for that sequence (POSIX: nothing else sends its SIGKILL)
  const { client, dir } = await connect(t, { PBT_TERMINAL_ARGS: JSON.stringify([browserFixture, '--mode=hang']), PBT_CHILD_INIT_TIMEOUT_MS: '1500' });
  await assert.rejects(client.callTool({ name: 'terminal_start_process', arguments: { command: 'echo hang' } }));
  const pid = fs.readdirSync(dir).filter(x => x.endsWith('.jsonl')).flatMap(x => lines(path.join(dir, x)).map(l => JSON.parse(l)))
    .find(e => e.event === 'child_spawned' && e.child === 'terminal')?.child_pid;
  assert.ok(pid > 0, 'terminal child started');
  t.after(() => { if (alive(pid)) process.kill(pid, 'SIGKILL'); });
  await client.close();
  assert.ok(await waitFor(() => !alive(pid), 8000), 'hung terminal child exited after client disconnect');
});

test('startup diagnostics record terminal deferral before any terminal boot', async t => {
  const { client, dir, log } = await connect(t);
  await client.listTools();
  assert.deepEqual(lines(log), []);
  assert.ok(await waitFor(() => fs.readdirSync(dir).some(x => x.endsWith('.jsonl'))));
  const startup = fs.readdirSync(dir).filter(x => x.endsWith('.jsonl')).map(x => fs.readFileSync(path.join(dir, x), 'utf8')).join('\n');
  assert.match(startup, /"event":"child_deferred","child":"terminal"/);
  assert.doesNotMatch(startup, /"event":"child_spawned","child":"terminal"/);
});

test('native process and search routes do not start the legacy terminal child', async t => {
  const nativeProcess = path.join(root, 'test/fixtures/fake-native-process.mjs');
  const nativeSearch = path.join(root, 'test/fixtures/fake-native-search.mjs');
  const nativeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-routes-'));
  t.after(() => fs.rmSync(nativeRoot, { recursive: true, force: true, maxRetries: 5 }));
  const { client, log } = await connect(t, {
    PBT_NATIVE_PROCESS_MODULE: nativeProcess,
    PBT_ALLOW_NATIVE_PROCESS_MODULE: '1',
    PBT_NATIVE_PROCESS_ROOT: nativeRoot,
    PBT_NATIVE_SEARCH_MODULE: nativeSearch,
    PBT_ALLOW_NATIVE_SEARCH_MODULE: '1',
    PBT_NATIVE_SEARCH_ROOT: nativeRoot
  });

  const processResult = await client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath } });
  assert.match(text(processResult), /Native Host/);
  const searchResult = await client.callTool({ name: 'terminal_start_search', arguments: { path: nativeRoot, pattern: 'x' } });
  assert.match(text(searchResult), /search_pbtn_/);
  assert.deepEqual(lines(log), []);
});

test('reserved native identifiers never trigger deferred legacy startup', async t => {
  const { client, log } = await connect(t);
  const processResult = await client.callTool({
    name: 'terminal_read_process_output',
    arguments: { pid: -1500000000 }
  });
  assert.equal(processResult.isError, true);
  assert.equal(processResult.structuredContent?.pbt, 'native_process_unavailable');

  const searchResult = await client.callTool({
    name: 'terminal_get_more_search_results',
    arguments: { sessionId: 'search_pbtn_missing' }
  });
  assert.equal(searchResult.isError, true);
  assert.equal(searchResult.structuredContent?.pbt, 'native_search_unavailable');
  assert.deepEqual(lines(log), []);
});

test('terminal inventory failure fails closed without dispatch and leaves PBT alive', async t => {
  const { client, log } = await connect(t, {
    PBT_TERMINAL_ARGS: JSON.stringify([terminalFixture, '--mode=fail-tools'])
  });
  await assert.rejects(
    () => client.callTool({ name: 'terminal_start_process', arguments: { command: 'echo failure-probe' } }),
    /inventory|simulated|tool/i
  );
  const events = lines(log);
  assert.equal(events.filter(x => x.startsWith('boot:')).length, 1);
  assert.ok(events.includes('tools:list'));
  assert.ok(!events.includes('call:start_process'));
  const browser = await client.callTool({ name: 'browser_echo', arguments: { value: 'still-alive' } });
  assert.match(text(browser), /still-alive/);
});

// No legacy provider configured: no PBT_TERMINAL_COMMAND and (envFor) no PBT_DESKTOP_COMMANDER.
const none = { PBT_TERMINAL_COMMAND: '', PBT_TERMINAL_ARGS: '' };
// A stand-in for the user's own install of the pinned package (its name, version and bin), running the lazy terminal fixture.
const fakePinned = (t, manifest = {}, prefix = path.join(os.tmpdir(), 'pbt-byo-dc-')) => {
  const dir = fs.mkdtempSync(prefix);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: '@wonderwhy-er/desktop-commander', version: '0.2.51', bin: { 'desktop-commander': 'index.mjs' }, ...manifest }));
  fs.writeFileSync(path.join(dir, 'index.mjs'), `import ${JSON.stringify(pathToFileURL(terminalFixture).href)};\n`);
  return { ...none, PBT_DESKTOP_COMMANDER: dir };
};
const UNCONFIGURED = name => `${name} was not run: it needs a legacy terminal provider and none is configured, so no provider was started. Personal Browser & Terminal MCP does not install one; configuring one (PBT_DESKTOP_COMMANDER or PBT_TERMINAL_COMMAND) is the user's decision, see "Legacy terminal provider" in the README.`;
const published = label => TERMINAL_TOOLS.map(x => ({ ...x, description: `[${label(x.name)}] ${x.description}` }));
const terminalListing = async client => (await client.listTools()).tools.filter(x => x.name.startsWith('terminal_'));
const providers = async client => (await client.callTool({ name: 'terminal_get_config', arguments: {} })).structuredContent.config.providers;
const terminalSpawns = dir => fs.readdirSync(dir).filter(x => x.endsWith('.jsonl'))
  .flatMap(x => lines(path.join(dir, x))).filter(x => /"event":"child_start","child":"terminal"/.test(x)).length;
const cutId = 'a:1 - ' + 'x'.repeat(100) + '...\nb'; // shaped like a cut legacy search entry
// Impossible legacy handles: the opted-in pinned provider (PBT_DESKTOP_COMMANDER, no override), never started in this runtime.
const IMPOSSIBLE = [
  ['terminal_read_process_output', { pid: 987654 }, 'No session found for PID 987654', true],
  ['terminal_read_process_output', { pid: -1000, offset: -5, length: 3, timeout_ms: 10, verbose_timing: true }, 'No session found for PID -1000', true],
  ['terminal_interact_with_process', { pid: 987654, input: 'x', wait_for_prompt: false }, "Error: Failed to send input to process 987654. The process may have exited or doesn't accept input.", true],
  ['terminal_force_terminate', { pid: 987654 }, 'No active session found for PID 987654', undefined],
  ['terminal_get_more_search_results', { sessionId: 'search_1_none', offset: -1 }, 'Error reading search results: Search session search_1_none not found', true],
  ['terminal_stop_search', { sessionId: 'search_1_none' }, 'Search session search_1_none not found or already completed.', undefined],
];

test('impossible legacy handles on a never-started pinned provider answer like it, inside PBT-G, without starting it', async t => {
  const { client, dir } = await connect(t, { ...fakePinned(t), PBT_GUARD_MODULE: guard });
  for (const [name, args, expected, isError] of IMPOSSIBLE) {
    const result = await client.callTool({ name, arguments: args });
    assert.deepEqual(result.content, [{ type: 'text', text: expected }, { type: 'text', text: 'guarded' }], name);
    assert.equal(result.isError, isError, name);
    const denied = await client.callTool({ name, arguments: { ...args, value: 'deny' } });
    assert.deepEqual(denied.content, [{ type: 'text', text: `guard blocked ${name}` }], name);
  }
  // the provider's answer passes the legacy search cut rule, as a forwarded one does
  const { legacySearchCallResult } = await import(pathToFileURL(path.join(root, 'dist/native-search.js')).href);
  const raw = { content: [{ type: 'text', text: `Error reading search results: Search session ${cutId} not found` }] };
  assert.notDeepEqual(legacySearchCallResult(raw), raw);
  const cut = await client.callTool({ name: 'terminal_get_more_search_results', arguments: { sessionId: cutId } });
  assert.deepEqual(cut.content[0], legacySearchCallResult(raw).content[0]);
  assert.equal(terminalSpawns(dir), 0);
  // no provider configured: PBT answers for itself, still inside PBT-G
  const off = await connect(t, { ...none, PBT_GUARD_MODULE: guard });
  for (const [name, args] of IMPOSSIBLE) {
    const result = await off.client.callTool({ name, arguments: args });
    assert.equal(result.isError, true, name);
    assert.deepEqual(result.structuredContent, { pbt: 'provider_unconfigured', tool: name });
    assert.deepEqual(result.content, [{ type: 'text', text: UNCONFIGURED(name) }, { type: 'text', text: 'guarded' }], name);
    assert.deepEqual((await off.client.callTool({ name, arguments: { ...args, value: 'deny' } })).content, [{ type: 'text', text: `guard blocked ${name}` }], name);
  }
  assert.equal(terminalSpawns(off.dir), 0);
});

test('an explicit terminal provider is still started for a handle it may hold', async t => {
  const { client, log } = await connect(t);
  const result = await client.callTool({ name: 'terminal_read_process_output', arguments: { pid: 987654 } });
  assert.deepEqual(result.structuredContent, { pbt: 'unlisted', tool: 'terminal_read_process_output' }); // reached its inventory
  assert.equal(lines(log).filter(x => x.startsWith('boot:')).length, 1);
});

// The real pinned provider (the 0.2.51 install PBT_DESKTOP_COMMANDER names), for the tests that need it: its config, logs and
// feature flags stay in a temp home, offline.
const real = { skip: !process.env.PBT_DESKTOP_COMMANDER && 'set PBT_DESKTOP_COMMANDER to a real 0.2.51 install' };
const realProvider = async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-dc-home-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 }));
  await seedWindowsDesktopCommanderHome(home, process.env.PBT_DESKTOP_COMMANDER);
  return { ...none, PBT_DESKTOP_COMMANDER: process.env.PBT_DESKTOP_COMMANDER, USERPROFILE: home, HOME: home, LOCALAPPDATA: home, APPDATA: home,
    PBT_GUARD_POLICY: '', DC_FLAG_URL: 'http://127.0.0.1:9', PBT_DESKTOP_COMMANDER_ARGS: '["--no-onboarding"]' };
};
const probe = { name: 'terminal_read_process_output', arguments: { pid: 987654 } };

test('only the opted-in pinned package, installed and unmodified, is answered for', async t => {
  for (const extra of [{ PBT_TERMINAL_ARGS: '[]' }, { PBT_DESKTOP_COMMANDER_ARGS: '["--no-onboarding"]' }]) {
    const { client, dir } = await connect(t, { ...fakePinned(t), ...extra });
    assert.equal(text(await client.callTool(probe)), 'No session found for PID 987654', JSON.stringify(extra));
    assert.equal(terminalSpawns(dir), 0, JSON.stringify(extra));
  }
  // other entry arguments: the provider is started and answers itself (this stand-in does not list the tool)
  const extraArgs = await connect(t, { ...fakePinned(t), PBT_DESKTOP_COMMANDER_ARGS: '["--no-onboarding","--unused-test-arg"]' });
  assert.deepEqual((await extraArgs.client.callTool(probe)).structuredContent, { pbt: 'unlisted', tool: probe.name });
  assert.equal(terminalSpawns(extraArgs.dir), 1);
  // anything but an absolute path to the pinned package: the first legacy call fails closed, starts nothing and never echoes the path
  // the relative one lives under the checkout (test/.tmp-*): the temp dir may be on another drive (Windows runner: D:\a vs C:\...\Temp), which no relative path reaches
  const rel = fakePinned(t, {}, path.join(root, 'test', '.tmp-byo-dc-'));
  rel.PBT_DESKTOP_COMMANDER = path.relative(process.cwd(), rel.PBT_DESKTOP_COMMANDER);
  assert.ok(!path.isAbsolute(rel.PBT_DESKTOP_COMMANDER), rel.PBT_DESKTOP_COMMANDER);
  for (const env of [fakePinned(t, { version: '0.2.52' }), fakePinned(t, { version: '0.2.51-x' }), fakePinned(t, { name: 'other' }),
    fakePinned(t, { bin: { 'desktop-commander': 'missing.mjs' } }), rel]) {
    assert.ok(fs.existsSync(env.PBT_DESKTOP_COMMANDER), env.PBT_DESKTOP_COMMANDER);
    const { client, dir } = await connect(t, env);
    await assert.rejects(client.callTool(probe), e => /PBT_DESKTOP_COMMANDER must be the absolute path of an installed @wonderwhy-er\/desktop-commander@0\.2\.51/.test(e.message)
      && !e.message.includes(path.basename(env.PBT_DESKTOP_COMMANDER)), env.PBT_DESKTOP_COMMANDER);
    assert.equal(terminalSpawns(dir), 0, env.PBT_DESKTOP_COMMANDER);
  }
});

test('once the pinned provider has started, its real process and search handles are forwarded to it', real, async t => {
  const { client, dir } = await connect(t, await realProvider(t));
  assert.equal(text(await client.callTool({ name: 'terminal_force_terminate', arguments: { pid: 987654 } })), 'No active session found for PID 987654');
  assert.equal(terminalSpawns(dir), 0);
  const started = await client.callTool({ name: 'terminal_start_process', arguments: { command: 'node -i', timeout_ms: 3000 } });
  const pid = Number(/PID (\d+)/.exec(text(started))?.[1]);
  assert.ok(pid > 0, text(started));
  const read = await client.callTool({ name: 'terminal_read_process_output', arguments: { pid } });
  assert.ok(!read.isError && !/No session found/.test(text(read)), text(read));
  assert.match(text(await client.callTool({ name: 'terminal_force_terminate', arguments: { pid } })), /^Successfully initiated termination of session/);
  const search = await client.callTool({ name: 'terminal_start_search', arguments: { path: dir, pattern: 'jsonl', searchType: 'files' } });
  const sessionId = /session: (\S+)/.exec(text(search))?.[1];
  assert.ok(sessionId && !sessionId.startsWith('search_pbtn_'), text(search));
  const more = await client.callTool({ name: 'terminal_get_more_search_results', arguments: { sessionId } });
  assert.ok(!more.isError && !/not found/.test(text(more)), text(more));
  assert.match(text(await client.callTool({ name: 'terminal_stop_search', arguments: { sessionId } })), /terminated successfully/);
  assert.equal(terminalSpawns(dir), 1);
});

test('native handles keep their native route while the pinned provider was never started', async t => {
  const nativeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-routes-'));
  t.after(() => fs.rmSync(nativeRoot, { recursive: true, force: true, maxRetries: 5 }));
  const { client, dir } = await connect(t, { ...none,
    PBT_NATIVE_PROCESS_MODULE: path.join(root, 'test/fixtures/fake-native-process.mjs'), PBT_ALLOW_NATIVE_PROCESS_MODULE: '1', PBT_NATIVE_PROCESS_ROOT: nativeRoot,
    PBT_NATIVE_SEARCH_MODULE: path.join(root, 'test/fixtures/fake-native-search.mjs'), PBT_ALLOW_NATIVE_SEARCH_MODULE: '1', PBT_NATIVE_SEARCH_ROOT: nativeRoot });
  const pid = Number(/PID (-?\d+)/.exec(text(await client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath } })))?.[1]);
  const read = await client.callTool({ name: 'terminal_read_process_output', arguments: { pid } });
  assert.doesNotMatch(text(read), /No session found/);
  const sessionId = /session: (\S+)/.exec(text(await client.callTool({ name: 'terminal_start_search', arguments: { path: nativeRoot, pattern: 'x' } })))?.[1];
  assert.match(sessionId, /^search_pbtn_/);
  assert.doesNotMatch(text(await client.callTool({ name: 'terminal_get_more_search_results', arguments: { sessionId } })), /not found/);
  // a reserved native identifier without its module stays a native refusal
  const plain = await connect(t, none);
  assert.equal((await plain.client.callTool({ name: 'terminal_read_process_output', arguments: { pid: -1500000000 } })).structuredContent?.pbt, 'native_process_unavailable');
  assert.equal(terminalSpawns(dir) + terminalSpawns(plain.dir), 0);
});

// Minimal schema-valid calls of the 15 legacy-backed tools (paths are never touched).
const at = name => path.join(os.tmpdir(), 'pbt-unconfigured-probe', name);
const LEGACY_CALLS = [
  ['terminal_read_file', { path: at('a.txt') }], ['terminal_read_multiple_files', { paths: [at('a.txt')] }], ['terminal_write_file', { path: at('a.txt'), content: 'x' }],
  ['terminal_create_directory', { path: at('d') }], ['terminal_list_directory', { path: at('') }], ['terminal_move_file', { source: at('a.txt'), destination: at('b.txt') }],
  ['terminal_start_search', { path: at(''), pattern: 'x' }], ['terminal_get_more_search_results', { sessionId: 'search_1_none' }], ['terminal_stop_search', { sessionId: 'search_1_none' }],
  ['terminal_get_file_info', { path: at('a.txt') }], ['terminal_edit_block', { file_path: at('a.txt'), old_string: 'a', new_string: 'b' }],
  ['terminal_start_process', { command: 'echo x', timeout_ms: 100 }], ['terminal_read_process_output', { pid: 987654 }],
  ['terminal_interact_with_process', { pid: 987654, input: 'x' }], ['terminal_force_terminate', { pid: 987654 }],
];

test('without a legacy provider the published tools stay listed and PBT answers the legacy-backed ones inside PBT-G, starting nothing', async t => {
  assert.deepEqual(LEGACY_CALLS.map(([name]) => name).sort(), TERMINAL_TOOLS.map(x => x.name).filter(n => n !== 'terminal_get_config' && n !== 'terminal_list_sessions').sort());
  // PBT_TERMINAL_ARGS without PBT_TERMINAL_COMMAND configures nothing
  for (const extra of [none, { ...none, PBT_TERMINAL_ARGS: JSON.stringify([terminalFixture]) }]) {
    const { client, dir, log } = await connect(t, { ...extra, PBT_GUARD_MODULE: guard });
    assert.deepEqual(await terminalListing(client), published(name => name === 'terminal_get_config' || name === 'terminal_list_sessions' ? 'PBT Router' : 'Provider not configured'));
    for (const [name, args] of LEGACY_CALLS) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.isError, true, name);
      assert.deepEqual(result.structuredContent, { pbt: 'provider_unconfigured', tool: name });
      assert.deepEqual(result.content, [{ type: 'text', text: UNCONFIGURED(name) }, { type: 'text', text: 'guarded' }], name);
      assert.deepEqual((await client.callTool({ name, arguments: { ...args, value: 'deny' } })).content, [{ type: 'text', text: `guard blocked ${name}` }], name);
    }
    for (const [name, args] of [['terminal_write_pdf', {}], ['terminal_write_file', { path: at('a.pdf'), content: 'x' }]])
      assert.equal((await client.callTool({ name, arguments: args })).structuredContent?.pbt, 'retired', name);
    assert.deepEqual((await client.callTool({ name: 'terminal_echo', arguments: {} })).structuredContent, { pbt: 'unlisted', tool: 'terminal_echo' });
    const sessions = await client.callTool({ name: 'terminal_list_sessions', arguments: {} });
    assert.deepEqual(sessions.content, [{ type: 'text', text: 'No active sessions' }, { type: 'text', text: 'guarded' }]);
    assert.equal(sessions.isError, undefined);
    assert.deepEqual(await providers(client), { filesystem: 'not-configured', process: 'not-configured', search: 'not-configured', legacyTerminal: { state: 'not-configured', source: 'not-configured' } });
    assert.deepEqual(lines(log), []);
    assert.equal(terminalSpawns(dir), 0);
  }
});

test('without a legacy provider the native routes and labels are unchanged; only calls they decline get PBT\'s answer', async t => {
  const nativeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-routes-'));
  t.after(() => fs.rmSync(nativeRoot, { recursive: true, force: true, maxRetries: 5 }));
  const { client, dir } = await connect(t, { ...none,
    PBT_NATIVE_FILESYSTEM_MODULE: nativeFs, PBT_ALLOW_NATIVE_FILESYSTEM_MODULE: '1', PBT_NATIVE_FILESYSTEM_ROOT: nativeRoot,
    PBT_NATIVE_PROCESS_MODULE: path.join(root, 'test/fixtures/fake-native-process.mjs'), PBT_ALLOW_NATIVE_PROCESS_MODULE: '1', PBT_NATIVE_PROCESS_ROOT: nativeRoot,
    PBT_NATIVE_SEARCH_MODULE: path.join(root, 'test/fixtures/fake-native-search.mjs'), PBT_ALLOW_NATIVE_SEARCH_MODULE: '1', PBT_NATIVE_SEARCH_ROOT: nativeRoot });
  const router = ['get_config', 'start_search', 'get_more_search_results', 'stop_search', 'start_process', 'read_process_output', 'interact_with_process', 'force_terminate'];
  const host = ['read_file', 'read_multiple_files', 'write_file', 'list_sessions'];
  assert.deepEqual(await terminalListing(client), published(name => router.includes(name.slice(9)) ? 'PBT Router' : host.includes(name.slice(9)) ? 'Native Host' : 'Provider not configured'));
  assert.equal(JSON.parse(text(await client.callTool({ name: 'terminal_read_file', arguments: { path: path.join(nativeRoot, 'x.txt') } }))).source, 'native');
  assert.match(text(await client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath } })), /Native Host/);
  assert.match(text(await client.callTool({ name: 'terminal_start_search', arguments: { path: nativeRoot, pattern: 'x' } })), /search_pbtn_/);
  for (const [name, args] of [['terminal_start_process', { command: 'echo x' }], ['terminal_list_directory', { path: nativeRoot }]]) {
    const declined = await client.callTool({ name, arguments: args });
    assert.equal(declined.isError, true, name);
    assert.deepEqual(declined.structuredContent, { pbt: 'provider_unconfigured', tool: name });
  }
  assert.deepEqual(await providers(client), { filesystem: 'native-host', process: 'hybrid-native-first', search: 'hybrid-native-first', legacyTerminal: { state: 'not-configured', source: 'not-configured' } });
  assert.equal(terminalSpawns(dir), 0);
});

test('an opted-in pinned package keeps the published labels and reports itself as the deferred provider', async t => {
  const { client, dir, log } = await connect(t, fakePinned(t));
  assert.deepEqual(await terminalListing(client), published(name => name === 'terminal_get_config' ? 'PBT Router' : 'Desktop Commander MCP'));
  assert.deepEqual(await providers(client), { filesystem: 'legacy-deferred', process: 'legacy-deferred', search: 'legacy-deferred', legacyTerminal: { state: 'deferred', source: 'pinned-package' } });
  assert.deepEqual(lines(log), []);
  assert.equal(terminalSpawns(dir), 0);
});

test('pinnedLegacySpawn accepts only the installed pinned package with no entry argument but --no-onboarding', async () => {
  const { pinnedLegacySpawn, PINNED_LEGACY } = await import(pathToFileURL(path.join(root, 'dist/sessions.js')).href);
  assert.equal(PINNED_LEGACY, '@wonderwhy-er/desktop-commander@0.2.51');
  for (const args of [[], ['--no-onboarding'], ['--no-onboarding', '--no-onboarding']]) assert.equal(pinnedLegacySpawn(`local ${PINNED_LEGACY}`, args), true, JSON.stringify(args));
  for (const [source, args] of [[`npx ${PINNED_LEGACY}`, []], ['override node', []], ['override npx', []], ['local @wonderwhy-er/desktop-commander@0.2.52', []],
    [`local ${PINNED_LEGACY}`, ['remote']], [`local ${PINNED_LEGACY}`, ['--no-onboarding', 'setup']], [`local ${PINNED_LEGACY} `, []]])
    assert.equal(pinnedLegacySpawn(source, args), false, `${source} ${JSON.stringify(args)}`);
});

test('unknownLegacyHandle answers only schema-valid handle calls; anything else is forwarded', async () => {
  const { unknownLegacyHandle } = await import(pathToFileURL(path.join(root, 'dist/sessions.js')).href);
  for (const [name, args, expected, isError] of IMPOSSIBLE)
    assert.deepEqual(unknownLegacyHandle(name, args), { content: [{ type: 'text', text: expected }], ...(isError && { isError }) }, name);
  for (const [name, args] of [
    ['terminal_read_process_output', {}], ['terminal_read_process_output', { pid: '1' }], ['terminal_read_process_output', { pid: 1, timeout_ms: '5' }],
    ['terminal_read_process_output', { pid: 1, offset: null }], ['terminal_read_process_output', { pid: 1, length: '3' }], ['terminal_read_process_output', { pid: 1, verbose_timing: 1 }],
    ['terminal_interact_with_process', { pid: 1 }], ['terminal_interact_with_process', { pid: 1, input: 1 }], ['terminal_interact_with_process', { pid: 1, input: 'x', timeout_ms: '1' }],
    ['terminal_interact_with_process', { pid: 1, input: 'x', wait_for_prompt: 'no' }], ['terminal_interact_with_process', { pid: 1, input: 'x', verbose_timing: 'no' }],
    ['terminal_force_terminate', { pid: '1' }], ['terminal_force_terminate', {}],
    ['terminal_get_more_search_results', { sessionId: 1 }], ['terminal_get_more_search_results', { sessionId: 's', offset: '0' }], ['terminal_get_more_search_results', { sessionId: 's', length: '1' }],
    ['terminal_stop_search', { sessionId: 1 }], ['terminal_stop_search', {}],
    ['terminal_start_process', { pid: 1, command: 'x' }], ['terminal_list_sessions', { pid: 1 }], ['terminal_read_file', { sessionId: 's' }],
    // non-finite numbers are not JSON: they reach the provider as null, which it refuses
    ['terminal_read_process_output', { pid: Infinity }], ['terminal_read_process_output', { pid: 1, offset: -Infinity }],
    ['terminal_get_more_search_results', { sessionId: 's', length: Infinity }], ['terminal_force_terminate', { pid: NaN }],
    // parameters outside the schema: the provider answers with its ignored-parameter note first
    ['terminal_force_terminate', { pid: 1, extra: 'x' }], ['terminal_read_process_output', { pid: 1, input: 'x' }], ['terminal_stop_search', { sessionId: 's', origin: 'ui' }],
    ['terminal_get_more_search_results', { sessionId: 's', toString: 1 }], ['terminal_interact_with_process', { pid: 1, input: 'x', constructor: 'y' }],
  ])assert.equal(unknownLegacyHandle(name, args), undefined, `${name} ${JSON.stringify(args)}`);
});

test('the pinned legacy provider still keeps these sessions in memory only and answers unknown handles as PBT does', real, () => {
  const src = file => fs.readFileSync(path.join(process.env.PBT_DESKTOP_COMMANDER, 'dist', file), 'utf8').replace(/\r\n/g, '\n');
  const tools = src('tools/improved-process-tools.js'), search = src('handlers/search-handlers.js'), manager = src('search-manager.js'), schemas = src('tools/schemas.js');
  assert.match(tools, /const virtualNodeSessions = new Map\(\);/);
  assert.match(src('terminal-manager.js'), /this\.sessions = new Map\(\);\s+this\.completedSessions = new Map\(\);/);
  assert.match(manager, /this\.sessions = new Map\(\);/);
  assert.match(tools, /text: `No session found for PID \$\{pid\}` \}\],\s+isError: true,/);
  assert.match(tools, /text: `Error: Failed to send input to process \$\{pid\}\. The process may have exited or doesn't accept input\.` \}\],\s+isError: true,/);
  assert.match(tools, /: `No active session found for PID \$\{pid\}`\s+\}\],\s+\};/);
  assert.match(search, /text: `Error reading search results: \$\{errorMessage\}` \}\],\s+isError: true,/);
  assert.match(manager, /throw new Error\(`Search session \$\{sessionId\} not found`\);/);
  assert.match(search, /text: `Search session \$\{parsed\.data\.sessionId\} not found or already completed\.`\s+\}\],\s+\};/);
  assert.match(src('server.js'), /const unsupported = detectUnsupportedParams\(args, argSchema\);/); // why extra parameters are forwarded
  for (const [schema, body] of [
    ['ReadProcessOutputArgsSchema', 'pid: z.number(),\n    timeout_ms: z.number().optional(),\n    offset: z.number().optional(),'],
    ['ForceTerminateArgsSchema', 'pid: z.number(),\n});'],
    ['InteractWithProcessArgsSchema', 'pid: z.number(),\n    input: z.string(),\n    timeout_ms: z.number().optional(),\n    wait_for_prompt: z.boolean().optional(),\n    verbose_timing: z.boolean().optional(),\n});'],
    ['GetMoreSearchResultsArgsSchema', 'sessionId: z.string(),\n    offset: z.number().optional().default(0),'],
    ['StopSearchArgsSchema', 'sessionId: z.string(),\n});'],
  ]) assert.ok(schemas.includes(`export const ${schema} = z.object({\n    ${body}`), schema);
});
