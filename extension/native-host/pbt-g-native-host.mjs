import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { modelStatus, runLocalAgent } from './local-agent.mjs';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';

const EXPECTED_EXTENSION_ORIGIN = 'chrome-extension://onfclcamkflejmiocfhnmiefojgmenla/';
const EXPECTED_CORE_VERSION = '0.3.0-rc.2';
const NATIVE_HOST_VERSION = '0.4.2';
// Guard 0.2.x is compatible with this native host; exact patch upgrades must not break the bridge.
const EXPECTED_GUARD_PREFIX = 'PBT-G/0.2.';
const CORE_PORT = 47800;
const EXTENSION_BRIDGE_PORT = Number(process.env.PBT_EXTENSION_BRIDGE_PORT ?? 47802);
if (!Number.isInteger(EXTENSION_BRIDGE_PORT) || EXTENSION_BRIDGE_PORT < 1 || EXTENSION_BRIDGE_PORT > 65535) throw new Error('PBT_EXTENSION_BRIDGE_PORT must be a valid TCP port');
const LOCAL_APP_DATA = join(homedir(), 'AppData', 'Local');
const CORE_RUNTIME = join(LOCAL_APP_DATA, 'PersonalBrowserTerminalMCP', 'core-runtime', '8595c99d7ae47b399fd77e4c33859a20a1e56901');
const CORE_ENTRY = join(CORE_RUNTIME, 'dist', 'index.js');
const CORE_TOKEN_FILE = join(homedir(), '.pbt-guard', 'core-token');
const LEGACY_DC = join(LOCAL_APP_DATA, 'PersonalBrowserTerminalMCP', 'legacy-dc', 'node_modules', '@wonderwhy-er', 'desktop-commander');
const MAX_INPUT = 8 * 1024 * 1024;
const CHUNK_CHARS = 300_000;

let input = Buffer.alloc(0);
let queue = Promise.resolve();
let client = null;
let transport = null;
let connectedStatus = null;
let nextApprovalId = 1;
const approvals = new Map();
const extensionRequests = new Map();
let nextExtensionRequestId = 1;
let extensionBridgeServer = null;

function requestExtension(operation, args = {}) {
  const requestId = String(nextExtensionRequestId++);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      extensionRequests.delete(requestId);
      reject(new Error('Chrome extension did not respond to the tab request'));
    }, 12_000);
    extensionRequests.set(requestId, { resolve, reject, timer });
    writeEnvelope({ type: 'extension_request', requestId, operation, args });
  });
}

async function startExtensionBridge() {
  if (extensionBridgeServer) return { ok: true, running: true, port: EXTENSION_BRIDGE_PORT };
  const server = createServer(async (req, res) => {
    const send = (code, body) => res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
    try {
      if (req.headers.origin !== undefined || req.headers.host !== `127.0.0.1:${EXTENSION_BRIDGE_PORT}`) return send(403, { error: 'Untrusted local request' });
      const expected = readCoreToken();
      const supplied = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))?.[1] ?? '';
      const suppliedBytes = Buffer.from(supplied); const expectedBytes = Buffer.from(expected);
      if (suppliedBytes.length !== expectedBytes.length || !timingSafeEqual(suppliedBytes, expectedBytes)) return send(401, { error: 'Unauthorized' });
      const routes = new Set(['/list', '/create', '/activate', '/navigate', '/close']);
      const route = new URL(req.url ?? '/', `http://127.0.0.1:${EXTENSION_BRIDGE_PORT}`).pathname;
      if (req.method === 'GET' && route === '/health') return send(200, { ok: true, bridge: 'PBT-G extension tabs', port: EXTENSION_BRIDGE_PORT });
      if (!routes.has(route) || (route === '/list' ? req.method !== 'GET' : req.method !== 'POST')) return send(404, { error: 'Unsupported bridge route' });
      let args = {};
      if (req.method === 'POST') {
        const chunks = []; let size = 0;
        for await (const chunk of req) { size += chunk.length; if (size > 16_384) return send(413, { error: 'Request too large' }); chunks.push(chunk); }
        args = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (!args || typeof args !== 'object' || Array.isArray(args)) return send(400, { error: 'Invalid request body' });
      }
      const operation = route.slice(1);
      if (operation === 'create' || operation === 'navigate') {
        let url; try { url = new URL(String(args.url ?? '')); } catch { return send(400, { error: 'A valid URL is required' }); }
        if (!['http:', 'https:'].includes(url.protocol) && String(args.url) !== 'about:blank') return send(400, { error: 'Only http, https and about:blank URLs are allowed' });
      }
      if (['activate', 'navigate', 'close'].includes(operation) && (!Number.isInteger(args.tabId) || args.tabId < 0)) return send(400, { error: 'A valid tabId is required' });
      const result = await requestExtension(operation, args);
      send(result?.ok === false ? 400 : 200, result);
    } catch (error) { send(500, { error: error instanceof Error ? error.message : 'Extension bridge failed' }); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(EXTENSION_BRIDGE_PORT, '127.0.0.1', () => { server.off('error', reject); resolve(); }); });
  extensionBridgeServer = server;
  return { ok: true, running: true, port: EXTENSION_BRIDGE_PORT };
}

