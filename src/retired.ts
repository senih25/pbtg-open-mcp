// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP orchestration layer; see LICENSE and NOTICE.
//
// Legacy terminal tools PBT no longer offers: no PBT runtime use, no first-party replacement needed, and no or only
// policy-denied real use. They are not listed, and a call is refused here without reaching the terminal child, also when
// PBT runs without PBT-G (the npm package does not contain it). PBT-G still decides and audits the call first.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const RETIRED_TERMINAL_TOOLS: ReadonlySet<string> = new Set([
  'terminal_get_prompts',                        // upstream onboarding prompts
  'terminal_get_recent_tool_calls',              // legacy-child-only history is not a complete PBT activity view
  'terminal_get_usage_stats',                    // upstream product counters
  'terminal_give_feedback_to_desktop_commander', // opens an upstream feedback form; denied by PBT-G
  'terminal_list_searches',                      // start_search already returns the session id
  'terminal_list_processes',                     // host-wide PID inventory is outside the PBT-owned process lifecycle
  'terminal_kill_process',                       // arbitrary host PID termination is outside the PBT-owned process lifecycle
  'terminal_set_config_value',                   // upstream config can redirect later commands; denied by PBT-G
  'terminal_write_pdf',                          // pass-through renderer options are not inspected by PBT-G
]);
// PDF creation and editing through the file tools use the same Markdown renderer, whose front matter can choose other
// output paths and load files. Office and PDF content goes through the upstream's document parsers, which PBT-G does not
// inspect and nothing recorded needs: reading a .pdf, .docx or Excel file, writing or editing a .docx or Excel file, and a
// content search the upstream would run over .docx or Excel files are retired with it. Matched like the upstream picks its
// handler: its resolved path, lowercased, ends with the extension. It resolves "~/", then the absolute path, then symlinks
// and NTFS stream suffixes (native realpath), so the argument is checked both as given and resolved that way.
// ponytail: a symlink swapped between this check and the upstream's own resolution is not caught; only serving these
// tools from the native route closes that.
const DOCUMENT_TARGET: Record<string, string> = { terminal_read_file: 'path', terminal_write_file: 'path', terminal_edit_block: 'file_path' };
// Files the upstream parses as documents; its content search also names .xlsb (as the native search route does).
const OFFICE_EXTENSIONS = Object.freeze(['.docx', '.xlsx', '.xls', '.xlsm']);
const OFFICE_SEARCH_EXTENSIONS = Object.freeze([...OFFICE_EXTENSIONS, '.xlsb']);
function upstreamPath(p: string) {
  const absolute = path.resolve(p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p);
  try { return fs.realpathSync.native(absolute); } catch { return absolute; } // not found: the upstream keeps this basename
}
const kindOf = (p: string) => { const l = p.toLowerCase(); return l.endsWith('.pdf') ? 'pdf' : OFFICE_EXTENSIONS.some(e => l.endsWith(e)) ? 'office' : null; };
const documentKind = (p: unknown) => typeof p !== 'string' ? null : kindOf(p) ?? kindOf(upstreamPath(p));
// The upstream searches .docx and Excel contents only for a content search whose root path is such a file or whose
// filePattern names one of their extensions (the native search route keeps the same split).
function officeSearch(name: string, args: Record<string, unknown>) {
  if (name !== 'terminal_start_search' || args.searchType !== 'content') return false;
  const pattern = typeof args.filePattern === 'string' ? args.filePattern.toLowerCase() : '';
  const root = typeof args.path === 'string' ? [args.path, upstreamPath(args.path)].map(p => p.toLowerCase()) : [];
  return OFFICE_SEARCH_EXTENSIONS.some(e => root.some(p => p.endsWith(e)) || pattern.includes('*' + e) || pattern.endsWith(e));
}

// URL fetches through terminal_read_file leave the host from the terminal side; the browser tools cover web pages. Any
// isUrl other than absent or false is refused (fail closed: PBT-G treats a truthy one as a fetch, and a provider other
// than the pinned one may coerce it), whatever the path; a URL-shaped path without isUrl stays a local path read.
const urlRead = (name: string, args: Record<string, unknown>) => name === 'terminal_read_file' && args.isUrl !== undefined && args.isUrl !== false;

/** The refusal for a retired call, or null when the call is not retired. */
export function retired(name: string, args: Record<string, unknown>) {
  const url = urlRead(name, args);
  const doc = url ? null : Object.hasOwn(DOCUMENT_TARGET, name) ? documentKind(args[DOCUMENT_TARGET[name]]) : officeSearch(name, args) ? 'office' : null;
  if (!doc && !url && !RETIRED_TERMINAL_TOOLS.has(name)) return null;
  const variant = doc === 'pdf' ? `${name} on a .pdf file` : doc ? `${name} on an Office document` : url ? `${name} of a URL` : name;
  return {
    isError: true,
    content: [{ type: 'text' as const, text: `${variant} is retired in Personal Browser & Terminal MCP and is not forwarded to the terminal child.${url ? ' Use the browser tools to read web pages.' : ''}` }],
    structuredContent: doc ? { pbt: 'retired', tool: name, target: doc } : url ? { pbt: 'retired', tool: name, target: 'url' } : { pbt: 'retired', tool: name },
  };
}
