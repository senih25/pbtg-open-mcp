import { existsSync as __hasGuardExists } from 'node:fs'; const HAS_GUARD = __hasGuardExists(new URL('../guard/index.mjs', import.meta.url));
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP.
// Startup diagnostics: every failed start must say which child, which phase, how long it waited and why the server
// exited — in one bounded, secret-free log per instance — without changing fail-closed behaviour or leaving orphans.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FILE_CAP, StartupLog, TAIL_BYTES, Tail, aclViolations, childInitTimeout, childProcessOf, cleanup, readWindowsAcl, restrictWindowsFile, sanitize } from '../dist/diagnostics.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixture = path.join(root, 'test/fixtures/fake-child.mjs');
const TIMEOUT = 15000; // default for launched instances: children that exit or answer never race it on a slow CI runner
const SHORT = 1500;    // only for the tests that are about the initialize timeout itself
const SECRETS = ['sk-test-', 'kkkkkkkkkk', 'MIIEvQ', 'hunter2', 'xxxxxxxxxx'];
const allDirs = [];
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };
const until = async (cond, ms) => { for (const t = Date.now(); Date.now() - t < ms; await new Promise(r => setTimeout(r, 100))) if (cond()) return true; return cond(); };
const newDir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-diag-')); allDirs.push(d); return d; };
after(() => { for (const d of allDirs) fs.rmSync(d, { recursive: true, force: true }); });
const events = dir => fs.readdirSync(dir).filter(f => f.endsWith('.jsonl'))
  .flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
const one = (evs, kind, pred = () => true) => evs.find(e => e.event === kind && pred(e));

function launch({ dir = newDir(), browser = [], terminal = [], env = {}, entry = path.join(root, 'dist/index.js') } = {}) {
  const p = spawn(process.execPath, [entry], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PBT_GUARD_MODULE: 'none', PBT_LOG_DIR: dir,
    PBT_CHILD_INIT_TIMEOUT_MS: String(TIMEOUT), PBT_BROWSER_COMMAND: 'node', PBT_BROWSER_ARGS: JSON.stringify([fixture, ...browser]), PBT_CHROME_ARGS: '[]',
    PBT_TERMINAL_COMMAND: 'node', PBT_TERMINAL_ARGS: JSON.stringify([fixture, ...terminal]), PBT_DESKTOP_COMMANDER_ARGS: '[]', ...env } });
  p.stdout.resume(); p.stderr.resume();
  const exited = new Promise(r => p.once('exit', code => r(code)));
  return { p, dir, exited };
}
async function noOrphans(evs) {
  const pids = evs.filter(e => e.event === 'child_spawned').map(e => e.child_pid);
  assert.ok(await until(() => pids.every(pid => !alive(pid)), 8000), `orphan child: ${pids.filter(alive)}`);
}
async function startupFailure(opts, reason) {
  const { dir, exited } = launch(opts);
  const code = await exited;
  const evs = events(dir);
  assert.equal(code, 1, 'exit code');
  assert.deepEqual(one(evs, 'exit'), { ...one(evs, 'exit'), reason, code: 1 }, JSON.stringify(evs.map(e => e.event)));
  await noOrphans(evs);
  return evs;
}

// ---------------------------------------------------------------------------------------------------------------------
test('1 browser initialize timeout: child, phase, wait and reason are logged', { timeout: 60000 }, async () => {
  const evs = await startupFailure({ browser: ['--mode=delay-init:6000'], env: { PBT_CHILD_INIT_TIMEOUT_MS: String(SHORT) } }, 'startup_failed:browser:initialize');
  const f = one(evs, 'child_init_failed');
  assert.equal(f.child, 'browser'); assert.equal(f.code, -32001); assert.equal(f.timeout_ms, SHORT);
  assert.ok(f.elapsed_ms >= SHORT && f.elapsed_ms < SHORT + 4000, `elapsed ${f.elapsed_ms}`);
  assert.ok(one(evs, 'child_spawned', e => e.child === 'browser').child_pid > 0);
});