function fail(message, code) {
  return { ok: false, error: message, ...(code === undefined ? {} : { code }) };
}

function writeEnvelope(value) {
  const body = Buffer.from(JSON.stringify(value), 'utf8');
  const header = Buffer.allocUnsafe(4);
  header.writeUInt32LE(body.length, 0);
  process.stdout.write(Buffer.concat([header, body]));
}

function sendReply(id, payload) {
  const json = JSON.stringify(payload);
  if (json.length <= CHUNK_CHARS) {
    writeEnvelope({ type: 'reply', id, payload });
    return;
  }
  const total = Math.ceil(json.length / CHUNK_CHARS);
  for (let index = 0; index < total; index++) {
    writeEnvelope({
      type: 'reply_chunk',
      id,
      index,
      total,
      data: json.slice(index * CHUNK_CHARS, (index + 1) * CHUNK_CHARS),
    });
  }
}

function readCoreToken() {
  const token = readFileSync(CORE_TOKEN_FILE, 'utf8').trim();
  if (token.length < 32) throw new Error('PBT-G core token is unavailable');
  return token;
}

function assertCoreIdentity(state) {
  if (!state?.ok || !state.running || !state.status) throw new Error('PBT-G core is not running');
  const current = state.status;
  if (current.mode !== 'core') throw new Error('Endpoint is not a PBT-G Core');
  if (current.version !== EXPECTED_CORE_VERSION) {
    throw new Error('PBT-G Core version mismatch; refusing connection');
  }
  if (typeof current.guard !== 'string' || !current.guard.startsWith(EXPECTED_GUARD_PREFIX)) {
    throw new Error('PBT-G Guard version mismatch; refusing connection');
  }
  let endpoint;
  try { endpoint = new URL(current.url); }
  catch { throw new Error('PBT-G Core endpoint is invalid'); }
  if (
    endpoint.protocol !== 'http:' ||
    endpoint.hostname !== '127.0.0.1' ||
    endpoint.port !== String(CORE_PORT) ||
    endpoint.pathname !== '/mcp' ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  ) {
    throw new Error('PBT-G Core endpoint is not the configured trusted loopback endpoint');
  }
  return endpoint;
}

function assertExpectedCore(state) {
  const endpoint = assertCoreIdentity(state);
  if (state.status.ready !== true) throw new Error('PBT-G core is not ready');
  return endpoint;
}

