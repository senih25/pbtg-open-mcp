import fs from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema
} from '@modelcontextprotocol/sdk/types.js';

const logFile = process.env.FAKE_LAZY_TERMINAL_LOG;
const log = value => { if (logFile) fs.appendFileSync(logFile, value + '\n'); };
const mode = (process.argv.find(arg => arg.startsWith('--mode=')) ?? '').slice(7);
const [kind, value] = mode.split(':');

log('boot:' + process.pid + ':' + (kind || 'normal'));
if (kind === 'delay-init') await new Promise(resolve => setTimeout(resolve, Number(value) || 0));
if (kind === 'fail-init') {
  process.stderr.write('simulated lazy terminal initialization failure\n', () => process.exit(7));
} else {
  const server = new Server(
    { name: 'fake-lazy-terminal', version: '1' },
    { capabilities: { tools: {}, resources: {}, prompts: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    log('tools:list');
    if (kind === 'fail-tools') throw new Error('simulated terminal inventory failure');
    return {
      tools: [{
        name: 'get_config',
        description: 'lazy get_config',
        inputSchema: { type: 'object', properties: { value: { type: 'string' } } }
      }, {
        name: 'start_process',
        description: 'lazy start_process',
        inputSchema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] }
      }]
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async request => {
    log('call:' + request.params.name);
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          source: 'legacy',
          name: request.params.name,
          value: request.params.arguments?.value
        })
      }]
    };
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [{
      uri: 'lazy://terminal/resource',
      name: 'terminal-resource',
      mimeType: 'text/plain'
    }]
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async request => ({
    contents: [{
      uri: request.params.uri,
      mimeType: 'text/plain',
      text: 'terminal-resource-content'
    }]
  }));

  server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({
    resourceTemplates: []
  }));

  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: [{
      name: 'hello',
      description: 'terminal hello prompt',
      arguments: []
    }]
  }));

  server.setRequestHandler(GetPromptRequestSchema, async request => ({
    description: 'terminal prompt',
    messages: [{
      role: 'user',
      content: { type: 'text', text: 'prompt:' + request.params.name }
    }]
  }));

  await server.connect(new StdioServerTransport());
}
