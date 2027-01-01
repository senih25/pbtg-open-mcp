// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Internal first-party search cutover boundary.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { nativeProviderCall } from './native-tool-error.js';

export const NATIVE_SEARCH_TOOLS = Object.freeze([
  'terminal_start_search',
  'terminal_get_more_search_results',
  'terminal_stop_search',
] as const);

type NativeSearchInstance = {
  product?: string;
  tools: readonly string[];
  call(name: string, args?: Record<string, unknown>, context?: Record<string, unknown>): Promise<unknown>;
  owns(sessionId: string): boolean;
  running(): Iterable<string>;
  sessions(): Iterable<string>;
  cleanup(sessionId: string): unknown | Promise<unknown>;
  shutdown(timeoutMs?: number): unknown | Promise<unknown>;
};
type NativeSearchFactory = (options: { root: string }) => NativeSearchInstance | Promise<NativeSearchInstance>;

export type NativeSearch = Readonly<{
  product: string;
  tools: ReadonlySet<string>;
  call(name: string, args?: Record<string, unknown>, context?: Record<string, unknown>): Promise<unknown>;
  owns(sessionId: string): boolean;
  running(): Set<string>;
  sessions(): Set<string>;
  cleanup(sessionId: string): Promise<unknown>;
  shutdown(timeoutMs?: number): Promise<unknown>;
}>;

const ALLOWED = new Set<string>(NATIVE_SEARCH_TOOLS);
const NATIVE_SEARCH_PREFIX = 'search_pbtn_';

export const isNativeSearchId = (value: unknown): value is string =>
  typeof value === 'string' && value.startsWith(NATIVE_SEARCH_PREFIX);

const OFFICE_CONTENT_EXTENSIONS = Object.freeze(['.xlsx', '.xls', '.xlsm', '.xlsb', '.docx']);

export function nativeSearchSupportsStart(args: Record<string, unknown> = {}) {
  const searchType = typeof args.searchType === 'string' ? args.searchType : 'files';
  if (searchType !== 'content') return true;
  const root = typeof args.path === 'string' ? args.path.toLowerCase() : '';
  const filePattern = typeof args.filePattern === 'string' ? args.filePattern.toLowerCase() : '';
  const officeRequested = OFFICE_CONTENT_EXTENSIONS.some(ext =>
    root.endsWith(ext) || filePattern.includes('*' + ext) || filePattern.endsWith(ext)
  );
  return !officeRequested;
}

