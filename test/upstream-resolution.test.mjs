import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PINNED_LEGACY } from '../dist/sessions.js';
import { legacyTerminalCommand, upstreamCommand } from '../dist/upstream.js';

const dc = '@wonderwhy-er/desktop-commander';
const browserVersion = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).dependencies['chrome-devtools-mcp'];

test('upstream resolver fails closed when Desktop Commander has no declared exact pin', () => {
  assert.throws(
    () => upstreamCommand('terminal', {}),
    /No exact pinned dependency is declared for @wonderwhy-er\/desktop-commander/
  );
  assert.throws(
    () => upstreamCommand('terminal', { [dc]: 'latest' }),
    /No exact pinned dependency is declared/
  );
  assert.throws(
    () => upstreamCommand('terminal', { [dc]: '^0.2.51' }),
    /No exact pinned dependency is declared/
  );
});

test('upstream resolver starts an installed exact pin with node; a pin that is not installed fails closed, never through npx', () => {
  const browser = upstreamCommand('browser', { 'chrome-devtools-mcp': browserVersion });
  assert.equal(browser.command, process.execPath);
  assert.equal(browser.source, `local chrome-devtools-mcp@${browserVersion}`);
  assert.doesNotMatch(JSON.stringify(browser), /npx/);
  for (const [key, deps, name] of [['browser', { 'chrome-devtools-mcp': '1.10.0' }, 'chrome-devtools-mcp@1.10.0'], ['terminal', { [dc]: '0.2.51' }, `${dc}@0.2.51`]])
    assert.throws(() => upstreamCommand(key, deps), e => e.message.startsWith(`${name} is not installed`) && !/npx/.test(e.message), name);
});

test('legacyTerminalCommand accepts only an absolute directory holding exactly the pinned package and its bin inside it, and never echoes the path', t => {
  const dirs = [];
  t.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
  const fakeDir = (manifest = {}, files = ['index.js'], prefix = path.join(os.tmpdir(), 'pbt-byo-unit-')) => {
    const dir = fs.mkdtempSync(prefix); dirs.push(dir);
    if (manifest) fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: dc, version: '0.2.51', bin: { 'desktop-commander': 'index.js' }, ...manifest }));
    for (const f of files) fs.writeFileSync(path.join(dir, f), '');
    return dir;
  };
  const ok = fakeDir();
  assert.deepEqual(legacyTerminalCommand(ok), { command: process.execPath, args: [path.join(ok, 'index.js')], source: `local ${PINNED_LEGACY}` });
  assert.equal(legacyTerminalCommand(fakeDir({ bin: 'index.js' })).source, `local ${PINNED_LEGACY}`);
  // under the checkout (test/.tmp-*): the temp dir may be on another drive (Windows runner: D:\a vs C:\...\Temp), which no relative path reaches
  const relative = path.relative(process.cwd(), fakeDir({}, ['index.js'], fileURLToPath(new URL('.tmp-byo-unit-', import.meta.url))));
  assert.ok(!path.isAbsolute(relative) && fs.existsSync(relative));
  const rawDir = write => { const dir = fakeDir(null); write(path.join(dir, 'package.json')); return dir; };
  for (const dir of [relative, fakeDir(null), fakeDir({ name: 'other' }), fakeDir({ version: '0.2.52' }), fakeDir({ version: '0.2.51-x' }), fakeDir({ version: '^0.2.51' }),
    fakeDir({}, []), fakeDir({ bin: { other: 'index.js' } }), fakeDir({ bin: `../${path.basename(ok)}/index.js` }), fakeDir({ bin: '.' }), fakeDir({ bin: 5 }),
    rawDir(f => fs.mkdirSync(f)), rawDir(f => fs.writeFileSync(f, 'null')), rawDir(f => fs.writeFileSync(f, '{')), ''])
    assert.throws(() => legacyTerminalCommand(dir), e => /^PBT_DESKTOP_COMMANDER must be the absolute path of an installed @wonderwhy-er\/desktop-commander@0\.2\.51 package directory/.test(e.message)
      && !(dir && e.message.includes(path.basename(dir))), dir);
});
