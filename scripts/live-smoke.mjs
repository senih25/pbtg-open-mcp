// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP.
//
// Smoke test of the connector launcher (run-chatgpt-tunnel.cmd on Windows, dist/index.js elsewhere): tool inventory
// plus one read-only call per namespace. Needs the dedicated Chrome on 127.0.0.1:9222 for the browser call.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined));
const transport = process.platform === 'win32'
  ? new StdioClientTransport({ command: 'cmd.exe', args: ['/d', '/c', path.join(root, 'run-chatgpt-tunnel.cmd')], env })
  : new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'dist/index.js')], env });
const client = new Client({ name: 'pbt-live-smoke', version: '1.0.0' }, { capabilities: {} });
try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  // Coordinate input (browser_click_at, browser_pointer, browser_drag_at) is added when a loopback --browser-url is configured, as in the launcher.
  const coordinate = tools.filter(t => ['browser_click_at', 'browser_pointer', 'browser_drag_at'].includes(t.name)).length;
  const result = { total: tools.length, browser: tools.filter(t => t.name.startsWith('browser_')).length,
    terminal: tools.filter(t => t.name.startsWith('terminal_')).length, coordinate, guard: /PBT-G\/\S+/.exec(client.getInstructions() ?? '')?.[0] ?? 'off' };
  result.browserSmokeError = Boolean((await client.callTool({ name: 'browser_list_pages', arguments: {} })).isError);
  result.terminalSmokeError = Boolean((await client.callTool({ name: 'terminal_get_config', arguments: {} })).isError);
  console.log(JSON.stringify(result));
  process.exitCode = [0, 3].includes(coordinate) && result.total === 50 + coordinate && !result.browserSmokeError && !result.terminalSmokeError ? 0 : 1;
} finally {
  await client.close();
}
