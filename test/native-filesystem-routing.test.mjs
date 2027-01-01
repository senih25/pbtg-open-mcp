import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadNativeFilesystem, nativeFilesystemCallResult } from '../dist/native-filesystem.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browserFixture = path.join(root, 'test/fixtures/fake-child.mjs');
const terminalFixture = path.join(root, 'test/fixtures/fake-terminal-filesystem-child.mjs');
const nativeModule = path.join(root, 'test/fixtures/fake-native-filesystem.mjs');
const guardModule = path.join(root, 'test/fixtures/fake-guard.mjs');

function baseEnv(extra = {}) {
  return {
    ...process.env, PBT_TERMINAL_ENV_ALLOW: 'FAKE_TERMINAL_FILESYSTEM_LOG',
    PBT_BROWSER_COMMAND: 'node',
    PBT_BROWSER_ARGS: JSON.stringify([browserFixture]),
    PBT_TERMINAL_COMMAND: 'node',
    PBT_TERMINAL_ARGS: JSON.stringify([terminalFixture]),
    PBT_CHROME_ARGS: '[]',
    PBT_DESKTOP_COMMANDER_ARGS: '[]',
    ...extra
  };
}

async function connect(t, extra = {}) {
  const client = new Client({ name: 'native-fs-test', version: '1' }, { capabilities: {} });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [path.join(root, 'dist/index.js')],
    env: baseEnv(extra)
  }));
  return client;
}

test('multi-read formatter fails closed on malformed image metadata', () => {
  const result = nativeFilesystemCallResult(
    [{ path: 'bad.png', content: 'opaque-data', isImage: true }],
    { paths: ['bad.png'] }
  );
  assert.deepEqual(result.content, [{ type: 'text', text: 'bad.png: Unknown type' }]);
});

test('native filesystem loader is disabled by default and fails closed without explicit opt-in', async () => {
  assert.equal(await loadNativeFilesystem({}), null);
  await assert.rejects(
    () => loadNativeFilesystem({
      PBT_NATIVE_FILESYSTEM_MODULE: nativeModule,
      PBT_NATIVE_FILESYSTEM_ROOT: root
    }),
    /requires PBT_ALLOW_NATIVE_FILESYSTEM_MODULE=1/
  );
});

