// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP orchestration layer; see LICENSE and NOTICE.
//
// Startup diagnostics: one bounded, secret-free JSONL file per server instance, so a failed start shows which child failed,
// in which phase, after how long, and why the process exited. Separate from the PBT-G audit log (which is tamper-evident).
import { execFile, execFileSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';

export const INSTANCE_ID = randomBytes(6).toString('hex');
const HOME = homedir();
export const FILE_CAP = 256 * 1024;  // hard cap per instance log file in bytes, log_truncated and exit records included
const END_RESERVE = 1024;     // last bytes of FILE_CAP kept for the log_truncated and exit records
const RAW_CAP = 1024 * 1024;  // per opt-in raw stderr file
const KEEP_DEAD = 20;         // files of finished instances kept; files of running instances are never removed
export const TAIL_BYTES = 2048;

export function logDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.PBT_LOG_DIR) return env.PBT_LOG_DIR;
  return process.platform === 'win32'
    ? join(env.LOCALAPPDATA || join(HOME, 'AppData', 'Local'), 'PersonalBrowserTerminalMCP', 'logs')
    : join(HOME, '.local', 'state', 'personal-browser-terminal-mcp', 'logs');
}

// Applied to every string that reaches a log file. Values are replaced; the key or context is kept.
const REDACTIONS: [RegExp, string][] = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g, '[REDACTED:private_key]'],
  [/^[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/, '[REDACTED:private_key]'], // tail cut inside a key block
  [/^(?=[^\r\n]*\d)(?=[^\r\n]*[A-Z])(?=[^\r\n]*[a-z])[A-Za-z0-9+/]{40,}={0,2}(?=\r?$)/gm, '[REDACTED:blob]'], // bare base64 line (key body without its markers)
  [/\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g, '[REDACTED:token]'],
  [/(authorization["']?\s*[:=]\s*)[^\r\n]+/gi, '$1[REDACTED]'],
  [/\b((?:bearer|basic)\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]'],
  [/((?:set-)?cookie["']?\s*[:=]\s*)[^\r\n]+/gi, '$1[REDACTED]'],
  [/(--[\w-]*(?:token|secret|passw(?:or)?d|pwd|api[_-]?key|access[_-]?key|credentials?)[\w-]*\s+)(?!-)[^\s"',;]+/gi, '$1[REDACTED]'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:)[^\s@/]+@/gi, '$1[REDACTED]@'],
  [/\b([A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|CREDENTIALS?|COOKIE|SESSION)[A-Za-z0-9_]*\s*=\s*["']?)[^\s"',;]+/gi, '$1[REDACTED]'],
  [/((?:api[_-]?key|apikey|token|secret|passw(?:or)?d|passwd|pwd|session(?:[_-]?(?:id|token))?|access[_-]?key|client[_-]?secret|credentials?)["']?\s*[:=]\s*["']?)[^\s"',;]+/gi, '$1[REDACTED]'],
];

const SECRET_FLAG = /^--?[\w-]*(?:token|secret|passw(?:or)?d|pwd|api[_-]?key|access[_-]?key|auth(?:orization)?|cookie|session|credentials?)[\w-]*$/i;

// Profile paths are personal data: the home directory in any case, separator or JSON escaping, and any Windows profile
// path (8.3 short names such as C:\Users\ABCDEF~1 included).
const HOME_RX = new RegExp(HOME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\\|\//g, '[\\\\/]+'), process.platform === 'win32' ? 'gi' : 'g');
const PROFILE_RX = /\b[A-Za-z]:[\\/]+Users[\\/]+[^\\/"'\r\n,;]+/gi;

export function sanitize(text: string): string {
  let t = text;
  for (const [rx, rep] of REDACTIONS) t = t.replace(rx, rep);
  return t.replace(HOME_RX, '~').replace(PROFILE_RX, '~');
}

// argv arrays: the element after a secret-named flag (["--token", "x"]) is redacted too; nested objects are walked
const clean = (v: unknown): unknown => typeof v === 'string' ? sanitize(v)
  : Array.isArray(v) ? v.map((x, i) => SECRET_FLAG.test(String(v[i - 1])) ? '[REDACTED]' : clean(x))
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) : v;

/** Last TAIL_BYTES of a stream, sanitized; a line cut by the window is dropped so no partial secret survives. */
export class Tail {
  private buf = '';
  private cut = false;
  private dec = new StringDecoder('utf8'); // a character split across chunks stays whole
  push(chunk: string | Buffer): void {
    this.buf += typeof chunk === 'string' ? chunk : this.dec.write(chunk);
    if (this.buf.length > TAIL_BYTES * 2) { this.buf = this.buf.slice(-TAIL_BYTES * 2); this.cut = true; }
  }
  value(): string {
    const text = this.cut ? this.buf.slice(this.buf.indexOf('\n') + 1) : this.buf;
    const b = Buffer.from(sanitize(text));
    let i = Math.max(0, b.length - TAIL_BYTES);
    while (i < b.length && (b[i] & 0xc0) === 0x80) i++; // never start inside a UTF-8 sequence
    return b.subarray(i).toString();
  }
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
const NAME = /^(?:pbt|raw-[a-z]+)-\d{8}-\d{6}-(\d+)-[0-9a-f]{12}\.(?:jsonl|log)$/;

/** Remove the oldest files of finished instances beyond KEEP_DEAD. A running instance's file is never touched. */
export function cleanup(dir: string, keep = KEEP_DEAD): void {
  let names: string[];
  try { names = readdirSync(dir); } catch { return; }
  const dead = names.flatMap(n => {
    const m = NAME.exec(n);
    if (!m || Number(m[1]) === process.pid || alive(Number(m[1]))) return [];
    try { return [{ n, t: statSync(join(dir, n)).mtimeMs }]; } catch { return []; }
  }).sort((a, b) => b.t - a.t);
  for (const { n } of dead.slice(keep)) try { unlinkSync(join(dir, n)); } catch { /* removed by another instance */ }
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

export class StartupLog {
  readonly file: string;
  private size = 0;
  private enabled = true;
  private truncated = false;
  constructor(readonly dir: string = logDir()) {
    this.file = join(dir, `pbt-${stamp()}-${process.pid}-${INSTANCE_ID}.jsonl`);
    try { mkdirSync(dir, { recursive: true, mode: 0o700 }); cleanup(dir); } catch { this.enabled = false; }
  }
  /** Never throws: diagnostics must not change how the server behaves. The file never exceeds FILE_CAP bytes: a record
   *  that would enter the last END_RESERVE bytes is replaced by one log_truncated record, after which only exit is written. */
  event(kind: string, fields: Record<string, unknown> = {}): void {
    if (!this.enabled || (this.truncated && kind !== 'exit')) return;
    try {
      const rec: Record<string, unknown> = { ts: new Date().toISOString(), instance: INSTANCE_ID, pid: process.pid, event: kind };
      for (const [k, v] of Object.entries(fields)) rec[k] = clean(v);
      const line = JSON.stringify(rec) + '\n';
      if (kind !== 'exit' && this.size + Buffer.byteLength(line) > FILE_CAP - END_RESERVE) {
        this.truncated = true;
        this.write(JSON.stringify({ ts: rec.ts, instance: INSTANCE_ID, pid: process.pid, event: 'log_truncated', cap_bytes: FILE_CAP }) + '\n');
      } else this.write(line);
    } catch { /* unserializable field: record dropped */ }
  }
  private write(line: string): void {
    const n = Buffer.byteLength(line);
    if (this.size + n > FILE_CAP) return;
    try { appendFileSync(this.file, line, { mode: 0o600 }); this.size += n; } catch { this.enabled = false; }
  }
  /** Opt-in only (PBT_DIAGNOSTICS_RAW_STDERR=1): unredacted child stderr, bounded per file. The file is restricted while
   *  still empty (POSIX: mode 0600; Windows: restrictWindowsFile); if that fails, no raw file is kept. */
  rawSink(child: string): ((chunk: Buffer | string) => void) | undefined {
    if (process.env.PBT_DIAGNOSTICS_RAW_STDERR !== '1' || !this.enabled) return undefined;
    const file = join(this.dir, `raw-${child}-${stamp()}-${process.pid}-${INSTANCE_ID}.log`);
    try {
      writeFileSync(file, '', { flag: 'wx', mode: 0o600 });
      if (process.platform === 'win32') restrictWindowsFile(file);
    } catch (e) {
      try { unlinkSync(file); } catch { /* not created */ }
      this.event('raw_stderr_disabled', { child, error: e instanceof Error ? e.message : String(e) });
      return undefined;
    }
    let size = 0;
    return chunk => { if (size >= RAW_CAP) return; const b = Buffer.from(chunk).subarray(0, RAW_CAP - size); try { appendFileSync(file, b); size += b.length; } catch { size = RAW_CAP; } };
  }
}

const run = (cmd: string, args: string[], env?: NodeJS.ProcessEnv) => execFileSync(cmd, args, { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, windowsHide: true });
/** Windows system tool by absolute path: a PATH entry such as Git's usr/bin (GNU whoami) must not shadow or hijack it. */
const sys32 = (exe: string) => join(process.env.SystemRoot || 'C:\\Windows', 'System32', exe);

export type WindowsAce = { sid: string; rights: number; inherited: boolean; allow: boolean };
/** Current Windows identity and a file's DACL, every principal as a canonical SID (S-1-…): no account names (localized)
 *  and no SDDL aliases (e.g. LA = <machine SID>-500, the built-in Administrator that CI runners use). */
export function readWindowsAcl(file: string): { user: string; aces: WindowsAce[] } {
  const ps = `$ErrorActionPreference='Stop'; $u=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;
    $a=@((New-Object System.IO.FileInfo $env:PBT_ACL_FILE).GetAccessControl().GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) | ForEach-Object {
      @{sid=$_.IdentityReference.Value; rights=[long]$_.FileSystemRights; inherited=$_.IsInherited; allow=($_.AccessControlType -eq 'Allow')} });
    ConvertTo-Json -Compress -Depth 3 @{user=$u; aces=$a}`;
  // PSModulePath is dropped: one inherited from PowerShell 7 stops Windows PowerShell 5.1 from loading its own modules
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PSMODULEPATH'));
  const r = JSON.parse(run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { ...env, PBT_ACL_FILE: file }));
  return { user: r.user, aces: r.aces ?? [] };
}

const FULL_CONTROL = 0x1f01ff;
/** Windows raw-file policy: the current identity has full control, the only other principals are SYSTEM (S-1-5-18) and
 *  BUILTIN\Administrators (S-1-5-32-544), nothing is inherited. Returns the violations; empty = policy met. */
export function aclViolations(file: string): string[] {
  const { user, aces } = readWindowsAcl(file), bad: string[] = [];
  if (aces.some(a => a.inherited)) bad.push('inherited entry');
  if (aces.some(a => ![user, 'S-1-5-18', 'S-1-5-32-544'].includes(a.sid))) bad.push('unexpected principal');
  if (!aces.some(a => a.allow && a.sid === user && (a.rights & FULL_CONTROL) === FULL_CONTROL)) bad.push('current user lacks full control');
  return bad;
}

/** Windows: remove inherited entries, grant only the current user, then verify the result; throws if the policy is not met. */
export function restrictWindowsFile(file: string): void {
  const me = /"(S-1-[\d-]+)"/.exec(run(sys32('whoami.exe'), ['/user', '/fo', 'csv', '/nh']))?.[1];
  if (!me) throw new Error('current user SID unknown');
  run(sys32('icacls.exe'), [file, '/inheritance:r', '/grant:r', `*${me}:F`]);
  const bad = aclViolations(file);
  if (bad.length) throw new Error(`raw file ACL not restricted: ${bad.join(', ')}`);
}

/** Child process of an SDK stdio transport, for its exit code. The SDK exposes no public accessor and clears its private
 *  `_process` before `onclose`, so it is read once right after start, feature-detected against the pinned SDK version;
 *  when absent, exit codes are simply not logged. */
export function childProcessOf(transport: unknown): ChildProcess | undefined {
  const p = (transport as { _process?: unknown } | null)?._process as Partial<ChildProcess> | undefined;
  return p && typeof p.once === 'function' && typeof p.pid === 'number' ? (p as ChildProcess) : undefined;
}

/** Elevation of this process, without blocking startup: elevated | not-elevated | root | user | unknown. */
export function probeElevation(done: (state: string) => void): void {
  if (process.platform !== 'win32') { done(process.getuid?.() === 0 ? 'root' : 'user'); return; }
  try {
    execFile(sys32('whoami.exe'), ['/groups', '/fo', 'csv', '/nh'], { timeout: 5000, windowsHide: true }, (err, out) =>
      done(err ? 'unknown' : /S-1-16-(12288|16384)/.test(out) ? 'elevated' : /S-1-16-8192/.test(out) ? 'not-elevated' : 'unknown')).unref();
  } catch { done('unknown'); }
}

/** PBT_CHILD_INIT_TIMEOUT_MS: integer 1000..600000, default 60000 (the SDK default, unchanged). Invalid values stop startup. */
export function childInitTimeout(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.PBT_CHILD_INIT_TIMEOUT_MS;
  if (raw === undefined || raw === '') return 60000;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1000 || n > 600000)
    throw Object.assign(new Error(`PBT_CHILD_INIT_TIMEOUT_MS must be an integer between 1000 and 600000 (got ${JSON.stringify(raw)})`), { pbtReason: 'startup_failed:config' });
  return n;
}
