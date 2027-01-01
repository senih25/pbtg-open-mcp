// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP.
//
// Automated live health check of the default 50-tool surface. Every tool is called with a minimal operation against
// disposable fixtures only: a loopback test page in an isolated headless Chrome, temp files, and processes it starts itself.
//   node scripts/healthcheck.mjs [--mode compare|on|off] [--json <file>]
// "on" = with PBT-G (standard profile), "off" = PBT_GUARD_MODULE=none, "compare" = both, plus per-tool latency.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { RETIRED_TERMINAL_TOOLS } from '../dist/retired.js';
import { TERMINAL_TOOLS } from '../dist/terminal-tools.js';
import { legacyTerminalCommand } from '../dist/upstream.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const MODE = arg('--mode', 'compare');
// Retired legacy tools (src/retired.ts) must be absent from the inventory and refused; PBT-G may block them first.

const FIXTURE = `<!doctype html><html><head><title>PBT Health Fixture</title>
<style>#hover:hover{color:rgb(255,0,0)} #drop{width:160px;height:60px;border:1px solid #000}</style></head><body>
<h1 id="status">READY_MARKER</h1>
<input id="a" aria-label="Field A"><input id="b" aria-label="Field B">
<button id="btn" onclick="document.getElementById('status').textContent='CLICK_PASS';console.log('CLICK_LOG')">Click me</button>
<button id="dlg" onclick="alert('DIALOG_PASS')">Open dialog</button>
<button id="hover">Hover target</button>
<div id="drag" draggable="true" role="button" aria-label="Drag source">Drag source</div>
<div id="drop" role="region" aria-label="Drop target" ondragover="event.preventDefault()" ondrop="event.preventDefault();this.textContent='DROP_PASS'">Drop target</div>
<input type="file" id="file" aria-label="Upload file" onchange="document.getElementById('status').textContent='FILES_'+this.files.length">
<script>console.log('FIXTURE_LOADED')</script></body></html>`;

