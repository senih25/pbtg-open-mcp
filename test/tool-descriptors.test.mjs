// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP.
// PBT must not advertise a UI resource it cannot serve: upstream UI references are removed from forwarded tool
// descriptors, everything else (names, schemas, annotations, other _meta) and all behaviour stay the same.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripUnservedUi } from '../dist/descriptors.js';
import { COORDINATE_INPUT_TOOLS } from '../dist/browser-input.js';
import { TERMINAL_TOOLS } from '../dist/terminal-tools.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = path.join(root, 'test/fixtures/fake-child.mjs');
const UI_KEYS = ['ui/resourceUri', 'openai/outputTemplate', 'openai/widgetAccessible'];
const inputSchema = { type: 'object', properties: { path: { type: 'string' }, offset: { type: 'number' } }, required: ['path'] };
const synthetic = () => ({
  name: 'read_file', title: 'Read File', description: 'Read a file', inputSchema, outputSchema: { type: 'object', properties: { text: { type: 'string' } } },
  annotations: { title: 'Read File or URL', readOnlyHint: true, openWorldHint: true },
  _meta: { customKey: 'keep-me', 'ui/resourceUri': 'ui://desktop-commander/file-preview', 'openai/outputTemplate': 'ui://desktop-commander/file-preview',
    'openai/widgetAccessible': true, ui: { resourceUri: 'ui://desktop-commander/file-preview', otherUiField: 'preserve-if-valid' } },
});

test('UI references are removed; unrelated _meta, schemas, annotations and names survive; the input is not modified', () => {
  const tool = synthetic(), before = structuredClone(tool);
  const out = stripUnservedUi(tool);
  assert.deepEqual(tool, before, 'pure');
  for (const k of UI_KEYS) assert.ok(!(k in out._meta), k);
  assert.deepEqual(out._meta, { customKey: 'keep-me', ui: { otherUiField: 'preserve-if-valid' } });
  const { _meta: _a, ...restOut } = out, { _meta: _b, ...restIn } = before;
  assert.deepEqual(restOut, restIn); // name, title, description, inputSchema, outputSchema, annotations
  assert.equal(JSON.stringify(out.inputSchema), JSON.stringify(inputSchema), 'input schema byte-identical');
});

test('Desktop Commander shape (only UI keys) loses _meta entirely; descriptors without UI references are returned as is', () => {
  const dc = { name: 'get_config', inputSchema, annotations: { readOnlyHint: true },
    _meta: { 'ui/resourceUri': 'ui://desktop-commander/config-editor', 'openai/outputTemplate': 'ui://desktop-commander/config-editor', ui: { resourceUri: 'ui://desktop-commander/config-editor' }, 'openai/widgetAccessible': true } };
  assert.deepEqual(stripUnservedUi(dc), { name: 'get_config', inputSchema, annotations: { readOnlyHint: true } });
  for (const t of [{ name: 'plain', inputSchema }, { name: 'meta', inputSchema, _meta: { customKey: 1, 'openai/widgetAccessible': true, ui: { visibility: ['model'] } } }])
    assert.equal(stripUnservedUi(t), t, t.name);
});

// ---- through PBT: fake upstream servers advertising a UI resource; terminal descriptors are PBT's own (src/terminal-tools.ts) --
async function connect(t, guardModule = 'none') {
  const logs = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-desc-')); t.after(() => fs.rmSync(logs, { recursive: true, force: true }));
  const client = new Client({ name: 'test', version: '1' }, { capabilities: {} }); t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: 'node', args: [path.join(root, 'dist/index.js')], env: { ...process.env, PBT_LOG_DIR: logs,
    PBT_GUARD_MODULE: guardModule, PBT_BROWSER_COMMAND: 'node', PBT_BROWSER_ARGS: JSON.stringify([fixture, '--mode=ui-meta']), PBT_CHROME_ARGS: '["--browser-url=http://127.0.0.1:9222"]',
    PBT_TERMINAL_COMMAND: 'node', PBT_TERMINAL_ARGS: JSON.stringify([fixture, '--mode=ui-meta']) } }));
  return client;
}

test('PBT ListTools: no unserved UI reference, names and everything else unchanged; terminal descriptors come from the PBT registry', async t => {
  const client = await connect(t);
  const tools = (await client.listTools()).tools, byName = Object.fromEntries(tools.map(x => [x.name, x]));
  const offered = typeof WebSocket === 'function'; // coordinate input needs the global WebSocket (Node 22+); not listed on Node 20
  assert.deepEqual(tools.map(x => x.name).sort(), [...(offered ? ['browser_click_at', 'browser_drag_at', 'browser_pointer'] : []), 'browser_echo', 'browser_get_config', ...TERMINAL_TOOLS.map(x => x.name)].sort());
  const echo = byName.browser_echo; // upstream descriptor, UI references removed
  assert.deepEqual(echo._meta, { customKey: 'keep-me', ui: { otherUiField: 'preserve-if-valid' } });
  assert.deepEqual(echo.annotations, { readOnlyHint: true, openWorldHint: false });
  assert.deepEqual(echo.outputSchema, { type: 'object', properties: { child: { type: 'string' } } });
  assert.equal(echo.title, 'Echo');
  assert.equal(echo.description, '[Chrome DevTools MCP] echo test');
  // the terminal child advertises UI metadata too, but its descriptors are not used: the published one is the registry's
  assert.deepEqual(byName.terminal_get_config, { ...TERMINAL_TOOLS[0], description: `[PBT Router] ${TERMINAL_TOOLS[0].description}` });
  const coordinate = offered ? byName : Object.fromEntries(COORDINATE_INPUT_TOOLS.map(x => [x.name, x])); // schemas are checked on every runtime
  assert.deepEqual(coordinate.browser_click_at.inputSchema.required, ['pageId', 'x', 'y']);
  assert.deepEqual(coordinate.browser_pointer.inputSchema.required, ['pageId', 'x', 'y', 'action']);
  assert.equal(coordinate.browser_pointer.inputSchema.properties.action.default, undefined);
  assert.equal(coordinate.browser_click_at.inputSchema.additionalProperties, false);
  assert.deepEqual(coordinate.browser_drag_at.inputSchema.required, ['pageId', 'fromX', 'fromY', 'toX', 'toY']);
  assert.deepEqual([coordinate.browser_drag_at.inputSchema.properties.steps.minimum, coordinate.browser_drag_at.inputSchema.properties.steps.maximum, coordinate.browser_drag_at.inputSchema.properties.steps.default], [1, 40, undefined]);
  assert.equal(coordinate.browser_drag_at.inputSchema.additionalProperties, false);
});

test('PBT CallTool, resources and prompts behave as before; a guard still intercepts', async t => {
  const client = await connect(t);
  const r = await client.callTool({ name: 'terminal_get_config', arguments: {} });
  assert.match(r.content[0].text, /Current PBT terminal runtime configuration/);
  assert.equal(r.structuredContent?.config?.product, 'personal-browser-terminal-mcp');
  assert.equal(r.structuredContent?.config?.providers?.legacyTerminal?.state, 'deferred');
  assert.deepEqual((await client.listResources()).resources, []);
  assert.deepEqual((await client.listPrompts()).prompts, []);
  const guarded = await connect(t, path.join(root, 'test/fixtures/fake-guard.mjs'));
  const blocked = await guarded.callTool({ name: 'terminal_get_config', arguments: { value: 'deny' } });
  assert.equal(blocked.isError, true); assert.match(blocked.content[0].text, /guard blocked terminal_get_config/);
});
