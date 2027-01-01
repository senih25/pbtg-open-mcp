// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP.
// The child environment allowlist (src/child-env.ts), tested with hand-built environments and canary values only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BASE_NAMES, SENSITIVE_NAME, childEnv } from '../dist/child-env.js';

const canary = 'canary-xyz';
const winSource = { ChocolateyInstall: 'dummy-choco', OneDrive: 'dummy-onedrive', NoDefaultCurrentDirectoryInExePath: '1', Path: 'C:\\Windows', SystemRoot: 'C:\\Windows', ComSpec: 'cmd.exe', PSModulePath: 'C:\\ps', JAVA_HOME: 'C:\\jdk',
  CONTROL_PLANE_API_KEY: canary, MCP_PROXY_API_KEY: canary, pbt_core_token: canary, PBT_CORE_TOKEN: canary, NODE_OPTIONS: '--require x', HERMES_HOME: 'C:\\h' };

test('child env: Windows keeps the essentials and drops secrets, the core token in any case and code-loading variables', () => {
  for (const key of ['browser', 'terminal']) {
    const { env, optIn, sensitiveOptIn } = childEnv(key, winSource, true);
    assert.ok(!Object.values(env).includes(canary), `${key}: no canary value`);
    for (const name of ['CONTROL_PLANE_API_KEY', 'MCP_PROXY_API_KEY', 'pbt_core_token', 'PBT_CORE_TOKEN', 'NODE_OPTIONS', 'JAVA_HOME', 'HERMES_HOME', 'ChocolateyInstall', 'OneDrive']) assert.ok(!(name in env), `${key}: ${name}`);
    assert.equal(env.Path, 'C:\\Windows'); assert.equal(env.SystemRoot, 'C:\\Windows'); assert.equal(env.ComSpec, 'cmd.exe');
    assert.equal(env.NoDefaultCurrentDirectoryInExePath, '1', 'Windows safe executable search remains enforced');
    assert.deepEqual(optIn, []); assert.deepEqual(sensitiveOptIn, []);
  }
  assert.equal(childEnv('terminal', winSource, true).env.PSModulePath, 'C:\\ps', 'PowerShell keeps its module path in the terminal child');
  assert.ok(!('PSModulePath' in childEnv('browser', winSource, true).env));
});

test('child env: the isolated Desktop Commander home is applied only to the terminal child', () => {
  const source = { ...winSource, USERPROFILE: 'C:\\Users\\runner', PBT_TERMINAL_USERPROFILE: 'C:\\Temp\\desktop-commander-home' };
  const browser = childEnv('browser', source, true);
  const terminal = childEnv('terminal', source, true);
  assert.equal(browser.env.USERPROFILE, source.USERPROFILE, 'Chrome keeps the runner profile');
  assert.equal(terminal.env.USERPROFILE, source.PBT_TERMINAL_USERPROFILE, 'Desktop Commander gets its isolated profile');
  assert.ok(!('PBT_TERMINAL_USERPROFILE' in terminal.env), 'the internal override is not forwarded to the child');
  assert.throws(() => childEnv('terminal', { ...source, PBT_TERMINAL_USERPROFILE: 'relative\\home' }, true),
    /PBT_TERMINAL_USERPROFILE must be an absolute Windows path/);
});

test('child env: allow variables are per child, exact names, case-insensitive on Windows only', () => {
  const src = { ...winSource, PBT_TERMINAL_ENV_ALLOW: 'java_home; HERMES_HOME', PBT_BROWSER_ENV_ALLOW: 'JAVA_HOME*' };
  const terminal = childEnv('terminal', src, true);
  assert.equal(terminal.env.JAVA_HOME, 'C:\\jdk'); assert.equal(terminal.env.HERMES_HOME, 'C:\\h'); assert.deepEqual(terminal.optIn, ['java_home', 'HERMES_HOME']);
  assert.throws(() => childEnv('browser', src, true), /valid ASCII environment variable names/, 'wildcards fail closed'); assert.ok(!('PBT_TERMINAL_ENV_ALLOW' in terminal.env));
  const posix = childEnv('terminal', { PATH: '/bin', HOME: '/h', JAVA_HOME: '/jdk', PBT_TERMINAL_ENV_ALLOW: 'java_home' }, false);
  assert.ok(!('JAVA_HOME' in posix.env), 'POSIX names are case-sensitive');
});

