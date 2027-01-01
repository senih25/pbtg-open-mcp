// SPDX-License-Identifier: Apache-2.0
// Test-only transparent stdio gate for the real Chrome DevTools MCP upstream.
// It delays one real list_pages response so cancellation/session-close tests are deterministic.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [entry, gateDir, ...args] = process.argv.slice(2);
if (!entry || !gateDir) throw new Error('missing Chrome DevTools MCP entry point or test gate directory');
const child = spawn(process.execPath, [entry, ...args], {
  stdio: ['pipe', 'pipe', 'inherit'],
  windowsHide: true,
});
const pending = new Map();
const stopping = new AbortController();

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', line => {
  try {
    const request = JSON.parse(line);
    if (gateDir && request?.method === 'tools/call' && request?.params?.name === 'list_pages' && request.id !== undefined) {
      const armed = path.join(gateDir, 'gate-next');
      if (existsSync(armed)) {
        const gateId = readFileSync(armed, 'utf8').trim();
        rmSync(armed, { force: true });
        if (gateId) pending.set(String(request.id), gateId);
      }
    }
  } catch {
    // Forward every upstream protocol line unchanged; parsing is only for test gating.
  }
  child.stdin.write(line + '\n');
});
input.on('close', () => child.stdin.end());

const output = createInterface({ input: child.stdout, crlfDelay: Infinity });
output.on('line', line => {
  let message;
  try { message = JSON.parse(line); } catch { process.stdout.write(line + '\n'); return; }
  const gateId = message?.id === undefined ? undefined : pending.get(String(message.id));
  if (!gateId) { process.stdout.write(line + '\n'); return; }
  pending.delete(String(message.id));
  const entered = path.join(gateDir, gateId + '.entered');
  const release = path.join(gateDir, gateId + '.release');
  writeFileSync(entered, '1');
  void (async () => {
    const deadline = Date.now() + 15000;
    while (!existsSync(release) && Date.now() < deadline && !stopping.signal.aborted) await delay(10);
    rmSync(entered, { force: true });
    rmSync(release, { force: true });
    if (!stopping.signal.aborted) process.stdout.write(line + '\n');
  })().catch(error => {
    process.stderr.write('list_pages test gate failed: ' + String(error?.message ?? error) + '\n');
    process.exitCode = 1;
  });
});

child.once('error', error => {
  process.stderr.write('Chrome DevTools MCP child failed: ' + String(error?.message ?? error) + '\n');
  process.exitCode = 1;
});
child.once('exit', code => {
  if (process.exitCode === undefined) process.exitCode = code ?? 1;
});
process.once('SIGTERM', () => { stopping.abort(); child.kill('SIGTERM'); });
process.once('SIGINT', () => { stopping.abort(); child.kill('SIGINT'); });
