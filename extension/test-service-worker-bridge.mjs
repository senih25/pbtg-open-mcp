import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const source = readFileSync(fileURLToPath(new URL('./service-worker.js', import.meta.url)), 'utf8').replace(/^\\uFEFF/, '');
const event = () => { const listeners = []; return { addListener: fn => listeners.push(fn), fire: (...args) => listeners.forEach(fn => fn(...args)), listeners }; };
test('service worker connects the Native Host bridge and relays tab operations to chrome.tabs', async () => {
  const sent = [];
  const port = { onMessage: event(), onDisconnect: event(), postMessage: message => sent.push(message) };
  const calls = [];
  const chrome = {
    runtime: { id: 'extension-id', lastError: null, onInstalled: event(), onMessage: event(), connectNative: name => { assert.equal(name, 'com.bayankulu.pbt_g'); return port; } },
    sidePanel: { setPanelBehavior: async () => {} },
    tabs: {
      query: async query => { calls.push(['query', query]); return [{ id: 1, title: 'T', url: 'https://example.test/', active: true, windowId: 2, index: 0, status: 'complete' }]; },
      create: async args => { calls.push(['create', args]); return { id: 2, title: 'New', url: args.url, active: args.active, windowId: 2 }; },
      update: async (id, args) => { calls.push(['update', id, args]); return { id, title: 'Updated', url: args.url ?? 'https://example.test/', active: args.active ?? true, windowId: 2 }; },
      remove: async id => { calls.push(['remove', id]); }
    }
  };
  vm.runInNewContext(source, { chrome, Promise, String, Number, Boolean, setTimeout, clearTimeout, console });
  assert.equal(sent[0].action, 'bridge_start');
  const request = async (operation, args = {}) => {
    const before = sent.length;
    port.onMessage.fire({ type: 'extension_request', requestId: String(before), operation, args });
    for (let i = 0; i < 20 && sent.length === before; i++) await new Promise(r => setTimeout(r, 0));
    return sent.at(-1);
  };
  const list = await request('list');
  assert.deepEqual(list.result.tabs.map(t => t.id), [1]);
  const create = await request('create', { url: 'https://example.test/new', active: true });
  assert.equal(create.result.tab.id, 2);
  const activate = await request('activate', { tabId: 1 });
  assert.equal(activate.result.tab.active, true);
  const navigate = await request('navigate', { tabId: 1, url: 'https://example.test/next' });
  assert.equal(navigate.result.tab.url, 'https://example.test/next');
  const close = await request('close', { tabId: 1 });
  assert.equal(close.result.closed, 1);
  assert.deepEqual(calls.map(c => c[0]), ['query', 'create', 'update', 'update', 'remove']);
});
