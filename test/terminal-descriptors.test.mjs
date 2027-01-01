// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP.
// The public terminal_* descriptors come from PBT's registry (src/terminal-tools.ts); the terminal child's live listing is
// only the forwarding allowlist. A legacy call is forwarded when the name is published AND the child lists it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { TERMINAL_TOOLS, TERMINAL_TOOL_NAMES } from '../dist/terminal-tools.js';
import { RETIRED_TERMINAL_TOOLS } from '../dist/retired.js';
import { NATIVE_FILESYSTEM_TOOLS } from '../dist/native-filesystem.js';
import { NATIVE_PROCESS_TOOLS } from '../dist/native-process.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = name => path.join(root, 'test/fixtures', name);
const baseline = JSON.parse(fs.readFileSync(fixture('terminal-interface-baseline.json'), 'utf8')); // current supported public terminal surface
const text = r => (r.content ?? []).map(c => c.text ?? '').join('\n');
const hints = a => Object.fromEntries(['readOnlyHint', 'destructiveHint', 'openWorldHint'].filter(k => k in a).map(k => [k, a[k]]));
const upstream = names => names.map(n => n.slice('terminal_'.length));

function setup(t, list, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-terminal-desc-')), childLog = path.join(dir, 'child.log');
  const closers = [];
  t.after(async () => { for (const close of closers.reverse()) await close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  const env = { ...process.env, PBT_TERMINAL_ENV_ALLOW: 'FAKE_TERMINAL_LOG FAKE_TERMINAL_LIST FAKE_TERMINAL_LIST_FAIL FAKE_TERMINAL_TEXT', PBT_LOG_DIR: dir, PBT_GUARD_MODULE: 'none', FAKE_TERMINAL_LOG: childLog, FAKE_TERMINAL_LIST: JSON.stringify(list),
    PBT_BROWSER_COMMAND: 'node', PBT_BROWSER_ARGS: JSON.stringify([fixture('fake-child.mjs')]), PBT_CHROME_ARGS: '[]',
    PBT_TERMINAL_COMMAND: 'node', PBT_TERMINAL_ARGS: JSON.stringify([fixture('fake-terminal-variant-child.mjs')]), PBT_DESKTOP_COMMANDER_ARGS: '[]',
    PBT_NATIVE_FILESYSTEM_MODULE: '', PBT_NATIVE_PROCESS_MODULE: '', ...extra };
  const connect = async (more = {}) => {
    const client = new Client({ name: 'terminal-desc-test', version: '1' }, { capabilities: {} });
    closers.push(() => client.close());
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'dist/index.js')], env: { ...env, ...more }, stderr: 'ignore' }));
    return client;
  };
  const dispatched = () => (fs.existsSync(childLog) ? fs.readFileSync(childLog, 'utf8') : '').split('\n').filter(Boolean);
  return { dir, connect, dispatched };
}
const terminal = async client => (await client.listTools()).tools.filter(x => x.name.startsWith('terminal_'));
const published = label => TERMINAL_TOOLS.map(x => ({ ...x, description: `[${label(x.name)}] ${x.description}` }));

