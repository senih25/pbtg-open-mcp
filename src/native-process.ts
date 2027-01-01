// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Internal first-party process cutover boundary.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { nativeProviderCall } from './native-tool-error.js';

export const NATIVE_PROCESS_TOOLS = Object.freeze([
  'terminal_start_process',
  'terminal_read_process_output',
  'terminal_interact_with_process',
  'terminal_force_terminate',
] as const);

type NativeProcessInstance = {
  product?: string;
  tools: readonly string[];
  call(name: string, args?: Record<string, unknown>, context?: Record<string, unknown>): Promise<unknown>;
  owns(pid: number): boolean;
  running(): Iterable<number>;
  cleanup(pid: number): unknown | Promise<unknown>;
  shutdown(timeoutMs?: number): unknown | Promise<unknown>;
};
type NativeProcessFactory = (options: { root: string }) => NativeProcessInstance | Promise<NativeProcessInstance>;

export type NativeProcess = Readonly<{
  product: string;
  tools: ReadonlySet<string>;
  call(name: string, args?: Record<string, unknown>, context?: Record<string, unknown>): Promise<unknown>;
  owns(pid: number): boolean;
  running(): Set<number>;
  cleanup(pid: number): Promise<unknown>;
  shutdown(timeoutMs?: number): Promise<unknown>;
}>;

const ALLOWED = new Set<string>(NATIVE_PROCESS_TOOLS);
export const isNativeProcessPid = (pid: unknown): pid is number =>
  Number.isSafeInteger(pid) && Number(pid) <= -1_000_000_000 && Number(pid) > -2_000_000_000;

export function nativeProcessSupportsStart(args: Record<string, unknown> = {}) {
  if (args.shell !== undefined || args.verbose_timing !== undefined) return false;
  const command = args.command;
  if (typeof command !== 'string' || command.length === 0 || !path.isAbsolute(command)) return false;
  // Native-safe means exactly one existing absolute file path. This accepts valid Windows paths containing spaces while
  // keeping command lines, arguments, quoting, redirection and shell expressions on the explicit legacy route.
  try {
    if (!fs.statSync(command).isFile()) return false;
  } catch {
    return false;
  }
  const timeout = args.timeout_ms;
  if (timeout !== undefined && (!Number.isInteger(timeout) || Number(timeout) < 1 || Number(timeout) > 60_000)) return false;
  return true;
}

export async function loadNativeProcess(env: NodeJS.ProcessEnv = process.env): Promise<NativeProcess | null> {
  const spec = env.PBT_NATIVE_PROCESS_MODULE;
  if (!spec) return null;
  if (env.PBT_ALLOW_NATIVE_PROCESS_MODULE !== '1') {
    throw new Error('PBT native process module requires PBT_ALLOW_NATIVE_PROCESS_MODULE=1');
  }
  if (!path.isAbsolute(spec)) throw new Error('PBT_NATIVE_PROCESS_MODULE must be an absolute path');
  const root = env.PBT_NATIVE_PROCESS_ROOT;
  if (!root || !path.isAbsolute(root)) throw new Error('PBT_NATIVE_PROCESS_ROOT must be an absolute path');

  const mod = await import(pathToFileURL(spec).href) as { createLegacyProcessModule?: NativeProcessFactory };
  if (typeof mod.createLegacyProcessModule !== 'function') {
    throw new TypeError('createLegacyProcessModule factory unavailable');
  }
  const instance = await mod.createLegacyProcessModule({ root });
  if (
    !instance ||
    typeof instance.call !== 'function' ||
    !Array.isArray(instance.tools) ||
    typeof instance.owns !== 'function' ||
    typeof instance.running !== 'function' ||
    typeof instance.cleanup !== 'function' ||
    typeof instance.shutdown !== 'function'
  ) {
    throw new TypeError('invalid native process module');
  }

  const tools = new Set<string>();
  for (const name of instance.tools) {
    if (!ALLOWED.has(name)) throw new Error(`native process module exposed unsupported tool: ${name}`);
    tools.add(name);
  }
  if (tools.size !== NATIVE_PROCESS_TOOLS.length || NATIVE_PROCESS_TOOLS.some(name => !tools.has(name))) {
    throw new Error('native process module must expose the complete verified process tool set');
  }

  const checkedRunning = () => {
    const out = new Set<number>();
    for (const pid of instance.running()) {
      if (!isNativeProcessPid(pid)) throw new Error(`native process module exposed invalid handle: ${String(pid)}`);
      out.add(pid);
    }
    return out;
  };

  return Object.freeze({
    product: instance.product ?? 'pbt-native-process',
    tools,
    async call(name, args = {}, context = {}) {
      if (!tools.has(name)) throw new Error(`native process tool not enabled: ${name}`);
      const value = await nativeProviderCall(() => instance.call(name, args, context));
      if (name === 'terminal_start_process') {
        const pid = (value as { pid?: unknown } | null)?.pid;
        if (!isNativeProcessPid(pid)) throw new Error('native process start returned an invalid reserved handle');
      }
      return value;
    },
    owns(pid) {
      return isNativeProcessPid(pid) && instance.owns(pid) === true;
    },
    running: checkedRunning,
    async cleanup(pid) {
      if (!isNativeProcessPid(pid)) throw new Error('native process cleanup requires a reserved handle');
      return instance.cleanup(pid);
    },
    async shutdown(timeoutMs) {
      return instance.shutdown(timeoutMs);
    },
  });
}

