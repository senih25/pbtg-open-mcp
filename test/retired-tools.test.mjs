import { existsSync as __hasGuardExists } from 'node:fs'; const HAS_GUARD = __hasGuardExists(new URL('../guard/index.mjs', import.meta.url));
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP.
// Retired legacy terminal tools (and PDF creation/editing through the file tools) are not listed and are refused without
// reaching the terminal child, with or without PBT-G; PBT-G still decides and audits the call first, and kept terminal
// tools are forwarded as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { RETIRED_TERMINAL_TOOLS } from '../dist/retired.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RETIRED = ['terminal_get_prompts', 'terminal_get_recent_tool_calls', 'terminal_get_usage_stats', 'terminal_give_feedback_to_desktop_commander',
  'terminal_list_searches', 'terminal_list_processes', 'terminal_kill_process', 'terminal_set_config_value', 'terminal_write_pdf'];
const text = r => (r.content ?? []).map(c => c.text ?? '').join('\n');

async function connect(t, guard, extraEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-retired-'));
  const childLog = path.join(dir, 'child.log'), auditLog = path.join(dir, 'audit.jsonl');
  const env = { ...process.env, PBT_TERMINAL_ENV_ALLOW: 'FAKE_TERMINAL_LOG', PBT_LOG_DIR: dir, FAKE_TERMINAL_LOG: childLog,
    PBT_BROWSER_COMMAND: 'node', PBT_BROWSER_ARGS: JSON.stringify([path.join(root, 'test/fixtures/fake-child.mjs')]), PBT_CHROME_ARGS: '[]',
    PBT_TERMINAL_COMMAND: 'node', PBT_TERMINAL_ARGS: JSON.stringify([path.join(root, 'test/fixtures/fake-terminal-retired-child.mjs')]), PBT_DESKTOP_COMMANDER_ARGS: '[]',
    PBT_NATIVE_FILESYSTEM_MODULE: '', PBT_NATIVE_PROCESS_MODULE: '', ...extraEnv };
  if (guard) {
    fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify({ profile: 'standard', mode: guard, workspaceRoots: [dir], auditLog }));
    Object.assign(env, { PBT_GUARD_MODULE: '', PBT_GUARD_POLICY: path.join(dir, 'policy.json') });
  } else env.PBT_GUARD_MODULE = 'none';
  const client = new Client({ name: 'retired-test', version: '1' }, { capabilities: {} });
  t.after(async () => { await client.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'dist/index.js')], env, stderr: 'ignore' }));
  const dispatched = () => (fs.existsSync(childLog) ? fs.readFileSync(childLog, 'utf8') : '').split('\n').filter(Boolean);
  const audit = () => (fs.existsSync(auditLog) ? fs.readFileSync(auditLog, 'utf8') : '').split('\n').filter(Boolean).map(l => JSON.parse(l));
  return { client, dispatched, audit, dir };
}

test('the retired set is exactly the evidenced nine legacy terminal tools', () => {
  assert.deepEqual([...RETIRED_TERMINAL_TOOLS].sort(), [...RETIRED].sort());
});

