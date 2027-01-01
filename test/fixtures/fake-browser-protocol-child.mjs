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

const server = new Server(
  { name: 'fake-browser-protocol', version: '1' },
  { capabilities: { tools: {}, resources: {}, prompts: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [{ name: 'echo', description: 'browser echo', inputSchema: { type: 'object', properties: { value: { type: 'string' } } } }]
}));
server.setRequestHandler(CallToolRequestSchema, async request => ({
  content: [{ type: 'text', text: JSON.stringify({ source: 'browser', name: request.params.name, value: request.params.arguments?.value }) }]
}));
server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [{ uri: 'browser://resource/one', name: 'browser-resource', mimeType: 'text/plain' }]
}));
server.setRequestHandler(ReadResourceRequestSchema, async request => ({
  contents: [{ uri: request.params.uri, mimeType: 'text/plain', text: 'browser-resource-content' }]
}));
server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({
  resourceTemplates: [{
    uriTemplate: 'browser://template/{id}',
    name: 'browser-template',
    mimeType: 'text/plain'
  }]
}));
server.setRequestHandler(ListPromptsRequestSchema, async () => ({
  prompts: [{ name: 'hello', description: 'browser hello prompt', arguments: [] }]
}));
server.setRequestHandler(GetPromptRequestSchema, async request => ({
  description: 'browser prompt',
  messages: [{ role: 'user', content: { type: 'text', text: 'browser-prompt:' + request.params.name } }]
}));

await server.connect(new StdioServerTransport());
