// SPDX-License-Identifier: Apache-2.0
// Profile-bound Chrome tab operations routed through the authenticated PBT-G Native Host bridge.
import { readToken, endpoint } from './core.js';

export const EXTENSION_TAB_TOOLS = [
  { name: 'extension_tabs_list', description: 'List tabs in the Chrome profile that has the PBT-G extension installed. Returns only tab id, title, URL, active state and window id.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'extension_tabs_create', description: 'Open a new tab in the Chrome profile connected to PBT-G. Only http, https and about:blank URLs are accepted.', inputSchema: { type: 'object', properties: { url: { type: 'string', description: 'Absolute http(s) URL or about:blank' }, active: { type: 'boolean', description: 'Whether to activate the new tab (default true)' } }, required: ['url'], additionalProperties: false } },
  { name: 'extension_tabs_activate', description: 'Activate an existing tab in the connected Chrome profile.', inputSchema: { type: 'object', properties: { tabId: { type: 'integer' } }, required: ['tabId'], additionalProperties: false } },
  { name: 'extension_tabs_navigate', description: 'Navigate an existing tab to an http(s) URL or about:blank.', inputSchema: { type: 'object', properties: { tabId: { type: 'integer' }, url: { type: 'string' } }, required: ['tabId', 'url'], additionalProperties: false } },
  { name: 'extension_tabs_close', description: 'Close an existing tab in the connected Chrome profile.', inputSchema: { type: 'object', properties: { tabId: { type: 'integer' } }, required: ['tabId'], additionalProperties: false } },
] as const;

const bridgePort = Number(process.env.PBT_EXTENSION_BRIDGE_PORT ?? 47802);
if (!Number.isInteger(bridgePort) || bridgePort < 1 || bridgePort > 65535) throw new Error('PBT_EXTENSION_BRIDGE_PORT must be a valid TCP port');

const SENSITIVE_QUERY_KEY = /^(?:access[_-]?token|refresh[_-]?token|id[_-]?token|token|api[_-]?key|key|password|passwd|secret|authorization|auth|code|session(?:id)?|sid)$/i;
function sanitizeUrl(value: string): string {
  try {
    const parsed = new URL(value);
    parsed.username = '';
    parsed.password = '';
    for (const key of [...parsed.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEY.test(key)) parsed.searchParams.set(key, '[REDACTED]');
    }
    if (parsed.hash) parsed.hash = '[REDACTED]';
    return parsed.toString();
  } catch { return '[INVALID URL]'; }
}
function sanitizePayload(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizePayload);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    out[key] = key.toLowerCase() === 'url' && typeof child === 'string' ? sanitizeUrl(child) : sanitizePayload(child);
  }
  return out;
}
export async function extensionBrowserCall(tool: string, args: Record<string, unknown>, signal?: AbortSignal) {
  if (!/^browser_[a-z0-9_]+$/.test(tool)) throw new Error('Invalid extension browser tool name');
  const ep = endpoint(); const token = readToken(ep.tokenFile);
  const response = await fetch('http://127.0.0.1:' + bridgePort + '/browser', {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ tool, arguments: args }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(300000)]) : AbortSignal.timeout(300000),
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : 'Chrome extension browser bridge HTTP ' + response.status);
  const safePayload = sanitizePayload(payload) as Record<string, unknown>;
  return { content: [{ type: 'text' as const, text: JSON.stringify(safePayload) }], structuredContent: safePayload };
}
export async function extensionTabsCall(name: string, args: Record<string, unknown>) {
  const ep = endpoint();
  const token = readToken(ep.tokenFile);
  const url = 'http://127.0.0.1:' + bridgePort + '/' + name.slice('extension_tabs_'.length);
  const response = await fetch(url, {
    method: name === 'extension_tabs_list' ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${token}`, ...(name === 'extension_tabs_list' ? {} : { 'content-type': 'application/json' }) },
    ...(name === 'extension_tabs_list' ? {} : { body: JSON.stringify(args) }),
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof payload.error === 'string' ? payload.error : `Chrome extension bridge HTTP ${response.status}`);
  const safePayload = sanitizePayload(payload) as Record<string, unknown>;
  return { content: [{ type: 'text' as const, text: JSON.stringify(safePayload) }], structuredContent: safePayload };
}