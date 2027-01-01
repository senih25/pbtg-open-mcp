// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu.
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const DEFAULT_URL = 'https://mcp.browserbase.com/mcp';
const ALLOWED_TOOLS = new Set(['start', 'navigate', 'observe', 'act', 'extract', 'end']);
type BrowserbaseConfig = { url: URL; apiKey: string };
type BrowserbaseTool = { name: string; description?: string; inputSchema: Record<string, unknown>; [key: string]: unknown };
type BrowserbaseClient = {
  connect(transport: unknown): Promise<void>;
  listTools(): Promise<{ tools: BrowserbaseTool[] }>;
  callTool(params: { name: string; arguments: Record<string, unknown> }, resultSchema?: unknown, options?: { signal?: AbortSignal }): Promise<any>;
  close(): Promise<void>;
};
type BrowserbaseState = {
  client: BrowserbaseClient;
  transport: unknown;
  tools: Map<string, BrowserbaseTool> | null;
  started: boolean;
  closed: boolean;
  startPending: Promise<any> | null;
  pending: Set<Promise<any>>;
};
type ClientFactory = (config: BrowserbaseConfig) => { client: BrowserbaseClient; transport: unknown };

const failure = (message: string, code: string) => ({
  isError: true,
  content: [{ type: 'text' as const, text: message }],
  structuredContent: { pbt: code }
});

export function browserbaseConfig(env: NodeJS.ProcessEnv = process.env): BrowserbaseConfig | null {
  const rawUrl = env.PBT_BROWSERBASE_MCP_URL || DEFAULT_URL;
  let url: URL;
  try { url = new URL(rawUrl); } catch { throw new Error('PBT_BROWSERBASE_MCP_URL is invalid'); }
  if (url.protocol !== 'https:' || url.hostname !== 'mcp.browserbase.com' ||
      url.port || url.username || url.password || url.search || url.hash || url.pathname !== '/mcp') {
    throw new Error('Browserbase MCP endpoint must be https://mcp.browserbase.com/mcp without credentials, query or fragment');
  }
  let apiKey = env.PBT_BROWSERBASE_API_KEY;
  const keyFile = env.PBT_BROWSERBASE_API_KEY_FILE;
  if (keyFile) {
    try { apiKey = readFileSync(keyFile, 'utf8').trim(); }
    catch { throw new Error('Browserbase API key file could not be read'); }
  }
  if (typeof apiKey !== 'string' || !apiKey.trim()) return null;
  if (apiKey.length > 4096 || /[\r\n]/.test(apiKey)) throw new Error('Browserbase API key has an invalid format');
  return { url, apiKey: apiKey.trim() };
}

function defaultClientFactory(config: BrowserbaseConfig) {
  const transport = new StreamableHTTPClientTransport(config.url, {
    requestInit: { headers: { Authorization: `Bearer ${config.apiKey}` } }
  });
  const client = new Client({ name: 'pbt-g-browserbase-provider', version: '1.0.0' }, { capabilities: {} });
  return { client, transport };
}

/**
 * Owns one hosted Browserbase MCP connection per downstream PBT-G MCP session.
 * A single Streamable HTTP transport is reused for start/navigate/observe/act/extract/end.
 */
export class BrowserbaseSessions {
  private readonly config: BrowserbaseConfig | null;
  private readonly clientFactory: ClientFactory;
  private readonly sessions = new Map<string, BrowserbaseState>();

  constructor(config: BrowserbaseConfig | null = browserbaseConfig(), clientFactory: ClientFactory = defaultClientFactory) {
    this.config = config;
    this.clientFactory = clientFactory;
  }

  enabled(): boolean { return !!this.config; }

  private async get(key: string): Promise<BrowserbaseState> {
    if (!this.config) throw new Error('Browserbase provider is not configured');
    const existing = this.sessions.get(key);
    if (existing) return existing;
    const { client, transport } = this.clientFactory(this.config);
    const state: BrowserbaseState = { client, transport, tools: null, started: false, closed: false, startPending: null, pending: new Set() };
    this.sessions.set(key, state);
    try {
      await client.connect(transport);
      const listed = await client.listTools();
      const tools = new Map<string, BrowserbaseTool>((listed.tools ?? [])
        .filter((tool: BrowserbaseTool) => ALLOWED_TOOLS.has(tool.name))
        .map((tool: BrowserbaseTool) => [tool.name, tool]));
      for (const name of ALLOWED_TOOLS) {
        if (!tools.has(name)) throw new Error(`Browserbase MCP is missing required tool: ${name}`);
      }
      state.tools = tools;
      return state;
    } catch (error) {
      this.sessions.delete(key);
      await client.close().catch(() => {});
      throw new Error(`Browserbase MCP initialization failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async listTools(key: string): Promise<BrowserbaseTool[]> {
    if (!this.enabled()) return [];
    const state = await this.get(key);
    return [...(state.tools?.values() ?? [])].map(tool => ({
      ...tool,
      name: `browserbase_${tool.name}`,
      description: `[Browserbase Cloud Browser] ${tool.description || ''}`
    }));
  }

  async call(key: string, name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<any> {
    if (!this.enabled()) return failure('Browserbase provider is not configured.', 'browserbase_unconfigured');
    const upstreamName = name.startsWith('browserbase_') ? name.slice('browserbase_'.length) : '';
    if (!ALLOWED_TOOLS.has(upstreamName)) return failure('Unsupported Browserbase tool.', 'browserbase_tool_not_allowed');
    let state: BrowserbaseState;
    try { state = await this.get(key); }
    catch (error) { return failure(error instanceof Error ? error.message : String(error), 'browserbase_connection_failed'); }
    if (state.closed) return failure('Browserbase MCP session is closed. Reconnect the PBT-G client.', 'browserbase_session_closed');
    if (upstreamName !== 'start' && upstreamName !== 'end' && !state.started) {
      return failure('Call browserbase_start before using Browserbase page tools.', 'browserbase_not_started');
    }
    if (upstreamName === 'start' && state.startPending) return state.startPending;
    const invoke = async () => {
      const result = await state.client.callTool({ name: upstreamName, arguments: args ?? {} }, undefined, signal ? { signal } : undefined);
      if (!result?.isError && upstreamName === 'start') state.started = true;
      if (!result?.isError && upstreamName === 'end') state.started = false;
      return result;
    };
    const trackedInvoke = () => {
      const pending = invoke();
      state.pending.add(pending);
      void pending.then(() => state.pending.delete(pending), () => state.pending.delete(pending));
      return pending;
    };
    if (upstreamName === 'start') {
      state.startPending = trackedInvoke().finally(() => { state.startPending = null; });
      return state.startPending;
    }
    try { return await trackedInvoke(); }
    catch (error) { return failure(`Browserbase ${upstreamName} failed: ${error instanceof Error ? error.message : String(error)}`, 'browserbase_upstream_error'); }
  }

  async close(key: string): Promise<void> {
    const state = this.sessions.get(key);
    if (!state) return;
    this.sessions.delete(key);
    state.closed = true;
    await Promise.allSettled([...state.pending]);
    try {
      if (state.started && state.tools?.has('end')) {
        await state.client.callTool({ name: 'end', arguments: {} });
        state.started = false;
      }
    } catch { /* cleanup is best-effort; never mask the downstream close */ }
    await state.client.close().catch(() => {});
  }

  async closeAll(): Promise<void> {
    await Promise.allSettled([...this.sessions.keys()].map(key => this.close(key)));
  }
}
