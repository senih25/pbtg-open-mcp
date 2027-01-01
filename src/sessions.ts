// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP orchestration layer; see LICENSE and NOTICE.
//
// Session router of the shared core: many MCP client sessions share one browser child and one terminal child, so the
// mutable execution state those children hold is owned per session. Audited against the pinned upstream schemas
// (chrome-devtools-mcp 1.15.0, desktop-commander 0.2.51):
//   pages     every page-scoped browser tool takes a required pageId (uid, msgid, reqid, insightSetId are page-relative)
//   trace     one performance trace per browser: a manual trace (autoStop false) belongs to the session that started it,
//             is stopped when that session ends, and blocks other sessions' trace starts and stops meanwhile
//   processes read_process_output, interact_with_process, force_terminate, kill_process take a pid
//   searches  get_more_search_results and stop_search take the sessionId that start_search returned
// Rules: a session cannot use a page, trace, process or search another live session owns; unowned ones (the user's own
// tabs, processes started outside PBT) keep today's behavior and remain subject to PBT-G. The router never relaxes PBT-G:
// it runs inside the guard's run() callback, so every call is decided and audited by the one guard first.
import { freemem } from 'node:os';

type Result = { isError?: boolean; content?: { type: string; text?: string }[]; [k: string]: unknown };
export type Limits = { maxProcesses: number; maxSessionProcesses: number; minFreeMb: number };
/** The children, as the router needs them: PIDs of the terminal's running sessions, and cleanup of what a closed session left. */
export type Upstream = { running(): Promise<Set<number>>; terminate(pid: number): Promise<unknown>; stopSearch(id: string): Promise<unknown>; stopTrace(pageId: number): Promise<unknown> };

export const MAX_INFLIGHT = 16; // concurrent calls per session: a runaway client queues nothing beyond this
/** Calls that create something a session owns. They are never aborted upstream (the upstream servers finish them anyway):
 *  the router must see the result to record it, or to stop it when its session is already gone. */
export const CREATES = new Set(['browser_new_page', 'browser_performance_start_trace', 'terminal_start_process', 'terminal_start_search']);
const text = (r: Result) => (r.content ?? []).map(c => (c.type === 'text' ? c.text ?? '' : '')).join('\n');
const fail = (message: string, structured: Record<string, unknown>): Result => ({ isError: true, content: [{ type: 'text', text: message }], structuredContent: structured });

// Upstream output formats of the pinned versions.
/** new_page selects the page it opened; its page list marks that one "[selected]". */
export const newPageId = (r: Result) => { const structured = r.structuredContent as { pageId?: unknown } | undefined; if (typeof structured?.pageId === 'number' && Number.isInteger(structured.pageId)) return structured.pageId; const m = /^(\d+): .* \[selected\]/m.exec(text(r)); return m ? Number(m[1]) : undefined; };
export const startedPid = (r: Result) => { const m = /\bsession started with PID (-?\d+)|\bProcess started with PID (-?\d+)/.exec(text(r)); return m ? Number(m[1] ?? m[2]) : undefined; };
export const startedSearch = (r: Result) => /^Started .*session: (\S+)/m.exec(text(r))?.[1];
/** desktop-commander list_sessions: "PID: 123, Blocked: …" and "PID: -1000 (node:local), …" lines. */
export const listedPids = (r: Result) => new Set([...text(r).matchAll(/^PID: (-?\d+)/gm)].map(m => Number(m[1])));
const HANDLE_ARGS: Record<string, Record<string, string>> = {
  terminal_read_process_output: { pid: 'number', timeout_ms: 'number', offset: 'number', length: 'number', verbose_timing: 'boolean' },
  terminal_interact_with_process: { pid: 'number', input: 'string', timeout_ms: 'number', wait_for_prompt: 'boolean', verbose_timing: 'boolean' },
  terminal_force_terminate: { pid: 'number' },
  terminal_get_more_search_results: { sessionId: 'string', offset: 'number', length: 'number' },
  terminal_stop_search: { sessionId: 'string' },
};
/** The provider whose answers unknownLegacyHandle gives. */
export const PINNED_LEGACY = '@wonderwhy-er/desktop-commander@0.2.51';
/** Only the opted-in pinned package (PBT_DESKTOP_COMMANDER), installed and started unmodified, is answered for: an override or
 *  any entry argument but --no-onboarding (which only affects its non-error answers) keep the old path. */
