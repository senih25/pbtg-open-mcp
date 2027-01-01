#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP orchestration layer; see LICENSE and NOTICE.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, GetPromptRequestSchema, ListPromptsRequestSchema, ListResourcesRequestSchema, ListResourceTemplatesRequestSchema, ListToolsRequestSchema, ReadResourceRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { existsSync, readFileSync } from 'node:fs';
import { availableParallelism, homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { UPSTREAM, legacyTerminalCommand, upstreamCommand } from './upstream.js';
import { assertRuntimeProvenance } from './provenance.js';
import { StartupLog, Tail, childInitTimeout, childProcessOf, probeElevation } from './diagnostics.js';
import { stripUnservedUi } from './descriptors.js';
import { COMMANDS, cli } from './cli.js';
import { coreStatus, endpoint, ensureToken, serveCore } from './core.js';
import { CREATES, Router, defaultLimits, listedPids, pinnedLegacySpawn, unknownLegacyHandle } from './sessions.js';
import { COORDINATE_INPUT_TOOLS, CoordinateBrowserInput, cdpBaseFromArgs } from './browser-input.js';
import { loadNativeFilesystem, nativeFilesystemCallResult } from './native-filesystem.js';
import { isNativeProcessPid, legacySessionsNeeded, loadNativeProcess, nativeProcessCallResult, nativeProcessSupportsStart, nativeSessionsResult, runningProcesses } from './native-process.js';
import { isNativeSearchId, legacySearchCallResult, loadNativeSearch, nativeSearchCallResult, nativeSearchSupportsStart } from './native-search.js';
import { nativeToolCall } from './native-tool-error.js';
import { childEnv, type ChildEnvKey } from './child-env.js';
import { retired } from './retired.js';
import { TERMINAL_TOOLS, TERMINAL_TOOL_NAMES } from './terminal-tools.js';
import { terminalRuntimeConfig, terminalRuntimeConfigResult } from './terminal-config.js';
import { createFormApprovalAsk, getElicitationSupport } from './elicitation.js';
import { readGuardPolicySummary } from './guard-policy-summary.js';
import { EXTENSION_TAB_TOOLS, extensionBrowserCall, extensionTabsCall } from './extension-tabs.js';
import { BrowserbaseSessions } from './browserbase-provider.js';

type Child = { key: 'browser' | 'terminal'; label: string; client: Client };
// Policy layer contract. The bundled implementation is PBT-G in guard/ (proprietary, see guard/LICENSE).
type Hooks = { ask(message: string): Promise<boolean | null>; client(): { name: string; version: string } | undefined };
type Guard = { call(name: string, args: Record<string, unknown>, run: () => Promise<any>, ctx?: Partial<Hooks> & { session?: string }): Promise<any>; getPolicySummary?(): unknown; workspaceRoots?: string[]; instructions?: string; product?: string; noteTools?(tools: any[]): void };
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
// start | status | stop | bridge: small client-side commands, no diagnostics file, no children. Anything else runs a server.
if (COMMANDS.includes(process.argv[2])) process.exit(await cli(process.argv[2]));
const shared = process.argv[2] === 'core'; // shared core over loopback HTTP; otherwise the classic one-client stdio server
const browserMode = process.env.PBT_BROWSER_MODE || 'cdp';
if (!['cdp', 'normal-profile-extension'].includes(browserMode)) throw new Error('PBT_BROWSER_MODE must be cdp or normal-profile-extension');
// Startup diagnostics (src/diagnostics.ts). Every exit goes through exitWith, so the log always names the reason.
const log = new StartupLog();
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const tagged = (e: unknown, reason: string) => Object.assign(e instanceof Error ? e : new Error(String(e)), { pbtReason: reason });
function exitWith(reason: string, code: number): never { log.event('exit', { reason, code }); process.exit(code); }
process.on('uncaughtException', e => { console.error(`[personal-browser-terminal-mcp] uncaught exception: ${e instanceof Error ? e.stack : String(e)}`); exitWith('uncaught_exception', 1); });
process.on('unhandledRejection', e => { console.error(`[personal-browser-terminal-mcp] unhandled rejection: ${e instanceof Error ? e.stack : String(e)}`); exitWith('unhandled_rejection', 1); });
// A child without resources/prompts answers -32601; treat that as empty instead of failing the merged list.
const orEmpty = <T>(p: Promise<T>, empty: T) => p.catch(() => empty);
const prefix = (key: Child['key'], name: string) => `${key}_${name}`;
const unprefix = (name: string) => name.startsWith('browser_') ? ['browser', name.slice(8)] as const : name.startsWith('terminal_') ? ['terminal', name.slice(9)] as const : null;
function jsonArgs(name: string): string[] { const raw = process.env[name]; if (!raw) return []; try { const v = JSON.parse(raw); if (!Array.isArray(v) || !v.every(x => typeof x === 'string')) throw new Error('must be a JSON string array'); return v; } catch (e) { throw tagged(new Error(`${name} is invalid: ${errText(e)}`), 'startup_failed:config'); } }
// No `roots` capability: chrome-devtools-mcp would wait up to 5 s per tool call on an unanswered roots/list. Its file scope comes from --workspace instead.
// stderr is piped (always drained, still forwarded to our stderr) so a sanitized tail can be logged; initialize has an explicit timeout.
const spawned: StdioClientTransport[] = []; // closed before a failed startup exits, so a hung child cannot outlive it
const starting: Promise<Child>[] = [];      // awaited too: SDK close() returns right after SIGKILL, before the child's last records
const exited: Promise<unknown>[] = [];      // each child's own close, awaited too: after a failed initialize `starting` has already settled
let startupFailing = false;                 // set once one child failed: the others are then aborted, not failing on their own
async function makeChild(key: Child['key'], label: string, spec: { command: string; args: string[]; source: string }, env: Record<string, string>, timeout: number): Promise<Child> {
  const transport = new StdioClientTransport({ command: spec.command, args: spec.args, env, stderr: 'pipe' });
  spawned.push(transport);
  // One close sequence per child (EOF, SIGTERM, SIGKILL), shared by every caller: after a failed initialize the SDK starts its own
  // close(), which takes the process: a later close() returned at once, so a child ignoring EOF and SIGTERM outlived PBT's exit.
  const close = transport.close.bind(transport); let closing: Promise<void> | undefined;
  transport.close = () => closing ??= close();
  const tail = new Tail(), raw = log.rawSink(key), t0 = Date.now();
  let childPid: number | null = null, spawnError: NodeJS.ErrnoException | undefined;
  transport.stderr?.on('data', (d: Buffer) => { process.stderr.write(d); tail.push(d); raw?.(d); });
  log.event('child_start', { child: key, source: spec.source, command: spec.command, args: spec.args, timeout_ms: timeout });
  const spawnFailed = (e: unknown) => { log.event('child_spawn_failed', { child: key, elapsed_ms: Date.now() - t0, code: (e as NodeJS.ErrnoException).code ?? null, error: errText(e), stderr_tail: tail.value() }); return tagged(e, `startup_failed:${key}:spawn`); };
  const start = transport.start.bind(transport);
  transport.start = async () => {
    try { await start(); } catch (e) { throw spawnFailed(e); }
    childPid = transport.pid ?? null; // the SDK forgets its process on close
    const proc = childProcessOf(transport);
    // Windows: cross-spawn runs an unresolved command through cmd.exe and turns its exit into an ENOENT 'error' event
    proc?.once('error', e => { spawnError = e as NodeJS.ErrnoException; log.event('child_error', { child: key, child_pid: childPid, code: spawnError.code ?? null, error: errText(e) }); });
    proc?.once('close', (code, signal) => log.event('child_exit', { child: key, child_pid: childPid, code, signal, stderr_tail: tail.value() }));
    if (proc) exited.push(new Promise(r => proc.once('close', r)));
    log.event('child_spawned', { child: key, child_pid: childPid, spawn_ms: Date.now() - t0 });
  };
  const client = new Client({ name: 'personal-browser-terminal-mcp', version: pkg.version }, { capabilities: {} });
  try { await client.connect(transport, { timeout }); } catch (e) {
    if ((e as { pbtReason?: string }).pbtReason) throw e;
    if (spawnError?.code === 'ENOENT') throw spawnFailed(spawnError);
    if (startupFailing) { log.event('child_init_aborted', { child: key, child_pid: childPid, elapsed_ms: Date.now() - t0 }); throw tagged(e, `startup_failed:${key}:initialize`); }
    log.event('child_init_failed', { child: key, child_pid: childPid, elapsed_ms: Date.now() - t0, timeout_ms: timeout, code: (e as { code?: unknown }).code ?? null, error: errText(e), stderr_tail: tail.value() });
    throw tagged(e, `startup_failed:${key}:initialize`);
  }
  log.event('child_ready', { child: key, child_pid: childPid, init_ms: Date.now() - t0 });
  console.error(`[personal-browser-terminal-mcp] ${key} pid ${transport.pid}`); return { key, label, client };
}
// Child command: PBT_<K>_COMMAND/_ARGS override it; otherwise the pinned local browser dependency or the opted-in terminal package (PBT_DESKTOP_COMMANDER). There is no npx default.
function childSpec(key: Child['key']): { command: string; args: string[]; source: string } { const K = key.toUpperCase(); const command = process.env[`PBT_${K}_COMMAND`]; const args = jsonArgs(`PBT_${K}_ARGS`); if (!command && args.length) throw tagged(new Error(`PBT_${K}_ARGS needs PBT_${K}_COMMAND: there is no npx default`), 'startup_failed:config'); return command ? { command, args, source: `override ${command}` } : key === 'browser' ? upstreamCommand(key) : legacyTerminalCommand(process.env.PBT_DESKTOP_COMMANDER ?? ''); }
// PBT_GUARD_MODULE: unset = bundled guard/index.mjs when present, "none" = no guard, otherwise a module path. A guard that fails to load aborts startup (fail-closed).
async function loadGuard(hooks: Hooks): Promise<Guard | null> {
  const bundled = fileURLToPath(new URL('../guard/index.mjs', import.meta.url)); const spec = process.env.PBT_GUARD_MODULE || (existsSync(bundled) ? bundled : 'none');
  if (spec === 'none' && !process.env.PBT_GUARD_MODULE && (process.env.PBT_GUARD_POLICY || existsSync(join(homedir(), '.pbt-guard', 'policy.json'))))
    throw new Error('PBT-G is configured (policy file present) but guard/index.mjs is missing: refusing to start unguarded. Set PBT_GUARD_MODULE=none to run without PBT-G explicitly.');
  if (spec === 'none') return null;
  const guard: Guard = await (await import(pathToFileURL(spec).href)).createGuard(hooks); console.error(`[personal-browser-terminal-mcp] guard loaded: ${spec}`); return guard;
}
// Elicitation-based approval through one client's server: each MCP session asks its own user.
const askVia = (server: Server | undefined) => createFormApprovalAsk(server);
async function main() {
  // Runtime provenance: production refuses missing, tampered, mismatched or unsigned builds; development logs warnings.
  const provenance = assertRuntimeProvenance();
  log.event('provenance', { mode: provenance.mode, ok: provenance.ok, errors: provenance.errors.length ? provenance.errors : undefined,
    mcpVersion: provenance.manifest?.mcpVersion, guardVersion: provenance.manifest?.guardVersion, gitCommit: provenance.manifest?.gitCommit,
    buildMode: provenance.manifest?.buildMode, artifact: provenance.manifest?.buildArtifactSha256 });
  // The guard is created before the children: its workspace roots become Chrome DevTools MCP's --workspace, so both layers enforce one workspace.
  log.event('start', { version: pkg.version, mode: shared ? 'core' : 'stdio', browser_mode: browserMode, node: process.version, platform: process.platform, ppid: process.ppid, entry: fileURLToPath(import.meta.url) });
  probeElevation(state => log.event('privilege', { elevation: state }));
  const timeout = childInitTimeout();
  let stdioServer: Server | undefined; // stdio mode: the one client. Core mode: these hooks stay unused, every call carries its own session's.
  let stopStdio: (() => void) | undefined;
  const guard = await loadGuard({ ask: m => askVia(stdioServer)(m), client: () => stdioServer?.getClientVersion() }).catch(e => { log.event('guard', { state: 'failed', error: errText(e) }); throw tagged(e, 'startup_failed:guard'); });
  let browserbaseProvider: BrowserbaseSessions;
  try { browserbaseProvider = new BrowserbaseSessions(); }
  catch (e) { log.event('browserbase_config', { state: 'invalid', error: errText(e) }); browserbaseProvider = new BrowserbaseSessions(null); }
  log.event('browserbase_provider', { state: browserbaseProvider.enabled() ? 'configured' : 'disabled' });
  log.event('guard', { state: guard ? 'loaded' : 'none', product: guard?.product ?? null });
  const nativeFilesystem = await loadNativeFilesystem().catch(e => { log.event('native_filesystem', { state: 'failed', error: errText(e) }); throw tagged(e, 'startup_failed:native_filesystem'); });
  log.event('native_filesystem', { state: nativeFilesystem ? 'loaded' : 'none', product: nativeFilesystem?.product ?? null, tools: nativeFilesystem?.tools.size ?? 0 });
  const nativeProcess = await loadNativeProcess().catch(e => { log.event('native_process', { state: 'failed', error: errText(e) }); throw tagged(e, 'startup_failed:native_process'); });
  log.event('native_process', { state: nativeProcess ? 'loaded' : 'none', product: nativeProcess?.product ?? null, tools: nativeProcess?.tools.size ?? 0 });
  const nativeSearch = await loadNativeSearch().catch(e => { log.event('native_search', { state: 'failed', error: errText(e) }); throw tagged(e, 'startup_failed:native_search'); });
  log.event('native_search', { state: nativeSearch ? 'loaded' : 'none', product: nativeSearch?.product ?? null, tools: nativeSearch?.tools.size ?? 0 });
  const terminalExtraArgs = jsonArgs('PBT_DESKTOP_COMMANDER_ARGS');
  // Bring-your-own, off by default: PBT_TERMINAL_COMMAND (any provider) wins over PBT_DESKTOP_COMMANDER (the pinned package the
  // user installed). With neither, legacy-backed calls get PBT's own answer and no terminal child is ever started.
  const terminalSource = process.env.PBT_TERMINAL_COMMAND ? 'explicit' : process.env.PBT_DESKTOP_COMMANDER ? 'pinned-package' : 'not-configured';
  const terminalConfigured = terminalSource !== 'not-configured';
  const unconfigured = (tool: string) => ({ isError: true, content: [{ type: 'text' as const, text: `${tool} was not run: it needs a legacy terminal provider and none is configured, so no provider was started. Personal Browser & Terminal MCP does not install one; configuring one (PBT_DESKTOP_COMMANDER or PBT_TERMINAL_COMMAND) is the user's decision, see "Legacy terminal provider" in the README.` }], structuredContent: { pbt: 'provider_unconfigured', tool } });
  // Each child (and every shell the terminal child starts) sees only an allowlisted environment; names only are logged.
  const envFor = (key: ChildEnvKey) => {
    let picked: ReturnType<typeof childEnv>;
    try { picked = childEnv(key); } catch (e) { throw tagged(e instanceof Error ? e : new Error(String(e)), 'startup_failed:config'); }
    const { env, optIn, sensitiveOptIn } = picked;
    env.PBT_UNIFIED_PARENT = '1';
    if (process.env.PBT_UPSTREAM_TELEMETRY !== '1') {
      env.CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS = '1';
      env.DESKTOP_COMMANDER_DISABLE_TELEMETRY = '1';
    }
    log.event('child_env', { child: key, names: Object.keys(env).sort(), opt_in: optIn, sensitive_opt_in: sensitiveOptIn });
    return env;
  };
  const env = { browser: envFor('browser'), terminal: envFor('terminal') };
  log.event('child_deferred', {
    child: 'terminal',
    source: terminalSource === 'explicit' ? 'explicit provider resolved on activation' : terminalConfigured ? 'opted-in pinned package resolved on activation' : 'not configured',
    timeout_ms: timeout
  });
  let children: Child[] = [], byKey = new Map<Child['key'], Child>(), closing = false;
  let terminalStarting: Promise<Child> | null = null;
  let terminalTransport: StdioClientTransport | null = null;
  let terminalSpec: { command: string; args: string[]; source: string } | null = null;
  let terminalAttempted = false; // a start was ever attempted in this runtime, whatever came of it
  const resolveTerminal = () => {
    if (terminalSpec) return terminalSpec;
    const spec = childSpec('terminal');
    spec.args.push(...terminalExtraArgs);
    terminalSpec = spec;
    return spec;
  };
  // Answered for only when the provider a start would run is the opted-in pinned package (PBT_DESKTOP_COMMANDER, SEN-147); a
  // missing or mismatched package keeps the old path, which fails closed.
  const pinnedLegacyOnly = () => { try { return pinnedLegacySpawn(resolveTerminal().source, terminalExtraArgs); } catch { return false; } };
  const ensureTerminal = async (): Promise<Child> => {
    const existing = byKey.get('terminal');
    if (existing) return existing;
    if (terminalStarting) return terminalStarting;
    terminalAttempted = true;
    let terminal: { command: string; args: string[]; source: string };
    try {
      terminal = resolveTerminal();
    } catch (e) {
      listedNames.delete('terminal');
      log.event('terminal_lazy_start_failed', { phase: 'provider_resolution', error: errText(e) });
      throw e;
    }
    const spawnedBefore = spawned.length;
    listedNames.delete('terminal');
    const childPromise = makeChild('terminal', UPSTREAM.terminal.label, terminal, env.terminal, timeout);
    terminalTransport = spawned[spawnedBefore] ?? null;
    const pending = childPromise
      .then(child => {
        byKey.set('terminal', child);
        children.push(child);
        log.event('child_activated', { child: 'terminal', reason: 'legacy_operation' });
        return child;
      })
      .catch(async e => {
        listedNames.delete('terminal');
        await Promise.allSettled(spawned.slice(spawnedBefore).map(t => t.close()));
        log.event(closing ? 'terminal_lazy_start_aborted' : 'terminal_lazy_start_failed', { error: errText(e) });
        throw e;
      })
      .finally(() => { terminalStarting = null; terminalTransport = null; });
    terminalStarting = pending;
    return pending;
  };
  let markReady!: () => void; const ready = new Promise<void>(r => { markReady = r; });
  // The router's view of the children (internal lifecycle calls, not model actions: no guard, no approval, no audit entry).
  const dc = async (name: string, args: Record<string, unknown>) => terminalConfigured ? (await ensureTerminal()).client.callTool({ name, arguments: args }) as Promise<any> : unconfigured(`terminal_${name}`);
  const cdm = (name: string, args: Record<string, unknown>) => byKey.get('browser')!.client.callTool({ name, arguments: args }).then(r => { if (r.isError) throw new Error(JSON.stringify(r.content).slice(0, 200)); return r; });
  const processRunning = (): Promise<Set<number>> => runningProcesses(nativeProcess, router?.pids() ?? [], async () => listedPids(await dc('list_sessions', {})));
  // Legacy process sessions exist only in a started legacy child (hybrid starts put them there also with the native module);
  // the shared core additionally knows whether its sessions own any. Otherwise the listing is answered from native handles.
  const legacyListing = () => (byKey.has('terminal') || !!terminalStarting) && (!router || legacySessionsNeeded(!!nativeProcess, router.pids()));
  // Names each child listed in its last successful tools/list. A legacy terminal call is forwarded only for one of them: the
  // upstream also answers names it does not list. Without any successful listing nothing is forwarded (fail closed).
  const listedNames = new Map<Child['key'], Set<string>>();
  const childTools = async (c: Child, signal?: AbortSignal) => { const { tools } = await c.client.listTools(undefined, { signal }); listedNames.set(c.key, new Set(tools.map(t => t.name))); return tools; };
  // By handle range, not by whether the module still holds it: a finished, swept native handle must not reach the legacy child.
  // Public terminal descriptors are PBT's own (src/terminal-tools.ts) and never require the legacy child to start.
  // The live terminal tools/list inventory is fetched only when a legacy-backed call actually needs forwarding.
  const terminalTools = () => TERMINAL_TOOLS.map(t => {
    const pbtOwned = t.name === 'terminal_get_config';
    const hybridSearch = nativeSearch?.tools.has(t.name) === true;
    const hybridProcess = nativeProcess?.tools.has(t.name) === true;
    const native = nativeFilesystem?.tools.has(t.name) || (!!nativeProcess && t.name === 'terminal_list_sessions');
    const label = pbtOwned || hybridSearch || hybridProcess ? 'PBT Router' : native ? 'Native Host'
      : terminalConfigured ? UPSTREAM.terminal.label : t.name === 'terminal_list_sessions' ? 'PBT Router' : 'Provider not configured';
    return { ...t, description: `[${label}] ${t.description}` };
  });
  const processTerminate = async (pid: number) => {
    if (isNativeProcessPid(pid)) {
      if (!nativeProcess) throw new Error('native process module unavailable for reserved handle');
      return nativeProcess.cleanup(pid);
    }
    return dc('force_terminate', { pid });
  };
  const searchStop = async (sessionId: string) => {
    if (isNativeSearchId(sessionId)) {
      if (!nativeSearch) throw new Error('native search module unavailable for reserved session id');
      return nativeSearch.cleanup(sessionId);
    }
    return dc('stop_search', { sessionId });
  };
  const router = shared ? new Router(defaultLimits(process.env, availableParallelism()), {
    running: processRunning, terminate: processTerminate, stopSearch: searchStop,
    // a manual trace whose start answered after its session ended
    stopTrace: pageId => (browserMode === 'normal-profile-extension' ? extensionBrowserCall('browser_performance_stop_trace', { pageId }) : cdm('performance_stop_trace', { pageId })).then(r => { log.event('trace_cleanup', { page: pageId, result: 'stopped' }); return r; },
      e => { log.event('trace_cleanup', { page: pageId, result: 'stop_failed', error: String(e?.message ?? e).slice(0, 200) }); throw e; }) }) : null;
  // Core mode binds its port before any child starts: a second core stops here, before spawning anything.
  const core = shared ? await startCore() : null;
  const browser = childSpec('browser'); browser.args.push(...jsonArgs('PBT_CHROME_ARGS')); for (const root of guard?.workspaceRoots ?? []) browser.args.push('--workspace', root);
  // Performance tools would send page URLs to Google's CrUX API: third-party network use stays off with telemetry.
  if (!browser.source.startsWith('override') && process.env.PBT_UPSTREAM_TELEMETRY !== '1') browser.args.push('--no-performance-crux');
  let coordinateBase: string | null = null;
  try { coordinateBase = cdpBaseFromArgs(browser.args); } catch { log.event('coordinate_input_unavailable', { reason: 'invalid_or_mismatched_loopback_endpoint' }); }
  // Use the pinned upstream's structured IDs internally; page titles are untrusted text.
  // Coordinate input speaks CDP over the global WebSocket (Node 22+). Where it is missing (Node 20) the tools are not offered.
  const websocket = typeof WebSocket === 'function';
  if (coordinateBase && !websocket) log.event('coordinate_input_unavailable', { reason: 'websocket_unavailable', node: process.version });
  const internalStructured = !!coordinateBase && websocket && !browser.args.some(a => /^--(?:no-)?experimental(?:StructuredContent|-structured-content)(?:=|$)/.test(a));
  if (internalStructured) browser.args.push('--experimentalStructuredContent');
  const coordinateTools = coordinateBase && websocket ? COORDINATE_INPUT_TOOLS : [];
  const coordinateInput = new CoordinateBrowserInput(coordinateBase, signal => byKey.get('browser')!.client.callTool({ name: 'list_pages', arguments: {} }, undefined, { signal }));
  console.error(`[personal-browser-terminal-mcp] browser: ${browser.source}; terminal: ${terminalConfigured ? 'deferred' : 'not configured'}`);
  starting.push(makeChild('browser',UPSTREAM.browser.label,browser,env.browser,timeout));
  children = await Promise.all(starting);
  byKey = new Map(children.map(c => [c.key,c])); markReady();

  /** One MCP server per client connection (stdio: the only one). All of them share the children, the guard and the router. */
  function makeServer(session?: { id: string; label: string; drain?: () => Promise<void> }): Server {
    const stopping = new AbortController();
    const stop = () => { if (!stopping.signal.aborted) stopping.abort(); };
    // Session ending (shutdown, eviction): abort its running calls upstream so each gets an error answer instead of a client timeout (bounded, 2 s).
    if (session && router) session.drain = async () => { stop(); for (const end = Date.now() + 2000; router.busy(session.id) && Date.now() < end;) await new Promise(r => setTimeout(r, 20)); };
    else if (!session) stopStdio = stop;
    const server = new Server({name:'personal-browser-terminal-mcp',version:pkg.version},{capabilities:{tools:{},resources:{},prompts:{}},instructions:guard?.instructions});
    const ctx = session && { ask: askVia(server), client: () => server.getClientVersion(), get session() { return session.label; } };
    let clientElicitationLogged = false;
    const noteClientElicitation = () => {
      if (!session || clientElicitationLogged) return;
      clientElicitationLogged = true;
      log.event('client_capabilities', { session: session.label, client: server.getClientVersion()?.name ?? null, elicitation: getElicitationSupport(server.getClientCapabilities()) });
    };
    server.setRequestHandler(ListToolsRequestSchema, async () => { noteClientElicitation(); const browserChild=byKey.get('browser'); if(!browserChild) throw new Error('Browser MCP unavailable'); const browserTools=(await childTools(browserChild)).map(t=>({...stripUnservedUi(t),name:prefix('browser',t.name),description:`[${browserChild.label}] ${t.description || ''}`})); const cloudTools = await browserbaseProvider.listTools(session?.id ?? 'stdio').catch(e => { log.event('browserbase_tools_unavailable', { session: session?.label ?? 'stdio', error: errText(e).slice(0, 200) }); return []; }); const tools=[...browserTools,...cloudTools,...terminalTools(),...coordinateTools,...(shared ? EXTENSION_TAB_TOOLS : [])]; guard?.noteTools?.(tools); if (session) log.event('tools_listed', { session: session.label, tools: tools.length }); return {tools}; });
    server.setRequestHandler(CallToolRequestSchema, async (req, extra) => { noteClientElicitation(); const args = req.params.arguments ?? {};
      const gctx = { ...ctx, signal: AbortSignal.any([extra.signal, stopping.signal]) }; // pending Guard work ends with the client call or server shutdown
      const isCoordinate = COORDINATE_INPUT_TOOLS.some(t => t.name === req.params.name);
      if (shared && browserMode === 'normal-profile-extension' && req.params.name.startsWith('browser_')) {
        const signal = CREATES.has(req.params.name) ? undefined : AbortSignal.any([extra.signal, stopping.signal]);
        const invoke = async () => {
          // Never silently downgrade an isolation request, even with an older companion extension.
          if (req.params.name === 'browser_new_page' && Object.hasOwn(args, 'isolatedContext')) return {
            isError: true, content: [{ type: 'text' as const, text: 'Isolated browser contexts are unavailable in normal-profile-extension mode; no tab was created.' }],
            structuredContent: { pbt: 'unsupported_context' }
          };
          return extensionBrowserCall(req.params.name, args, signal);
        };
        const run = router && session ? () => router.call(session.id, req.params.name, args, invoke) : invoke;
        return guard ? await guard.call(req.params.name, args, run, gctx) : await run();
      }
      if (req.params.name.startsWith('browserbase_')) {
        const invoke = () => browserbaseProvider.call(session?.id ?? 'stdio', req.params.name, args, gctx.signal);
        return guard ? await guard.call(req.params.name, args, invoke, gctx) : await invoke();
      }
      if (shared && EXTENSION_TAB_TOOLS.some(t => t.name === req.params.name)) {
        const invoke = () => extensionTabsCall(req.params.name, args);
        const run = router && session ? () => router.call(session.id, req.params.name, args, invoke) : invoke;
        return guard ? await guard.call(req.params.name, args, run, gctx) : await run();
      }
      if (isCoordinate) {
        const invoke = () => coordinateInput.call(req.params.name, args, AbortSignal.any([extra.signal, stopping.signal]));
        const run = router && session ? () => router.call(session.id, req.params.name, args, invoke) : invoke;
        return guard ? await guard.call(req.params.name, args, run, gctx) : await run();
      }
      const refusal = retired(req.params.name, args);
      if (refusal) {
        const run = async () => refusal;
        return guard ? await guard.call(req.params.name, args, run, gctx) : await run();
      }
      if (req.params.name === 'terminal_get_config') {
        const invoke = async () => terminalRuntimeConfigResult(terminalRuntimeConfig({
          version: pkg.version,
          client: server.getClientVersion() ?? null,
          elicitation: getElicitationSupport(server.getClientCapabilities()),
          shared,
          guardProduct: guard?.product ?? null,
          nativeFilesystem: !!nativeFilesystem,
          nativeProcess: !!nativeProcess,
          nativeSearch: !!nativeSearch,
          legacyTerminalState: byKey.has('terminal') ? 'active' : terminalStarting ? 'starting' : 'deferred',
          legacyTerminalSource: terminalSource,
          upstreamTelemetryEnabled: process.env.PBT_UPSTREAM_TELEMETRY === '1',
        }));
        const run = router && session ? () => router.call(session.id, req.params.name, args, invoke) : invoke;
        return guard ? await guard.call(req.params.name, args, run, gctx) : await run();
      }
      const searchSessionId = typeof args.sessionId === 'string' ? args.sessionId : undefined;
      const nativeSearchRequest = req.params.name === 'terminal_start_search'
        ? !!nativeSearch && nativeSearchSupportsStart(args)
        : (req.params.name === 'terminal_get_more_search_results' || req.params.name === 'terminal_stop_search')
          ? isNativeSearchId(searchSessionId)
          : false;
      if (nativeSearchRequest) {
        const agentRef = server.getClientVersion()?.name;
        if (!agentRef) throw new Error('native search route requires a client identity');
        const invoke = async () => {
          if (!nativeSearch) {
            return { isError: true, content: [{ type: 'text' as const, text: 'Reserved native search session id cannot be handled because the native search module is unavailable.' }], structuredContent: { pbt: 'native_search_unavailable', sessionId: searchSessionId } };
          }
          return nativeToolCall(async () => nativeSearchCallResult(req.params.name, await nativeSearch.call(req.params.name, args, {
            sessionRef: session?.id ?? 'stdio',
            agentRef,
            taskRef: session?.label ?? 'stdio'
          }), args));
        };
        const run = router && session ? () => router.call(session.id, req.params.name, args, invoke) : invoke;
        return guard ? await guard.call(req.params.name, args, run, gctx) : await run();
      }
      const processPid = typeof args.pid === 'number' ? args.pid : undefined;
      const nativeProcessRequest = req.params.name === 'terminal_start_process'
        ? !!nativeProcess && nativeProcessSupportsStart(args)
        : (req.params.name === 'terminal_read_process_output' || req.params.name === 'terminal_interact_with_process' || req.params.name === 'terminal_force_terminate')
          ? isNativeProcessPid(processPid)
          : false;
      if (nativeProcessRequest) {
        const agentRef = server.getClientVersion()?.name;
        if (!agentRef) throw new Error('native process route requires a client identity');
        const invoke = async () => {
          if (!nativeProcess) {
            return { isError: true, content: [{ type: 'text' as const, text: 'Reserved native process handle cannot be handled because the native process module is unavailable.' }], structuredContent: { pbt: 'native_process_unavailable', pid: processPid } };
          }
          return nativeToolCall(async () => nativeProcessCallResult(req.params.name, await nativeProcess.call(req.params.name, args, {
            sessionRef: session?.id ?? 'stdio',
            agentRef,
            taskRef: session?.label ?? 'stdio'
          })));
        };
        const run = router && session ? () => router.call(session.id, req.params.name, args, invoke) : invoke;
        return guard ? await guard.call(req.params.name, args, run, gctx) : await run();
      }
      if (nativeFilesystem?.tools.has(req.params.name)) {
        const invoke = async () => nativeToolCall(async () => nativeFilesystemCallResult(await nativeFilesystem.call(req.params.name, args, {
          sessionRef: session?.id,
          agentRef: server.getClientVersion()?.name
        }), args, req.params.name));
        const run = router && session ? () => router.call(session.id, req.params.name, args, invoke) : invoke;
        return guard ? await guard.call(req.params.name, args, run, gctx) : await run();
      }
      const target = unprefix(req.params.name); if (!target) throw new Error(`Unknown tool namespace: ${req.params.name}. Use browser_* or terminal_*.`);
      if (target[0] === 'browser' && !byKey.get('browser')) throw new Error('Browser MCP unavailable');
      // Core mode: a client's cancellation (or its session ending) aborts only its own request upstream, which frees a busy child for the
      // other sessions sooner; calls that create owned resources run to completion so the router can record or stop what they made.
      // The router enforces ownership inside run(), after PBT-G decided. Classic stdio mode forwards no cancellation, as before.
      const signal = router && !CREATES.has(req.params.name) ? AbortSignal.any([extra.signal, stopping.signal]) : undefined;
      const upstream = async () => {
        if (req.params.name === 'terminal_list_sessions' && !legacyListing()) return nativeSessionsResult(nativeProcess?.running() ?? []);
        const unlisted = () => ({ isError: true, content: [{ type: 'text' as const, text: `${req.params.name} is not a published terminal tool that the terminal child lists; it is not forwarded.` }], structuredContent: { pbt: 'unlisted', tool: req.params.name } });
        // An unpublished name can never be forwarded, so it must not start the deferred legacy terminal child either.
        if (target[0] === 'terminal' && !TERMINAL_TOOL_NAMES.has(req.params.name)) return unlisted();
        // No legacy provider configured (the default): PBT answers, nothing is resolved or started.
        if (target[0] === 'terminal' && !terminalConfigured) return unconfigured(req.params.name);
        // The pinned provider's process and search handles live only in its child's memory: before that child was ever started
        // none can resolve, so it is not started to say so. Any other provider's state model is unknown: it is started as before.
        const unknown = target[0] === 'terminal' && !terminalAttempted ? unknownLegacyHandle(req.params.name, args) : undefined;
        if (unknown && pinnedLegacyOnly()) return req.params.name === 'terminal_get_more_search_results' ? legacySearchCallResult(unknown) : unknown;
        const child = target[0] === 'terminal' ? await ensureTerminal() : byKey.get('browser')!;
        if (signal?.aborted) throw signal.reason ?? new Error('call aborted');
        // Forwarded only for a published PBT terminal tool that the child's live inventory still lists.
        if (child.key === 'terminal' && !(TERMINAL_TOOL_NAMES.has(req.params.name) && (listedNames.get('terminal') ?? new Set((await childTools(child, signal)).map(t => t.name))).has(target[1]))) return unlisted();
        const result = await child.client.callTool({name:target[1],arguments:req.params.arguments}, undefined, { signal });
        if (child.key === 'terminal' && (req.params.name === 'terminal_start_search' || req.params.name === 'terminal_get_more_search_results')) return legacySearchCallResult(result);
        if (req.params.name === 'terminal_list_sessions' && child.key === 'terminal' && nativeProcess) {
          const pids = [...nativeProcess.running()];
          if (pids.length) {
            const existingContent = Array.isArray((result as { content?: unknown }).content)
              ? (result as { content: { type: string; text?: string }[] }).content
              : [];
            return { ...result, content: [...existingContent, ...nativeSessionsResult(pids).content] };
          }
        }
        // Enabling structured IDs for private routing must not expose a second, unfiltered web-content channel.
        if (internalStructured && child.key === 'browser') { const { structuredContent: _internal, ...publicResult } = result; return publicResult; }
        return result;
      };
      const run = router && session ? () => router.call(session.id, req.params.name, args, upstream) : upstream;
      return guard ? await guard.call(req.params.name, args, run, gctx) : await run(); });
    server.setRequestHandler(ListResourcesRequestSchema, async () => { const browserChild=byKey.get('browser'); if(!browserChild) throw new Error('Browser MCP unavailable'); return {resources:(await orEmpty(browserChild.client.listResources(), {resources: []})).resources.map(r=>({...r,uri:`pbt://browser/${encodeURIComponent(r.uri)}`,name:`[${browserChild.label}] ${r.name || r.uri}`}))}; });
    server.setRequestHandler(ReadResourceRequestSchema, async req => { const m=req.params.uri.match(/^pbt:\/\/(browser|terminal)\/(.*)$/); if(!m) throw new Error('Invalid unified resource URI'); const key=m[1] as Child['key']; if(key==='terminal') throw new Error('Terminal MCP resources are retired in Personal Browser & Terminal MCP'); const child=byKey.get('browser'); if(!child) throw new Error('Browser MCP unavailable'); return await child.client.readResource({uri:decodeURIComponent(m[2])}); });
    server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => { const browserChild=byKey.get('browser'); if(!browserChild) throw new Error('Browser MCP unavailable'); return {resourceTemplates:(await orEmpty(browserChild.client.listResourceTemplates(), {resourceTemplates: []})).resourceTemplates.map(t=>({...t,uriTemplate:`pbt://browser/${encodeURIComponent(t.uriTemplate)}`,name:`[${browserChild.label}] ${t.name || t.uriTemplate}`}))}; });
    server.setRequestHandler(ListPromptsRequestSchema, async () => { const browserChild=byKey.get('browser'); if(!browserChild) throw new Error('Browser MCP unavailable'); return {prompts:(await orEmpty(browserChild.client.listPrompts(), {prompts: []})).prompts.map(p=>({...p,name:prefix('browser',p.name),description:`[${browserChild.label}] ${p.description || ''}`}))}; });
    server.setRequestHandler(GetPromptRequestSchema, async req => { const target=unprefix(req.params.name); if(!target) throw new Error('Unknown prompt namespace'); if(target[0]==='terminal') throw new Error('Terminal MCP prompts are retired in Personal Browser & Terminal MCP'); const child=byKey.get('browser'); if(!child) throw new Error('Browser MCP unavailable'); return await child.client.getPrompt({name:target[1],arguments:req.params.arguments}); });
    return server;
  }

  async function startCore() {
    const ep = endpoint(), token = ensureToken(ep.tokenFile), started = Date.now();
    const int = (name: string, dflt: number, min: number) => { const v = Number(process.env[name] || dflt); if (!Number.isInteger(v) || v < min) throw tagged(new Error(`${name} must be an integer >= ${min}`), 'startup_failed:config'); return v; };
    const maxSessions = int('PBT_MAX_SESSIONS', 32, 1), idleMs = int('PBT_SESSION_IDLE_MS', 8 * 3600_000, 1000), evictMs = int('PBT_SESSION_EVICT_MS', 60_000, 0);
    try {
      return await serveCore({ port: ep.port, token, maxSessions, idleMs, evictMs, ready, makeServer,
        opened: id => router!.open(id),
        // A session's own processes end with it, as they did when its stdio server exited; its pages stay open for the user.
        closed: async (id, label, reason) => { await browserbaseProvider.close(id); const { pids, searches, tracePageId } = router!.close(id);
          const trace = tracePageId === undefined ? [] : [cdm('performance_stop_trace', { pageId: tracePageId })];
          const r = await Promise.allSettled([...trace, ...pids.map(pid => processTerminate(pid)), ...searches.map(sessionId => searchStop(sessionId))]);
          if (r.length) log.event('session_cleanup', { session: label, reason, processes: pids.length, searches: searches.length,
            trace: tracePageId === undefined ? null : r[0].status === 'fulfilled' ? 'stopped' : `stop_failed: ${String((r[0] as PromiseRejectedResult).reason?.message ?? r[0]).slice(0, 200)}`,
            failed: r.filter(x => x.status === 'rejected').length }); },
        describe: id => router!.owned(id), busy: id => router!.busy(id),
        info: () => ({ product: 'personal-browser-terminal-mcp', mode: 'core', browserMode, version: pkg.version, pid: process.pid, ready: byKey.has('browser'), url: `${ep.url}/mcp`,
          provenance: { ok: provenance.ok, buildMode: provenance.manifest?.buildMode ?? null, gitCommit: provenance.manifest?.gitCommit ?? null, artifact: provenance.manifest?.buildArtifactSha256 ?? null },
          uptime_s: Math.round((Date.now() - started) / 1000), rss_mb: Math.round(process.memoryUsage.rss() / 2 ** 20), guard: guard?.product ?? 'none',
          guardPolicySummary: readGuardPolicySummary(guard),
          limits: { ...router!.limits, maxSessions, idleMs, evictMs } }),
        shutdown: reason => void shutdown(reason),
        log: (kind, fields) => log.event(kind, fields) });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
      const running = await coreStatus(ep, token);
      if (running) { console.error(`[personal-browser-terminal-mcp] core already running: pid ${running.pid}, ${ep.url}/mcp`); exitWith('already_running', 0); }
      throw tagged(new Error(`port ${ep.port} on ${ep.url} is used by another program (set PBT_CORE_PORT)`), 'startup_failed:port');
    }
  }
  // Stop the children and exit on a signal, when the stdio client disconnects (stdin closed), or on /shutdown (core), so no server outlives its clients.
  async function shutdown(reason: string) { if (closing) return; closing = true; stopStdio?.(); log.event('shutdown', { reason }); await browserbaseProvider.closeAll();
    if (core) { core.http.close(); await Promise.allSettled([...core.sessions.keys()].map(id => core.end(id, 'core_shutdown'))); }
    if (nativeProcess) {
      try {
        const result = await nativeProcess.shutdown(2000) as { remaining?: unknown[] } | undefined;
        log.event('native_process_shutdown', { remaining: Array.isArray(result?.remaining) ? result.remaining.length : 0 });
      } catch (e) { log.event('native_process_shutdown', { error: errText(e) }); }
    }
    if (nativeSearch) {
      try {
        const result = await nativeSearch.shutdown(2000) as { remaining?: unknown[] } | undefined;
        log.event('native_search_shutdown', { remaining: Array.isArray(result?.remaining) ? result.remaining.length : 0 });
      } catch (e) { log.event('native_search_shutdown', { error: errText(e) }); }
    }
    const lazyTerminalTransport = terminalStarting ? terminalTransport : null;
    await Promise.allSettled([
      ...children.map(c=>c.client.close()),
      ...(lazyTerminalTransport ? [lazyTerminalTransport.close()] : [])
    ]); exitWith(reason, 0); }
  process.once('SIGINT',()=>shutdown('sigint')); process.once('SIGTERM',()=>shutdown('sigterm'));
  if (core) { log.event('ready', { startup_ms: Math.round(process.uptime() * 1000), url: `${endpoint().url}/mcp` }); console.error(`[personal-browser-terminal-mcp] core ready: ${endpoint().url}/mcp`); return; }
  process.stdin.once('end',()=>shutdown('stdin_end')); process.stdin.once('close',()=>shutdown('stdin_close'));
  stdioServer = makeServer(); await stdioServer.connect(new StdioServerTransport());
  log.event('ready', { startup_ms: Math.round(process.uptime() * 1000) });
}
main().catch(async err=>{
  startupFailing = true;
  console.error(`[personal-browser-terminal-mcp] ${err instanceof Error ? err.stack || err.message : String(err)}`);
  const closed = await Promise.race([Promise.allSettled([...spawned.map(t => t.close()), ...starting, ...exited]).then(() => true), new Promise<false>(r => setTimeout(r, 5000, false))]); // fail-closed, without orphans
  if (!closed) log.event('cleanup_timeout', { waited_ms: 5000 });
  exitWith((err as { pbtReason?: string })?.pbtReason ?? 'startup_failed:unknown', 1);
});