test('2 terminal initialization is deferred and cannot delay startup', { timeout: 60000 }, async () => {
  const { p, dir, exited } = launch({ terminal: ['--mode=delay-init:6000'], env: { PBT_CHILD_INIT_TIMEOUT_MS: String(SHORT) } });
  assert.ok(await until(() => events(dir).some(e => e.event === 'ready'), 30000), 'ready');
  const evs = events(dir);
  assert.equal(one(evs, 'child_deferred', e => e.child === 'terminal').timeout_ms, SHORT);
  assert.ok(!evs.some(e => e.event === 'child_start' && e.child === 'terminal'), 'terminal not started');
  p.stdin.end();
  assert.equal(await exited, 0);
  await noOrphans(events(dir));
});

test('3 browser stderr + exit: exit code and sanitized stderr tail', { timeout: 60000 }, async () => {
  const evs = await startupFailure({ browser: ['--mode=stderr-exit:3'] }, 'startup_failed:browser:initialize');
  const x = one(evs, 'child_exit', e => e.child === 'browser');
  assert.equal(x.code, 3);
  assert.match(x.stderr_tail, /fatal: simulated startup error/);
  assert.match(x.stderr_tail, /\[REDACTED/);
  // the SDK error code (-32000 closed / -32001 timeout, depending on timing) is logged as metadata, not part of the contract
  assert.equal(one(evs, 'child_init_failed').child, 'browser');
});

test('4 terminal failure configuration is inert until a legacy-backed call activates it', { timeout: 60000 }, async () => {
  const { p, dir, exited } = launch({ terminal: ['--mode=stderr-exit:7'] });
  assert.ok(await until(() => events(dir).some(e => e.event === 'ready'), 30000), 'ready');
  const evs = events(dir);
  assert.ok(evs.some(e => e.event === 'child_deferred' && e.child === 'terminal'));
  assert.ok(!evs.some(e => (e.event === 'child_start' || e.event === 'child_exit') && e.child === 'terminal'));
  p.stdin.end();
  assert.equal(await exited, 0);
  await noOrphans(events(dir));
});

test('5 spawn failure (missing command) is classified as spawn/ENOENT on every platform', { timeout: 60000 }, async () => {
  // POSIX: spawn() itself fails. Windows: cross-spawn runs it through cmd.exe and reports ENOENT as an 'error' event.
  const evs = await startupFailure({ env: { PBT_BROWSER_COMMAND: 'pbt-no-such-command-xyz' } }, 'startup_failed:browser:spawn');
  assert.equal(one(evs, 'child_spawn_failed').code, 'ENOENT');
});

test('child arguments without a command fail closed as configuration: there is no npx default', { timeout: 60000 }, async () => {
  const evs = await startupFailure({ env: { PBT_BROWSER_COMMAND: '' } }, 'startup_failed:config');
  assert.ok(!evs.some(e => e.event === 'child_start' && e.command === 'npx'), 'no npx child');
});

test('a browser startup failure never activates the deferred terminal child', { timeout: 60000 }, async () => {
  const evs = await startupFailure({ browser: ['--mode=stderr-exit:3'], terminal: ['--mode=delay-init:6000'] }, 'startup_failed:browser:initialize');
  assert.deepEqual(evs.filter(e => e.event === 'child_init_failed').map(e => e.child), ['browser']);
  assert.ok(evs.some(e => e.event === 'child_deferred' && e.child === 'terminal'));
  assert.ok(!evs.some(e => e.event === 'child_start' && e.child === 'terminal'));
  assert.ok(!evs.some(e => e.event === 'child_init_aborted' && e.child === 'terminal'));
});

test('startup timeout closes an eager child that ignores EOF and SIGTERM within the 5 s bound', { timeout: 60000 }, async () => {
  const evs = await startupFailure({ browser: ['--mode=hang'], env: { PBT_CHILD_INIT_TIMEOUT_MS: String(SHORT) } },
    'startup_failed:browser:initialize');
  const waited = Date.parse(one(evs, 'exit').ts) - Date.parse(one(evs, 'child_init_failed').ts);
  assert.ok(waited <= 5500, `shutdown took ${waited} ms`);
  assert.ok(!evs.some(e => e.event === 'child_start' && e.child === 'terminal'));
  assert.equal(evs.filter(e => e.event === 'exit').length, 1);
  assert.ok(evs.filter(e => e.event === 'child_exit' && e.child === 'browser').length <= 1);
  assert.ok(evs.findIndex(e => e.event === 'exit') === evs.length - 1, 'exit is the last record');
});

// POSIX only: on Windows a killed child's pipes close even when a grandchild inherited them (observed), so the state is not reachable there
test('cleanup timeout: an eager child whose pipes stay open cannot hold failed startup beyond the 5 s bound', { timeout: 60000, skip: process.platform === 'win32' }, async () => {
  const evs = await startupFailure({ browser: ['--mode=hang-holder'], env: { PBT_CHILD_INIT_TIMEOUT_MS: String(SHORT) } },
    'startup_failed:browser:initialize');
  const waited = Date.parse(one(evs, 'exit').ts) - Date.parse(one(evs, 'child_init_failed').ts);
  assert.ok(waited >= 4900 && waited <= 5500, `shutdown took ${waited} ms`);
  assert.equal(one(evs, 'cleanup_timeout').waited_ms, 5000);
  assert.equal(evs.at(-1).event, 'exit');
  assert.ok(evs.filter(e => e.event === 'child_exit' && e.child === 'browser').length <= 1);
  assert.ok(!evs.some(e => e.event === 'child_start' && e.child === 'terminal'));
});

test('6 initialize timeout comes from PBT_CHILD_INIT_TIMEOUT_MS; default 60000', async () => {
  assert.equal(childInitTimeout({}), 60000);
  assert.equal(childInitTimeout({ PBT_CHILD_INIT_TIMEOUT_MS: '2500' }), 2500);
});

test('7 parent disconnect', { timeout: 60000 }, async () => {
  const { p, dir, exited } = launch();
  assert.ok(await until(() => events(dir).some(e => e.event === 'ready'), 30000), 'ready');
  p.stdin.end();
  assert.equal(await exited, 0);
  const evs = events(dir);
  assert.equal(one(evs, 'exit').reason, 'stdin_end');
  await noOrphans(evs);
});

test('8 guard missing with a policy present', { timeout: 60000 }, async t => {
  const copy = path.join(root, 'test', `.tmp-diag-noguard-${process.pid}`);
  fs.mkdirSync(path.join(copy, 'dist'), { recursive: true }); t.after(() => fs.rmSync(copy, { recursive: true, force: true }));
  for (const f of fs.readdirSync(path.join(root, 'dist'))) fs.copyFileSync(path.join(root, 'dist', f), path.join(copy, 'dist', f));
  fs.copyFileSync(path.join(root, 'package.json'), path.join(copy, 'package.json'));
  const policy = path.join(copy, 'policy.json'); fs.writeFileSync(policy, '{}');
  const evs = await startupFailure({ entry: path.join(copy, 'dist/index.js'), env: { PBT_GUARD_MODULE: '', PBT_GUARD_POLICY: policy } }, 'startup_failed:guard');
  assert.equal(one(evs, 'guard').state, 'failed');
  assert.ok(!evs.some(e => e.event === 'child_start'), 'no child started');
});

test('9 guard startup failure (invalid policy)', { timeout: 60000 , skip: !HAS_GUARD }, async () => {
  const dir = newDir(), policy = path.join(dir, 'bad-policy.json');
  fs.writeFileSync(policy, JSON.stringify({ mode: 'off', auditLog: path.join(dir, 'audit.jsonl') }));
  const evs = await startupFailure({ dir, env: { PBT_GUARD_MODULE: '', PBT_GUARD_POLICY: policy } }, 'startup_failed:guard');
  assert.match(one(evs, 'guard').error, /invalid mode/);
});

test('10 normal startup: phases, durations, versions, privilege, ready', { timeout: 60000 }, async () => {
  const { p, dir, exited } = launch({ browser: ['--api-key', 'xxxxxxxxxxxx', '--browser-url=http://u:hunter2@127.0.0.1:9222'] });
  assert.ok(await until(() => { const e = events(dir); return e.some(x => x.event === 'ready') && e.some(x => x.event === 'privilege'); }, 30000));
  p.stdin.end(); await exited;
  const evs = events(dir);
  const start = one(evs, 'start');
  assert.equal(start.version, JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version);
  assert.ok(['elevated', 'not-elevated', 'root', 'user', 'unknown'].includes(one(evs, 'privilege').elevation));
  assert.equal(one(evs, 'child_start', e => e.child === 'browser').timeout_ms, TIMEOUT);
  assert.ok(one(evs, 'child_ready', e => e.child === 'browser').init_ms >= 0);
  assert.equal(one(evs, 'child_deferred', e => e.child === 'terminal').timeout_ms, TIMEOUT);
  assert.ok(!evs.some(e => e.event === 'child_start' && e.child === 'terminal'));
  const args = one(evs, 'child_start', e => e.child === 'browser').args;
  assert.deepEqual(args.slice(1), ['--api-key', '[REDACTED]', '--browser-url=http://u:[REDACTED]@127.0.0.1:9222']);
  assert.ok(one(evs, 'ready').startup_ms > 0);
  assert.equal(new Set(evs.map(e => e.instance)).size, 1, 'one instance id per start');
});

// ---------------------------------------------------------------------------------------------------------------------
test('redaction covers credential forms; ordinary text untouched', () => {
  const cases = ['Authorization: Basic dXNlcjpwYXNz', 'Bearer ' + 'b'.repeat(30), 'api_key=' + 'c'.repeat(12), 'apikey: ' + 'd'.repeat(12),
    'token=' + 'e'.repeat(12), 'secret: "' + 'f'.repeat(12) + '"', 'password=hunter2hunter2', 'passwd=' + 'g'.repeat(10),
    'Cookie: sid=' + 'h'.repeat(12), 'session_id=' + 'i'.repeat(12), 'https://user:' + 'j'.repeat(10) + '@host/x',
    'sk-' + 'k'.repeat(24), 'ghp_' + 'l'.repeat(36), 'github_pat_' + 'm'.repeat(30), '$env:MY_TOKEN = ' + 'n'.repeat(12),
    'set DB_PASSWORD=' + 'o'.repeat(12), '-----BEGIN RSA PRIVATE KEY-----\n' + 'p'.repeat(40) + '\n-----END RSA PRIVATE KEY-----',
    '--headers={"Authorization":"Bearer ' + 'a'.repeat(10) + '"}', 'node x.js --auth-token ' + 'b'.repeat(12), 'SECRET_KEY="' + 'c'.repeat(12) + '"',
    '-----BEGIN PGP PRIVATE KEY BLOCK-----\n' + 'd'.repeat(40) + '\n-----END PGP PRIVATE KEY BLOCK-----', 'noise\nZz9' + 'e'.repeat(60) + '\r\nmore'];
  for (const c of cases) {
    const out = sanitize(c);
    assert.match(out, /REDACTED/, c);
    for (const run of c.match(/([a-p])\1{7,}/g) ?? []) assert.ok(!out.includes(run), `${c} -> ${out}`);
  }
  assert.equal(sanitize('browser child pid 123 started in 450 ms'), 'browser child pid 123 started in 450 ms');
  assert.equal(sanitize(path.join(os.homedir(), 'PBT-Workspace')), path.join('~', 'PBT-Workspace'));
  const home = os.homedir(), user = path.basename(home).toLowerCase();
  const forms = [home.replace(/\\/g, '/'), JSON.stringify(home).slice(1, -1), ...(process.platform === 'win32' ? [home.toUpperCase(), home.toLowerCase()] : [])];
  for (const f of forms) assert.ok(!sanitize(`cwd ${f}/x`).toLowerCase().includes(user), f);
  assert.equal(sanitize('C:\\Users\\ABCDEF~1\\AppData\\Local\\Temp\\x'), '~\\AppData\\Local\\Temp\\x'); // 8.3 short name
});

test('every production log field is sanitized: argv pairs, nested objects, error strings', () => {
  const log = new StartupLog(newDir());
  log.event('child_start', { args: ['--token', 'g'.repeat(12), '--password=' + 'h'.repeat(12), '--api-key', 'i'.repeat(12)],
    nested: { error: 'Bearer ' + 'j'.repeat(20), list: [{ header: 'Cookie: sid=' + 'l'.repeat(12) }] } });
  const text = fs.readFileSync(log.file, 'utf8');
  for (const c of 'ghijl') assert.ok(!text.includes(c.repeat(8)), `${c} leaked: ${text}`);
});

test('log file is hard-capped at FILE_CAP bytes (ASCII and multibyte UTF-8) and still ends with the exit record', () => {
  for (const unit of ['a', 'ğş€😀']) {
    const log = new StartupLog(newDir());
    for (let i = 0; i < 400; i++) log.event('child_start', { child: 'browser', args: [unit.repeat(1000)] });
    log.event('shutdown', { reason: 'dropped after truncation' }); log.event('exit', { reason: 'stdin_end', code: 0 });
    const size = fs.statSync(log.file).size;
    assert.ok(size <= FILE_CAP, `${unit}: ${size} > ${FILE_CAP}`); assert.ok(size > FILE_CAP - 8192, `${unit}: stopped early at ${size}`);
    const evs = fs.readFileSync(log.file, 'utf8').trim().split('\n').map(l => JSON.parse(l)); // no partial line
    assert.deepEqual(evs.slice(-2).map(e => e.event), ['log_truncated', 'exit'], unit);
    assert.equal(evs.filter(e => e.event === 'log_truncated').length, 1);
  }
});

// Windows raw-file policy on canonical SIDs (readWindowsAcl, shared with production: no account names, no SDDL aliases):
// current identity with full control; otherwise only SYSTEM (S-1-5-18) and BUILTIN\Administrators (S-1-5-32-544); nothing inherited.
function assertRestricted(file) {
  const { user, aces } = readWindowsAcl(file), FULL = 0x1f01ff;
  assert.match(user, /^S-1-/);
  assert.ok(aces.some(a => a.allow && a.sid === user && (a.rights & FULL) === FULL), `current identity full control: ${JSON.stringify(aces)}`);
  for (const a of aces) {
    assert.ok(!a.inherited, `inherited entry ${JSON.stringify(a)}`);
    assert.ok([user, 'S-1-5-18', 'S-1-5-32-544'].includes(a.sid), `unexpected principal ${JSON.stringify(a)}`);
  }
}

test('Windows raw-file ACL policy is applied, verified, and a violation is detected', { skip: process.platform !== 'win32' }, t => {
  const file = path.join(newDir(), 'acl-probe.log'); fs.writeFileSync(file, '');
  restrictWindowsFile(file);
  const { user, aces } = readWindowsAcl(file); // evidence in the TAP output: which canonical principals the runner ends up with
  t.diagnostic(`current identity RID ${user.split('-').at(-1)}; ACEs: ${aces.map(a => `${a.sid === user ? 'current identity' : a.sid}${a.inherited ? ' (inherited)' : ''}`).join(', ')}`);
  assertRestricted(file); assert.deepEqual(aclViolations(file), []);
  spawnSync(path.join(process.env.SystemRoot, 'System32', 'icacls.exe'), [file, '/grant', '*S-1-1-0:R']); // Everyone: an unexpected principal (as AppContainer or sandbox groups would be)
  assert.throws(() => assertRestricted(file), /unexpected principal/);
  assert.deepEqual(aclViolations(file), ['unexpected principal']);
});

test('raw capture is disabled, the empty file removed and a sanitized event logged when the ACL cannot be restricted', { skip: process.platform !== 'win32' }, t => {
  const saved = { raw: process.env.PBT_DIAGNOSTICS_RAW_STDERR, root: process.env.SystemRoot };
  t.after(() => { process.env.SystemRoot = saved.root; if (saved.raw === undefined) delete process.env.PBT_DIAGNOSTICS_RAW_STDERR; else process.env.PBT_DIAGNOSTICS_RAW_STDERR = saved.raw; });
  process.env.PBT_DIAGNOSTICS_RAW_STDERR = '1'; process.env.SystemRoot = path.join(os.tmpdir(), 'no-such-windows'); // whoami/icacls cannot be found: the restriction fails
  const log = new StartupLog(newDir());
  assert.equal(log.rawSink('browser'), undefined);
  assert.deepEqual(fs.readdirSync(log.dir).filter(f => f.startsWith('raw-')), []);
  const ev = fs.readFileSync(log.file, 'utf8').trim().split('\n').map(l => JSON.parse(l)).find(e => e.event === 'raw_stderr_disabled');
  assert.equal(ev.child, 'browser'); assert.ok(!ev.error.includes(os.homedir()));
});

test('PBT_DIAGNOSTICS_RAW_STDERR=1 writes unredacted stderr to a separate restricted file', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-raw-')); // not in allDirs: the default-off check covers every other run
  try {
    await startupFailure({ dir, browser: ['--mode=stderr-exit:3'], env: { PBT_DIAGNOSTICS_RAW_STDERR: '1' } }, 'startup_failed:browser:initialize');
    const raw = fs.readdirSync(dir).filter(f => f.startsWith('raw-browser-'));
    assert.equal(raw.length, 1);
    assert.match(fs.readFileSync(path.join(dir, raw[0]), 'utf8'), /fatal: simulated startup error/);
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, raw[0])).mode & 0o077, 0, 'owner-only');
    else assertRestricted(path.join(dir, raw[0]));
    for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.jsonl'))) for (const s of SECRETS) assert.ok(!fs.readFileSync(path.join(dir, f), 'utf8').includes(s));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('stderr tail is bounded to 2 KiB and drops a line cut by the window', async () => {
  const t = new Tail();
  t.push('ghp_' + 'z'.repeat(36) + '\n'); t.push('noise\n'.repeat(2000)); t.push('LAST token=' + 'q'.repeat(20) + '\n');
  const v = t.value();
  assert.ok(v.length <= TAIL_BYTES, `length ${v.length}`); assert.match(v, /LAST token=\[REDACTED\]/); assert.ok(!v.includes('zzzzzzzz'));
  const cut = new Tail(); cut.push('A'.repeat(TAIL_BYTES * 3) + '-----END PRIVATE KEY-----\nafter\n');
  assert.ok(!cut.value().includes('AAAA'), 'key material before a cut END marker is not kept');
  const wide = new Tail(); wide.push('ğüşıöç€\n'.repeat(2000));
  const split = new Tail(), b = Buffer.from('ğüş😀\n'); for (let i = 0; i < b.length; i++) split.push(b.subarray(i, i + 1));
  assert.equal(split.value(), 'ğüş😀\n', 'characters split across chunks stay whole');
  assert.ok(Buffer.byteLength(wide.value()) <= TAIL_BYTES, 'bound is in bytes'); assert.ok(!wide.value().includes('�'), 'no split character');
  const evs = await startupFailure({ browser: ['--mode=stderr-flood:50000'] }, 'startup_failed:browser:initialize');
  const x = one(evs, 'child_exit', e => e.child === 'browser');
  assert.ok(Buffer.byteLength(x.stderr_tail) <= TAIL_BYTES); assert.match(x.stderr_tail, /FLOOD_END password=\[REDACTED\]/);
});

