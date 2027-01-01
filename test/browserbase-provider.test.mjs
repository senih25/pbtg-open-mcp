import test from 'node:test';
import assert from 'node:assert/strict';
import { BrowserbaseSessions, browserbaseConfig } from '../dist/browserbase-provider.js';

const names = ['start', 'navigate', 'observe', 'act', 'extract', 'end'];
const toolList = { tools: names.map(name => ({ name, description: `${name} tool`, inputSchema: { type: 'object', properties: {} } })) };
const config = { url: new URL('https://mcp.browserbase.com/mcp'), apiKey: 'test-secret' };

function fixture({ startError = false } = {}) {
  const created = [];
  const calls = [];
  const sessions = new BrowserbaseSessions(config, () => {
    const client = {
      async connect(transport) { calls.push(['connect', transport]); },
      async listTools() { calls.push(['listTools']); return toolList; },
      async callTool({ name, arguments: args }) {
        calls.push([name, args]);
        if (name === 'start' && startError) return { isError: true, content: [{ type: 'text', text: 'start failed' }] };
        return { content: [{ type: 'text', text: name }] };
      },
      async close() { calls.push(['close']); }
    };
    const transport = { session: created.length + 1 };
    created.push({ client, transport });
    return { client, transport };
  });
  return { sessions, created, calls };
}

test('browserbase configuration is disabled without a key and rejects unsafe endpoints', () => {
  assert.equal(browserbaseConfig({}), null);
  assert.throws(() => browserbaseConfig({ PBT_BROWSERBASE_MCP_URL: 'http://mcp.browserbase.com/mcp', PBT_BROWSERBASE_API_KEY: 'x' }), /must be https/);
  assert.throws(() => browserbaseConfig({ PBT_BROWSERBASE_MCP_URL: 'https://evil.example/mcp', PBT_BROWSERBASE_API_KEY: 'x' }), /must be https/);
  assert.equal(browserbaseConfig({ PBT_BROWSERBASE_API_KEY: 'abc' }).apiKey, 'abc');
});

test('one downstream MCP session reuses one upstream transport for all browser actions', async () => {
  const { sessions, created, calls } = fixture();
  const tools = await sessions.listTools('client-a');
  assert.deepEqual(tools.map(t => t.name).sort(), names.map(n => `browserbase_${n}`).sort());
  assert.equal(await sessions.call('client-a', 'browserbase_navigate', { url: 'https://example.com' }).then(r => r.structuredContent.pbt), 'browserbase_not_started');
  await sessions.call('client-a', 'browserbase_start', {});
  await sessions.call('client-a', 'browserbase_navigate', { url: 'https://example.com' });
  await sessions.call('client-a', 'browserbase_observe', {});
  await sessions.call('client-a', 'browserbase_extract', {});
  assert.equal(created.length, 1);
  assert.equal(calls.filter(c => c[0] === 'connect').length, 1);
  assert.deepEqual(calls.filter(c => ['start', 'navigate', 'observe', 'extract'].includes(c[0])).map(c => c[0]), ['start', 'navigate', 'observe', 'extract']);
  await sessions.close('client-a');
  assert.equal(calls.filter(c => c[0] === 'end').length, 1);
  assert.equal(calls.filter(c => c[0] === 'close').length, 1);
});

test('downstream MCP sessions never share Browserbase clients or active browser state', async () => {
  const { sessions, created, calls } = fixture();
  await sessions.listTools('client-a');
  await sessions.listTools('client-b');
  assert.equal(created.length, 2);
  await sessions.call('client-a', 'browserbase_start', {});
  assert.equal((await sessions.call('client-b', 'browserbase_navigate', { url: 'https://example.com' })).structuredContent.pbt, 'browserbase_not_started');
  await sessions.close('client-a');
  assert.equal(calls.filter(c => c[0] === 'end').length, 1);
  await sessions.close('client-b');
});

test('failed start does not enable page actions', async () => {
  const { sessions } = fixture({ startError: true });
  await sessions.listTools('client-a');
  const started = await sessions.call('client-a', 'browserbase_start', {});
  assert.equal(started.isError, true);
  const next = await sessions.call('client-a', 'browserbase_observe', {});
  assert.equal(next.structuredContent.pbt, 'browserbase_not_started');
  await sessions.close('client-a');
});