test('registry parity: the current supported public terminal surface, PBT-authored text', () => {
  assert.deepEqual(TERMINAL_TOOLS.map(x => x.name), baseline.map(x => x.name), 'names and order');
  for (const [i, x] of TERMINAL_TOOLS.entries()) {
    assert.deepEqual(JSON.parse(JSON.stringify(x.inputSchema)), baseline[i].inputSchema, `${x.name} input schema`);
    assert.deepEqual(hints(x.annotations), baseline[i].hints, `${x.name} behavior hints`);
    assert.ok(x.description.length > 20 && !/Desktop ?Commander|"DC:/i.test(x.description), `${x.name}: own description`);
    assert.ok(Object.isFrozen(x) && !('_meta' in x));
  }
  for (const name of RETIRED_TERMINAL_TOOLS) assert.ok(!TERMINAL_TOOL_NAMES.has(name), `${name} stays retired`);
  for (const name of [...NATIVE_FILESYSTEM_TOOLS, ...NATIVE_PROCESS_TOOLS, 'terminal_list_sessions']) assert.ok(TERMINAL_TOOL_NAMES.has(name), `${name} is published`);
});

test('tools/list is deterministic: upstream order, text and schemas do not change the public terminal descriptors', async t => {
  const names = upstream([...TERMINAL_TOOL_NAMES]);
  const a = setup(t, names, { FAKE_TERMINAL_TEXT: 'alpha' }), b = setup(t, [...names].reverse(), { FAKE_TERMINAL_TEXT: 'bravo' });
  const first = await terminal(await a.connect()), second = await terminal(await b.connect());
  assert.deepEqual(first, published(name => name === 'terminal_get_config' ? 'PBT Router' : 'Desktop Commander MCP'));
  assert.deepEqual(second, first);
});

test('a failed upstream listing does not change the public descriptors, but nothing legacy-backed is forwarded', async t => {
  const s = setup(t, upstream([...TERMINAL_TOOL_NAMES]), { FAKE_TERMINAL_LIST_FAIL: '1' });
  const client = await s.connect();
  assert.deepEqual(await terminal(client), published(name => name === 'terminal_get_config' ? 'PBT Router' : 'Desktop Commander MCP'));
  assert.equal((await client.callTool({ name: 'terminal_get_config', arguments: {} })).structuredContent?.config?.product, 'personal-browser-terminal-mcp');
  await assert.rejects(client.callTool({ name: 'terminal_start_process', arguments: { command: 'echo probe' } }), /listing unavailable/);
  assert.deepEqual(s.dispatched(), []);
});

test('descriptor ownership vs forwarding allowlist: published AND live forwards; either alone is refused, undispatched', async t => {
  // live: one published tool, an unpublished upstream tool, a hidden handler name and a retired tool
  const s = setup(t, ['get_config', 'list_directory', 'echo', 'track_ui_event', 'write_pdf']);
  const client = await s.connect();
  const listed = (await terminal(client)).map(x => x.name);
  assert.deepEqual(listed, [...TERMINAL_TOOL_NAMES], 'public list = registry, not the live listing');
  assert.equal((await client.callTool({ name: 'terminal_get_config', arguments: {} })).structuredContent?.config?.product, 'personal-browser-terminal-mcp');
  assert.match(text(await client.callTool({ name: 'terminal_list_directory', arguments: { path: '.' } })), /"source":"legacy"/);
  for (const name of ['terminal_list_sessions', 'terminal_read_file', 'terminal_start_search']) { // published, not live
    const r = await client.callTool({ name, arguments: {} });
    assert.deepEqual(r.structuredContent, { pbt: 'unlisted', tool: name }, name);
  }
  for (const name of ['terminal_echo', 'terminal_track_ui_event']) { // live, not published
    const r = await client.callTool({ name, arguments: {} });
    assert.deepEqual(r.structuredContent, { pbt: 'unlisted', tool: name }, name);
  }
  assert.deepEqual((await client.callTool({ name: 'terminal_write_pdf', arguments: {} })).structuredContent, { pbt: 'retired', tool: 'terminal_write_pdf' });
  assert.deepEqual(s.dispatched(), ['list_directory']);
});

test('Native Host and hybrid PBT Router labels are deterministic, also for tools the child does not list', async t => {
  const s = setup(t, ['get_config']), ws = path.join(s.dir, 'ws'); fs.mkdirSync(ws);
  const client = await s.connect({
    PBT_NATIVE_FILESYSTEM_MODULE: fixture('fake-native-filesystem.mjs'), PBT_ALLOW_NATIVE_FILESYSTEM_MODULE: '1', PBT_NATIVE_FILESYSTEM_ROOT: ws,
    PBT_NATIVE_PROCESS_MODULE: fixture('fake-native-process.mjs'), PBT_ALLOW_NATIVE_PROCESS_MODULE: '1', PBT_NATIVE_PROCESS_ROOT: ws });
  const native = new Set(['terminal_read_file', 'terminal_read_multiple_files', 'terminal_write_file', 'terminal_list_sessions']);
  const hybrid = new Set(NATIVE_PROCESS_TOOLS);
  assert.deepEqual(await terminal(client), published(name => name === 'terminal_get_config' || hybrid.has(name) ? 'PBT Router' : native.has(name) ? 'Native Host' : 'Desktop Commander MCP'));
  assert.match(text(await client.callTool({ name: 'terminal_read_file', arguments: { path: path.join(ws, 'a.txt') } })), /"source":"native"/);
  assert.match(text(await client.callTool({ name: 'terminal_start_process', arguments: { command: process.execPath } })), /\(Native Host\)/);
  assert.deepEqual(s.dispatched(), []);
});

test('PBT-G decides before routing: a denial of a published, live tool never reaches the child', async t => {
  const s = setup(t, ['get_config']);
  const client = await s.connect({ PBT_GUARD_MODULE: fixture('fake-guard.mjs') });
  assert.match(text(await client.callTool({ name: 'terminal_get_config', arguments: { value: 'deny' } })), /guard blocked terminal_get_config/);
  assert.equal((await client.callTool({ name: 'terminal_get_config', arguments: {} })).content.at(-1).text, 'guarded');
  assert.deepEqual(s.dispatched(), []);
});
