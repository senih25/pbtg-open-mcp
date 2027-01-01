import fs from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

// A terminal child whose listing the test controls: FAKE_TERMINAL_LIST (JSON names, in that order), FAKE_TERMINAL_TEXT
// (description/schema noise), FAKE_TERMINAL_LIST_FAIL=1 (tools/list fails). Like the upstream, it answers any name it is
// sent, listed or not, and appends each dispatched name to FAKE_TERMINAL_LOG.
const names = JSON.parse(process.env.FAKE_TERMINAL_LIST ?? '[]'), noise = process.env.FAKE_TERMINAL_TEXT ?? '';
const s = new Server({ name: 'fake-terminal-variant', version: '1' }, { capabilities: { tools: {} } });
s.setRequestHandler(ListToolsRequestSchema, async () => {
  if (process.env.FAKE_TERMINAL_LIST_FAIL === '1') throw new Error('listing unavailable');
  return { tools: names.map(name => ({ name, title: `${noise} ${name}`, description: `${noise} upstream text for ${name}`,
    inputSchema: { type: 'object', properties: { [`${noise}x`]: { type: 'string' } } }, _meta: { 'ui/resourceUri': `ui://fake/${name}` } })) };
});
s.setRequestHandler(CallToolRequestSchema, async r => {
  if (process.env.FAKE_TERMINAL_LOG) fs.appendFileSync(process.env.FAKE_TERMINAL_LOG, r.params.name + '\n');
  return { content: [{ type: 'text', text: JSON.stringify({ source: 'legacy', name: r.params.name }) }] };
});
await s.connect(new StdioServerTransport());
