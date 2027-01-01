import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXTENSION_TAB_TOOLS, extensionBrowserCall, extensionTabsCall } from '../dist/extension-tabs.js';
import { newPageId } from '../dist/sessions.js';

test('normal-profile browser tool returns a structured page id that the session router can own', () => {
  assert.equal(newPageId({ content: [{ type: 'text', text: 'bridge result' }], structuredContent: { pageId: 88 } }), 88);
  assert.equal(newPageId({ content: [{ type: 'text', text: '88: Example Domain [selected]' }] }), 88);
});

test('extension tab tools expose a narrow, explicit API', () => {
  assert.deepEqual(EXTENSION_TAB_TOOLS.map(t => t.name), [
    'extension_tabs_list', 'extension_tabs_create', 'extension_tabs_activate', 'extension_tabs_navigate', 'extension_tabs_close'
  ]);
  assert.equal(EXTENSION_TAB_TOOLS[1].inputSchema.additionalProperties, false);
});

test('extension tab list uses the authenticated loopback bridge', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pbt-tabs-'));
  const tokenFile = join(dir, 'token');
  writeFileSync(tokenFile, 'test-token-which-is-long-enough-for-bridge-auth');
  const previous = process.env.PBT_CORE_TOKEN_FILE;
  process.env.PBT_CORE_TOKEN_FILE = tokenFile;
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (url, init) => {
    request = { url: String(url), init };
    return new Response(JSON.stringify({ ok: true, tabs: [{ id: 1 }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const result = await extensionTabsCall('extension_tabs_list', {});
    assert.equal(request.url, 'http://127.0.0.1:47802/list');
    assert.equal(request.init.headers.authorization, 'Bearer test-token-which-is-long-enough-for-bridge-auth');
    assert.equal(request.init.method, 'GET');
    assert.deepEqual(result.structuredContent.tabs, [{ id: 1 }]);
  } finally {
    globalThis.fetch = originalFetch;
    if (previous === undefined) delete process.env.PBT_CORE_TOKEN_FILE; else process.env.PBT_CORE_TOKEN_FILE = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('extension tab mutation forwards only the supplied typed arguments', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pbt-tabs-'));
  const tokenFile = join(dir, 'token');
  writeFileSync(tokenFile, 'test-token-which-is-long-enough-for-bridge-auth');
  const previous = process.env.PBT_CORE_TOKEN_FILE;
  process.env.PBT_CORE_TOKEN_FILE = tokenFile;
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (url, init) => {
    request = { url: String(url), init };
    return new Response(JSON.stringify({ ok: true, tab: { id: 7 } }), { status: 200 });
  };
  try {
    await extensionTabsCall('extension_tabs_navigate', { tabId: 7, url: 'https://example.test/' });
    assert.equal(request.url, 'http://127.0.0.1:47802/navigate');
    assert.equal(request.init.method, 'POST');
    assert.deepEqual(JSON.parse(request.init.body), { tabId: 7, url: 'https://example.test/' });
  } finally {
    globalThis.fetch = originalFetch;
    if (previous === undefined) delete process.env.PBT_CORE_TOKEN_FILE; else process.env.PBT_CORE_TOKEN_FILE = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('normal-profile browser tool posts tool name and typed arguments to the extension bridge', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pbt-browser-')); const tokenFile = join(dir, 'token');
  writeFileSync(tokenFile, 'test-token-which-is-long-enough-for-bridge-auth'); const previous = process.env.PBT_CORE_TOKEN_FILE; process.env.PBT_CORE_TOKEN_FILE = tokenFile;
  const originalFetch = globalThis.fetch; let request;
  globalThis.fetch = async (url, init) => { request = { url: String(url), init }; return new Response(JSON.stringify({ pageId: 88, title: 'Example Domain' }), { status: 200 }); };
  try {
    const result = await extensionBrowserCall('browser_new_page', { url: 'https://example.test/', background: true });
    assert.equal(request.url, 'http://127.0.0.1:47802/browser');
    assert.equal(request.init.method, 'POST');
    assert.deepEqual(JSON.parse(request.init.body), { tool: 'browser_new_page', arguments: { url: 'https://example.test/', background: true } });
    assert.equal(result.structuredContent.pageId, 88);
  } finally { globalThis.fetch = originalFetch; if (previous === undefined) delete process.env.PBT_CORE_TOKEN_FILE; else process.env.PBT_CORE_TOKEN_FILE = previous; rmSync(dir, { recursive: true, force: true }); }
});

test('extension tab bridge surfaces authentication and transport failures', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pbt-tabs-'));
  const tokenFile = join(dir, 'token');
  writeFileSync(tokenFile, 'test-token-which-is-long-enough-for-bridge-auth');
  const previous = process.env.PBT_CORE_TOKEN_FILE;
  process.env.PBT_CORE_TOKEN_FILE = tokenFile;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
  try {
    await assert.rejects(() => extensionTabsCall('extension_tabs_list', {}), /Unauthorized/);
  } finally {
    globalThis.fetch = originalFetch;
    if (previous === undefined) delete process.env.PBT_CORE_TOKEN_FILE; else process.env.PBT_CORE_TOKEN_FILE = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('extension tab results redact URL credentials, sensitive query values and fragments', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pbt-tabs-'));
  const tokenFile = join(dir, 'token');
  writeFileSync(tokenFile, 'test-token-which-is-long-enough-for-bridge-auth');
  const previous = process.env.PBT_CORE_TOKEN_FILE;
  process.env.PBT_CORE_TOKEN_FILE = tokenFile;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true, tabs: [{
    id: 9,
    url: 'https://user:pass@example.test/path?access_token=abc123&keep=yes&api_key=secret#private-fragment',
    nested: [{ url: 'https://example.test/?sessionid=xyz&view=full#state' }]
  }] }), { status: 200 });
  try {
    const result = await extensionTabsCall('extension_tabs_list', {});
    const tab = result.structuredContent.tabs[0];
    const parsed = new URL(tab.url);
    assert.equal(parsed.username, '');
    assert.equal(parsed.password, '');
    assert.equal(parsed.searchParams.get('access_token'), '[REDACTED]');
    assert.equal(parsed.searchParams.get('api_key'), '[REDACTED]');
    assert.equal(parsed.searchParams.get('keep'), 'yes');
    assert.equal(parsed.hash, '#[REDACTED]');
    const nested = new URL(tab.nested[0].url);
    assert.equal(nested.searchParams.get('sessionid'), '[REDACTED]');
    assert.equal(nested.searchParams.get('view'), 'full');
    assert.equal(nested.hash, '#[REDACTED]');
    assert.doesNotMatch(JSON.stringify(result), /abc123|secret|private-fragment|user:pass|xyz/);
  } finally {
    globalThis.fetch = originalFetch;
    if (previous === undefined) delete process.env.PBT_CORE_TOKEN_FILE; else process.env.PBT_CORE_TOKEN_FILE = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});
