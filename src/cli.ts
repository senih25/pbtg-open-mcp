// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP orchestration layer; see LICENSE and NOTICE.
//
// Lifecycle commands of the shared core (start | status | stop) and the stdio bridge for clients that can only launch
// stdio servers. The bridge holds no tools, policy, browser or terminal: it forwards MCP messages to the core and
// fails closed when the core is not there.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { coreStatus, endpoint, readToken, type Endpoint } from './core.js';

export const COMMANDS = ['start', 'status', 'stop', 'bridge'];
const tokenOf = (ep: Endpoint) => { try { return readToken(ep.tokenFile); } catch { return ''; } };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function cli(cmd: string): Promise<number> {
  const ep = endpoint();
  if (cmd === 'bridge') return bridge(ep);
  let token = tokenOf(ep);
  const st = token ? await coreStatus(ep, token) : null;
  if (cmd === 'status') {
    if (!st) { console.error(`PBT core: not running on ${ep.url}`); return 3; }
    console.log(JSON.stringify(st, null, 2)); return 0;
  }
  if (cmd === 'stop') {
    if (!st) { console.error(`PBT core: not running on ${ep.url}`); return 0; }
    await fetch(`${ep.url}/shutdown`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) }).catch(() => {});
    for (let i = 0; i < 40; i++) { await sleep(250); if (!(await coreStatus(ep, token, 1000))) { console.error(`PBT core: stopped (pid ${st.pid})`); return 0; } }
    console.error(`PBT core: pid ${st.pid} did not stop within 10 s`); return 1;
  }
  // start: one core per user; a running one is reported, not duplicated (the port is the lock)
  if (st) { console.log(`PBT core: already running, pid ${st.pid}, ${ep.url}/mcp`); return 0; }
  const child = spawn(process.execPath, [fileURLToPath(new URL('./index.js', import.meta.url)), 'core'], { cwd: homedir(), detached: true, stdio: 'ignore', windowsHide: true }); // a daemon must not pin the caller's directory
  let exited: number | null = null; child.once('exit', code => { exited = code ?? 1; });
  child.unref();
  for (let i = 0; i < 180 && exited === null; i++) {
    await sleep(500);
    token ||= tokenOf(ep);
    const s = token ? await coreStatus(ep, token, 1000) : null;
    if (s?.ready) { console.log(`PBT core: started, pid ${s.pid}, ${ep.url}/mcp`); return 0; }
  }
  console.error(exited === null ? 'PBT core: not ready after 90 s' : `PBT core: exited during startup (code ${exited}); see the startup diagnostics log`);
  return 1;
}

async function bridge(ep: Endpoint): Promise<number> {
  const token = tokenOf(ep);
  if (!token || !(await coreStatus(ep, token))) {
    console.error(`[pbt-bridge] no PBT core on ${ep.url}: start it with "personal-browser-terminal-mcp start". Refusing to run without it.`);
    return 1;
  }
  const makeUpstream = () => new StreamableHTTPClientTransport(new URL('/mcp', ep.url), { requestInit: { headers: { authorization: `Bearer ${token}` } } });
  const down = new StdioServerTransport();
  let up = makeUpstream(), initId: unknown, initialize: JSONRPCMessage | undefined, initialized = false, closing = false;
  let recovery: Promise<void> | null = null;
  const staleSession = (e: unknown) => {
    const message = e instanceof Error ? e.message : String(e);
    // Retry *only* the core's definitive missing-session response, never an ambiguous network failure or a tool result.
    return /"code":-32001,"message":"Session not found"/.test(message);
  };
  const attach = (transport: StreamableHTTPClientTransport, pending?: { id: string; resolve: () => void; reject: (e: Error) => void }) => {
    transport.onmessage = (m: JSONRPCMessage) => {
      if (pending && 'id' in m && m.id === pending.id) {
        if ('result' in m && typeof m.result.protocolVersion === 'string') {
          transport.setProtocolVersion(m.result.protocolVersion);
          pending.resolve();
        } else pending.reject(new Error('PBT core recovery initialize failed'));
        return; // Do not forward the internal handshake as a response to the OAuth proxy.
      }
      if ('result' in m && m.id === initId && typeof m.result.protocolVersion === 'string') transport.setProtocolVersion(m.result.protocolVersion);
      void down.send(m).catch(() => {});
    };
    transport.onerror = e => console.error(`[pbt-bridge] ${e.message}`);
  };
  attach(up);
  const reconnect = async () => {
    if (!initialize || !('method' in initialize) || initialize.method !== 'initialize' || closing)
      throw new Error('PBT core recovery requires an active initialized client');
    const fresh = makeUpstream();
    let accept!: () => void, reject!: (e: Error) => void;
    const handshake = new Promise<void>((resolve, fail) => { accept = resolve; reject = fail; });
    const id = `pbt-recover-${randomUUID()}`;
    attach(fresh, { id, resolve: accept, reject });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await fresh.start();
      await fresh.send({ ...initialize, id } as JSONRPCMessage);
      await Promise.race([handshake, new Promise<never>((_, fail) => {
        timer = setTimeout(() => fail(new Error('PBT core recovery initialize timed out')), 15000);
      })]);
      if (initialized) await fresh.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
      if (closing) throw new Error('PBT bridge closed during recovery');
      const old = up;
      up = fresh;
      await old.close().catch(() => {});
      console.error('[pbt-bridge] expired core session reinitialized');
    } catch (e) {
      await fresh.close().catch(() => {});
      throw e;
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
  const renewOnce = () => {
    if (!recovery) {
      const work = reconnect();
      recovery = work;
      void work.finally(() => { if (recovery === work) recovery = null; }).catch(() => {});
    }
    return recovery;
  };
  const send = async (m: JSONRPCMessage) => {
    if (recovery) await recovery;
    const original = up;
    try { await original.send(m); } catch (e) {
      if (!staleSession(e) || !initialize || closing || !('id' in m) || !('method' in m) || m.method === 'initialize') throw e;
      if (original === up) await renewOnce();
      else if (recovery) await recovery;
      if (closing) throw new Error('PBT bridge closed');
      await up.send(m); // Exactly one retry; the 404 means the old core session did not execute this request.
    }
  };
  down.onmessage = (m: JSONRPCMessage) => {
    if ('method' in m && m.method === 'initialize' && 'id' in m) { initId = m.id; initialize = m; }
    if ('method' in m && m.method === 'notifications/initialized') initialized = true;
    send(m).catch((e: Error) => {
      console.error(`[pbt-bridge] core unavailable: ${e.message}`);
      if ('method' in m && 'id' in m) void down.send({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: `PBT core unavailable: ${e.message}` } }).catch(() => {});
    });
  };
  await up.start(); await down.start();
  // The client closed stdin: end only this core session. Other clients and the PBT-G guard remain untouched.
  await new Promise<void>(resolve => { process.stdin.once('end', resolve); process.stdin.once('close', resolve); });
  closing = true;
  await (recovery as Promise<void> | null)?.catch(() => {});
  await up.terminateSession().catch(() => {});
  await up.close().catch(() => {});
  return 0;
}
