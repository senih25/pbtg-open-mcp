import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
const bridgePort = await new Promise(resolve => { const server = net.createServer().listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });

const host = fileURLToPath(new URL('./native-host/pbt-g-native-host.mjs', import.meta.url));
const origin = 'chrome-extension://onfclcamkflejmiocfhnmiefojgmenla/';
const token = readFileSync(process.env.USERPROFILE + '/.pbt-guard/core-token', 'utf8').trim();
const child = spawn(process.execPath, [host, origin], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, PBT_EXTENSION_BRIDGE_PORT: String(bridgePort) } });
let buffer = Buffer.alloc(0);
const messages = [];
let bridgeRequest;
let bridgeReadyResolve;
const bridgeReady = new Promise(resolve => bridgeReadyResolve = resolve);
child.stdout.on('data', chunk => {
  buffer = Buffer.concat([buffer, chunk]);
  while (buffer.length >= 4) {
    const size = buffer.readUInt32LE(0);
    if (buffer.length < size + 4) break;
    const message = JSON.parse(buffer.subarray(4, size + 4).toString('utf8'));
    buffer = buffer.subarray(size + 4);
    messages.push(message);
    if (message.type === 'extension_request') {
      bridgeRequest = message;
      const response = Buffer.from(JSON.stringify({ action: 'bridge_response', requestId: message.requestId, result: { ok: true, tabs: [{ id: 77, title: 'Profile 18 fixture', url: 'https://example.test/', active: true, windowId: 1 }] } }));
      const header = Buffer.alloc(4); header.writeUInt32LE(response.length);
      child.stdin.write(Buffer.concat([header, response]));
      bridgeReadyResolve();
    }
  }
});
function send(message) {
  const body = Buffer.from(JSON.stringify(message)); const header = Buffer.alloc(4); header.writeUInt32LE(body.length);
  child.stdin.write(Buffer.concat([header, body]));
}
try {
  send({ id: 'start', action: 'bridge_start' });
  for (let i = 0; i < 30 && !messages.some(m => m.id === 'start'); i++) await new Promise(r => setTimeout(r, 100));
  assert.ok(messages.some(m => m.id === 'start' && m.payload?.running), 'bridge should start');
  const unauthorized = await fetch(`http://127.0.0.1:${bridgePort}/list`);
  assert.equal(unauthorized.status, 401);
  const originDenied = await fetch(`http://127.0.0.1:${bridgePort}/list`, { headers: { authorization: 'Bearer ' + token, origin: 'https://attacker.test' } });
  assert.equal(originDenied.status, 403);
  const badScheme = await fetch(`http://127.0.0.1:${bridgePort}/create`, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ url: 'javascript:alert(1)' }) });
  assert.equal(badScheme.status, 400);
  const listed = await fetch(`http://127.0.0.1:${bridgePort}/list`, { headers: { authorization: 'Bearer ' + token } });
  const body = await listed.json();
  assert.equal(listed.status, 200);
  assert.equal(body.tabs[0].id, 77);
  await bridgeReady;
  console.log(JSON.stringify({ bridge_started: true, unauthorized_denied: true, origin_denied: true, unsafe_scheme_denied: true, extension_roundtrip: true, tab_count: body.tabs.length }));
} finally {
  child.stdin.end();
  await Promise.race([once(child, 'exit'), new Promise(r => setTimeout(r, 1500))]);
  if (child.exitCode === null) child.kill();
}
