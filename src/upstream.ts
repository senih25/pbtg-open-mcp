// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP orchestration layer; see LICENSE and NOTICE.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { PINNED_LEGACY } from './sessions.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { dependencies?: Record<string, string> };
export const UPSTREAM = {
  browser: { label: 'Chrome DevTools MCP', name: 'chrome-devtools-mcp', bin: 'chrome-devtools-mcp' },
  terminal: { label: 'Desktop Commander MCP', name: '@wonderwhy-er/desktop-commander', bin: 'desktop-commander' },
} as const;

const PINNED_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** The pinned dependency started directly with node (about 1 s, works offline, covered by npm audit). There is no npx fallback: a pin that is not installed fails closed. */
export function upstreamCommand(
  key: keyof typeof UPSTREAM,
  dependencies: Record<string, string> = pkg.dependencies ?? {}
): { command: string; args: string[]; source: string } {
  const u = UPSTREAM[key];
  const version = dependencies[u.name];
  if (typeof version !== 'string' || !PINNED_VERSION.test(version)) {
    throw new Error(`No exact pinned dependency is declared for ${u.name}; configure an explicit PBT_${key.toUpperCase()}_COMMAND/PBT_${key.toUpperCase()}_ARGS provider instead.`);
  }
  for (const dir of createRequire(import.meta.url).resolve.paths(u.name) ?? []) {
    const manifest = path.join(dir, u.name, 'package.json');
    if (!existsSync(manifest)) continue;
    const m = JSON.parse(readFileSync(manifest, 'utf8')) as { version: string; bin: string | Record<string, string> };
    if (m.version === version) return { command: process.execPath, args: [path.join(dir, u.name, typeof m.bin === 'string' ? m.bin : m.bin[u.bin])], source: `local ${u.name}@${version}` };
  }
  throw new Error(`${u.name}@${version} is not installed; reinstall personal-browser-terminal-mcp or configure PBT_${key.toUpperCase()}_COMMAND.`);
}

/** The bring-your-own legacy terminal provider (PBT_DESKTOP_COMMANDER): a package directory the user installed, holding exactly
 *  the pinned version, started with node, its entry file inside that directory. An identity check, not an integrity check; the path is never echoed. */
export function legacyTerminalCommand(dir: string): { command: string; args: string[]; source: string } {
  let m: { name?: string; version?: string; bin?: string | Record<string, string> } = {};
  try { if (path.isAbsolute(dir)) m = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) ?? {}; } catch { /* read errors carry the path */ }
  const bin = typeof m.bin === 'string' ? m.bin : m.bin?.[UPSTREAM.terminal.bin], entry = path.join(dir, `${bin}`), rel = path.relative(dir, entry);
  if (`${m.name}@${m.version}` !== PINNED_LEGACY || typeof bin !== 'string' || !rel || /^\.\.([\\/]|$)/.test(rel) || !existsSync(entry))
    throw new Error(`PBT_DESKTOP_COMMANDER must be the absolute path of an installed ${PINNED_LEGACY} package directory; it holds ${m.name ?? 'no package'}@${m.version ?? 'unknown'}.`);
  return { command: process.execPath, args: [entry], source: `local ${PINNED_LEGACY}` };
}
