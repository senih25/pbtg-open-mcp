import fs from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

let next = 1;
const sessions = new Map();
const log = name => {
  const file = process.env.FAKE_TERMINAL_SEARCH_LOG;
  if (file) fs.appendFileSync(file, name + '\n');
};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const tool = (name, properties = {}) => ({ name, description: name, inputSchema: { type: 'object', properties } });
const s = new Server({ name: 'fake-terminal-search', version: '1' }, { capabilities: { tools: {} } });

s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [
  tool('start_search', { path: { type: 'string' }, pattern: { type: 'string' } }),
  tool('get_more_search_results', { sessionId: { type: 'string' } }),
  tool('stop_search', { sessionId: { type: 'string' } }),
  tool('get_config', { value: { type: 'string' } })
] }));

s.setRequestHandler(CallToolRequestSchema, async r => {
  log(r.params.name);
  const args = r.params.arguments ?? {};
  if (r.params.name === 'start_search') {
    if (args.pattern === 'slow') await wait(2600);
    const sessionId = 'search_legacy_' + next++;
    sessions.set(sessionId, { status: 'RUNNING' });
    return { content: [{ type: 'text', text: 'Started legacy search session: ' + sessionId + (process.env.FAKE_TERMINAL_SEARCH_TEXT ? '\n' + process.env.FAKE_TERMINAL_SEARCH_TEXT : '') }] };
  }
  if (r.params.name === 'get_more_search_results') {
    if (process.env.FAKE_TERMINAL_SEARCH_TEXT) return { content: [{ type: 'text', text: process.env.FAKE_TERMINAL_SEARCH_TEXT }] };
    return { content: [{ type: 'text', text: JSON.stringify({ source: 'legacy', sessionId: args.sessionId, status: sessions.get(args.sessionId)?.status ?? 'UNKNOWN', results: ['legacy-result'] }) }] };
  }
  if (r.params.name === 'stop_search') {
    const session = sessions.get(args.sessionId);
    if (session) session.status = 'STOPPED';
    return { content: [{ type: 'text', text: JSON.stringify({ source: 'legacy', sessionId: args.sessionId, status: session?.status ?? 'UNKNOWN' }) }] };
  }
  return { content: [{ type: 'text', text: JSON.stringify({ source: 'legacy', name: r.params.name, args }) }] };
});
await s.connect(new StdioServerTransport());