export async function loadNativeSearch(env: NodeJS.ProcessEnv = process.env): Promise<NativeSearch | null> {
  const spec = env.PBT_NATIVE_SEARCH_MODULE;
  if (!spec) return null;
  if (env.PBT_ALLOW_NATIVE_SEARCH_MODULE !== '1') {
    throw new Error('PBT native search module requires PBT_ALLOW_NATIVE_SEARCH_MODULE=1');
  }
  if (!path.isAbsolute(spec)) throw new Error('PBT_NATIVE_SEARCH_MODULE must be an absolute path');
  const root = env.PBT_NATIVE_SEARCH_ROOT;
  if (!root || !path.isAbsolute(root)) throw new Error('PBT_NATIVE_SEARCH_ROOT must be an absolute path');

  const mod = await import(pathToFileURL(spec).href) as { createLegacySearchModule?: NativeSearchFactory };
  if (typeof mod.createLegacySearchModule !== 'function') {
    throw new TypeError('createLegacySearchModule factory unavailable');
  }
  const instance = await mod.createLegacySearchModule({ root });
  if (
    !instance ||
    typeof instance.call !== 'function' ||
    !Array.isArray(instance.tools) ||
    typeof instance.owns !== 'function' ||
    typeof instance.running !== 'function' ||
    typeof instance.sessions !== 'function' ||
    typeof instance.cleanup !== 'function' ||
    typeof instance.shutdown !== 'function'
  ) {
    throw new TypeError('invalid native search module');
  }

  const tools = new Set<string>();
  for (const name of instance.tools) {
    if (!ALLOWED.has(name)) throw new Error('native search module exposed unsupported tool: ' + name);
    tools.add(name);
  }
  if (tools.size !== NATIVE_SEARCH_TOOLS.length || NATIVE_SEARCH_TOOLS.some(name => !tools.has(name))) {
    throw new Error('native search module must expose the complete verified search tool set');
  }

  const checkedSet = (values: Iterable<string>, label: string) => {
    const out = new Set<string>();
    for (const id of values) {
      if (!isNativeSearchId(id)) throw new Error('native search module exposed invalid ' + label + ': ' + String(id));
      out.add(id);
    }
    return out;
  };

  return Object.freeze({
    product: instance.product ?? 'pbt-native-search',
    tools,
    async call(name, args = {}, context = {}) {
      if (!tools.has(name)) throw new Error('native search tool not enabled: ' + name);
      const value = await nativeProviderCall(() => instance.call(name, args, context));
      if (name === 'terminal_start_search') {
        const id = (value as { sessionId?: unknown } | null)?.sessionId;
        if (!isNativeSearchId(id)) throw new Error('native search start returned an invalid reserved session id');
      }
      return value;
    },
    owns(sessionId) {
      return isNativeSearchId(sessionId) && instance.owns(sessionId) === true;
    },
    running() {
      return checkedSet(instance.running(), 'running session id');
    },
    sessions() {
      return checkedSet(instance.sessions(), 'session id');
    },
    async cleanup(sessionId) {
      if (!isNativeSearchId(sessionId)) throw new Error('native search cleanup requires a reserved session id');
      return instance.cleanup(sessionId);
    },
    async shutdown(timeoutMs) {
      return instance.shutdown(timeoutMs);
    },
  });
}

type SearchResult = { file?: unknown; line?: unknown; match?: unknown; type?: unknown };

const record = (value: unknown): Record<string, any> =>
  value && typeof value === 'object' ? value as Record<string, any> : {};

// A cut entry text ends before the whitespace-free run it would split, and before the first BEGIN block whose whole
// private-key end line it does not hold, so PBT-G redaction, which runs on the formatted answer and recognizes a key
// only with that end line, sees a credential whole or not at all.
const cutRun = (head: string) => {
  const kept = head.replace(/\S+$/, ''); // first, as dropping the run can take a key's end line with it
  let keep = kept.length;
  for (let at = kept.indexOf('-----BEGIN'); at !== -1; at = kept.indexOf('-----BEGIN', at + 1)) {
    const end = kept.slice(at).search(/-----END [A-Z ]*PRIVATE KEY-----/);
    if (end === -1) { keep = at; break; }
    at += end;
  }
  return kept.slice(0, keep) + '...';
};

const formatSearchEntry = (value: unknown) => {
  const item = record(value) as SearchResult;
  const file = typeof item.file === 'string' ? item.file : '';
  if (item.type === 'content') {
    const line = Number.isInteger(item.line) ? item.line : '?';
    const match = typeof item.match === 'string' ? item.match : '';
    return '📄 ' + file + ':' + line + ' - ' + (match.length > 100 ? cutRun(match.substring(0, 100)) : match);
  }
  return '📁 ' + file;
};

// The legacy provider writes a cut content entry as `📄 file:line - <first 100 code units>...` at a line end; the 100
// code units can hold line breaks (multi-line spreadsheet cells, document text). Every such `...` is judged on the
// original text, so cut ranges may overlap; the union of what the cut rule drops is removed.
const cutLegacyText = (text: string) => {
  let out = '', at = 0;
  for (const m of text.matchAll(/\.\.\.(?=\n|$)/g)) {
    const end = m.index;
    if (end < 100 || !/:\d+ - $/.test(text.slice(Math.max(0, end - 130), end - 100))) continue;
    const head = text.slice(end - 100, end), from = end - 100 + cutRun(head).length - 3;
    out += text.slice(at, from); at = end; // a range that starts inside the previous one extends it
  }
  return out + text.slice(at);
};

