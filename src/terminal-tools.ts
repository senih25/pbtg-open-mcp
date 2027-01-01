// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP orchestration layer; see LICENSE and NOTICE.
//
// The public terminal_* tools, as PBT publishes them: names, order, input schemas and behavior hints are the interface the
// pinned terminal upstream implements (checked live by scripts/healthcheck.mjs); titles and descriptions are PBT's own.
// tools/list serves these, whatever the upstream lists. The upstream's own listing only decides, at call time, whether a
// legacy-backed tool can be forwarded (src/index.ts).
type Schema = Record<string, unknown>;
export type TerminalTool = Readonly<{ name: string; description: string; inputSchema: Schema; annotations: Readonly<Record<string, unknown>> }>;

const str: Schema = { type: 'string' }, num: Schema = { type: 'number' }, bool: Schema = { type: 'boolean' };
const origin: Schema = { type: 'string', enum: ['ui', 'llm'] }; // accepted and passed through; PBT serves no upstream UI
const obj = (properties: Record<string, Schema>, required: string[] = []): Schema =>
  ({ type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false });
const read = (title: string, openWorld = false) => ({ title, readOnlyHint: true, ...(openWorld ? { openWorldHint: true } : {}) });
const change = (title: string, destructive: boolean, openWorld?: boolean) =>
  ({ title, readOnlyHint: false, destructiveHint: destructive, ...(openWorld === undefined ? {} : { openWorldHint: openWorld }) });
const tool = (name: string, annotations: Record<string, unknown>, inputSchema: Schema, description: string): TerminalTool =>
  Object.freeze({ name: `terminal_${name}`, description, inputSchema, annotations: Object.freeze(annotations) });