test('without PBT-G: retired tools are not listed and are refused without reaching the terminal child', async t => {
  const { client, dispatched, dir } = await connect(t);
  const names = (await client.listTools()).tools.map(x => x.name);
  for (const name of RETIRED) assert.ok(!names.includes(name), name);
  assert.ok(names.includes('terminal_get_config') && names.includes('terminal_start_search'));
  for (const name of RETIRED) {
    const r = await client.callTool({ name, arguments: { key: 'defaultShell', value: 'cmd', path: 'x.pdf', content: '# x' } });
    assert.equal(r.isError, true, name);
    assert.deepEqual(r.structuredContent, { pbt: 'retired', tool: name });
    assert.match(text(r), /is retired/);
  }
  // PDF creation and editing through the file tools are retired too (front matter could pick other output paths)
  for (const [name, args] of [['terminal_write_file', { path: 'C:/w/Report.PDF', content: '---\ndest: C:/elsewhere.html\n---\n# x' }],
    ['terminal_edit_block', { file_path: '/w/a.pdf', range: 'page:1', content: '# x' }]]) {
    const r = await client.callTool({ name, arguments: args });
    assert.equal(r.isError, true, name);
    assert.deepEqual(r.structuredContent, { pbt: 'retired', tool: name, target: 'pdf' });
  }
  // ...also when the upstream would only see ".pdf" after resolving the path (separators, "/.", streams, symlinks)
  const real = path.join(dir, 'real.pdf'); fs.writeFileSync(real, 'x');
  const variants = [`${real}/`, `${real}/.`, ...(process.platform === 'win32' ? [`${real}\\`, `${real}::$DATA`] : [])];
  try { fs.symlinkSync(real, path.join(dir, 'link.txt')); variants.push(path.join(dir, 'link.txt')); } catch {} // needs symlink rights on Windows
  for (const p of variants) for (const [name, key] of [['terminal_write_file', 'path'], ['terminal_edit_block', 'file_path']]) {
    const r = await client.callTool({ name, arguments: { [key]: p, content: '# x' } });
    assert.equal(r.structuredContent?.target, 'pdf', `${name} ${p}`);
  }
  assert.deepEqual(dispatched(), []);
  const config = await client.callTool({ name: 'terminal_get_config', arguments: {} });
  assert.equal(config.structuredContent?.config?.product, 'personal-browser-terminal-mcp');
  assert.deepEqual(dispatched(), []);
  await client.callTool({ name: 'terminal_write_file', arguments: { path: '/w/notes.pdf.txt', content: 'x' } });
  await client.callTool({ name: 'terminal_edit_block', arguments: { file_path: '/w/a.md', old_string: 'a', new_string: 'b' } });
  assert.deepEqual(dispatched(), ['write_file', 'edit_block']);
});

test('with PBT-G: the guard still decides and audits first; allowed or monitor-mode calls end in the refusal', { skip: !HAS_GUARD }, async t => {
  const { client, dispatched, audit } = await connect(t, 'enforce');
  assert.match(text(await client.callTool({ name: 'terminal_set_config_value', arguments: { key: 'defaultShell', value: 'cmd' } })), /^PBT-G blocked terminal_set_config_value/);
  const allowed = await client.callTool({ name: 'terminal_get_prompts', arguments: {} });
  assert.equal(allowed.isError, true); assert.match(text(allowed), /is retired/);
  const processList = await client.callTool({ name: 'terminal_list_processes', arguments: {} });
  assert.equal(processList.isError, true); assert.match(text(processList), /is retired/);
  const recent = await client.callTool({ name: 'terminal_get_recent_tool_calls', arguments: { maxResults: 5 } });
  assert.equal(recent.isError, true); assert.match(text(recent), /is retired/);
  let entries = audit(); // PBT-G appends its audit entry after answering: wait for all four
  for (let i = 0; i < 100 && entries.length < 4; i++) { await new Promise(r => setTimeout(r, 50)); entries = audit(); }
  assert.deepEqual(entries.map(e => [e.tool, e.decision, e.outcome]), [
    ['terminal_set_config_value', 'deny', 'blocked'],
    ['terminal_get_prompts', 'allow', 'tool_error'],
    ['terminal_list_processes', 'allow', 'tool_error'],
    ['terminal_get_recent_tool_calls', 'allow', 'tool_error']
  ]);
  const monitor = await connect(t, 'monitor');
  const r = await monitor.client.callTool({ name: 'terminal_set_config_value', arguments: { key: 'defaultShell', value: 'cmd' } });
  assert.equal(r.isError, true); assert.match(text(r), /is retired/);
  const kill = await monitor.client.callTool({ name: 'terminal_kill_process', arguments: { pid: 4242 } });
  assert.equal(kill.isError, true); assert.match(text(kill), /is retired/);
  assert.deepEqual([...dispatched(), ...monitor.dispatched()], []);
});

