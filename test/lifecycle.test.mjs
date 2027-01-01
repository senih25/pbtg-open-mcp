// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP.
// No orphaned servers: browser starts eagerly, while the legacy terminal child is deferred until a legacy-backed call.
// A client disconnect or hard kill must take down every child that was actually started. Chrome itself starts on first browser use.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };
const until = async (cond, ms) => { for (const t = Date.now(); Date.now() - t < ms; await new Promise(r => setTimeout(r, 100))) if (cond()) return true; return cond(); };

function start() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbt-life-'));
  fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify({ auditLog: path.join(dir, 'audit.jsonl') }));
  const p = spawn(process.execPath, [path.join(root, 'dist/index.js')], { stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, PBT_LOG_DIR: dir, PBT_GUARD_MODULE: fs.existsSync(path.join(root, 'guard', 'index.mjs')) ? '' : 'none', PBT_GUARD_POLICY: path.join(dir, 'policy.json'), PBT_CHROME_ARGS: '["--headless","--isolated"]', PBT_DESKTOP_COMMANDER_ARGS: '["--no-onboarding"]' } });
  // stderr arrives in arbitrary chunks: parse the accumulated text, only whole lines
  const pids = {}; let err = '';
  p.stderr.on('data', d => { err += d; for (const [, k, pid] of err.matchAll(/(browser|terminal) pid (\d+)\r?\n/g)) pids[k] = Number(pid); });
  return { p, pids };
}

for (const [how, stop] of [['client disconnect (stdin closed)', p => p.stdin.end()], ['hard kill of PBT', p => p.kill('SIGKILL')]]) {
  test(`${how} leaves no upstream server running`, { timeout: 90000 }, async t => {
    const { p, pids } = start();
    t.after(() => { if (p.exitCode === null) p.kill('SIGKILL'); for (const pid of Object.values(pids)) if (alive(pid)) process.kill(pid); }); // never leak on failure
    assert.ok(await until(() => pids.browser, 60000), 'browser child started');
    assert.equal(pids.terminal, undefined, 'terminal child stays deferred before legacy use');
    const exited = new Promise(r => p.once('exit', r));
    stop(p);
    await exited;
    assert.ok(await until(() => !alive(pids.browser) && (!pids.terminal || !alive(pids.terminal)), 8000),
      `started children still alive: browser ${alive(pids.browser)}, terminal ${pids.terminal ? alive(pids.terminal) : false}`);
  });
}
