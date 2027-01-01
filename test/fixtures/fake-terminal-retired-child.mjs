import fs from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

// Advertises the retired legacy tool names next to kept ones; every dispatched call is appended to FAKE_TERMINAL_LOG.
const names = ['get_prompts', 'get_usage_stats', 'give_feedback_to_desktop_commander', 'list_searches', 'set_config_value', 'write_pdf', 'get_config', 'start_search', 'write_file', 'edit_block'];
const s = new Server({ name: 'fake-terminal-retired', version: '1' }, { capabilities: { tools: {} } });
s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: names.map(name => ({ name, description: name, inputSchema: { type: 'object', properties: {} } })) }));
s.setRequestHandler(CallToolRequestSchema, async r => {
  if (process.env.FAKE_TERMINAL_LOG) fs.appendFileSync(process.env.FAKE_TERMINAL_LOG, r.params.name + '\n');
  return { content: [{ type: 'text', text: JSON.stringify({ source: 'legacy', name: r.params.name }) }] };
});
await s.connect(new StdioServerTransport());
