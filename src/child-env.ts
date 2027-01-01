// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP orchestration layer; see LICENSE and NOTICE.
//
// The environment each child gets: an allowlist, not PBT's whole environment. The terminal child copies its environment
// into every shell it starts, so API keys and tokens in the user's environment would otherwise be one `echo` away from a
// model. Names are compared case-insensitively on Windows, where environment names are case-insensitive.
import * as path from 'node:path';

const WIN_BASE = ['SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'Path', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH',
  'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ALLUSERSPROFILE', 'PUBLIC', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432',
  'CommonProgramFiles', 'CommonProgramFiles(x86)', 'CommonProgramW6432', 'USERNAME', 'USERDOMAIN', 'LOGONSERVER', 'COMPUTERNAME',
  'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'PROCESSOR_IDENTIFIER', 'PROCESSOR_LEVEL', 'PROCESSOR_REVISION', 'OS', 'TZ', 'NoDefaultCurrentDirectoryInExePath'];
const POSIX_BASE = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LANGUAGE', 'TZ', 'XDG_RUNTIME_DIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME',
  'LC_ALL', 'LC_COLLATE', 'LC_CTYPE', 'LC_MESSAGES', 'LC_MONETARY', 'LC_NUMERIC', 'LC_TIME',
  'LC_ADDRESS', 'LC_IDENTIFICATION', 'LC_MEASUREMENT', 'LC_NAME', 'LC_PAPER', 'LC_TELEPHONE'];
const EXTRA = {
  browser: ['CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS', 'CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS', 'CHROME_CONFIG_HOME', 'DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY'],
  terminal: ['PSModulePath', 'TERM', 'DESKTOP_COMMANDER_DISABLE_TELEMETRY'],
};
// Never passed, not even when named in an allow variable: the core token, and variables that load code into the node,
// .NET or shell processes the children start.
const NEVER = /^(PBT_CORE_TOKEN|NODE_OPTIONS|NODE_PATH|NODE_REPL_EXTERNAL_MODULE|NODE_TLS_REJECT_UNAUTHORIZED|LD_PRELOAD|LD_AUDIT|LD_LIBRARY_PATH|DYLD_\w+|BASH_ENV|ENV|PROMPT_COMMAND|COR_ENABLE_PROFILING|COR_PROFILER\w*|CORECLR_ENABLE_PROFILING|CORECLR_PROFILER\w*|DOTNET_STARTUP_HOOKS)$/i;
export const SENSITIVE_NAME = /KEY|TOKEN|SECRET|PASS|PWD|CRED|AUTH|COOKIE|SESSION|PRIVATE/i;
export type ChildEnvKey = keyof typeof EXTRA;
export const CHILD_ENV_ALLOW: Record<ChildEnvKey, string> = { browser: 'PBT_BROWSER_ENV_ALLOW', terminal: 'PBT_TERMINAL_ENV_ALLOW' };
export const BASE_NAMES = { win: WIN_BASE, posix: POSIX_BASE, extra: EXTRA };

/** The allowlisted environment for one child, the extra names the user allowed, and which of those look like secrets. */
export function childEnv(key: ChildEnvKey, src: NodeJS.ProcessEnv = process.env, win = process.platform === 'win32') {
  const fold = (name: string) => win ? name.toUpperCase() : name;
  const optIn = (src[CHILD_ENV_ALLOW[key]] ?? '').split(/[\s,;]+/).filter(Boolean);
  // Validate before any opt-in name is logged: KEY=value must not expose accidental values.
  if (optIn.length > 64 || optIn.some(name => name.length > 128 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)))
    throw new Error(CHILD_ENV_ALLOW[key] + ' must contain at most 64 valid ASCII environment variable names');
  const refused = optIn.filter(name => NEVER.test(name));
  if (refused.length) throw new Error(`${CHILD_ENV_ALLOW[key]} cannot pass ${refused.join(', ')}`);
  const allowed = new Set([...(win ? WIN_BASE : POSIX_BASE), ...EXTRA[key], ...optIn].map(fold));
  const env: Record<string, string> = {}, seen = new Set<string>();
  for (const [name, value] of Object.entries(src)) {
    const folded = fold(name);
    if (value === undefined || seen.has(folded) || NEVER.test(name)) continue;
    if (!allowed.has(folded)) continue;
    seen.add(folded); env[name] = value; // one entry per name, also where Windows had two spellings
  }
  // Desktop Commander may use an isolated Windows home during tests. Keep that override terminal-only:
  // Chrome derives its profile from USERPROFILE too, and must retain the real runner profile.
  const terminalHome = src.PBT_TERMINAL_USERPROFILE;
  if (win && key === 'terminal' && terminalHome !== undefined) {
    if (!terminalHome.trim() || !path.win32.isAbsolute(terminalHome))
      throw new Error('PBT_TERMINAL_USERPROFILE must be an absolute Windows path');
    env.USERPROFILE = terminalHome;
  }
  return { env, optIn, sensitiveOptIn: optIn.filter(name => SENSITIVE_NAME.test(name)) };
}
