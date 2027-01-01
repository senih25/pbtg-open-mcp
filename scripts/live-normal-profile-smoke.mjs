import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const base = process.env.PBT_CORE_URL || 'http://127.0.0.1:47800';
const tokenFile = process.env.PBT_CORE_TOKEN_FILE || join(homedir(), '.pbt-guard', 'core-token');
const token = readFileSync(tokenFile, 'utf8').trim();
const headers = { authorization: 'Bearer ' + token };
const statusResponse = await fetch(base + '/status', { headers, signal: AbortSignal.timeout(5000) });
assert.equal(statusResponse.status, 200, 'PBT Core status must be authenticated and reachable');
const status = await statusResponse.json();
assert.equal(status.mode, 'core');
assert.equal(status.browserMode, 'normal-profile-extension', 'Core must be configured for the normal Chrome profile');
const client = new Client({ name: 'pbt-normal-profile-smoke', version: '1.0.0' });
const transport = new StreamableHTTPClientTransport(new URL(base + '/mcp'), { requestInit: { headers } });
try {
  await client.connect(transport);
  const inventory = await client.listTools();
  const names = inventory.tools.map(t => t.name);
  assert.ok(names.includes('browser_list_pages'), 'browser_list_pages must be published');
  assert.ok(names.includes('browser_take_snapshot'), 'DOM snapshot tool must be published');
  assert.ok(names.includes('browser_evaluate_script'), 'script tool must be published');
  const result = await client.callTool({ name: 'browser_list_pages', arguments: {} });
  assert.notEqual(result.isError, true, 'browser_list_pages returned an MCP error');
  const pages = result.structuredContent?.pages;
  assert.ok(Array.isArray(pages), 'normal-profile bridge must return a pages array');
  assert.ok(pages.length > 0, 'the connected Chrome profile should expose at least one tab');
  console.log(JSON.stringify({ ok: true, browserMode: status.browserMode, browserToolCount: names.filter(n => n.startsWith('browser_')).length, tabCount: pages.length, normalProfileBridge: true }));
} finally { await client.close().catch(() => {}); }
