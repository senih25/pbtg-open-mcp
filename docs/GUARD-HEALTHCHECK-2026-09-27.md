# PBT-G health check and overhead — 2026-09-27

Product `personal-browser-terminal-mcp` 0.2.0 with PBT-G 0.2.0 (`standard` profile, release-hardened); upstream servers from the pinned local dependencies `chrome-devtools-mcp@1.10.1` and `@wonderwhy-er/desktop-commander@0.2.51` (`sharp` 0.35.5 override, CrUX off); Windows 11 Pro 10.0.26200, Node 24.14.0. Machine-readable result: [`evidence/healthcheck-2026-09-27.json`](evidence/healthcheck-2026-09-27.json).

## Result

| Item | PBT-G off | PBT-G on |
|---|---|---|
| Tool inventory | 56 | 56 |
| PASS | 55 | 54 |
| Documented policy block | — | 2 (`terminal_set_config_value`, `terminal_give_feedback_to_desktop_commander`), each verified to start with `PBT-G blocked <tool>` |
| SKIP | 1 (feedback form would open in the user's default browser) | 0 |
| FAIL | **0** | **0** |
| Total time, 54 tools passing in both runs | 8211 ms | 8276 ms |
| Median per-tool difference | | 0.8 ms (includes run-to-run variance; PBT-G's own cost is below) |

Method: `npm run healthcheck` (`scripts/healthcheck.mjs --mode compare --json`). Every tool is called with a minimal operation against disposable fixtures only — a loopback test page in an isolated headless Chrome, files in a temp workspace, processes the check starts itself; `terminal_read_file` is also called on the screenshot to exercise Desktop Commander's image path (`sharp`). The Desktop Commander config write is a no-op of the current value. Browser file outputs use the PBT-G workspace, which PBT-G also hands to Chrome DevTools MCP as `--workspace` (canonical path). CI runs the PBT-G-on variant on Windows for every push to `main` and every pull request.

## PBT-G's own cost

Real outputs captured once, then replayed through `guard.call()` 300 times (`node bench/overhead.mjs 300`). Budgets are regression thresholds, not hardware-independent release blockers: outputs < 16 KB p50 < 250 µs; larger outputs p95 < 1.5 ms; path decisions p50 < 500 µs.

| Tool output | Size | p50 | p95 | Budget |
|---|---:|---:|---:|---|
| `browser_list_pages` | 46.9 KB | 161 µs | 179 µs | within |
| `terminal_list_directory` | 4.6 KB | 34 µs | 54 µs | within |
| `terminal_list_processes` | 37.2 KB | 280 µs | 343 µs | within |
| `browser_take_snapshot` (password field + injection text: full secret and injection scan) | 121.9 KB | 734 µs | 857 µs | within |
| `browser_evaluate_script` | 18.8 KB | 116 µs | 144 µs | within |
| `browser_lighthouse_audit` | 47.3 KB | 159 µs | 214 µs | within |
| `terminal_write_file` (path decision, 3 missing levels resolved on disk) | — | 307 µs | 468 µs | within |
| `terminal_read_file` (path decision) | — | 71 µs | 99 µs | within |

Before the release hardening (commit `c40c0cf`) the same outputs cost 8–225 µs and 0.77 ms for the snapshot; path decisions were lexical and free. The difference is the wider secret redaction and the on-disk link resolution; the snapshot and list outputs got faster through per-pattern gates. Tool calls themselves take 2–1800 ms.

## Startup

`node bench/startup.mjs 5`: process start to the first `tools/list` with PBT-G on — **1.19 s** median from the local pinned dependencies (budget ≤ 1.5 s), 2.08 s through `npx` with a warm cache (a cold `npx` start of Desktop Commander took 55 s).

## Per-tool results

| # | Tool | PBT-G off | PBT-G on | ms (off) | ms (on) |
|---:|---|---|---|---:|---:|
| 1 | `browser_list_pages` | PASS | PASS | 295 | 371 |
| 2 | `browser_new_page` | PASS | PASS | 165 | 165 |
| 3 | `browser_navigate_page` | PASS | PASS | 123 | 131 |
| 4 | `browser_select_page` | PASS | PASS | 7.5 | 4.8 |
| 5 | `browser_wait_for` | PASS | PASS | 19 | 19 |
| 6 | `browser_take_snapshot` | PASS | PASS | 3.3 | 3.9 |
| 7 | `browser_click` | PASS | PASS | 233 | 232 |
| 8 | `browser_hover` | PASS | PASS | 235 | 243 |
| 9 | `browser_fill` | PASS | PASS | 229 | 240 |
| 10 | `browser_fill_form` | PASS | PASS | 244 | 239 |
| 11 | `browser_type_text` | PASS | PASS | 217 | 222 |
| 12 | `browser_press_key` | PASS | PASS | 220 | 216 |
| 13 | `browser_drag` | PASS | PASS | 307 | 312 |
| 14 | `browser_evaluate_script` | PASS | PASS | 227 | 215 |
| 15 | `browser_get_css_styles` | PASS | PASS | 10 | 72 |
| 16 | `browser_list_console_messages` | PASS | PASS | 1.8 | 2.9 |
| 17 | `browser_get_console_message` | PASS | PASS | 2.7 | 3.9 |
| 18 | `browser_list_network_requests` | PASS | PASS | 1.6 | 2.9 |
| 19 | `browser_get_network_request` | PASS | PASS | 1.9 | 3.2 |
| 20 | `browser_emulate` | PASS | PASS | 3.8 | 4.6 |
| 21 | `browser_resize_page` | PASS | PASS | 8.5 | 8.9 |
| 22 | `browser_upload_file` | PASS | PASS | 12 | 8.7 |
| 23 | `browser_take_screenshot` | PASS | PASS | 31 | 39 |
| 24 | `browser_handle_dialog` | PASS | PASS | 4.3 | 6.0 |
| 25 | `browser_performance_start_trace` | PASS | PASS | 102 | 97 |
| 26 | `browser_performance_stop_trace` | PASS | PASS | 261 | 211 |
| 27 | `browser_performance_analyze_insight` | PASS | PASS | 2.1 | 3.2 |
| 28 | `browser_take_heapsnapshot` | PASS | PASS | 76 | 85 |
| 29 | `browser_lighthouse_audit` | PASS | PASS | 1426 | 1415 |
| 30 | `browser_close_page` | PASS | PASS | 9.8 | 10 |
| 31 | `terminal_get_config` | PASS | PASS | 37 | 34 |
| 32 | `terminal_set_config_value` | PASS | POLICY | 50 | 3.1 |
| 33 | `terminal_create_directory` | PASS | PASS | 40 | 37 |
| 34 | `terminal_write_file` | PASS | PASS | 73 | 63 |
| 35 | `terminal_read_file` | PASS | PASS | 78 | 79 |
| 36 | `terminal_read_multiple_files` | PASS | PASS | 100 | 113 |
| 37 | `terminal_edit_block` | PASS | PASS | 134 | 133 |
| 38 | `terminal_get_file_info` | PASS | PASS | 36 | 40 |
| 39 | `terminal_list_directory` | PASS | PASS | 28 | 31 |
| 40 | `terminal_move_file` | PASS | PASS | 31 | 33 |
| 41 | `terminal_write_pdf` | PASS | PASS | 1564 | 1588 |
| 42 | `terminal_start_search` | PASS | PASS | 166 | 74 |
| 43 | `terminal_get_more_search_results` | PASS | PASS | 25 | 30 |
| 44 | `terminal_list_searches` | PASS | PASS | 63 | 55 |
| 45 | `terminal_stop_search` | PASS | PASS | 26 | 33 |
| 46 | `terminal_start_process` | PASS | PASS | 259 | 234 |
| 47 | `terminal_interact_with_process` | PASS | PASS | 81 | 92 |
| 48 | `terminal_read_process_output` | PASS | PASS | 32 | 26 |
| 49 | `terminal_list_sessions` | PASS | PASS | 26 | 29 |
| 50 | `terminal_force_terminate` | PASS | PASS | 29 | 24 |
| 51 | `terminal_list_processes` | PASS | PASS | 727 | 788 |
| 52 | `terminal_kill_process` | PASS | PASS | 30 | 24 |
| 53 | `terminal_get_usage_stats` | PASS | PASS | 29 | 24 |
| 54 | `terminal_get_recent_tool_calls` | PASS | PASS | 40 | 39 |
| 55 | `terminal_get_prompts` | PASS | PASS | 76 | 66 |
| 56 | `terminal_give_feedback_to_desktop_commander` | SKIP | POLICY | — | 1.2 |

Single run per mode; differences of a few ms to a few hundred ms on slow tools (PDF, process list, trace) are the tools' own variance, as the replay measurement above shows.