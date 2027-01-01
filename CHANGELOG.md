# Changelog

## Unreleased

### PBT-G 0.2.2 candidate

- Added the immutable V2 effective-policy summary from the same in-memory Guard instance used for tool execution. The authenticated Core `/status` response exposes only the validated V2 allowlist; the SHA-256 fingerprint covers effective enforcement semantics and runtime/path behavior, while the audit destination remains excluded.
- Attested the V2 semantic inventory and bound the fingerprint to enforcement-model revision `pbt-g-0.2.2-enforcement-model-6`. The summary is fail-closed, read-only, and does not reload policy.
- Unknown tools are classified explicitly as `unknown`; upstream `readOnlyHint` metadata is not trusted. Unknown tools require approval unless an explicit policy override classifies them. Browser tools that persist output artifacts require approval even inside a workspace; file-tool writes inside the workspace retain their documented profile behavior.
- Added same-instance, immutable-summary, host-validation, fingerprint, and live Core integration coverage. This is an internal proprietary Guard candidate; it is not an npm package or a production release.

### Security

- MCP Elicitation is capability-aware: form and URL support are detected independently; Guard action approval uses form mode only and fails closed when it is unavailable, declined, cancelled or errors. URL-mode acceptance is navigation consent only, not permission to execute an operation. terminal_get_config exposes boolean capability metadata, and the shared Core audit records the initialized client capability summary.

- Updated vulnerable transitive production dependencies in the lockfile without changing root dependency pins: body-parser 2.4.0, zod 4.6.7, @hono/node-server 2.1.6, hono 4.13.16, fast-uri 3.1.9, ip-address 10.7.6 and qs 6.17.1. npm audit now reports zero vulnerabilities.

- Review hardening: preserve Windows NoDefaultCurrentDirectoryInExePath, enumerate POSIX locales, support browser XAUTHORITY, and add log parity, browser opt-in, positive legacy-search and startup failure tests. JAVA_HOME, ChocolateyInstall and OneDrive remain excluded by default.

- Each child now gets an allowlisted environment instead of PBT's whole environment minus `PBT_CORE_TOKEN`. The terminal child copies its environment into every shell it starts, so API keys and tokens in the user's environment were one `echo` away from a model. The browser and terminal children now see only the operating system's basics plus their own switches (`PSModulePath` and `TERM` for the terminal); further names can be allowed per child with `PBT_TERMINAL_ENV_ALLOW` / `PBT_BROWSER_ENV_ALLOW`. `PBT_CORE_TOKEN` (now in any case on Windows) and code-loading variables such as `NODE_OPTIONS`, `NODE_PATH`, `LD_PRELOAD` and `DOTNET_STARTUP_HOOKS` are never passed, and naming one there stops startup with `startup_failed:config`. A new `child_env` startup-log event lists each child's variable names (never values) and the allowed ones, flagging secret-looking names.

### Changed

- Windows PBT-G E2E now uses a disposable Desktop Commander home and closes each profile's upstream process before starting the next, preventing shared `config.json` write races with other CI processes. E2E tool failures also include the tool name in the test error.

- Shells started by the terminal child no longer inherit user variables such as `JAVA_HOME` or tool-specific settings; name them in `PBT_TERMINAL_ENV_ALLOW` to keep them.

## 0.3.0-rc.2 — 2026-10-13

Private release candidate: not published to npm, no GitHub Release; the production release is on hold.

### Added