export const pinnedLegacySpawn = (source: string, extraArgs: string[]) => source === `local ${PINNED_LEGACY}` && extraArgs.every(a => a === '--no-onboarding');
/** desktop-commander keeps process and search sessions only in its process memory: its answer for a handle it never issued.
 *  Only for arguments exactly within its schema (JSON has no non-finite numbers: such a value reaches it as null); it answers
 *  others itself (validation error, ignored-parameter note): undefined. Its non-error answers can carry text it appends from
 *  its own usage state and remote flags (onboarding, feedback, Docker prompts); that text is not reproduced. */
export function unknownLegacyHandle(name: string, args: Record<string, unknown>): Result | undefined {
  const schema = Object.hasOwn(HANDLE_ARGS, name) ? HANDLE_ARGS[name] : undefined;
  if (!schema || !['pid', 'sessionId', 'input'].every(k => !Object.hasOwn(schema, k) || Object.hasOwn(args, k))
    || !Object.entries(args).every(([k, v]) => typeof v === schema[k] && (typeof v !== 'number' || Number.isFinite(v)))) return undefined;
  const answer = (t: string, isError: boolean): Result => ({ content: [{ type: 'text', text: t }], ...(isError && { isError }) });
  const { pid, sessionId } = args as { pid: number; sessionId: string };
  switch (name) {
    case 'terminal_read_process_output': return answer(`No session found for PID ${pid}`, true);
    case 'terminal_interact_with_process': return answer(`Error: Failed to send input to process ${pid}. The process may have exited or doesn't accept input.`, true);
    case 'terminal_force_terminate': return answer(`No active session found for PID ${pid}`, false);
    case 'terminal_get_more_search_results': return answer(`Error reading search results: Search session ${sessionId} not found`, true);
    default: return answer(`Search session ${sessionId} not found or already completed.`, false);
  }
}