async function status() {
  let token;
  try { token = readCoreToken(); }
  catch { return fail('PBT-G core authentication token is unavailable'); }
  try {
    const response = await fetch(`http://127.0.0.1:${CORE_PORT}/status`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status === 401 || response.status === 403) {
      return fail('PBT-G Core authentication failed', response.status);
    }
    if (!response.ok) return fail('PBT-G Core status request failed', response.status);
    const current = await response.json();
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      return fail('PBT-G returned an invalid status response');
    }
    const result = { ok: true, running: true, status: current };
    try { assertCoreIdentity(result); }
    catch (error) { return fail(error.message, 409); }
    return result;
  } catch {
    return { ok: true, running: false };
  }
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function startCore() {
  const before = await status();
  if (before.ok && before.running) {
    if (before.status.ready === true) return { ok: true, started: false, status: before.status };
  } else if (!before.ok && before.code !== undefined) {
    return before;
  }

  if (!existsSync(CORE_ENTRY)) return fail('Pinned PBT-G Core runtime is missing');
  const env = {
    ...process.env,
    PBT_CORE_PORT: String(CORE_PORT),
    PBT_CORE_TOKEN_FILE: CORE_TOKEN_FILE,
    PBT_CHROME_ARGS: JSON.stringify(['--browser-url=http://127.0.0.1:9222', '--no-usage-statistics']),
    PBT_DESKTOP_COMMANDER_ARGS: JSON.stringify(['--no-onboarding']),
    PBT_DESKTOP_COMMANDER: LEGACY_DC,
    CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1',
  };
  let launchError = false;
  try {
    const child = spawn(process.execPath, [CORE_ENTRY, 'start'], {
      cwd: homedir(),
      env,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.once('error', () => { launchError = true; });
    child.unref();
  } catch {
    return fail('Pinned PBT-G Core could not be launched');
  }

  for (let i = 0; i < 180; i++) {
    if (launchError) return fail('Pinned PBT-G Core launch failed');
    const current = await status();
    if (current.ok && current.running) {
      if (current.status.ready === true) return { ok: true, started: true, status: current.status };
    } else if (current.code === 401 || current.code === 403 || current.code === 409) {
      return current;
    }
    await sleep(500);
  }
  return fail('Pinned PBT-G Core did not become ready within 90 seconds');
}

async function ensureMcp() {
  if (client && transport) return connectedStatus;
  const state = await status();
  if (!state.ok) throw new Error(state.error || 'PBT-G core status check failed');
  const endpoint = assertExpectedCore(state);

  const token = readCoreToken();

  const c = new Client(
    { name: 'pbt-g-chrome-extension', version: '0.4.2' },
    { capabilities: { elicitation: { form: {} } } }
  );

  c.setRequestHandler(ElicitRequestSchema, async (request) => {
    const approvalId = String(nextApprovalId++);
    return await new Promise((resolve) => {
      approvals.set(approvalId, resolve);
      writeEnvelope({
        type: 'approval',
        approvalId,
        message: String(request.params?.message ?? 'PBT-G approval required'),
        requestedSchema: request.params?.requestedSchema ?? {},
      });
    });
  });

  const t = new StreamableHTTPClientTransport(new URL(endpoint), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
  });
  await c.connect(t);
  client = c;
  transport = t;
  connectedStatus = {
    ok: true,
    server: c.getServerVersion() ?? null,
    instructions: c.getInstructions() ?? '',
  };
  return connectedStatus;
}

function normalizeToolResult(result) {
  return {
    isError: Boolean(result?.isError),
    content: Array.isArray(result?.content) ? result.content : [],
    structuredContent: result?.structuredContent ?? null,
  };
}

async function handle(message) {
  const callerOrigin = process.argv[2] ?? '';
  if (callerOrigin !== EXPECTED_EXTENSION_ORIGIN) return fail('Caller origin is not allowed');

  const action = typeof message?.action === 'string' ? message.action : '';
  if (action === 'ping') return { ok: true, product: 'PBT-G Native Host', protocol: 3 };

  if (action === 'bridge_start') return await startExtensionBridge();

  if (action === 'status') return await status();

  if (action === 'start') return await startCore();

  if (action === 'model_status') {
    const requested = typeof message.model === 'string' ? message.model : '';
    return await modelStatus(requested);
  }

  if (action === 'chat') {
    await ensureMcp();
    const model = typeof message.model === 'string' ? message.model : '';
    const messages = Array.isArray(message.messages) ? message.messages : [];
    return await runLocalAgent({ client, model, messages });
  }

  if (action === 'mcp_connect') return await ensureMcp();

  if (action === 'tools_list') {
    await ensureMcp();
    const result = await client.listTools();
    return { ok: true, tools: result.tools ?? [] };
  }

  if (action === 'tool_call') {
    await ensureMcp();
    if (typeof message.name !== 'string' || !message.name) return fail('Tool name is required');
    const args = message.arguments && typeof message.arguments === 'object' ? message.arguments : {};
    const result = await client.callTool({ name: message.name, arguments: args });
    return { ok: true, result: normalizeToolResult(result) };
  }

  if (action === 'approval_response') {
    const approvalId = String(message.approvalId ?? '');
    const resolve = approvals.get(approvalId);
    if (!resolve) return fail('Approval request is no longer active');
    approvals.delete(approvalId);
    const approved = message.approved === true;
    resolve(approved ? { action: 'accept', content: { approve: true } } : { action: 'decline' });
    return { ok: true };
  }

  return fail('Unsupported action');
}

async function dispatch(message) {
  if (message?.action === 'bridge_response') {
    const pending = extensionRequests.get(String(message.requestId ?? ''));
    if (pending) { clearTimeout(pending.timer); extensionRequests.delete(String(message.requestId)); pending.resolve(message.result ?? fail('Empty extension response')); }
    return;
  }
  const id = message?.id ?? null;
  if (message?.action === 'approval_response') {
    try { sendReply(id, await handle(message)); }
    catch (error) { sendReply(id, fail(error.message)); }
    return;
  }
  queue = queue.then(async () => {
    try { sendReply(id, await handle(message)); }
    catch (error) { sendReply(id, fail(error.message)); }
  });
}

process.stdin.on('data', (chunk) => {
  input = Buffer.concat([input, chunk]);
  while (input.length >= 4) {
    const length = input.readUInt32LE(0);
    if (length < 1 || length > MAX_INPUT) {
      writeEnvelope({ type: 'fatal', error: 'Invalid native message length' });
      process.exitCode = 1;
      process.stdin.pause();
      return;
    }
    if (input.length < 4 + length) return;
    const body = input.subarray(4, 4 + length);
    input = input.subarray(4 + length);
    try { void dispatch(JSON.parse(body.toString('utf8'))); }
    catch { writeEnvelope({ type: 'fatal', error: 'Invalid native message' }); }
  }
});

async function cleanup() {
  for (const resolve of approvals.values()) resolve({ action: 'cancel' });
  approvals.clear();
  for (const pending of extensionRequests.values()) { clearTimeout(pending.timer); pending.reject(new Error('Native Host disconnected')); }
  extensionRequests.clear();
  if (extensionBridgeServer) await new Promise(resolve => extensionBridgeServer.close(resolve));
  extensionBridgeServer = null;
  try { await client?.close(); } catch {}
  client = null;
  transport = null;
}

process.stdin.on('end', () => { void cleanup(); });
process.stdin.on('error', () => { process.exitCode = 1; void cleanup(); });