- `browser_drag_at(pageId, fromX, fromY, toX, toY, steps?)`, a third coordinate-input tool next to `browser_click_at` and `browser_pointer`, offered under the same conditions: one left-button drag in a straight line. It moves to the start, presses, makes `steps` evenly spaced moves (1 to 40, 8 when omitted) about 16 ms apart and releases at the end: deterministic, with no randomness or human-like timing, so the PBT-G audit of a call describes exactly what was sent. Both points are checked together (viewport, same frame, out-of-process iframes with frame-local coordinates) and re-checked right before the press; anything ambiguous or changed fails closed with nothing dispatched. If the drag fails or is cancelled after the press (error, timeout, client cancel, session end), the button is still released at the last point reached and the result reports `interrupted`, `released` and `releasedAt`. PBT-G classifies it `browser_act` and marks its output untrusted web content; page ownership is enforced in the shared core like the other coordinate tools. Without its PBT-G classification it would be an unknown tool (approval, denied where asks fall back to deny). It is single-page and mouse-only: it cannot cross tabs or windows or drop a local file into a page. The release gate (`test/coordinate-core.test.mjs`, real Chrome, enforcing PBT-G) drives it on four page shapes, each call audited as `browser_act`: a document-level mouse grid (straight and diagonal paths), a parent-level pointer handler with per-cell hover (also at device scale factor 1.25), pointer capture on press, and HTML5 drag-and-drop between two elements. A press inside an existing text selection starts Chrome's native drag of that selection, and the page then sees no further mouse moves; pages that drag on their own content disable selection.

### Security

- Desktop Commander (`@wonderwhy-er/desktop-commander` 0.2.51) and the root `overrides` it needed (`sharp`, `chokidar` for `md-to-pdf`, `uuid` for `exceljs`) are removed from the package. A fresh consumer install of the packed tarball contains no Desktop Commander code; the release gate fails on any high or critical advisory in that install (none was reported on 2026-10-07) and now also if a Desktop Commander package is installed in it, nested or under an npm alias. No child is ever started through an `npx` default or fallback any more.
- `@modelcontextprotocol/sdk` is pinned to 1.32.1 (from 1.30.1) for GHSA-6qxp-vccf-f47h (high, affected `>=1.12.0 <1.31.0`): the SDK's OAuth client could send credentials to an authorization server chosen by the MCP server. PBT does not use that OAuth flow (its HTTP clients send a static bearer token to the local core); no installed copy of `@modelcontextprotocol/sdk` is in the affected range any more. The SDK's dependency set is unchanged. Its HTTP client transport now follows only same-origin redirects; PBT's local core sends none.
- Content-search entries cut at 100 characters (`terminal_start_search`, `terminal_get_more_search_results`, on the Native Host and the Desktop Commander route, including multi-line Office cells) now end before the whitespace-free run the cut would split, and before a private-key block whose whole end line they do not keep, followed by `...`. A credential that straddled the cut used to reach the client as an unredacted fragment that PBT-G's output redaction could not recognize. An entry whose first 100 characters hold no whitespace now shows only `...`.
- On the opt-in Native Host route, `terminal_read_file` text results and `terminal_read_process_output` are returned as raw text after a status line (`[Reading N lines from start (total: …)]`, `[Native Host process <pid>: <state>, …]`) instead of a single JSON string, whose escaping kept PBT-G's output redaction from matching secrets in file or process content.
- A `terminal_*` call reaches Desktop Commander only for a tool name it listed in its last successful `tools/list` (fetched live when none is known yet); any other name is refused (`structuredContent.pbt: "unlisted"`) without reaching it, with or without PBT-G, after PBT-G decided. Native Host routed tools and the published tool list are unchanged.
- The release check fails when `package.json` declares root `overrides`: a consumer install never applies them, so the package's security must not depend on them.

### Changed