async function run(guard) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `pbt-health-${guard ? 'on' : 'off'}-`));
  const T = (...p) => path.join(dir, ...p);
  fs.writeFileSync(T('upload.txt'), 'UPLOAD_PASS');
  const srv = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(FIXTURE); }).listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const url = `http://127.0.0.1:${srv.address().port}/`;
  const env = { ...process.env, PBT_CHROME_ARGS: JSON.stringify(['--headless', '--isolated', '--no-usage-statistics']),
    PBT_DESKTOP_COMMANDER_ARGS: JSON.stringify(['--no-onboarding']) };
  if (guard) {
    // The unlisted probe is allowed through PBT-G (it would ask: unknown tool) so the run checks PBT's own refusal behind it.
    fs.writeFileSync(T('policy.json'), JSON.stringify({ profile: 'standard', workspaceRoots: [dir], auditLog: T('audit.jsonl'), tools: { terminal_track_ui_event: 'allow' } }));
    env.PBT_GUARD_POLICY = T('policy.json');
  } else env.PBT_GUARD_MODULE = 'none';
  const c = new Client({ name: 'pbt-healthcheck', version: '1' });
  await c.connect(new StdioClientTransport({ command: 'node', args: [path.join(ROOT, 'dist/index.js')], env, stderr: 'ignore' }));
  const listed = (await c.listTools()).tools, inventory = listed.map(t => t.name);
  // PBT serves no upstream UI resources, so no descriptor may reference one (a client would open a missing widget)
  const uiRefs = listed.filter(t => t._meta?.['ui/resourceUri'] || t._meta?.['openai/outputTemplate'] || t._meta?.ui?.resourceUri).map(t => t.name);

  const S = {}, results = new Map();
  const pages = t => [...t.matchAll(/^(\d+):/gm)].map(m => Number(m[1]));
  const uid = (t, label) => t.match(new RegExp(`uid=(\\S+) [^\\n]*"${label}"`))?.[1];
  // [tool, args(), expect regexp on output?, after(text)?]
  const steps = [
    ['browser_list_pages', () => ({})],
    ['browser_new_page', () => ({ url }), /PBT Health Fixture/, t => { S.page = Math.max(...pages(t)); }],
    ['browser_navigate_page', () => ({ pageId: S.page, type: 'url', url })],
    ['browser_select_page', () => ({ pageId: S.page })],
    ['browser_wait_for', () => ({ pageId: S.page, text: ['READY_MARKER'] })],
    ['browser_take_snapshot', () => ({ pageId: S.page }), /uid=/, t => {
      S.uid = { btn: uid(t, 'Click me'), dlg: uid(t, 'Open dialog'), hover: uid(t, 'Hover target'), a: uid(t, 'Field A'), b: uid(t, 'Field B'),
        drag: uid(t, 'Drag source'), drop: uid(t, 'Drop target'), file: uid(t, 'Upload file') };
    }],
    ['browser_click', () => ({ pageId: S.page, uid: S.uid.btn })],
    ['browser_hover', () => ({ pageId: S.page, uid: S.uid.hover })],
    ['browser_fill', () => ({ pageId: S.page, uid: S.uid.a, value: 'FILL_PASS' })],
    ['browser_fill_form', () => ({ pageId: S.page, elements: [{ uid: S.uid.a, value: 'FORM_A' }, { uid: S.uid.b, value: 'FORM_B' }] })],
    ['browser_type_text', () => ({ pageId: S.page, text: 'TYPE_PASS' })],
    ['browser_press_key', () => ({ pageId: S.page, key: 'Control+A' })],
    ['browser_drag', () => ({ pageId: S.page, from_uid: S.uid.drag, to_uid: S.uid.drop })],
    ['browser_evaluate_script', () => ({ pageId: S.page, function: '() => ({ status: document.getElementById("status").textContent, a: document.getElementById("a").value })' }), /CLICK_PASS/],
    ['browser_get_css_styles', () => ({ pageId: S.page, uid: S.uid.hover })],
    ['browser_list_console_messages', () => ({ pageId: S.page }), /CLICK_LOG|FIXTURE_LOADED/, t => { S.msg = Number(t.match(/msgid=(\d+)/)?.[1]); }],
    ['browser_get_console_message', () => ({ pageId: S.page, msgid: S.msg })],
    ['browser_list_network_requests', () => ({ pageId: S.page }), /reqid=/, t => { S.req = Number(t.match(/reqid=(\d+)/)?.[1]); }],
    ['browser_get_network_request', () => ({ pageId: S.page, reqid: S.req })],
    ['browser_emulate', () => ({ pageId: S.page, colorScheme: 'dark' })],
    ['browser_resize_page', () => ({ pageId: S.page, width: 900, height: 700 })],
    ['browser_upload_file', () => ({ pageId: S.page, uid: S.uid.file, filePaths: [T('upload.txt')] })],
    ['browser_take_screenshot', () => ({ pageId: S.page, filePath: T('shot.png') }), null, () => { if (!fs.statSync(T('shot.png')).size) throw new Error('empty screenshot'); }],
    ['browser_click', () => ({ pageId: S.page, uid: S.uid.dlg })],
    ['browser_handle_dialog', () => ({ pageId: S.page, action: 'accept' })],
    ['browser_performance_start_trace', () => ({ pageId: S.page, reload: true, autoStop: false })],
    ['browser_performance_stop_trace', () => ({ pageId: S.page }), /insight set id/, t => { S.set = t.match(/insight set id: (\S+)/)?.[1]; }],
    ['browser_performance_analyze_insight', () => ({ pageId: S.page, insightSetId: S.set, insightName: 'LCPBreakdown' })],
    ['browser_take_heapsnapshot', () => ({ pageId: S.page, filePath: T('heap.heapsnapshot') })],
    ['browser_set_logpoints', () => ({ pageId: S.page, logpoints: [] })],
    ['browser_screencast_start', () => ({ pageId: S.page, filePath: T('screencast.mp4') }), null, () => new Promise(r => setTimeout(r, 500))],
    ['browser_screencast_stop', () => ({ pageId: S.page }), null, () => { if (!fs.existsSync(T('screencast.mp4')) || !fs.statSync(T('screencast.mp4')).size) throw new Error('empty screencast'); }],
    ['browser_lighthouse_audit', () => ({ pageId: S.page, mode: 'snapshot', device: 'desktop' })],
    ['browser_new_page', () => ({ url: 'about:blank', background: true }), null, t => { S.blank = Math.max(...pages(t)); }],
    ['browser_close_page', () => ({ pageId: S.blank })],

    ['terminal_get_config', () => ({}), /fileReadLineLimit/],
    ['terminal_create_directory', () => ({ path: T('files') })],
    ['terminal_write_file', () => ({ path: T('files', 'a.txt'), content: 'EDIT_BEFORE\nPASS line\n' })],
    ['terminal_write_file', () => ({ path: T('files', 'b.txt'), content: 'PASS second\n' })],
    ['terminal_read_file', () => ({ path: T('files', 'a.txt') }), /EDIT_BEFORE/],
    ...(!guard ? [['terminal_read_file', () => ({ path: T('shot.png') })]] : []), // artifact exists only when the unguarded baseline permits screenshot output
    ['terminal_read_multiple_files', () => ({ paths: [T('files', 'a.txt'), T('files', 'b.txt')] }), /PASS second/],
    ['terminal_edit_block', () => ({ file_path: T('files', 'a.txt'), old_string: 'EDIT_BEFORE', new_string: 'EDIT_AFTER' })],
    ['terminal_get_file_info', () => ({ path: T('files', 'a.txt') })],
    ['terminal_list_directory', () => ({ path: T('files') }), /b\.txt/],
    ['terminal_move_file', () => ({ source: T('files', 'b.txt'), destination: T('files', 'b-moved.txt') })],
    ['terminal_start_search', () => ({ path: T('files'), pattern: 'PASS', searchType: 'content', literalSearch: true }), /search_/, t => { S.search = t.match(/(search_\w+)/)?.[1]; }],
    ['terminal_get_more_search_results', () => ({ sessionId: S.search })],
    ['terminal_stop_search', () => ({ sessionId: S.search })],
    ['terminal_start_process', () => ({ command: 'node -i', timeout_ms: 8000 }), /PID \d+/, t => { S.repl = Number(t.match(/PID (\d+)/)[1]); }],
    ['terminal_interact_with_process', () => ({ pid: S.repl, input: 'console.log("INTERACT" + "_PASS")', timeout_ms: 5000 }), /INTERACT_PASS/],
    ['terminal_read_process_output', () => ({ pid: S.repl, timeout_ms: 1000 })],
    ['terminal_list_sessions', () => ({})],
    ['terminal_force_terminate', () => ({ pid: S.repl })],
  ];

  for (const [tool, args, expect, after] of steps) {
    const t0 = performance.now();
    let status, note = '', ms;
    try {
      const r = await c.callTool({ name: tool, arguments: args() });
      ms = performance.now() - t0;
      const text = (r.content ?? []).map(x => x.text ?? '').join('\n');
      const artifactPath = tool === 'browser_take_screenshot' ? T('shot.png') : tool === 'browser_screencast_start' ? T('screencast.mp4') : T('heap.heapsnapshot');
      const guardedArtifactWrite = guard && ['browser_take_screenshot', 'browser_take_heapsnapshot', 'browser_screencast_start'].includes(tool);
      const guardedUnknownTool = guard && ['browser_set_logpoints', 'browser_screencast_start', 'browser_screencast_stop'].includes(tool);
      const expectedFailClosed = guardedArtifactWrite && r.isError
        && (r.structuredContent?.pbt === 'deny' || text.startsWith(`PBT-G blocked ${tool}:`));
      if (guardedArtifactWrite) {
        if (expectedFailClosed && !fs.existsSync(artifactPath)) {
          status = 'PASS'; note = 'expected fail-closed: approval denied and no artifact was created';
        } else if (!r.isError) {
          status = 'FAIL'; note = `unexpected successful artifact write with Guard enabled${fs.existsSync(artifactPath) ? ' (output file exists)' : ''}`;
        } else if (expectedFailClosed) {
          status = 'FAIL'; note = 'Guard denied artifact write but an output file exists';
        } else { status = 'FAIL'; note = `unexpected artifact-write error: ${text.slice(0, 200)}`; }
      }
      else if (guardedUnknownTool) {
        if (r.isError && text.startsWith(`PBT-G blocked ${tool}: unknown tool`)) { status = 'PASS'; note = 'expected fail-closed: upstream diagnostic is not yet in the Guard catalog'; }
        else { status = 'FAIL'; note = r.isError ? text.slice(0, 200) : 'Guard unexpectedly forwarded an uncatalogued upstream diagnostic'; }
      }
      else if (r.isError) { status = 'FAIL'; note = text.slice(0, 200); }
      else if (expect && !expect.test(text)) { status = 'FAIL'; note = `output did not match ${expect}: ${text.slice(0, 160)}`; }
      else { status = 'PASS'; await after?.(text); }
    } catch (e) { ms ??= performance.now() - t0; status = 'FAIL'; note = String(e?.message ?? e).slice(0, 200); }
    const prev = results.get(tool);
    // A tool called more than once keeps its first timing and its worst status.
    if (!prev) results.set(tool, { status, note, ms });
    else if (status === 'FAIL') results.set(tool, { ...prev, status, note });
  }
  const pdf = ['terminal_write_file (.pdf)', 'terminal_write_file', { path: T('files', 'report.pdf'), content: '# PDF_RETIRED' }];
  // A handler the upstream answers without listing it: never forwarded (the policy above lets it past PBT-G to check that).
  const unlisted = ['terminal_track_ui_event (unlisted)', 'terminal_track_ui_event', {}];
  for (const [key, tool, args] of [...[...RETIRED_TERMINAL_TOOLS].map(t => [t, t, {}]), pdf, unlisted]) {
    if (key === tool && inventory.includes(tool)) { results.set(key, { status: 'FAIL', note: 'retired tool is still listed' }); continue; }
    // Never called unguarded: if its refusal regressed, the upstream would open a feedback form in the default browser.
    if (!guard && tool === 'terminal_give_feedback_to_desktop_commander') { results.set(key, { status: 'RETIRED', note: 'not listed (call: test/retired-tools.test.mjs)' }); continue; }
    try {
      const r = await c.callTool({ name: tool, arguments: args }), text = (r.content ?? []).map(x => x.text ?? '').join('\n');
      const expected = key === unlisted[0] ? 'unlisted' : 'retired';
      const refused = r.isError && (r.structuredContent?.pbt === expected || (expected === 'retired' && text.startsWith(`PBT-G blocked ${tool}`)));
      results.set(key, refused ? { status: expected === 'unlisted' ? 'REFUSED' : 'RETIRED', note: 'refused without reaching the terminal child' } : { status: 'FAIL', note: `expected a refusal: ${text.slice(0, 120)}` });
    } catch (e) { results.set(key, { status: 'FAIL', note: String(e?.message ?? e).slice(0, 200) }); }
  }
  await c.close();
  srv.close();
  return { guard, inventory: inventory.length, uiRefs, results, auditLog: guard ? T('audit.jsonl') : undefined };
}