/** Whether the legacy child's process sessions must be listed. Hybrid process routing can create legacy sessions even
 *  with the native module loaded, so an owned non-native PID requires the legacy inventory; native-only ownership does not. */
export const legacySessionsNeeded = (native: boolean, owned: Iterable<number>) => !native || [...owned].some(pid => !isNativeProcessPid(pid));

/** The shared core's running process set: native handles, plus the legacy child's sessions only when they can exist. */
export async function runningProcesses(native: { running(): Set<number> } | null, owned: Iterable<number>, legacy: () => Promise<Set<number>>) {
  const running = native?.running() ?? new Set<number>();
  if (legacySessionsNeeded(!!native, owned)) for (const pid of await legacy()) running.add(pid);
  return running;
}

/** terminal_list_sessions answered from native handles, in the "PID: <n>" line format the router parses. */
export function nativeSessionsResult(pids: Iterable<number>) {
  const lines = [...pids].map(pid => `PID: ${pid} (Native Host), Managed: true`);
  return { content: [{ type: 'text' as const, text: lines.length ? `Native Host sessions:\n${lines.join('\n')}` : 'No active sessions' }] };
}

export function nativeProcessCallResult(name: string, value: unknown) {
  // Process output is returned as raw text (stdout, then stderr) after a status line, like the legacy provider: inside one
  // JSON string it is escaped, so PBT-G's output redaction could not match secrets in it.
  const out = value as { pid?: unknown; state?: unknown; stdout?: unknown; stderr?: unknown; exitCode?: unknown; signal?: unknown; reason?: unknown } | null;
  if (name === 'terminal_read_process_output' && out && (typeof out.stdout === 'string' || typeof out.stderr === 'string')) {
    // output is never JSON-escaped, even when one stream is missing
    const stdout = typeof out.stdout === 'string' ? out.stdout : '', stderr = typeof out.stderr === 'string' ? out.stderr : '';
    const output = stdout + (stderr ? `${stdout && !stdout.endsWith('\n') ? '\n' : ''}[stderr]\n${stderr}` : '');
    const count = (s: string) => (s ? s.replace(/\n$/, '').split('\n').length : 0);
    const lines = count(stdout) + count(stderr);
    const ended = out.state === 'closed'
      ? `\n✅ Process completed with exit code ${out.exitCode ?? 'none'}${out.signal ? `, signal ${out.signal}` : ''}${out.reason ? ` (${out.reason})` : ''}` : '';
    return { content: [{ type: 'text' as const, text: `[Native Host process ${out.pid}: ${out.state}, all ${lines} buffered output lines]\n\n${output || '(No output yet)'}${ended}` }] };
  }
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  if (name === 'terminal_start_process') {
    const pid = (value as { pid?: unknown } | null)?.pid;
    if (!isNativeProcessPid(pid)) throw new Error('native process start returned an invalid reserved handle');
    return { content: [{ type: 'text' as const, text: `Process started with PID ${pid} (Native Host)\n${serialized}` }] };
  }
  return { content: [{ type: 'text' as const, text: serialized ?? String(value) }] };
}