test('child env: an explicitly allowed secret-looking name is passed and reported; a code-loading name is refused', () => {
  const allowed = childEnv('terminal', { ...winSource, GITHUB_TOKEN: canary, PBT_TERMINAL_ENV_ALLOW: 'GITHUB_TOKEN' }, true);
  assert.equal(allowed.env.GITHUB_TOKEN, canary); assert.deepEqual(allowed.sensitiveOptIn, ['GITHUB_TOKEN']);
  for (const name of ['NODE_OPTIONS', 'node_path', 'PBT_CORE_TOKEN', 'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES', 'DOTNET_STARTUP_HOOKS', 'BASH_ENV'])
    assert.throws(() => childEnv('terminal', { PBT_TERMINAL_ENV_ALLOW: `JAVA_HOME ${name}` }, true), new RegExp(`PBT_TERMINAL_ENV_ALLOW cannot pass ${name}`));
});

test('child env: one entry per name where Windows had two spellings; POSIX locale variables pass', () => {
  const env = childEnv('browser', { PATH: 'first', Path: 'second', SystemRoot: 'C:\\Windows' }, true).env;
  assert.deepEqual(Object.keys(env).filter(n => n.toUpperCase() === 'PATH'), ['PATH']); assert.equal(env.PATH, 'first');
  const posix = childEnv('terminal', { PATH: '/bin', HOME: '/h', LC_ALL: 'C.UTF-8', LANG: 'C', TERM: 'xterm', Path: 'x', AWS_SECRET_ACCESS_KEY: canary }, false).env;
  assert.deepEqual(Object.keys(posix).sort(), ['HOME', 'LANG', 'LC_ALL', 'PATH', 'TERM']);
  assert.ok(!('TERM' in childEnv('browser', { PATH: '/bin', TERM: 'xterm' }, false).env), 'TERM is a terminal extra only');
});

test('child env: browser display and child-scoped opt-ins, explicit POSIX locale values', () => {
  const source = { PATH: '/usr/bin', HOME: '/home/demo', DISPLAY: ':9', XAUTHORITY: '/tmp/xdm-cookie',
    PBT_BROWSER_ENV_ALLOW: 'BROWSER_HINT', BROWSER_HINT: 'browser-ok', TERMINAL_HINT: 'terminal-ok',
    PBT_TERMINAL_ENV_ALLOW: 'TERMINAL_HINT', LC_ALL: 'C.UTF-8', LC_TIME: 'C', LC_UNDOCUMENTED: 'should-drop',
    AWS_SECRET_ACCESS_KEY: '[REDACTED:assigned_secret]' };
  const browser = childEnv('browser', source, false);
  const terminal = childEnv('terminal', source, false);
  assert.equal(browser.env.XAUTHORITY, '/tmp/xdm-cookie');
  assert.equal(browser.env.BROWSER_HINT, 'browser-ok');
  assert.equal(terminal.env.TERMINAL_HINT, 'terminal-ok');
  assert.ok(!('BROWSER_HINT' in terminal.env) && !('TERMINAL_HINT' in browser.env));
  assert.ok(!('XAUTHORITY' in terminal.env));
  assert.equal(browser.env.LC_ALL, 'C.UTF-8');
  assert.equal(terminal.env.LC_TIME, 'C');
  for (const env of [browser.env, terminal.env]) {
    assert.ok(!('LC_UNDOCUMENTED' in env));
    assert.ok(!('AWS_SECRET_ACCESS_KEY' in env));
  }
  assert.deepEqual(browser.optIn, ['BROWSER_HINT']);
});

test('child env: invalid allowlist entries fail without reflecting content in errors', () => {
  for (const value of ['MCP_PROXY_API_KEY=would-be-secret', 'X-KEY', 'a'.repeat(129), Array.from({length:65},(_,i)=>'VAR_'+i).join(',')]) {
    assert.throws(() => childEnv('terminal', { PBT_TERMINAL_ENV_ALLOW: value }, true), err => {
      assert.match(err.message, /PBT_TERMINAL_ENV_ALLOW must contain at most 64 valid ASCII environment variable names/);
      assert.ok(!err.message.includes('would-be-secret'));
      return true;
    });
  }
});

test('child env: default names are not secret-like except the X11 authority locator', () => {
  for (const name of [...BASE_NAMES.win, ...BASE_NAMES.posix, ...BASE_NAMES.extra.browser, ...BASE_NAMES.extra.terminal]) {
    if (name === 'XAUTHORITY') { assert.match(name, SENSITIVE_NAME, 'X11 authority file locator is an intentional exception'); continue; }
    assert.doesNotMatch(name, SENSITIVE_NAME, name);
  }
});