- The legacy terminal provider is bring-your-own and off by default. `PBT_DESKTOP_COMMANDER` opts in to your own install of the pinned package (the absolute path of its package directory, checked by name, exact version `0.2.51` and an entry file inside that directory on first use); `PBT_TERMINAL_COMMAND` still configures any other provider and takes precedence. See "Legacy terminal provider" in the README.
- Without a configured provider the 15 legacy-backed `terminal_*` tools answer with a normal tool result (`isError: true`, `structuredContent.pbt: "provider_unconfigured"`) after PBT-G decided, and nothing is started; this replaces the JSON-RPC error -32603 "No exact pinned dependency is declared …". All 17 terminal tools stay listed with the same names, order, input schemas and annotations; their description label is `[Provider not configured]` (`terminal_list_sessions`: `[PBT Router]`). With a provider configured the labels are unchanged.
- `terminal_get_config`: `providers.legacyTerminal.source` is `explicit`, `pinned-package` or `not-configured` (`declared-package` is gone); without a provider `legacyTerminal.state` and the filesystem, process and search fallbacks report `not-configured` instead of `deferred` / `legacy-deferred`.
- Startup diagnostics: where the terminal's `child_deferred` event said `source: "default provider resolved on activation"` it now says `opted-in pinned package resolved on activation` or, without a provider, `not configured` (`explicit provider resolved on activation` is unchanged), and the stderr banner reads `terminal: not configured` when no provider is configured.
- `PBT_BROWSER_ARGS` / `PBT_TERMINAL_ARGS` without the matching `_COMMAND` no longer run `npx`: the browser stops startup with `startup_failed:config`; the terminal is then not configured (with `PBT_DESKTOP_COMMANDER` set, the first legacy-backed call fails). A missing `chrome-devtools-mcp` install stops startup instead of being run through `npx`.
- Desktop Commander is no longer started only to report that a process or search handle does not exist. Before it was ever started in a PBT runtime it can hold no session, so `terminal_read_process_output`, `terminal_interact_with_process`, `terminal_force_terminate`, `terminal_get_more_search_results` and `terminal_stop_search` with valid arguments get its own unknown-handle result (same text, same error flag), after PBT-G decided. This applies only to the opted-in pinned package (`PBT_DESKTOP_COMMANDER`) started unmodified; explicit providers, other entry arguments, invalid or extra arguments and a missing or mismatched package keep the earlier behaviour. Onboarding and feedback prompts that Desktop Commander can append to its non-error answers are not reproduced.
- With the opt-in native filesystem module, local PNG/JPEG/GIF/WebP reads stay on the Native Host route. `terminal_read_file` returns MCP image content with the exact base64 payload and MIME type (or base64 text plus bounded metadata for `origin='ui'`), and `terminal_read_multiple_files` preserves input order with a text summary followed by mixed text/image content blocks while isolating per-file errors. URL reads and PDF/DOCX/Excel parsing remain outside this native slice.
- Deferred legacy terminal provider resolution is now fail-closed: PBT resolves the legacy provider only when a legacy-backed operation first needs it; if the opted-in package is not exactly the pinned version, PBT refuses that legacy operation locally, and no implicit `npx` command is ever constructed. Explicit `PBT_TERMINAL_COMMAND` compatibility providers remain supported, while startup, `tools/list`, and Native Host-only paths do not resolve the legacy provider.
- Desktop Commander is now started lazily: browser startup and PBT-owned `terminal_*` descriptors remain available without launching the legacy terminal child; the first published terminal tool operation that still requires a legacy-backed capability starts one shared child, obtains its live tool inventory, then applies the existing published+listed forwarding rule. Native Host-only calls, guard-denied calls, and browser resource/prompt protocol operations do not start the legacy child.
- The public `terminal_*` tool descriptors come from PBT's own registry (`src/terminal-tools.ts`): the same names, order, input schemas and behavior hints as before, with PBT-written titles and descriptions. Desktop Commander's live listing now only decides whether a published tool can be forwarded (it must be published and listed); `tools/list` no longer changes or fails with that listing. `npm run healthcheck` checks the registry's interface against the pinned upstream.
- With the opt-in native process module, `terminal_list_sessions` (labelled Native Host) and the shared core's process-limit count use the native process inventory; Desktop Commander's `list_sessions` is consulted only without that module, or if a session owns a non-native process id. Session cleanup and `terminal_kill_process` recognise native handles by their reserved range, so a handle whose process already ended is cleaned up natively (or refused) instead of reaching Desktop Commander. Without the module nothing changes.
- With the opt-in native search module, `terminal_start_search`, `terminal_get_more_search_results` and `terminal_stop_search` are labelled `PBT Router`: normal file/text searches use the first-party Native Host lifecycle; their Office-content variants are retired (see Removed). Native search IDs use the reserved `search_pbtn_*` namespace, remain session-owned in shared-core mode, and are cleaned up natively when their session ends or a start answers after its session ended; reserved IDs never fall through to Desktop Commander. Non-native search IDs and all search behavior without the module retain the explicit legacy path. `terminal_list_searches` remains retired.
- `terminal_get_config` is answered by PBT itself instead of the legacy provider: product and version, the current client, provider states, the security enforcement status, telemetry and bounded system information. Provider usage and onboarding state are not exposed.
- With the opt-in native filesystem and process modules, the file tools, and process starts of a single absolute executable, run on the Native Host route after PBT-G decided; process starts that need a shell or a command line keep the legacy route.
- On the Native Host route a provider failure comes back as a tool result (`isError: true`, `Error: <message>`) instead of an MCP request error.

