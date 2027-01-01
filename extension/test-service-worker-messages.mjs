import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const source = readFileSync(fileURLToPath(new URL('./service-worker.js', import.meta.url)), 'utf8').replace(/^\uFEFF/, '');
const event = () => { const listeners = []; return { addListener: fn => listeners.push(fn), fire: (...args) => listeners.forEach(fn => fn(...args)), listeners }; };

test('service worker forwards only validated RPC payload fields to Native Host', async () => {
  const sent = [];
  const port = { onMessage: event(), onDisconnect: event(), postMessage: message => sent.push(message) };
  const runtime = { id: 'extension-id', lastError: null, onInstalled: event(), onMessage: event(), connectNative: () => port,
    sendNativeMessage: (host, message, callback) => { assert.equal(host, 'com.bayankulu.pbt_g'); sent.push(message); callback({ type: 'reply', payload: { ok: true } }); } };
  const chrome = { runtime, sidePanel: { setPanelBehavior: async () => {} }, tabs: { query: async () => [], create: async () => ({}), update: async () => ({}), remove: async () => {} } };
  vm.runInNewContext(source, { chrome, Promise, String, Number, Boolean, Array, setTimeout, clearTimeout, console });
  const dispatch = async message => new Promise(resolve => {
    const listener = runtime.onMessage.listeners[0];
    assert.equal(listener(message, { id: 'extension-id' }, resolve), true);
  });
  const cases = [
    [{ action: 'model_status', model: 'qwen3:4b-instruct', ignored: 'x' }, { action: 'model_status', model: 'qwen3:4b-instruct' }],
    [{ action: 'chat', model: 'qwen3:4b-instruct', messages: [{ role: 'user', content: 'test' }], ignored: 'x' }, { action: 'chat', model: 'qwen3:4b-instruct', messages: [{ role: 'user', content: 'test' }] }],
    [{ action: 'tool_call', name: 'extension_tabs_list', arguments: { pageId: 1 }, ignored: 'x' }, { action: 'tool_call', name: 'extension_tabs_list', arguments: { pageId: 1 } }],
    [{ action: 'approval_response', approvalId: '7', approved: true, ignored: 'x' }, { action: 'approval_response', approvalId: '7', approved: true }],
  ];
  for (const [input, expected] of cases) {
    const before = sent.length;
    const response = await dispatch(input);
    assert.deepEqual(response, { ok: true });
    assert.equal(JSON.stringify(sent[before]), JSON.stringify(expected));
  }
  const rejected = await new Promise(resolve => {
    const result = runtime.onMessage.listeners[0]({ action: 'tool_call', name: 'bad' }, { id: 'other-extension' }, resolve);
    assert.equal(result, false);
    resolve(undefined);
  });
  assert.equal(rejected, undefined);
});
