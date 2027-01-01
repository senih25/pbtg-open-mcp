// Stand-in for both upstream servers in shared-core tests: page, trace, process and search tools with the pinned upstream
// output formats (chrome-devtools-mcp 1.15.0, desktop-commander 0.2.51). Processes are real idle node processes so
// liveness and cleanup can be observed; nothing a test sends is ever executed.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { spawn } from 'node:child_process';

const procs = new Map(), searches = new Set();
process.on('exit', () => { for (const p of procs.values()) p.kill(); });
let nextPage = 2, nextSearch = 1, trace = null, lastStop = null; // trace: the page recording the one manual trace
const tool = (name, properties = {}, required = []) => ({ name, description: name, inputSchema: { type: 'object', properties, required } });
const num = { type: 'number' }, str = { type: 'string' };
const tools = [tool('echo', { value: str }), tool('sleep', { ms: num }), tool('env_token'), tool('new_page', { url: str }, ['url']),
  tool('take_snapshot', { pageId: num }, ['pageId']), tool('close_page', { pageId: num }, ['pageId']),
  tool('performance_start_trace', { pageId: num, autoStop: { type: 'boolean' }, delay: num }, ['pageId']), tool('performance_stop_trace', { pageId: num }, ['pageId']), tool('trace_state'),
  tool('start_process', { command: str, timeout_ms: num }, ['timeout_ms']), tool('read_process_output', { pid: num }, ['pid']),
  tool('interact_with_process', { pid: num, input: str }, ['pid', 'input']), tool('force_terminate', { pid: num }, ['pid']), tool('kill_process', { pid: num }, ['pid']),
  tool('list_sessions'), tool('start_search', { path: str, pattern: str }, ['path', 'pattern']), tool('get_more_search_results', { sessionId: str }, ['sessionId']),
  tool('stop_search', { sessionId: str }, ['sessionId']),
  // Published terminal names (PBT forwards only those to the terminal child): get_config echoes, list_directory sleeps,
  // get_file_info reports which environment names reached this process (and whether the core token did).
  tool('get_config', { value: str }), tool('list_directory', { ms: num }), tool('get_file_info')];
const text = t => ({ content: [{ type: 'text', text: t }] });
const stop = pid => { procs.get(pid)?.kill(); procs.delete(pid); };
const handlers = {
  echo: a => text(JSON.stringify({ child: 'ok', value: a.value })),
  sleep: a => new Promise(r => setTimeout(() => r(text(`slept ${a.ms}`)), a.ms)),
  // names only, plus whether any value carries a test canary: values never leave this process
  env_token: () => text(JSON.stringify({ token: 'PBT_CORE_TOKEN' in process.env, names: Object.keys(process.env).sort(),
    canary: Object.values(process.env).some(v => typeof v === 'string' && v.includes('pbt-canary-')) })),
  new_page: a => { const id = nextPage++; return text(`## Pages\n1: about:blank\n${id}: ${a.url} [selected]`); },
  take_snapshot: a => text(`snapshot of page ${a.pageId}`),
  close_page: a => text(`closed ${a.pageId}`),
  performance_start_trace: async a => {
    if (a.delay) await new Promise(r => setTimeout(r, a.delay));
    if (trace !== null) return text('Error: a performance trace is already running. Use performance_stop_trace to stop it.');
    if (a.autoStop !== false) return text('trace done');
    trace = a.pageId; return text('The performance trace is being recorded. Use performance_stop_trace to stop it.');
  },
  performance_stop_trace: a => { if (trace === null) return text(''); trace = null; lastStop = a.pageId; return text('trace stopped'); },
  trace_state: () => text(JSON.stringify({ running: trace, lastStop })),
  start_process: async a => {
    if (a.command === 'slow') await new Promise(r => setTimeout(r, 800));
    const p = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); procs.set(p.pid, p);
    p.once('exit', () => procs.delete(p.pid));
    return text(`Process started with PID ${p.pid} (shell: fake)\nInitial output:\n`);
  },
  read_process_output: a => text(`output of ${a.pid}`),
  interact_with_process: a => text(`sent to ${a.pid}`),
  force_terminate: a => { stop(a.pid); return text(`Successfully initiated termination of session ${a.pid}`); },
  kill_process: a => { stop(a.pid); return text(`Successfully terminated process ${a.pid}`); },
  list_sessions: () => text([...procs.keys()].map(pid => `PID: ${pid}, Blocked: false, Runtime: 1s`).join('\n') || 'No active sessions'),
  start_search: () => { const id = `search_${nextSearch++}_fake`; searches.add(id); return text(`Started file search session: ${id}\nPattern: "x"\nStatus: RUNNING`); },
  get_more_search_results: a => text(`Search session: ${a.sessionId}\nresults`),
  stop_search: a => text(searches.delete(a.sessionId) ? `Search session ${a.sessionId} terminated successfully.` : `Search session ${a.sessionId} not found or already completed.`),
};
handlers.get_config = handlers.echo; handlers.list_directory = handlers.sleep; handlers.get_file_info = handlers.env_token;
const s = new Server({ name: 'fake-upstream', version: '1.0.0' }, { capabilities: { tools: {} } });
s.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
s.setRequestHandler(CallToolRequestSchema, async r => handlers[r.params.name](r.params.arguments ?? {}));
await s.connect(new StdioServerTransport());