### Fixed

- Coordinate input (`browser_click_at`, `browser_pointer`, `browser_drag_at`) failed closed on every scrolled page and on every page whose URL has a fragment. Chrome's `DOM.getNodeForLocation` takes document coordinates, so the target check now adds the document's scroll offset to the viewport point (input events stay in viewport coordinates); and the frame tree reports a URL without its fragment, so the check now compares it with the fragment appended. Found in a live trial on lichess and the SortableJS demo; a changed fragment still counts as a changed target.
- POSIX: a child that ignores stdin EOF and SIGTERM could outlive PBT. After a failed `initialize` the MCP SDK starts its own `close()`, which takes the process, so PBT's later `close()` returned at once: a failed startup exited before the SIGKILL, and a client disconnect within about 4 s of a timed-out lazy terminal start left that child running. Every close of a child now waits for that one sequence (stdin EOF, SIGTERM, SIGKILL), and a failed startup also waits, inside the same 5 s bound, for each child's `close`, so its exit record and stderr tail are logged. A timed-out lazy terminal start therefore answers once its child is closed, up to about 4 s later.
- Tests: the shared-core tests removed a core's log directory while its SIGTERM shutdown was still writing to it (ENOTEMPTY on Linux; the later cleanup hooks were then skipped and could leak a core, which is the likely cause of the Node 22 job reaching the CI timeout). The relative-path cases of `PBT_DESKTOP_COMMANDER` assumed the checkout and the temp directory share a drive (Windows runners: `D:` and `C:`).

### Migration

- A checkout that runs `dist/` directly is affected as soon as the update lands, before any rebuild. A PBT process still running from an earlier build keeps its old dependency list and, once `npm ci` removes Desktop Commander from `node_modules`, would run it through `npx` (the old fallback); an earlier `dist/` started after the pull fails every legacy-backed tool (JSON-RPC -32603) and ignores `PBT_DESKTOP_COMMANDER`. Migrate in one step: stop every running PBT process first (`run-core.cmd stop` or `personal-browser-terminal-mcp stop`, and close clients that run it over stdio); install the pinned Desktop Commander outside the package and set `PBT_DESKTOP_COMMANDER` in the client's `env`, or in the environment that starts `run-core.cmd` / `run-chatgpt-tunnel.cmd`; then pull, run `npm ci`, build and restart. An earlier build restarted with `PBT_TERMINAL_COMMAND` / `PBT_TERMINAL_ARGS` pointing at that install keeps working across the update (README, "Legacy terminal provider").

### Removed