// URL reads through terminal_read_file leave the host from the terminal side: refused for any isUrl other than absent or
// false (fail closed), before the Native Host and the terminal child; a URL-shaped path without isUrl is a local path read.
const URL_READS = [true, 'true', 1, 'yes'].map(isUrl => ({ path: 'https://example.com/', isUrl }));
const assertUrlRetired = r => {
  assert.equal(r.isError, true);
  assert.deepEqual(r.structuredContent, { pbt: 'retired', tool: 'terminal_read_file', target: 'url' });
  assert.match(text(r), /terminal_read_file of a URL is retired.*browser tools/s);
};

test('without PBT-G: terminal_read_file URL reads are refused without reaching the terminal child; path reads are not retired', async t => {
  const { client, dispatched } = await connect(t);
  for (const args of URL_READS) assertUrlRetired(await client.callTool({ name: 'terminal_read_file', arguments: args }));
  assert.deepEqual(dispatched(), []);
  // Not retired: these pass retired() and reach the forwarding rule (this child does not list read_file, so: unlisted)
  for (const args of [{ path: '/w/a.txt' }, { path: '/w/a.txt', isUrl: false }, { path: 'https://example.com/' }]) {
    const r = await client.callTool({ name: 'terminal_read_file', arguments: args });
    assert.equal(r.structuredContent?.pbt, 'unlisted', JSON.stringify(args));
  }
  assert.deepEqual(dispatched(), []);
});

test('with PBT-G: a terminal_read_file URL read is decided and audited as a fetch first, then refused', { skip: !HAS_GUARD }, async t => {
  const { client, dispatched, audit } = await connect(t, 'enforce');
  assertUrlRetired(await client.callTool({ name: 'terminal_read_file', arguments: { path: 'https://example.com/', isUrl: true } }));
  let entries = audit();
  for (let i = 0; i < 100 && entries.length < 1; i++) { await new Promise(r => setTimeout(r, 50)); entries = audit(); }
  assert.deepEqual(entries.map(e => [e.tool, e.decision, e.outcome]), [['terminal_read_file', 'allow', 'tool_error']]);
  assert.deepEqual(dispatched(), []);
});

test('with the native filesystem module: a terminal_read_file URL read is refused before the Native Host route', async t => {
  const { client, dispatched, dir } = await connect(t, undefined, {
    PBT_NATIVE_FILESYSTEM_MODULE: path.join(root, 'test/fixtures/fake-native-filesystem.mjs'), PBT_ALLOW_NATIVE_FILESYSTEM_MODULE: '1', PBT_NATIVE_FILESYSTEM_ROOT: os.tmpdir() });
  assertUrlRetired(await client.callTool({ name: 'terminal_read_file', arguments: { path: 'https://example.com/', isUrl: true } }));
  const local = await client.callTool({ name: 'terminal_read_file', arguments: { path: path.join(dir, 'a.txt') } });
  assert.notEqual(local.structuredContent?.pbt, 'retired');
  assert.deepEqual(dispatched(), []); // the local read went native, nothing reached the terminal child
});

