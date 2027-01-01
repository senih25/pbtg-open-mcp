// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP orchestration layer; see LICENSE and NOTICE.
//
// Shared core: one PBT process (one guard, one browser child, one terminal child) serving many MCP clients over
// Streamable HTTP on loopback. Each client gets its own MCP session (own Server, transport, approvals, cancellation,
// audit identity); pages and processes are owned per session by the Router (sessions.ts).
// Access: 127.0.0.1 only, a bearer token from an owner-only file, no browser origins. Loopback alone is not a boundary
// on Windows: other local accounts (service accounts, agent sandbox users) can reach 127.0.0.1.
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { aclViolations, restrictWindowsFile } from './diagnostics.js';

export const HOST = '127.0.0.1';
const MAX_BODY = 16 * 2 ** 20;

export type Endpoint = { port: number; url: string; tokenFile: string };
export function endpoint(env: NodeJS.ProcessEnv = process.env): Endpoint {
  const port = env.PBT_CORE_PORT ? Number(env.PBT_CORE_PORT) : 47800;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`PBT_CORE_PORT must be a port number (got ${JSON.stringify(env.PBT_CORE_PORT)})`);
  // ~/.pbt-guard: PBT-G denies tool writes there and shell commands that mention it
  return { port, url: `http://${HOST}:${port}`, tokenFile: env.PBT_CORE_TOKEN_FILE || join(homedir(), '.pbt-guard', 'core-token') };
}

export const readToken = (file: string) => readFileSync(file, 'utf8').trim();
/** The core's bearer token, created once: owner-only (POSIX 0600; Windows: no inherited entries, current user only). */
export function ensureToken(file: string): string {
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    try {
      writeFileSync(file, '', { flag: 'wx', mode: 0o600 }); // restricted while still empty
      try { if (process.platform === 'win32') restrictWindowsFile(file); writeFileSync(file, randomBytes(32).toString('base64url')); }
      catch (e) { try { unlinkSync(file); } catch { /* already gone */ } throw e; }
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; } // created concurrently
  }
  // An existing file is checked too: a token others can read is refused, not used (fail closed).
  const loose = process.platform === 'win32' ? aclViolations(file) : (statSync(file).mode & 0o077 ? ['readable by group or others'] : []);
  if (loose.length) throw new Error(`${file} is not owner-only (${loose.join(', ')}); delete it so a new token is created, or restrict it`);
  const token = readToken(file);
  if (token.length < 32) throw new Error(`${file} does not hold a valid PBT core token; delete it to create a new one`);
  return token;
}

/** /status of a running core, or null (not running, not a PBT core, or a different token). */
export async function coreStatus(ep: Endpoint, token: string, ms = 3000): Promise<Record<string, any> | null> {
  try {
    const r = await fetch(`${ep.url}/status`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(ms) });
    const s = r.ok ? await r.json() as Record<string, any> : null;
    return s?.mode === 'core' ? s : null;
  } catch { return null; }
}

type Ref = { id: string; label: string; drain?: () => Promise<void> };
type Session = Ref & { client?: { name: string; version: string }; created: number; lastSeen: number; server: Server; transport: StreamableHTTPServerTransport };
export type CoreOptions = {
  port: number; token: string; maxSessions: number; idleMs: number; evictMs: number;
  ready: Promise<unknown>;                                   // resolves when both children are up
  makeServer(session: Ref): Server; // may set session.drain: end the session's in-flight calls with an answer before it closes
  opened(id: string): void;
  closed(id: string, label: string, reason: string): Promise<void>;
  describe(id: string): Record<string, unknown>;
  busy(id: string): boolean;                                 // calls in progress: never evicted or expired
  info(): Record<string, unknown>;
  shutdown(reason: string): void;
  log(kind: string, fields?: Record<string, unknown>): void;
};

