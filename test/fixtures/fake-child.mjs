import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { spawn } from 'node:child_process';
// Failure injection for startup diagnostics tests: --mode=delay-init:<ms> | stderr-exit:<code> | stderr-flood:<bytes>
const mode = (process.argv.find(a => a.startsWith('--mode=')) ?? '').slice(7);
const [kind, value] = mode.split(':');
if (kind === 'stderr-exit') {
  process.stderr.write('FAKE_CHILD starting\nAuthorization: Bearer sk-test-' + 'a'.repeat(24) + '\nAPI_KEY=' + 'k'.repeat(20) + '\n');
  process.stderr.write('-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg' + 'x'.repeat(40) + '\n-----END PRIVATE KEY-----\nfatal: simulated startup error\n', () => process.exit(Number(value)));
} else if (kind === 'stderr-flood') {
  process.stderr.write(('noise line\n').repeat(Math.ceil(Number(value) / 11)) + 'FLOOD_END password=hunter2hunter2\n', () => process.exit(4));
} else if (kind === 'hang' || kind === 'hang-holder') { // never answers, ignores stdin EOF and SIGTERM: only a kill ends it
  // hang-holder: a short-lived grandchild keeps our stdio pipes open after we are killed, so our 'close' never comes in time
  if (kind === 'hang-holder') spawn(process.execPath, ['-e', 'setTimeout(() => {}, 9000)'], { stdio: 'inherit' });
  process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);
} else {
  if (kind === 'delay-init') await new Promise(r => setTimeout(r, Number(value))); // stdin is not read: initialize goes unanswered
  const s=new Server({name:'fake',version:'1.0.0'},{capabilities:{tools:{}}});
  // ui-meta: the echo tool advertises an upstream UI resource the way Desktop Commander does, next to other descriptor data
  const ui = kind === 'ui-meta' ? { title: 'Echo', annotations: { readOnlyHint: true, openWorldHint: false }, outputSchema: { type: 'object', properties: { child: { type: 'string' } } },
    _meta: { customKey: 'keep-me', 'ui/resourceUri': 'ui://fake/preview', 'openai/outputTemplate': 'ui://fake/preview', 'openai/widgetAccessible': true, ui: { resourceUri: 'ui://fake/preview', otherUiField: 'preserve-if-valid' } } } : {};
  // get_config: a published terminal name (PBT forwards only those to the terminal child); it echoes like echo
  s.setRequestHandler(ListToolsRequestSchema,async()=>({tools:[{name:'echo',description:'echo test',inputSchema:{type:'object',properties:{value:{type:'string'}},required:['value']},...ui},{name:'get_config',description:'get_config test',inputSchema:{type:'object',properties:{value:{type:'string'}}}}]}));
  s.setRequestHandler(CallToolRequestSchema,async r=>({content:[{type:'text',text:JSON.stringify({child:'ok',value:r.params.arguments?.value,argv:process.argv.slice(2)})}],...(kind==='ui-meta'?{structuredContent:{child:'ok'}}:{})}));
  await s.connect(new StdioServerTransport());
}