/** Legacy start_search / get_more_search_results answer with the same cut rule as the native route. */
export function legacySearchCallResult<T extends object>(result: T): T {
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return result;
  return { ...result, content: content.map((block: unknown) => {
    const b = record(block);
    return b.type === 'text' && typeof b.text === 'string' ? { ...b, text: cutLegacyText(b.text) } : block;
  }) };
}

export function nativeSearchCallResult(name: string, value: unknown, args: Record<string, unknown> = {}) {
  const data = record(value);
  if (name === 'terminal_start_search') {
    const sessionId = data.sessionId;
    if (!isNativeSearchId(sessionId)) throw new Error('native search start returned an invalid reserved session id');
    const searchTypeText = data.searchType === 'content' ? 'content search' : 'file search';
    let output = 'Started ' + searchTypeText + ' session: ' + sessionId + '\n';
    output += 'Pattern: "' + String(data.pattern ?? args.pattern ?? '') + '"\n';
    output += 'Path: ' + String(data.path ?? args.path ?? '') + '\n';
    output += 'Status: ' + (data.isComplete ? 'COMPLETED' : 'RUNNING') + '\n';
    output += 'Runtime: ' + Math.round(Number(data.runtime ?? 0)) + 'ms\n';
    output += 'Total results: ' + Number(data.totalResults ?? 0) + '\n\n';
    const results = Array.isArray(data.results) ? data.results : [];
    if (results.length) {
      output += 'Initial results:\n';
      for (const result of results.slice(0, 10)) output += formatSearchEntry(result) + '\n';
      if (results.length > 10) output += '... and ' + (results.length - 10) + ' more results\n';
    }
    output += data.isComplete
      ? '\n✅ Search completed.'
      : '\n🔄 Search in progress. Use get_more_search_results to get more results.';
    return { content: [{ type: 'text' as const, text: output }] };
  }

  if (name === 'terminal_get_more_search_results') {
    const sessionId = String(data.sessionId ?? args.sessionId ?? '');
    const totalResults = Number(data.totalResults ?? 0);
    const error = typeof data.error === 'string' ? data.error.trim() : '';
    if (data.isError && totalResults === 0 && error) {
      return {
        isError: true,
        content: [{ type: 'text' as const, text: 'Search session ' + sessionId + ' encountered an error: ' + error }]
      };
    }
    const offset = Number.isInteger(args.offset) ? Number(args.offset) : Number(data.offset ?? 0);
    const returnedCount = Number(data.returnedCount ?? (Array.isArray(data.results) ? data.results.length : 0));
    let output = 'Search session: ' + sessionId + '\n';
    output += 'Status: ' + (data.isComplete ? 'COMPLETED' : 'IN PROGRESS') + '\n';
    output += 'Runtime: ' + Math.round(Number(data.runtime ?? 0) / 1000) + 's\n';
    output += 'Total results found: ' + totalResults + ' (' + Number(data.totalMatches ?? 0) + ' matches)\n';
    output += offset < 0
      ? 'Showing last ' + returnedCount + ' results\n\n'
      : 'Showing results ' + offset + '-' + (offset + returnedCount - 1) + '\n\n';

    const results = Array.isArray(data.results) ? data.results : [];
    if (!results.length) {
      if (data.isComplete) output += totalResults === 0 ? 'No matches found.' : 'No results in this range.';
      else output += 'No results yet, search is still running...';
    } else {
      output += 'Results:\n';
      for (const result of results) output += formatSearchEntry(result) + '\n';
    }
    if (offset >= 0 && data.hasMoreResults) {
      output += '\n📖 More results available. Use get_more_search_results with offset: ' + (offset + returnedCount);
    }
    if (data.isComplete) {
      output += '\n✅ Search completed.';
      if (data.wasIncomplete) output += '\n⚠️  Warning: Some results were omitted by the Native Host safety bounds.';
    }
    return { content: [{ type: 'text' as const, text: output }] };
  }

  if (name === 'terminal_stop_search') {
    const sessionId = String(data.sessionId ?? args.sessionId ?? '');
    return { content: [{ type: 'text' as const, text: 'Search session ' + sessionId + ' terminated successfully.' }] };
  }

  throw new Error('unsupported native search result: ' + name);
}
