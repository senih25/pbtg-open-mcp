# Live connector health check — 2026-09-27

This report records an end-to-end health check of the default **Personal Browser & Terminal MCP** tool surface through a live ChatGPT connector session on Windows.

## Qualification summary

| Item | Result |
|---|---|
| Connector tool inventory | PASS — 56 tools discovered |
| Browser namespace | PASS — 30/30 tools exercised |
| Terminal namespace | PASS — 26/26 tools exercised |
| Functional failures | 0 |
| Paid operations | 0 |
| Production credentials used | 0 |
| User data modified for testing | 0 |

**Final gate: `HEALTHCHECK_RESULT=PASS`**

## Environment

- Product: `personal-browser-terminal-mcp` `0.1.0`
- Desktop Commander child: `0.2.51`
- Host: Windows x64
- Browser: Chrome 153 class runtime
- Terminal shell: PowerShell
- Fixture: isolated local HTML/files/processes created only for this run
- Browser test origin: loopback HTTP server
- Repository state was not used as a destructive test target

## Test method

Each exported tool was invoked with a minimal operation that produced observable evidence. Browser interaction tests used a dedicated local fixture containing inputs, buttons, drag/drop targets, a file input, a dialog trigger, console logging, and predictable DOM state. Terminal tests used disposable files, search sessions, Python test processes, and a one-page PDF fixture.

File- and process-mutating tools were restricted to disposable test artifacts. Process termination tools were used only against processes started by the health check itself.

## Browser tool evidence

| # | Tool | Result | Evidence operation |
|---:|---|---|---|
| 1 | `browser_click` | PASS | Clicked fixture button; DOM state and console marker changed. |
| 2 | `browser_close_page` | PASS | Opened and closed a disposable `about:blank` tab. |
| 3 | `browser_drag` | PASS | Dragged fixture source to drop target; `DROP_PASS` observed. |
| 4 | `browser_emulate` | PASS | Applied dark color scheme and reset to auto. |
| 5 | `browser_evaluate_script` | PASS | Returned fixture title, status, input values, and drop state as JSON. |
| 6 | `browser_fill` | PASS | Filled a single input with a known marker. |
| 7 | `browser_fill_form` | PASS | Filled two inputs in one call. |
| 8 | `browser_get_console_message` | PASS | Retrieved the fixture console marker by message ID. |
| 9 | `browser_get_css_styles` | PASS | Retrieved matched hover CSS rule. |
| 10 | `browser_get_network_request` | PASS | Inspected the loopback document request; HTTP 200. |
| 11 | `browser_handle_dialog` | PASS | Accepted fixture alert dialog. |
| 12 | `browser_hover` | PASS | Hovered the dedicated target element. |
| 13 | `browser_lighthouse_audit` | PASS | Snapshot audit returned Accessibility 91, Best Practices 100, SEO 75, Agentic Browsing 100. |
| 14 | `browser_list_console_messages` | PASS | Listed fixture page load and click console markers. |
| 15 | `browser_list_network_requests` | PASS | Listed document and supporting requests. |
| 16 | `browser_list_pages` | PASS | Enumerated active browser pages. |
| 17 | `browser_navigate_page` | PASS | Navigated to the loopback fixture. |
| 18 | `browser_new_page` | PASS | Opened dedicated health-check and disposable tabs. |
| 19 | `browser_performance_analyze_insight` | PASS | Analyzed `LCPBreakdown`; LCP 62 ms, TTFB 8 ms, render delay 54 ms. |
| 20 | `browser_performance_start_trace` | PASS | Started a reload-based performance trace. |
| 21 | `browser_performance_stop_trace` | PASS | Stopped trace; LCP 62 ms and CLS 0.00 reported. |
| 22 | `browser_press_key` | PASS | Sent `Control+A` to the focused fixture input. |
| 23 | `browser_resize_page` | PASS | Resized browser viewport to 900x700. |
| 24 | `browser_select_page` | PASS | Selected the fixture page explicitly. |
| 25 | `browser_take_heapsnapshot` | PASS* | Saved a heap snapshot inside the Chrome MCP temporary workspace. |
| 26 | `browser_take_screenshot` | PASS* | Captured a screenshot in return-value mode. |
| 27 | `browser_take_snapshot` | PASS | Produced accessibility-tree UIDs for all fixture controls. |
| 28 | `browser_type_text` | PASS | Typed `TYPE_PASS`; DOM value verified. |
| 29 | `browser_upload_file` | PASS* | Uploaded a fixture from the Chrome MCP temporary workspace; file count became 1. |
| 30 | `browser_wait_for` | PASS | Waited for and found the fixture-ready marker. |

