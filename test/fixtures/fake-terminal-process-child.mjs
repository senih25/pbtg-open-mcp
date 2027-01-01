import fs from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const legacyPid = 4242;
let active = false;
const log = name => {
  const file = process.env.FAKE_TERMINAL_PROCESS_LOG;
  if (file) fs.appendFileSync(file, name + '\n');
};
const tool = (name, properties = {}) => ({ name, description: name, inputSchema: { type: 'object', properties } });
const s = new Server({ name: 'fake-terminal-process', version: '1' }, { capabilities: { tools: {} } });
s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [
  tool('start_process', { command: { type: 'string' }, timeout_ms: { type: 'number' }, shell: { type: 'string' }, verbose_timing: { type: 'boolean' } }),
  tool('read_process_output', { pid: { type: 'number' } }),
  tool('interact_with_process', { pid: { type: 'number' }, input: { type: 'string' }, wait_for_prompt: { type: 'boolean' } }),
  tool('force_terminate', { pid: { type: 'number' } }),
  tool('kill_process', { pid: { type: 'number' } }),
  tool('list_sessions'),
  tool('get_config', { value: { type: 'string' } })
] }));
s.setRequestHandler(CallToolRequestSchema, async r => {
  log(r.params.name);
  const args = r.params.arguments ?? {};
  if (r.params.name === 'start_process') {
    active = true;
    return { content: [{ type: 'text', text: 'Process started with PID ' + legacyPid + ' (legacy)' }] };
  }
  if (r.params.name === 'list_sessions') {
    return { content: [{ type: 'text', text: active ? 'PID: ' + legacyPid + ', Blocked: false, Runtime: 1s' : 'No active sessions' }] };
  }
  if (r.params.name === 'force_terminate' || r.params.name === 'kill_process') {
    if (Number(args.pid) === legacyPid) active = false;
    return { content: [{ type: 'text', text: JSON.stringify({ source: 'legacy', name: r.params.name, args }) }] };
  }
  return { content: [{ type: 'text', text: JSON.stringify({ source: 'legacy', name: r.params.name, args }) }] };
});
await s.connect(new StdioServerTransport());