export const TERMINAL_TOOLS: readonly TerminalTool[] = Object.freeze([
  tool('get_config', read('Show PBT terminal configuration'), obj({ origin }),
    'Show PBT-owned terminal runtime configuration and provider status as JSON: compatibility line limits, PBT version/client, bounded system information, Native Host routing state, deferred legacy-provider state and high-level security enforcement status. Read-only; protected policy internals and legacy provider usage/onboarding state are not exposed.'),
  tool('read_file', read('Read a file', true),
    obj({ path: str, isUrl: { type: 'boolean', default: false }, offset: { type: 'number', default: 0 }, length: { type: 'number', default: 1000 }, sheet: str, range: str, options: { type: 'object', additionalProperties: {} }, origin }, ['path']),
    'Read a text file. URL reads (isUrl) are retired and refused; use the browser tools for web pages. offset and length select lines: a positive offset starts at that 0-based line and length caps the lines returned (1000 by default); a negative offset returns that many lines from the end and ignores length. Images are returned as images. PDF, DOCX and Excel files are retired and refused (sheet and range are accepted and unused). Use absolute paths.'),
  tool('read_multiple_files', read('Read several files'), obj({ paths: { type: 'array', items: str } }, ['paths']),
    'Read several files in one call. Each result is labelled with its path, images are returned as images, and a file that cannot be read does not stop the others. Use absolute paths.'),
  tool('write_file', change('Write a file', true, false),
    obj({ path: str, content: str, mode: { type: 'string', enum: ['rewrite', 'append'], default: 'rewrite' }, origin }, ['path', 'content']),
    'Write text to a file: mode "rewrite" (default) replaces the file, "append" adds to its end. Write large content in parts: the first with rewrite, the rest with append. PDF, DOCX and Excel targets are retired and refused. Use absolute paths.'),
  tool('create_directory', change('Create a directory', false), obj({ path: str }, ['path']),
    'Create a directory together with any missing parent directories; an existing directory is not an error. Use absolute paths.'),
  tool('list_directory', read('List a directory'), obj({ path: str, depth: { type: 'number', default: 2 }, origin }, ['path']),
    'List a directory with [FILE] and [DIR] markers, recursively to the given depth (default 2; 1 lists direct entries only). Nested directories show at most 100 entries plus a note on how many were left out. Use absolute paths.'),
  tool('move_file', change('Move or rename', true, false), obj({ source: str, destination: str }, ['source', 'destination']),
    'Move or rename a file or directory in one step. Use absolute paths for source and destination.'),
  tool('start_search', read('Start a search'),
    obj({ path: str, pattern: str, searchType: { type: 'string', enum: ['files', 'content'], default: 'files' }, filePattern: str, ignoreCase: { type: 'boolean', default: true }, maxResults: num, includeHidden: { type: 'boolean', default: false }, contextLines: { type: 'number', default: 5 }, timeout_ms: num, earlyTermination: bool, literalSearch: { type: 'boolean', default: false }, origin }, ['path', 'pattern']),
    'Start a background search below path and return its session id right away; read results with terminal_get_more_search_results and end it with terminal_stop_search. searchType "files" (default) matches file names, "content" matches text in files, where pattern is a regular expression unless literalSearch is true. A content search over DOCX or Excel files (root path or filePattern naming them) is retired and refused. Optional: filePattern to filter file names (for example "*.ts"), ignoreCase (default true), includeHidden, contextLines around content matches (default 5), maxResults, timeout_ms, earlyTermination.'),
  tool('get_more_search_results', read('Read search results'),
    obj({ sessionId: str, offset: { type: 'number', default: 0 }, length: { type: 'number', default: 100 } }, ['sessionId']),
    'Read results of a search started with terminal_start_search, together with its status. offset and length page through the results (default 0 and 100); a negative offset returns the last results. Call it again while the search is still running.'),
  tool('stop_search', change('Stop a search', false), obj({ sessionId: str }, ['sessionId']),
    'Stop a running search. Results found so far can still be read with terminal_get_more_search_results for a few minutes.'),
  tool('get_file_info', read('File information'), obj({ path: str }, ['path']),
    'Return metadata of a file or directory: size, creation and modification times, permissions and type; for text files also the line count and the last line index, for Excel files the sheets and their sizes. Use absolute paths.'),
  tool('edit_block', change('Edit a file', true, false),
    obj({ file_path: str, old_string: str, new_string: str, expected_replacements: { type: 'number', default: 1 }, range: str, content: {}, options: { type: 'object', additionalProperties: {} }, origin }, ['file_path']),
    'Edit a text file in place: replace old_string with new_string, where expected_replacements (default 1) must equal the number of occurrences; keep each edit small, with just enough context to be unique. PDF, DOCX and Excel targets are retired and refused (range and content are accepted and unused). Use absolute paths.'),
  tool('start_process', change('Start a process', true, true),
    obj({ command: str, timeout_ms: num, shell: str, verbose_timing: bool, origin }, ['command', 'timeout_ms']),
    'Run a command in the terminal provider\'s shell (shell selects another one for this command) and return its process id with the output produced within timeout_ms. A program that keeps running, such as a REPL, stays available: send input with terminal_interact_with_process, read more output with terminal_read_process_output and stop it with terminal_force_terminate.'),
  tool('read_process_output', read('Read process output'),
    obj({ pid: num, timeout_ms: num, offset: num, length: num, verbose_timing: bool }, ['pid']),
    'Read output of a process started with terminal_start_process. offset 0 (default) returns output not read yet; a positive offset reads from that absolute line, a negative one the last lines; length caps the lines returned; timeout_ms waits for new output.'),
  tool('interact_with_process', change('Send input to a process', true, true),
    obj({ pid: num, input: str, timeout_ms: num, wait_for_prompt: bool, verbose_timing: bool }, ['pid', 'input']),
    'Send input, such as a line of code or a command, to a running process and return its response, waiting up to timeout_ms; wait_for_prompt waits until it prompts again. Suited to REPLs started with terminal_start_process (for example python -i or node -i).'),
  tool('force_terminate', change('Stop a process', true, false), obj({ pid: num }, ['pid']),
    'Stop a process started with terminal_start_process.'),
  tool('list_sessions', read('List started processes'), obj({}),
    'List the processes started through this server that are still running, with their process ids (for terminal provider sessions also whether they wait for input and how long they have run).'),
]);

export const TERMINAL_TOOL_NAMES: ReadonlySet<string> = new Set(TERMINAL_TOOLS.map(t => t.name));