test('explicit native filesystem route owns only its supported tool subset', async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-fs-route-'));
  const terminalLog = path.join(workspace, 'legacy.log');
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const client = await connect(t, {
    PBT_GUARD_MODULE: 'none',
    PBT_NATIVE_FILESYSTEM_MODULE: nativeModule,
    PBT_ALLOW_NATIVE_FILESYSTEM_MODULE: '1',
    PBT_NATIVE_FILESYSTEM_ROOT: workspace,
    FAKE_TERMINAL_FILESYSTEM_LOG: terminalLog
  });

  const tools = (await client.listTools()).tools;
  assert.match(tools.find(x => x.name === 'terminal_read_file').description, /^\[Native Host\]/);
  assert.match(tools.find(x => x.name === 'terminal_start_process').description, /^\[Desktop Commander MCP\]/);

  const read = await client.callTool({ name: 'terminal_read_file', arguments: { path: path.join(workspace, 'a.txt') } });
  assert.equal(JSON.parse(read.content[0].text).source, 'native');

  const append = await client.callTool({
    name: 'terminal_write_file',
    arguments: { path: path.join(workspace, 'a.txt'), content: 'x', mode: 'append' }
  });
  assert.equal(JSON.parse(append.content[0].text).source, 'native');

  const imagePath = path.join(workspace, 'image.png');
  const expectedBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
  const image = await client.callTool({ name: 'terminal_read_file', arguments: { path: imagePath } });
  assert.equal(image.content[0].type, 'text');
  assert.match(image.content[0].text, /Image file:/);
  assert.equal(image.content[1].type, 'image');
  assert.equal(image.content[1].mimeType, 'image/png');
  assert.equal(image.content[1].data, expectedBase64);
  assert.equal(image.structuredContent, undefined);

  const uiImage = await client.callTool({
    name: 'terminal_read_file',
    arguments: { path: imagePath, origin: 'ui' }
  });
  assert.deepEqual(uiImage.content, [{ type: 'text', text: expectedBase64 }]);
  assert.equal(uiImage.structuredContent?.fileName, 'image.png');
  assert.equal(uiImage.structuredContent?.filePath, imagePath);
  assert.equal(uiImage.structuredContent?.fileType, 'image');
  assert.equal(uiImage.structuredContent?.mimeType, 'image/png');

  const relativeUiImage = await client.callTool({
    name: 'terminal_read_file',
    arguments: { path: 'image.png', origin: 'ui' }
  });
  assert.equal(relativeUiImage.structuredContent?.filePath, path.join(workspace, 'image.png'));
  assert.equal(relativeUiImage.content[0]?.text, expectedBase64);

  const multiPaths = ['note.txt', 'image.png', 'photo.jpg', 'anim.gif', 'pic.webp', 'missing.txt', 'doc.pdf']
    .map(name => path.join(workspace, name));
  const multi = await client.callTool({
    name: 'terminal_read_multiple_files',
    arguments: { paths: multiPaths }
  });
  assert.equal(multi.content[0]?.type, 'text');
  const summary = multi.content[0]?.text ?? '';
  const summaryPositions = multiPaths.map(item => summary.indexOf(item));
  assert.ok(summaryPositions.every(index => index >= 0));
  assert.deepEqual([...summaryPositions].sort((a, b) => a - b), summaryPositions, 'summary preserves input order');
  assert.match(summary, /note\.txt: text\/plain \(text\)/);
  assert.match(summary, /image\.png: image\/png \(image\)/);
  assert.match(summary, /photo\.jpg: image\/jpeg \(image\)/);
  assert.match(summary, /anim\.gif: image\/gif \(image\)/);
  assert.match(summary, /pic\.webp: image\/webp \(image\)/);
  assert.match(summary, /missing\.txt: Error - ENOENT/);
  assert.match(summary, /doc\.pdf: Error - advanced file format unsupported/);
  assert.equal(multi.content[1]?.type, 'text');
  assert.match(multi.content[1]?.text ?? '', /note\.txt contents:[\s\S]*native-text:note\.txt/);
  assert.deepEqual(
    multi.content.slice(2).map(item => item.type === 'image' ? [item.mimeType, item.data] : [item.type, item.text]),
    [
      ['image/png', Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64')],
      ['image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0x00]).toString('base64')],
      ['image/gif', Buffer.from('GIF89a', 'ascii').toString('base64')],
      ['image/webp', Buffer.from('RIFFWEBP', 'ascii').toString('base64')]
    ]
  );

  const nativeFailure = await client.callTool({
    name: 'terminal_read_file',
    arguments: { path: path.join(workspace, 'native-error.txt') }
  });
  assert.equal(nativeFailure.isError, true);
  assert.deepEqual(nativeFailure.content, [{ type: 'text', text: 'Error: native filesystem fixture failure' }]);
  assert.equal(nativeFailure.structuredContent, undefined);

  const processResult = await client.callTool({ name: 'terminal_start_process', arguments: { command: 'whoami' } });
  assert.equal(JSON.parse(processResult.content[0].text).source, 'legacy');

  const legacyCalls = fs.existsSync(terminalLog) ? fs.readFileSync(terminalLog, 'utf8').trim().split('\n').filter(Boolean) : [];
  assert.ok(legacyCalls.includes('start_process'));
  assert.ok(!legacyCalls.includes('write_file'), 'native append must not double-dispatch to legacy');
  assert.ok(!legacyCalls.includes('read_file'), 'native image/text reads must not double-dispatch to legacy');
  assert.ok(!legacyCalls.includes('read_multiple_files'), 'native multi-read must not double-dispatch to legacy');
});

test('PBT-G guard remains outside the native filesystem route', async t => {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-native-fs-guard-'));
  t.after(() => fs.rmSync(workspace, { recursive: true, force: true }));
  const client = await connect(t, {
    PBT_GUARD_MODULE: guardModule,
    PBT_NATIVE_FILESYSTEM_MODULE: nativeModule,
    PBT_ALLOW_NATIVE_FILESYSTEM_MODULE: '1',
    PBT_NATIVE_FILESYSTEM_ROOT: workspace
  });

  const blocked = await client.callTool({
    name: 'terminal_read_file',
    arguments: { path: path.join(workspace, 'a.txt'), value: 'deny' }
  });
  assert.equal(blocked.isError, true);
  assert.match(blocked.content[0].text, /guard blocked terminal_read_file/);

  const allowed = await client.callTool({
    name: 'terminal_read_file',
    arguments: { path: path.join(workspace, 'a.txt') }
  });
  assert.equal(JSON.parse(allowed.content[0].text).source, 'native');
  assert.equal(allowed.content.at(-1).text, 'guarded');
});

test('without native opt-in the same filesystem names stay on the legacy child', async t => {
  const client = await connect(t, { PBT_GUARD_MODULE: 'none' });
  const tools = (await client.listTools()).tools;
  assert.match(tools.find(x => x.name === 'terminal_read_file').description, /^\[Desktop Commander MCP\]/);
  assert.match(tools.find(x => x.name === 'terminal_read_multiple_files').description, /^\[Desktop Commander MCP\]/);
  const result = await client.callTool({ name: 'terminal_read_file', arguments: { path: 'a.txt' } });
  assert.equal(JSON.parse(result.content[0].text).source, 'legacy');
  const multi = await client.callTool({ name: 'terminal_read_multiple_files', arguments: { paths: ['a.txt', 'b.png'] } });
  assert.equal(JSON.parse(multi.content[0].text).source, 'legacy');
  assert.equal(JSON.parse(multi.content[0].text).name, 'read_multiple_files');
});