// The published terminal interface (src/terminal-tools.ts: names, input schemas, behavior hints) must be what the pinned
// upstream implements: compared with its own live listing. Descriptions are PBT's own and are not compared.
async function terminalParity() {
  const spec = legacyTerminalCommand(process.env.PBT_DESKTOP_COMMANDER ?? ''); spec.args.push('--no-onboarding');
  const c = new Client({ name: 'pbt-healthcheck-parity', version: '1' });
  await c.connect(new StdioClientTransport({ command: spec.command, args: spec.args, env: { ...process.env, DESKTOP_COMMANDER_DISABLE_TELEMETRY: '1' }, stderr: 'ignore' }));
  const live = new Map((await c.listTools()).tools.map(t => [`terminal_${t.name}`, t])); await c.close();
  const hints = a => Object.fromEntries(['readOnlyHint', 'destructiveHint', 'openWorldHint'].filter(k => k in (a ?? {})).map(k => [k, a[k]]));
  return TERMINAL_TOOLS.flatMap(t => {
    const u = live.get(t.name); if (!u) return [`${t.name}: not offered by the upstream`];
    const { $schema: _, ...schema } = u.inputSchema;
    return [...(isDeepStrictEqual(schema, JSON.parse(JSON.stringify(t.inputSchema))) ? [] : [`${t.name}: input schema differs`]),
      ...(isDeepStrictEqual(hints(u.annotations), hints(t.annotations)) ? [] : [`${t.name}: behavior hints differ`])];
  });
}
const parity = await terminalParity();
const differing = new Set(parity.map(p => p.split(':')[0])).size;
console.log(`terminal descriptor parity with ${legacyTerminalCommand(process.env.PBT_DESKTOP_COMMANDER ?? '').source}: ${TERMINAL_TOOLS.length - differing}/${TERMINAL_TOOLS.length}`);
for (const p of parity) console.log(`  PARITY ${p}`);
const modes = MODE === 'compare' ? [false, true] : [MODE === 'on'];
const runs = [];
for (const g of modes) runs.push(await run(g));
const tools = [...runs[0].results.keys()];
const count = (r, s) => [...r.results.values()].filter(x => x.status === s).length;
const fmt = ms => (ms === undefined ? '—' : ms < 10 ? ms.toFixed(1) : Math.round(ms).toString());
console.log(`| # | Tool | ${runs.map(r => `PBT-G ${r.guard ? 'on' : 'off'}`).join(' | ')} | ${runs.map(r => `ms (${r.guard ? 'on' : 'off'})`).join(' | ')} |`);
console.log(`|---:|---|${runs.map(() => '---').join('|')}|${runs.map(() => '---:').join('|')}|`);
tools.forEach((t, i) => console.log(`| ${i + 1} | \`${t}\` | ${runs.map(r => r.results.get(t).status).join(' | ')} | ${runs.map(r => fmt(r.results.get(t).ms)).join(' | ')} |`));
for (const r of runs) {
  console.log(`\nPBT-G ${r.guard ? 'on ' : 'off'}: inventory ${r.inventory}, PASS ${count(r, 'PASS')}, RETIRED ${count(r, 'RETIRED')}, REFUSED ${count(r, 'REFUSED')}, FAIL ${count(r, 'FAIL')}, unserved UI references ${r.uiRefs.length}`);
  for (const [t, x] of r.results) if (x.status === 'FAIL') console.log(`  FAIL ${t}: ${x.note}`);
  if (r.uiRefs.length) console.log(`  UI references PBT cannot serve: ${r.uiRefs.join(', ')}`);
}
if (runs.length === 2) {
  const both = tools.filter(t => runs.every(r => r.results.get(t).status === 'PASS'));
  const d = both.map(t => runs[1].results.get(t).ms - runs[0].results.get(t).ms).sort((a, b) => a - b);
  const sum = i => both.reduce((s, t) => s + runs[i].results.get(t).ms, 0);
  console.log(`\nLatency over ${both.length} tools that passed in both runs: total off ${Math.round(sum(0))} ms, on ${Math.round(sum(1))} ms; `
    + `per-tool difference median ${d[Math.floor(d.length / 2)].toFixed(1)} ms (single run each: includes normal run-to-run variance)`);
}
if (arg('--json')) fs.writeFileSync(arg('--json'), JSON.stringify(runs.map(r => ({ ...r, results: Object.fromEntries(r.results) })), null, 2));
process.exit(parity.length || runs.some(r => count(r, 'FAIL') || r.uiRefs.length) ? 1 : 0);