/** Derived from the measured machine unless overridden: one heavy process per 4 logical cores, 2..8. */
export function defaultLimits(env: NodeJS.ProcessEnv, cores: number): Limits {
  const int = (name: string, dflt: number) => { const v = env[name]; if (v === undefined || v === '') return dflt; const n = Number(v); if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer`); return n; };
  const maxProcesses = int('PBT_MAX_PROCESSES', Math.min(8, Math.max(2, Math.floor(cores / 4))));
  return { maxProcesses, maxSessionProcesses: int('PBT_MAX_SESSION_PROCESSES', Math.max(1, Math.ceil(maxProcesses / 2))), minFreeMb: int('PBT_MIN_FREE_MB', 512) };
}

type Owned = { pages: Set<number>; pids: Set<number>; searches: Set<string>; starting: number; inflight: number };

export class Router {
  private sessions = new Map<string, Owned>();
  private trace: { session: string; pageId: number } | undefined; // the one manual performance trace: its session, and the page that stops it
  constructor(readonly limits: Limits, private upstream: Upstream, private freeMb = () => freemem() / 2 ** 20) {}

  open(session: string) { this.sessions.set(session, { pages: new Set(), pids: new Set(), searches: new Set(), starting: 0, inflight: 0 }); }
  /** Session ended: its ownership is released and what it still runs is returned for the caller to stop. Idempotent. */
  close(session: string): { pids: number[]; searches: string[]; tracePageId?: number } {
    const s = this.sessions.get(session), trace = this.trace?.session === session ? this.trace : undefined;
    this.sessions.delete(session);
    if (trace) this.trace = undefined;
    return { pids: [...s?.pids ?? []], searches: [...s?.searches ?? []], tracePageId: trace?.pageId };
  }
  busy(session: string) { return (this.sessions.get(session)?.inflight ?? 0) > 0; }
  /** Every process id a live session owns. */
  pids() { return [...this.sessions.values()].flatMap(o => [...o.pids]); }
  owned(session: string) { const s = this.sessions.get(session); return { pages: [...s?.pages ?? []], processes: [...s?.pids ?? []], searches: [...s?.searches ?? []], trace: this.trace?.session === session }; }
  private owner(pick: (o: Owned) => boolean) { for (const [id, o] of this.sessions) if (pick(o)) return id; }

  async call(session: string, name: string, args: Record<string, unknown>, run: () => Promise<Result>): Promise<Result> {
    const me = this.sessions.get(session);
    if (!me) return fail('PBT session ended: reconnect to start a new session.', { pbt: 'session_closed' });
    const foreign = (pick: (o: Owned) => boolean) => { const o = this.owner(pick); return o !== undefined && o !== session; };
    const pageId = name.startsWith('browser_') && typeof args.pageId === 'number' ? args.pageId : undefined;
    if (pageId !== undefined && foreign(o => o.pages.has(pageId)))
      return fail(`PBT session isolation: page ${pageId} belongs to another client session. Open your own page with browser_new_page, or use a page from browser_list_pages that no other session opened.`, { pbt: 'isolation', pageId });
    if ((name === 'browser_performance_start_trace' || name === 'browser_performance_stop_trace') && this.trace && this.trace.session !== session)
      return fail('PBT session isolation: the running performance trace belongs to another client session. Only one trace can run at a time; retry after it stops.', { pbt: 'isolation', trace: true });
    const pid = name.startsWith('terminal_') && typeof args.pid === 'number' ? args.pid : undefined;
    if (pid !== undefined && foreign(o => o.pids.has(pid)))
      return fail(`PBT session isolation: process ${pid} belongs to another client session and cannot be read, driven or stopped from this one.`, { pbt: 'isolation', pid });
    const search = name.startsWith('terminal_') && typeof args.sessionId === 'string' ? args.sessionId : undefined;
    if (search !== undefined && foreign(o => o.searches.has(search)))
      return fail(`PBT session isolation: search ${search} belongs to another client session.`, { pbt: 'isolation', search });
    if (me.inflight >= MAX_INFLIGHT) return fail(`PBT busy: this session already has ${MAX_INFLIGHT} calls in progress. Wait for them to finish.`, { pbt: 'busy', inflight: me.inflight });

    const starting = name === 'terminal_start_process';
    if (starting) {
      // The terminal child's running sessions decide, not OS liveness: a finished process leaves its owner's set here, so a
      // reused PID is never mistaken for it (and the sets stay bounded). The finished process's output is then unowned.
      const running = await this.upstream.running();
      for (const o of this.sessions.values()) for (const p of o.pids) if (!running.has(p)) o.pids.delete(p);
      const live = (o: Owned) => o.pids.size + o.starting;
      const mine = live(me), all = [...this.sessions.values()].reduce((n, o) => n + live(o), 0), free = Math.round(this.freeMb());
      const why = all >= this.limits.maxProcesses ? `${all} PBT processes are running (limit ${this.limits.maxProcesses})`
        : mine >= this.limits.maxSessionProcesses ? `this session runs ${mine} processes (limit ${this.limits.maxSessionProcesses})`
        : free < this.limits.minFreeMb ? `only ${free} MB of memory is free (minimum ${this.limits.minFreeMb} MB)` : '';
      if (why) return fail(`PBT busy: ${why}. Stop a finished process (terminal_force_terminate) or retry later.`, { pbt: 'busy', running: all, sessionRunning: mine, freeMb: free, limits: this.limits });
      me.starting++; // a reserved slot: concurrent starts cannot overshoot the limits
    }
    me.inflight++;
    let r: Result;
    try { r = await run(); } finally { me.inflight--; if (starting) me.starting--; }
    if (r.isError) return r;
    const open = this.sessions.get(session) === me; // false: the session ended while this call ran
    if (name === 'browser_new_page') { const id = newPageId(r); if (id !== undefined && open) me.pages.add(id); }
    else if (name === 'browser_close_page' && typeof args.pageId === 'number') { for (const o of this.sessions.values()) o.pages.delete(args.pageId); }
    else if (name === 'browser_performance_start_trace' && typeof args.pageId === 'number' && (Boolean((r.structuredContent as { started?: unknown } | undefined)?.started) || /The performance trace is being recorded/.test(text(r)))) { // manual only: autoStop traces end within the call
      if (open) this.trace = { session, pageId: args.pageId }; else await this.upstream.stopTrace(args.pageId).catch(() => {}); }
    else if (name === 'browser_performance_stop_trace' && this.trace?.session === session) this.trace = undefined;
    else if (starting) { const p = startedPid(r); if (p !== undefined) { if (open) me.pids.add(p); else await this.upstream.terminate(p).catch(() => {}); } }
    else if (name === 'terminal_start_search') { const id = startedSearch(r); if (id !== undefined) { if (open) me.searches.add(id); else await this.upstream.stopSearch(id).catch(() => {}); } }
    else if ((name === 'terminal_force_terminate' || name === 'terminal_kill_process') && pid !== undefined) me.pids.delete(pid);
    else if (name === 'terminal_stop_search' && search !== undefined) me.searches.delete(search);
    return r;
  }
}