test('two concurrent servers log to separate files without losing events', { timeout: 60000 }, async () => {
  const dir = newDir();
  const a = launch({ dir }), b = launch({ dir });
  assert.ok(await until(() => events(dir).filter(e => e.event === 'ready').length === 2, 40000), 'both ready');
  a.p.stdin.end(); b.p.stdin.end(); await Promise.all([a.exited, b.exited]);
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.jsonl'));
  assert.equal(files.length, 2);
  for (const f of files) {
    const evs = fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    assert.equal(new Set(evs.map(e => e.instance)).size, 1);
    assert.deepEqual(['start', 'ready', 'exit'].map(k => evs.some(e => e.event === k)), [true, true, true], f);
  }
});

test('cleanup race: finished instances trimmed to 20, running instances never touched', { timeout: 30000 }, async t => {
  // cheap long-lived processes stand in for running PBT instances; the real multi-instance run is the test above
  const live = [0, 1, 2].map(() => spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }));
  t.after(() => { for (const p of live) if (p.exitCode === null) p.kill(); });
  await Promise.all(live.map(p => new Promise(r => p.once('spawn', r))));
  let deadPid = 4000001; while (alive(deadPid)) deadPid -= 2; // odd: never a Windows PID; checked not running
  const dir = newDir(), name = (pid, i) => `pbt-20260101-0000${String(i).padStart(2, '0')}-${pid}-${String(i).padStart(12, '0')}.jsonl`;
  for (let i = 0; i < 30; i++) {
    const f = path.join(dir, name(deadPid, i));
    fs.writeFileSync(f, '{}\n'); fs.utimesSync(f, new Date(2026, 0, 1, 0, i), new Date(2026, 0, 1, 0, i));
  }
  const liveFiles = live.map((p, i) => name(p.pid, 50 + i)).concat(name(process.pid, 60));
  for (const f of liveFiles) { fs.writeFileSync(path.join(dir, f), '{}\n'); fs.utimesSync(path.join(dir, f), new Date(2020, 0, 1), new Date(2020, 0, 1)); } // oldest of all
  // concurrent cleanups from several processes plus this one: a file removed by another pass is not an error
  const module = pathToFileURL(path.join(root, 'dist/diagnostics.js')).href;
  const racers = [0, 1, 2].map(() => spawn(process.execPath, ['--input-type=module', '-e', `import { cleanup } from ${JSON.stringify(module)}; cleanup(${JSON.stringify(dir)}, 20);`], { stdio: 'ignore' }));
  cleanup(dir, 20);
  assert.deepEqual(await Promise.all(racers.map(p => new Promise(r => p.once('exit', r)))), [0, 0, 0]);
  const left = fs.readdirSync(dir);
  assert.deepEqual(liveFiles.filter(f => !left.includes(f)), [], 'files of running processes are never removed');
  assert.deepEqual(left.filter(f => f.includes(`-${deadPid}-`)).sort(), Array.from({ length: 20 }, (_, i) => name(deadPid, 10 + i)).sort(), 'newest 20 finished kept');
  for (const p of live) p.kill();
  assert.ok(await until(() => live.every(p => !alive(p.pid)), 5000), 'stand-in processes closed');
});