### Browser path-scope note

`PASS*` indicates a functional tool with an enforced Chrome DevTools workspace-root boundary. Direct file paths under the project directory were rejected for upload/file-output use, while the same operations succeeded within the Chrome MCP-managed temporary workspace. This is treated as an expected security scope, not a functional failure.

## Terminal tool evidence

| # | Tool | Result | Evidence operation |
|---:|---|---|---|
| 31 | `terminal_get_config` | PASS | Read server configuration and runtime metadata. |
| 32 | `terminal_set_config_value` | PASS | Performed a no-op `fileReadLineLimit: 1000 -> 1000` write. |
| 33 | `terminal_read_file` | PASS | Read edited fixture content. |
| 34 | `terminal_read_multiple_files` | PASS | Read two fixture files in one call. |
| 35 | `terminal_write_file` | PASS | Created HTML, upload, edit, and move fixtures. |
| 36 | `terminal_write_pdf` | PASS | Created a one-page PDF and read back its marker. |
| 37 | `terminal_create_directory` | PASS | Created an isolated health-check fixture directory. |
| 38 | `terminal_list_directory` | PASS | Enumerated fixture files. |
| 39 | `terminal_move_file` | PASS | Renamed/moved a disposable fixture file. |
| 40 | `terminal_start_search` | PASS | Started a literal content search for `PASS`. |
| 41 | `terminal_get_more_search_results` | PASS | Retrieved paginated search results. |
| 42 | `terminal_stop_search` | PASS | Stopped the completed search session cleanly. |
| 43 | `terminal_list_searches` | PASS | Listed the search session and completion state. |
| 44 | `terminal_get_file_info` | PASS | Read fixture metadata and line count. |
| 45 | `terminal_edit_block` | PASS | Replaced `EDIT_BEFORE` with `EDIT_AFTER`. |
| 46 | `terminal_start_process` | PASS | Started Python REPL and disposable sleep processes. |
| 47 | `terminal_read_process_output` | PASS | Read `INTERACT_PASS` from the test REPL. |
| 48 | `terminal_interact_with_process` | PASS | Executed a print command inside the REPL. |
| 49 | `terminal_force_terminate` | PASS | Terminated the health-check REPL session. |
| 50 | `terminal_list_sessions` | PASS | Listed the active test REPL session. |
| 51 | `terminal_list_processes` | PASS | Returned the Windows process inventory. |
| 52 | `terminal_kill_process` | PASS | Killed only the disposable test sleep process. |
| 53 | `terminal_get_usage_stats` | PASS | Returned connector usage and success statistics. |
| 54 | `terminal_get_recent_tool_calls` | PASS | Returned chronological local tool-call evidence. |
| 55 | `terminal_give_feedback_to_desktop_commander` | PASS | Opened the feedback form; no form was submitted. |
| 56 | `terminal_get_prompts` | PASS | Retrieved the system-health onboarding prompt. |

## Cleanup and safety verification

- Test HTTP servers were terminated after the run.
- Disposable process fixtures were terminated.
- No feedback form was submitted.
- No paid operation was performed.
- No production account credential was written into evidence.
- The path-scope tests intentionally validated that browser file operations respect the Chrome MCP workspace boundary.

## Interpretation

This run validates live tool routing and basic execution across the complete default 56-tool connector surface in one Windows environment. It complements, rather than replaces, the repository's protocol, packaging, license, audit, and cross-platform CI gates documented in [`TEST-EVIDENCE.md`](TEST-EVIDENCE.md).

For repeatable scenario definitions, safety constraints, and troubleshooting guidance, see [`E2E-TEST-SCENARIOS.md`](E2E-TEST-SCENARIOS.md).
