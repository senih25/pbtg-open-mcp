import fs from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const log = name => {
  const file = process.env.FAKE_TERMINAL_FILESYSTEM_LOG;
  if (file) fs.appendFileSync(file, name + '\n');
};

const s = new Server({ name: 'fake-terminal', version: '1' }, { capabilities: { tools: {} } });
s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [
  { name: 'read_file', description: 'read file', inputSchema: { type: 'object', properties: { path: { type: 'string' }, value: { type: 'string' } }, required: ['path'] } },
  { name: 'read_multiple_files', description: 'read multiple files', inputSchema: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' } } }, required: ['paths'] } },
  { name: 'write_file', description: 'write file', inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' }, mode: { type: 'string' } }, required: ['path', 'content'] } },
  { name: 'start_process', description: 'start process', inputSchema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] } }
] }));
s.setRequestHandler(CallToolRequestSchema, async r => {
  log(r.params.name);
  return {
    content: [{ type: 'text', text: JSON.stringify({ source: 'legacy', name: r.params.name, args: r.params.arguments ?? {} }) }]
  };
});
await s.connect(new StdioServerTransport());