test('private SDK field absent: no exit code, no crash', () => {
  for (const t of [undefined, null, {}, { _process: {} }, { _process: { once() {} } }]) assert.equal(childProcessOf(t), undefined);
  const fake = { _process: { once() {}, pid: 42 } };
  assert.equal(childProcessOf(fake), fake._process);
});

test('invalid PBT_CHILD_INIT_TIMEOUT_MS fails closed before any child starts', { timeout: 60000 }, async () => {
  for (const v of ['abc', '0', '999', '600001', '1.5', '-5']) {
    assert.throws(() => childInitTimeout({ PBT_CHILD_INIT_TIMEOUT_MS: v }), /between 1000 and 600000/);
  }
  const evs = await startupFailure({ env: { PBT_CHILD_INIT_TIMEOUT_MS: 'abc' } }, 'startup_failed:config');
  assert.ok(!evs.some(e => e.event === 'child_start'));
});

test('no secret from child stderr reaches any log file; no raw stderr file without the opt-in', () => {
  for (const d of allDirs) assert.deepEqual(fs.readdirSync(d).filter(f => f.startsWith('raw-')), [], d);
  for (const d of allDirs) for (const f of fs.readdirSync(d).filter(f => f.endsWith('.jsonl'))) {
    const text = fs.readFileSync(path.join(d, f), 'utf8');
    for (const s of SECRETS) assert.ok(!text.includes(s), `${s} leaked into ${f}`);
    assert.ok(!text.includes(os.homedir()), `home path in ${f}`);
  }
});