- Office and PDF documents through the file and search tools are retired: `terminal_read_file` of a `.pdf`, `.docx` or Excel (`.xlsx`, `.xls`, `.xlsm`) file, `terminal_write_file` and `terminal_edit_block` on a `.docx` or Excel target, and a `terminal_start_search` content search whose root path is such a file or whose `filePattern` names one of those extensions or `.xlsb`. These went through the legacy provider's document parsers, which PBT-G does not inspect, with no recorded use. The call is refused (`structuredContent: { pbt: "retired", tool, target: "pdf" | "office" }`) without reaching the Native Host or the terminal child, with or without PBT-G, after PBT-G decided and audited it; paths are matched as given and resolved (`~/`, absolute, symlinks), like the existing `.pdf` write retirement. Input schemas are unchanged. Not retired yet: `terminal_read_multiple_files` and `terminal_get_file_info` with such paths, which on the legacy route still use those parsers (`get_file_info` for PDF, DOCX and Excel details).
- URL reads through `terminal_read_file` (`isUrl` set to anything other than `false`) are retired: the call is refused (`structuredContent: { pbt: "retired", tool: "terminal_read_file", target: "url" }`) without reaching the Native Host or the terminal child, with or without PBT-G, after PBT-G decided and audited it. Use the browser tools for web pages. The input schema is unchanged; a path that only looks like a URL, without `isUrl`, is still read as a local path.
- Desktop Commander-specific MCP resource/template/prompt contributions are no longer merged into PBT. Browser-provider resources, resource templates and prompts remain available; `pbt://terminal/...` resource reads and `terminal_*` prompt gets now fail closed locally without starting the deferred terminal child.
- Retired Desktop Commander tools: `terminal_get_prompts`, `terminal_get_recent_tool_calls`, `terminal_get_usage_stats`, `terminal_give_feedback_to_desktop_commander`, `terminal_list_searches`, `terminal_list_processes`, `terminal_kill_process`, `terminal_set_config_value`, `terminal_write_pdf`; PDF creation and editing through `terminal_write_file` / `terminal_edit_block` (`.pdf` targets) are retired with them. The tools are no longer listed; a call is refused (`structuredContent.pbt: "retired"`) without reaching Desktop Commander, with or without PBT-G, and PBT-G still decides and audits it first. `terminal_get_recent_tool_calls` is retired because it only exposes the legacy child's local history, not a complete PBT activity/audit view. The default surface is 50 tools (53 with coordinate input, which now includes `browser_drag_at`).

## 0.3.0-rc.1 — 2026-09-29

Release candidate for the shared core. Not published to npm, no GitHub Release. Classic single-client stdio mode is unchanged.

### Added