// Office and PDF documents went through the legacy provider's parsers: reads of .pdf/.docx/Excel, writes and edits of
// .docx/Excel, and content searches over .docx/Excel are refused as given and as resolved, before any route.
test('Office and PDF document variants are refused without reaching the terminal child; other variants are not', async t => {
  const { client, dispatched, dir } = await connect(t);
  const real = path.join(dir, 'book.xlsx'); fs.writeFileSync(real, 'x');
  let link = null;
  try { link = path.join(dir, 'notes.txt'); fs.symlinkSync(real, link); } catch { link = null; } // needs symlink rights on Windows
  const refused = [
    ['terminal_read_file', { path: '/w/report.PDF' }, 'pdf'],
    ['terminal_read_file', { path: '/w/letter.docx', offset: 0, length: 10 }, 'office'],
    ...['xlsx', 'xls', 'xlsm'].map(e => ['terminal_read_file', { path: `/w/book.${e.toUpperCase()}`, sheet: 'S', range: 'A1:B2' }, 'office']),
    ['terminal_read_file', { path: `${real}/.` }, 'office'],
    ...(link ? [['terminal_read_file', { path: link }, 'office']] : []),
    ['terminal_write_file', { path: '/w/new.docx', content: '# x' }, 'office'],
    ['terminal_write_file', { path: '/w/new.xlsx', content: '[[1]]' }, 'office'],
    ['terminal_edit_block', { file_path: '/w/a.docx', old_string: 'a', new_string: 'b' }, 'office'],
    ['terminal_edit_block', { file_path: '/w/a.xlsm', range: 'Sheet1!A1:A1', content: [[1]] }, 'office'],
    ['terminal_start_search', { path: '/w', pattern: 'x', searchType: 'content', filePattern: '*.ts|*.XLSX' }, 'office'],
    ['terminal_start_search', { path: '/w', pattern: 'x', searchType: 'content', filePattern: 'report.docx' }, 'office'],
    ['terminal_start_search', { path: '/w/book.xlsb', pattern: 'x', searchType: 'content' }, 'office'],
  ];
  for (const [name, args, target] of refused) {
    const r = await client.callTool({ name, arguments: args });
    assert.equal(r.isError, true, `${name} ${JSON.stringify(args)}`);
    assert.deepEqual(r.structuredContent, { pbt: 'retired', tool: name, target }, `${name} ${JSON.stringify(args)}`);
    assert.match(text(r), target === 'pdf' ? /on a \.pdf file is retired/ : /on an Office document is retired/);
  }
  assert.deepEqual(dispatched(), []);
  for (const [name, args] of [
    ['terminal_read_file', { path: '/w/report.pdf.txt' }],
    ['terminal_read_file', { path: '/w/a.doc' }],
    ['terminal_read_file', { path: '/w/book.xlsb' }], // the upstream reads .xlsb as a binary file, not as Excel
    ['terminal_write_file', { path: '/w/new.docx.md', content: 'x' }],
    ['terminal_edit_block', { file_path: '/w/a.ts', old_string: 'a', new_string: 'b', range: 'Sheet1!A1' }],
    ['terminal_start_search', { path: '/w', pattern: '*.xlsx' }],
    ['terminal_start_search', { path: '/w', pattern: 'x', searchType: 'files', filePattern: '*.docx' }],
    ['terminal_start_search', { path: '/w', pattern: 'x', searchType: 'content', filePattern: '*.ts' }],
  ]) {
    const r = await client.callTool({ name, arguments: args });
    assert.notEqual(r.structuredContent?.pbt, 'retired', `${name} ${JSON.stringify(args)}`);
  }
  assert.deepEqual(dispatched(), ['write_file', 'edit_block', 'start_search', 'start_search', 'start_search']);
});

test('with the native filesystem module: Office and PDF reads are refused before the Native Host route', async t => {
  const { client, dispatched, dir } = await connect(t, undefined, {
    PBT_NATIVE_FILESYSTEM_MODULE: path.join(root, 'test/fixtures/fake-native-filesystem.mjs'), PBT_ALLOW_NATIVE_FILESYSTEM_MODULE: '1', PBT_NATIVE_FILESYSTEM_ROOT: os.tmpdir() });
  for (const p of ['a.pdf', 'a.docx', 'a.xlsx']) {
    const r = await client.callTool({ name: 'terminal_read_file', arguments: { path: path.join(dir, p) } });
    assert.equal(r.structuredContent?.pbt, 'retired', p);
  }
  const local = await client.callTool({ name: 'terminal_read_file', arguments: { path: path.join(dir, 'a.txt') } });
  assert.notEqual(local.structuredContent?.pbt, 'retired');
  assert.deepEqual(dispatched(), []);
});