const send = (res: ServerResponse, code: number, body: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body)); };
const rpcError = (res: ServerResponse, http: number, code: number, message: string) => send(res, http, { jsonrpc: '2.0', error: { code, message }, id: null });
const readBody = (req: IncomingMessage) => new Promise<unknown>((resolve, reject) => {
  const chunks: Buffer[] = []; let size = 0;
  req.on('data', (c: Buffer) => { size += c.length; if (size > MAX_BODY) { reject(Object.assign(new Error('request body too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
  req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(Object.assign(new Error('Parse error'), { status: 400, rpc: -32700 })); } });
  req.on('error', reject);
});

/** Binds 127.0.0.1:port (EADDRINUSE is thrown to the caller: the port is the single-instance lock) and serves /mcp,
 *  /status and /shutdown. Every route needs the bearer token; unknown paths (OAuth discovery included) get 404. */
export async function serveCore(o: CoreOptions): Promise<{ http: HttpServer; sessions: Map<string, Session>; end(id: string, reason: string): Promise<void> }> {
  const sessions = new Map<string, Session>(), expected = Buffer.from(o.token), hosts = [`127.0.0.1:${o.port}`, `localhost:${o.port}`];
  const authorized = (req: IncomingMessage) => {
    const got = Buffer.from(/^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '');
    return got.length === expected.length && timingSafeEqual(got, expected);
  };
  const end = async (id: string, reason: string) => {
    const s = sessions.get(id); if (!s) return;
    sessions.delete(id);
    await s.drain?.();
    o.log('session_close', { session: s.label, client: s.client?.name ?? null, reason, age_s: Math.round((Date.now() - s.created) / 1000) });
    await o.closed(id, s.label, reason).catch(e => o.log('session_cleanup_failed', { session: s.label, error: String(e) }));
    await s.server.close().catch(() => {});
  };
  const http = createServer(async (req, res) => {
    try {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      if (!['/mcp', '/status', '/shutdown'].includes(path)) return send(res, 404, { error: 'not found' });
      if (req.headers.origin !== undefined) return send(res, 403, { error: 'browser origins are not accepted' }); // no CORS, no web pages (Origin: null included)
      if (!hosts.includes(String(req.headers.host).toLowerCase())) return send(res, 403, { error: 'unexpected Host header' }); // DNS rebinding
      if (!authorized(req)) { o.log('auth_rejected', { path, token: req.headers.authorization ? 'wrong' : 'missing', user_agent: String(req.headers['user-agent'] ?? '').slice(0, 80) }); return send(res, 401, { error: 'missing or invalid bearer token' }); }
      if (path === '/status') return req.method === 'GET' ? send(res, 200, { ...o.info(), sessions: [...sessions.values()].map(s => ({ session: s.label, client: s.client ?? null, idle_s: Math.round((Date.now() - s.lastSeen) / 1000), ...o.describe(s.id) })) }) : send(res, 405, { error: 'GET only' });
      if (path === '/shutdown') { if (req.method !== 'POST') return send(res, 405, { error: 'POST only' }); send(res, 200, { ok: true }); return o.shutdown('http_shutdown'); }
      await o.ready;
      const sid = req.headers['mcp-session-id'];
      const body = req.method === 'POST' ? await readBody(req) : undefined;
      if (typeof sid === 'string') {
        const s = sessions.get(sid);
        if (!s) return rpcError(res, 404, -32001, 'Session not found');
        s.lastSeen = Date.now();
        return await s.transport.handleRequest(req, res, body);
      }
      if (req.method !== 'POST' || !isInitializeRequest(body)) return rpcError(res, 400, -32000, 'Bad Request: no valid session ID; start with initialize');
      // At the limit the least recently used session idle for evictMs makes room (health checks such as `mcp list` open
      // sessions and never close them); an evicted client that comes back gets 404 and re-initializes, as MCP requires.
      if (sessions.size >= o.maxSessions) {
        const lru = [...sessions.values()].filter(s => Date.now() - s.lastSeen >= o.evictMs && !o.busy(s.id)).sort((x, y) => x.lastSeen - y.lastSeen)[0];
        if (!lru) return rpcError(res, 503, -32000, `PBT busy: ${sessions.size} client sessions are active (limit ${o.maxSessions})`);
        await end(lru.id, 'evicted_lru');
      }
      const ref: Ref = { id: '', label: '' }, now = Date.now();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: randomUUID,
        onsessioninitialized: id => {
          Object.assign(ref, { id, label: id.slice(0, 8) });
          sessions.set(id, { ...ref, client: body.params.clientInfo, created: now, lastSeen: now, server, transport });
          o.opened(id);
          o.log('session_open', { session: ref.label, client: body.params.clientInfo?.name ?? null, client_version: body.params.clientInfo?.version ?? null, open: sessions.size });
        },
        onsessionclosed: id => end(id, 'client_delete'),
      });
      transport.onclose = () => { if (ref.id) void end(ref.id, 'transport_closed'); };
      const server = o.makeServer(ref);
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      const err = e as { status?: number; rpc?: number; message?: string };
      o.log('http_error', { error: err.message ?? String(e) });
      if (!res.headersSent) rpcError(res, err.status ?? 500, err.rpc ?? -32603, err.status ? err.message ?? 'error' : 'Internal error');
    }
  });
  // Clients that vanish without DELETE: their session (and the processes it owns) ends after idleMs without a request.
  setInterval(() => { for (const s of [...sessions.values()]) if (Date.now() - s.lastSeen > o.idleMs && !o.busy(s.id)) void end(s.id, 'idle'); }, Math.min(60000, o.idleMs)).unref();
  await new Promise<void>((resolve, reject) => { http.once('error', reject); http.listen(o.port, HOST, () => { http.off('error', reject); resolve(); }); });
  return { http, sessions, end };
}