- Shared core (`personal-browser-terminal-mcp core`, managed with `start | status | stop`, `run-core.cmd` on Windows): one PBT process — one PBT-G, one Chrome DevTools MCP child, one Desktop Commander child — serves many MCP clients over Streamable HTTP on `127.0.0.1:47800/mcp` instead of one full process tree per client. The bound port is the single-instance lock: a second core reports the running one and starts nothing.
- Core access control: bearer token from an owner-only file (`~/.pbt-guard/core-token`, 256-bit, created race-free; an existing file that others can read is refused), requests with any `Origin` header refused (no CORS), `Host` must be the loopback endpoint (DNS rebinding), unknown paths including OAuth discovery answer 404, request bodies capped at 16 MiB, rejected requests logged as `auth_rejected` without header values. The token is removed from the upstream servers' environment.
- Per-client sessions: each MCP connection gets its own server, approvals (elicitation), cancellation and audit identity (`session` in PBT-G audit entries).
- Ownership of shared upstream state, audited against the pinned tool schemas: pages (every page-scoped browser tool takes a required `pageId`), the manual performance trace, processes (`pid` tools) and search sessions (`sessionId` tools) belong to the session that created them; another live session is refused (`PBT session isolation: …`), including a trace start while another session records the one browser trace. Unowned pages and processes (the user's own tabs, processes started outside PBT) keep their previous behaviour.
- Session lifecycle: a session ends on DELETE, after `PBT_SESSION_IDLE_MS` without requests (8 h), by LRU eviction at the session limit (only sessions idle for `PBT_SESSION_EVICT_MS`, 60 s) or at core shutdown. Its running calls are aborted upstream and answered (bounded, 2 s), its manual trace, processes and searches are stopped (logged in `session_cleanup`), its pages stay open. What a call creates after its session ended is stopped instead of being left ownerless (a late trace start: `trace_cleanup`).
- Sessions provide execution and ownership isolation, not confidentiality: global listings (pages, processes, searches, recent tool calls with arguments) remain visible to every session; see SECURITY.md.
- Resource governor: running PBT processes limited per core and per session (defaults from the CPU count: one per 4 logical cores, 2..8), counted from Desktop Commander's running sessions (a reused PID is never mistaken for an owned one) with a reserved slot per start so concurrent starts cannot overshoot; no new process below 512 MB free memory; at most 16 calls in progress per session; at most 32 sessions. Limits answer with a structured `PBT busy` result.
- Coordinate input: `browser_click_at(pageId, x, y)` and `browser_pointer(pageId, x, y, action: move|down|up)` send one trusted mouse event at a CSS-pixel viewport coordinate, routed into out-of-process iframes with frame-local coordinates. Offered only on Node 22 or newer (it uses the global WebSocket; on Node 20 the tools are not listed and the reason is logged as `coordinate_input_unavailable`) and with exactly one loopback `--browser-url` (`PBT_BROWSER_CDP_URL` must match it when set); classified `browser_act`, output marked untrusted, page ownership enforced in the shared core. Pages are resolved from the upstream's structured page list, never from titles; an ambiguous or changed target, a point outside the viewport or frame, zoom or a frame transform fails closed before dispatch. The upstream's structured content is used internally only and removed from browser tool results. `test/coordinate-core.test.mjs` exercises it with real Chrome and two shared-core sessions; `npm run smoke` counts the two tools when they are offered (58 tools, otherwise 56).
- `personal-browser-terminal-mcp bridge`: stdio-to-core forwarder for clients that can only launch stdio servers; no tools or policy of its own, fails closed when no core is running, ends only its own session when its client exits.
- `scripts/core-smoke.mjs` (three simultaneous clients against a disposable core with the real upstream servers) and `bench/core.mjs` (startup, memory, idle CPU, latency of classic stdio vs HTTP vs bridge, router cost).

### Changed

- Core mode forwards a client's cancellation to its own upstream request, except for calls that create owned resources (they run to completion so the router can record or stop the result). Classic stdio mode forwards no cancellation, as before.

### Fixed

- Windows: `whoami` and `icacls` are started from `%SystemRoot%\System32`, so a PATH entry such as Git's `usr/bin` (GNU `whoami`) can no longer break the raw-stderr ACL restriction or the elevation probe.

## 0.2.1-rc.1 — 2026-09-28

Release candidate: signed commit and tag `v0.2.1-rc.1`; no GitHub Release, not published to npm. CI (Ubuntu Node 20/22, Windows Node 22, live 56-tool check + PBT-G end to end) is the qualification; validation of this build in the production ChatGPT runtime is still pending.

### Added

- Startup diagnostics: one JSONL file per server instance with child, phase, duration, exit code and a redacted 2 KiB stderr tail, and a deterministic exit reason (`startup_failed:<child>:<phase>`, `startup_failed:guard`, `startup_failed:config`, `stdin_end`, `stdin_close`, `sigint`, `sigterm`, `uncaught_exception`, `unhandled_rejection`). Hard-capped at 256 KiB per file (UTF-8 bytes, exit record always kept) and 20 finished instances per directory; files owner-only on POSIX, raw files on Windows restricted to the current user, SYSTEM and Administrators (verified, else raw capture is disabled); safe for several concurrent instances. Raw stderr only with `PBT_DIAGNOSTICS_RAW_STDERR=1`.
- `PBT_CHILD_INIT_TIMEOUT_MS` (default 60000, unchanged behaviour); invalid values stop startup.
- Health check gate: fails if any tool descriptor references a UI resource PBT cannot serve (`unserved UI references`).
- Signed releases: commits and tags from this version are signed with the owner's SSH key registered on GitHub; provenance and verification in [`docs/PROVENANCE-0.2.1-rc.1.md`](docs/PROVENANCE-0.2.1-rc.1.md).

### Changed

- `@modelcontextprotocol/sdk` is pinned exactly (1.30.1): the child exit code is read from an internal field, feature-detected and optional.
- Lifecycle: on a startup failure, PBT now closes the children it already started before exiting (bounded to 5 s) instead of exiting at once, and logs the other child as aborted rather than failed. Fail-closed semantics (exit code 1, no partial server) and tool semantics are the same; a child that ignores stdin EOF can no longer be left running. The children's last records are written before the `exit` record; if cleanup does not finish in 5 s, a `cleanup_timeout` record is written and PBT still exits with code 1.

### Fixed

- Broken app cards in ChatGPT ("this app could not be opened"): Desktop Commander advertises its own UI widgets (`ui://desktop-commander/…`) on `get_config`, `read_file`, `write_file`, `list_directory` and `edit_block`, and PBT forwarded those references although it does not serve those URIs. PBT now removes UI resource references it cannot serve (`ui/resourceUri`, `openai/outputTemplate`, `_meta.ui.resourceUri`, and `openai/widgetAccessible` with them) from forwarded tool descriptors, so ChatGPT no longer requests a widget that does not exist (HTTP 404 "HTML asset not found"). Tool execution, the 56-tool surface, names, schemas, annotations, other metadata, resources and prompts are unchanged. Serving upstream UI widgets through PBT (native or proxied UI resources) is future work.
- Startup cleanup on POSIX: the MCP SDK's `close()` returns right after SIGKILL, before the child's `close` event, so a failed start could exit before the sibling's last records; cleanup now also waits for the in-flight child starts (same 5 s bound).
- Windows raw-stderr ACL check works on canonical SIDs (`S-1-…`), so SDDL aliases such as `LA` (the built-in Administrator used by CI runners) and localized account names cannot cause false results.
- Windows PowerShell 5.1 is started without an inherited PowerShell 7 `PSModulePath`, which otherwise stops it from loading its own modules.
- Test stability: the cleanup-race test uses lightweight stand-in processes instead of three full servers; the SDK error code (timing-dependent) is no longer part of a test contract; test instances use a 15 s initialize timeout.

## 0.2.0 — 2026-09-27

### Added

- PBT-G (`guard/`, proprietary): policy engine with `standard` (default, non-breaking) and `strict` profiles; destructive, persistence, self-tampering and secret-exfiltration protection; MCP elicitation approvals with fail-closed fallback; secret redaction; untrusted-web marking and prompt-injection flagging; hash-chained audit log shared safely by concurrent clients, stamped with product version and client name; `pbt-guard status|verify|policy` CLI.
- Core loads the bundled guard automatically (`PBT_GUARD_MODULE=none` disables it; a guard that fails to load aborts startup).
- One workspace for both layers: PBT-G `workspaceRoots` are passed to Chrome DevTools MCP as `--workspace`, so browser file tools work in the user's workspace, not only in the temp directory.
- MCP `initialize` instructions identify PBT-G and tell the model not to work around policy blocks.
- `npm run healthcheck`: automated 56-tool live check with PBT-G off/on and per-tool latency; `bench/overhead.mjs`: guard cost on real outputs.
- License preamble with the `guard/` exception, full Apache-2.0 text, `docs/OWNERSHIP.md`, SPDX/copyright headers.
- Upstream servers are pinned npm dependencies started directly with Node: startup to the first tool list 1.2 s (npx: 2.1 s warm, up to 55 s cold), no network needed at startup, and `npm audit` now covers them. `npx` remains the fallback.
- Security overrides for the upstream tree: `sharp` 0.35.5 (libvips/libheif CVEs in 0.34.x) and `uuid` 11.1.1 for `exceljs`; `npm audit` reports 0 vulnerabilities including the upstream servers.
- Upstream usage telemetry is off by default (`PBT_UPSTREAM_TELEMETRY=1` re-enables it).
- `pbt-guard report [hours]`: decisions per outcome, client and tool, with the last blocks.
- CI: release gate on Ubuntu (Node 20/22) and Windows (Node 22), live 56-tool check + PBT-G end to end on Windows, macOS on demand, cancelled superseded runs, least-privilege token; Dependabot for npm and GitHub Actions. The release check fails if the npm package would contain `guard/`.
- `npm run smoke` (connector launcher and each upstream server), `npm run guard`, `npm run bench`.

### Security hardening (release review)

- Paths are judged by their real targets: symlinks, junctions, reparse points, 8.3 short names and dangling links are resolved; paths with `..` are also walked segment by segment; workspace roots are canonical.
- A configured PBT-G (policy file present) with a missing `guard/` refuses to start instead of running unguarded.
- `browser_evaluate_script` and `navigate_page` with `initScript` form a `script` risk: allowed in `standard`, approval in `strict`.
- Redaction covers HTTP auth headers, cookies, URL passwords, environment listings, Stripe/Hugging Face/Google OAuth tokens and wider KEY/TOKEN assignments; injection detection ignores zero-width characters.
- Chrome DevTools MCP performance tools do not send page URLs to CrUX unless `PBT_UPSTREAM_TELEMETRY=1`.
- Dependabot ignores `typescript` and `@types/node` major updates; GitHub Actions updates are grouped. Actions updated to checkout/setup-node/upload-artifact v7 (Node 24 runtime).

### Fixed

- Audit log on Windows: lock errors `EPERM`/`EACCES`/`EBUSY` (lock directory being deleted or held by antivirus/indexer) are retried with bounded backoff and jitter; lock release never throws; failed batches stay queued instead of being dropped; the chain head only moves after a successful write.
- Lifecycle test parsed PIDs from arbitrary stderr chunks and leaked the server on failure (could hang `npm test`).
- The server now exits and stops both children when its client disconnects; before, a closed connection left the server and its upstream processes running (lifecycle tests cover disconnect and hard kill).

- `resources/list`, `prompts/list` and `resources/templates/list` failed completely when one child does not implement them; they now merge the children that answer.
- Child connections no longer advertise the MCP `roots` capability, which made chrome-devtools-mcp wait on an unanswered `roots/list`.

### Verification

- Core protocol tests 4/4, lifecycle tests 2/2, PBT-G unit tests 16/16, PBT-G end-to-end 1/1 (real upstream servers). Evidence: `docs/RELEASE-0.2.0.md`.
- Automated health check: PBT-G off 55 PASS + 1 SKIP; PBT-G on 54 PASS + 2 documented policy blocks; 0 FAIL.
- Final main CI passed on `f5cc751`, including Windows real-Chrome live 56-tool + PBT-G. Fresh ChatGPT Secure MCP Tunnel verification also passed: runtime `0.2.0`, `terminal_get_config` allowed, and `terminal_set_config_value` denied by PBT-G.

## 0.1.0 — 2026-09-27

### Added

- Unified MCP server for Chrome DevTools MCP and Desktop Commander MCP.
- Stable `browser_*` and `terminal_*` tool namespaces.
- Forwarding for tools, resources, resource templates, and prompts.
- User Chrome profile connection through `PBT_CHROME_ARGS`.
- Preserved Apache-2.0 and MIT notices.
- Integration tests, release checks, security policy, and distribution documentation.

### Verification

- Product build: PASS.
- MCP protocol integration test: PASS.
- Dependency audit: 0 vulnerabilities reported by npm audit at release-candidate verification time.
- Full-category inventory: 84 tools in the local verification environment.

### Release notes

This release is an orchestration layer. It does not relicense or claim ownership of upstream Chrome DevTools MCP or Desktop Commander source code.
