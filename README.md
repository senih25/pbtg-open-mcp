# Personal Browser & Terminal MCP

A single MCP endpoint combining Chrome DevTools MCP and, as an optional provider you install yourself, Desktop Commander MCP, without copying or relicensing upstream code.

## Capabilities

- All Chrome DevTools MCP tools under `browser_*` (input, navigation, emulation, performance, network, debugging, memory, extensions, WebMCP, PWA and third-party tools when enabled).
- Desktop Commander tools under `terminal_*` (PBT-started process sessions, text and image files, search, editing, configuration view) once you opt in to that provider: this package does not install it, see [Legacy terminal provider](#legacy-terminal-provider-bring-your-own-off-by-default). Retired and refused without reaching Desktop Commander: `terminal_get_prompts`, `terminal_get_recent_tool_calls`, `terminal_get_usage_stats`, `terminal_give_feedback_to_desktop_commander`, `terminal_list_searches`, `terminal_list_processes`, `terminal_kill_process`, `terminal_set_config_value`, `terminal_write_pdf`, PDF creation or editing through `terminal_write_file` / `terminal_edit_block` (`.pdf` targets), URL reads through `terminal_read_file`, and Office/PDF documents: `terminal_read_file` of `.pdf`, `.docx` or Excel files, `terminal_write_file` / `terminal_edit_block` on `.docx` or Excel targets, and `terminal_start_search` content searches over `.docx` or Excel files.
- Upstream resources, resource templates, and prompts are forwarded with stable namespaces.
- Upstream UI widgets (MCP Apps / Apps SDK templates) are not served yet: tool descriptors do not reference them, so clients show plain tool results instead of a widget.
- In shared Core mode, set `PBT_BROWSER_MODE=normal-profile-extension` to route `browser_*` tools (except hardened coordinate input) through the connected PBT-G Local Control extension bridge (`/browser` on loopback); see [normal-profile browser routing](docs/NORMAL-PROFILE-BROWSER-ROUTING.md). The default `cdp` mode and classic mode retain the separate browser child.
- Coordinate input (Node 22 or newer) when Chrome is attached with one loopback `--browser-url`: `browser_click_at(pageId, x, y)` and `browser_pointer(pageId, x, y, action: move|down|up)` send one trusted mouse event at a CSS-pixel viewport coordinate, into out-of-process iframes too; `browser_drag_at(pageId, fromX, fromY, toX, toY, steps?)` drags with the left button in a straight line (press, `steps` evenly spaced moves at a fixed pace, 8 by default and at most 40, release), deterministic and without randomness, both points in the same frame. It is a mouse drag inside one page: it cannot cross tabs or windows and does not start an operating-system file drag, so it cannot drop a local file into a page (HTML5 drag-and-drop between elements of the same page and frame works). An ambiguous or changed target, a point outside the viewport or frame, zoom or a frame transform fails closed, and nothing is dispatched; a drag interrupted after its press still releases the button at the last point reached.
- **PBT-G security layer** (`guard/`, loaded automatically when present): one policy, one approval flow and one tamper-evident audit trail for every AI client, in front of every tool (50 by default, 53 with coordinate input, 55 with the five extension tab tools, 58 with both).

## PBT-G — security and control layer

Every tool call passes through PBT-G before it reaches the browser or the machine. The default `standard` profile keeps the full tool surface working and stops destructive commands, persistence, tampering with the guard or the AI client configs, and secret exfiltration; `strict` adds user approval for shell commands, uploads, URL fetches and writes outside the workspace. Secrets are redacted from tool output, web content is marked untrusted, prompt-injection text is flagged, and every decision is written to a hash-chained audit log with the client's name. The workspace is shared with Chrome DevTools MCP (`--workspace`), so browser and terminal file access follow one boundary.

Measured cost: 3–80 µs per call typical, under 1 ms for a 122 KB page snapshot ([`docs/GUARD-HEALTHCHECK-2026-09-27.md`](docs/GUARD-HEALTHCHECK-2026-09-27.md)). Details, policy file and limits: [`guard/README.md`](guard/README.md). PBT-G is proprietary; see Licensing.

## Quick start

### One-line installer (recommended)

Windows PowerShell:

```powershell
irm https://pbtguard.tech/install.ps1 | iex
```

macOS / Linux:

```sh
curl -fsSL https://pbtguard.tech/install.sh | sh
```

The installer downloads the pinned release bundle over HTTPS, verifies its SHA-256, installs dependencies with `npm ci --omit=dev --ignore-scripts`, and creates the `pbt-g-mcp` launcher (Windows: `%LOCALAPPDATA%\PBT-G`, Unix: `~/.local/share/pbt-g` with a launcher in `~/.local/bin`). Restart your AI client after installation so it picks up the updated command path.

Then point your MCP client at `pbt-g-mcp`:

```json
{
  "mcpServers": {
    "personal-browser-terminal": {
      "command": "cmd",
      "args": ["/c", "pbt-g-mcp"],
      "env": {
        "PBT_POLAR_ORG_ID": "02c168cb-4d07-42d6-9da1-72162c6c8e29"
      }
    }
  }
}
```

On macOS / Linux use `"command": "pbt-g-mcp"` with an empty `args` array. A ready-to-download configuration for Claude Desktop, Cursor, JetBrains, OpenBot and VS Code is available at <https://pbtguard.tech/#install>.

### From source

See [Local build](#local-build), then point your client at the absolute path of `dist/index.js`:

```json
{
  "mcpServers": {
    "personal-browser-terminal": {
      "command": "node",
      "args": ["<absolute-path-to-repo>/dist/index.js"]
    }
  }
}
```

## Modes

| Mode | Start | What runs |
|---|---|---|
| Classic (default) | the MCP client launches `personal-browser-terminal-mcp` (stdio) | one PBT with its own browser and terminal children, per client; ends with its client |
| Shared core | `personal-browser-terminal-mcp start` once | one PBT, one browser child, one terminal child for every client, on `http://127.0.0.1:47800/mcp` |
| Bridge | the MCP client launches `personal-browser-terminal-mcp bridge` (stdio) | a small forwarder into the running core; no children, no policy of its own |

Classic mode is unchanged. Choose the shared core when several AI clients run on the same machine: each extra client then costs one MCP session (about 0.2 MB in the core) or one bridge process (about 60 MB), not another process tree (about 270–400 MB).

### Shared core

| Command | Purpose |
|---|---|
| `personal-browser-terminal-mcp start` | start the core in the background (reports an already running one instead of starting a second) |
| `personal-browser-terminal-mcp status` | pid, readiness, limits, open sessions with their client, idle time, pages, processes and searches (exit 3: not running) |
| `personal-browser-terminal-mcp stop` | end every session (running calls are answered, their processes stopped), stop the children, exit |
| `personal-browser-terminal-mcp core` | run the core in the foreground (what `start` launches) |
| `personal-browser-terminal-mcp bridge` | stdio-to-core forwarder for stdio-only clients; exits with an error when no core is running |

On Windows, `run-core.cmd [start|status|stop]` does the same with the dedicated Chrome on `127.0.0.1:9222`. The core takes the same `PBT_*` settings as classic mode from the environment of `start`. It does not start at login.

Every request needs `Authorization: Bearer <token>`. The token is created on the first start in `~/.pbt-guard/core-token` (owner-only). Never write it into a client configuration: set it once as a user environment variable (`PBT_CORE_TOKEN`, value = the file's content) and reference it, or use the bridge, which reads the file itself. To rotate it: `stop`, delete the file, `start`, update `PBT_CORE_TOKEN`, restart the clients.

| Client | Registration (user scope) |
|---|---|
| Claude Code | `claude mcp add --transport http --scope user pbt-g http://127.0.0.1:47800/mcp --header 'Authorization: Bearer ${PBT_CORE_TOKEN}'` |
| Codex CLI | `codex mcp add pbt-g --url http://127.0.0.1:47800/mcp --bearer-token-env-var PBT_CORE_TOKEN` |
| Copilot CLI | `copilot mcp add --transport http pbt-g http://127.0.0.1:47800/mcp --header 'Authorization: Bearer ${PBT_CORE_TOKEN}'` |
| Gemini CLI | `gemini mcp add -s user -t http pbt-g http://127.0.0.1:47800/mcp -H 'Authorization: Bearer ${PBT_CORE_TOKEN}'` |
| opencode | `opencode mcp add pbt-g --url http://127.0.0.1:47800/mcp --header 'Authorization=Bearer {env:PBT_CORE_TOKEN}'` |
| stdio-only clients, or clients whose header variable expansion is unverified | command `node <path>/dist/index.js bridge` |

Single quotes keep `${PBT_CORE_TOKEN}` literal in the shell; the client expands it when it connects. A client started before `PBT_CORE_TOKEN` was set sends an empty token and is refused (401) until restarted.

Each client connection is its own MCP session: its own approvals, cancellation and audit identity. Pages it opens, its manual performance trace, processes it starts and searches it runs belong to it; another session cannot use or stop them, and they are stopped when the session ends (pages stay open). PBT-G is one instance above all sessions, so a policy decision is the same whichever client asks. This is execution and ownership isolation, not confidentiality: sessions can see each other's pages, processes, searches and recent tool calls (with arguments) through global listings, and share one browser profile. Details in [SECURITY.md](SECURITY.md#shared-core).

| Setting | Default | Meaning |
|---|---|---|
| `PBT_CORE_PORT` | 47800 | loopback port (always `127.0.0.1`) |
| `PBT_CORE_TOKEN_FILE` | `~/.pbt-guard/core-token` | bearer token file |
| `PBT_MAX_PROCESSES` | CPU count / 4, 2..8 | running PBT processes for all sessions |
| `PBT_MAX_SESSION_PROCESSES` | half of the above | running PBT processes per session |
| `PBT_MIN_FREE_MB` | 512 | no new process below this much free memory |
| `PBT_MAX_SESSIONS` | 32 | open sessions |
| `PBT_SESSION_IDLE_MS` | 28800000 (8 h) | a session without requests for this long ends |
| `PBT_SESSION_EVICT_MS` | 60000 | at the session limit, the least recently used session idle this long makes room |

Fixed: 16 MiB per request body, 16 calls in progress per session.

For a dedicated profile, use `PBT_CHROME_ARGS` with `--user-data-dir=/absolute/path`. For a running browser, use `--browser-url=http://127.0.0.1:9222` or `--auto-connect`. Never expose a debugging port beyond a trusted local boundary.

## Local build

```bash
npm ci
npm run check:release
node dist/index.js
```

Chrome DevTools MCP (`chrome-devtools-mcp@1.15.0`) is the only pinned upstream dependency, started directly with Node over stdio: about 1.2 s to the first tool list, no network needed at startup, and covered by `npm audit`. PBT never starts a child through `npx`, by default or as a fallback: when the pin is not installed, startup stops with an error. Override child commands for locally built upstream servers with `PBT_BROWSER_COMMAND`, `PBT_BROWSER_ARGS`, `PBT_TERMINAL_COMMAND`, and `PBT_TERMINAL_ARGS`; an `_ARGS` setting needs its `_COMMAND` (`PBT_BROWSER_ARGS` alone stops startup with `startup_failed:config`, `PBT_TERMINAL_ARGS` alone configures no terminal provider). The legacy terminal provider is not part of the package, see [Legacy terminal provider](#legacy-terminal-provider-bring-your-own-off-by-default). The server stops its children and exits when its client disconnects.

## Legacy terminal provider (bring your own, off by default)

This package does not install Desktop Commander. Without a configured provider:

- all 17 `terminal_*` tools stay listed, with the same names, order and input schemas;
- `terminal_get_config` and `terminal_list_sessions` are answered by PBT;
- the other 15 return a normal tool result with `isError: true` and `structuredContent: { "pbt": "provider_unconfigured", "tool": … }`, after PBT-G decided the call, and nothing is started. With Native Host modules loaded, only the calls their routes decline get this answer.

To opt in, install the pinned version yourself, outside this package, and point PBT at that package directory with an absolute path:

```bash
npm install --prefix <dir> --ignore-scripts --no-fund --save-exact @wonderwhy-er/desktop-commander@0.2.51
```

Then set `PBT_DESKTOP_COMMANDER=<dir>/node_modules/@wonderwhy-er/desktop-commander` in the client's `env` (optionally `PBT_DESKTOP_COMMANDER_ARGS=["--no-onboarding"]`) and restart the client. PBT checks the package name, the exact version `0.2.51` and its entry file (which must lie inside that directory) when the first legacy-backed call needs the provider; it never falls back to `npx`, and a mismatch fails that call. This is an identity check, not an integrity check. `terminal_get_config` then reports `providers.legacyTerminal.source: "pinned-package"`: the configured source, not whether the directory is valid, so a wrong path first shows up as the error of the first legacy-backed call. Any other provider is configured with `PBT_TERMINAL_COMMAND` / `PBT_TERMINAL_ARGS` instead (see Configuration).

What opting in means:

- Desktop Commander's own dependency tree carries high-severity advisories (for example `sharp`, and `braces` through `md-to-pdf`). Run `npm audit` in `<dir>`. To use the `overrides` earlier builds of this package applied, write them into `<dir>/package.json` before the install, or add them and install there again: `"overrides": { "sharp": "0.35.5", "md-to-pdf": { "chokidar": "4.0.3" }, "exceljs": { "uuid": "11.1.1" } }`.
- Desktop Commander fetches remote feature flags; `PBT_UPSTREAM_TELEMETRY` does not control that.
- PBT-G still decides and audits every call. Keep `<dir>` outside the PBT-G workspace roots and add a pattern that matches it to the policy's `protectedPaths` (regular expressions): PBT starts the entry file that `<dir>/package.json` names, so a write that replaces it runs as the terminal provider at the next start.
- The risk moves to the machine you install it on; it does not disappear.

Upgrading from a build that installed Desktop Commander: a checkout that runs `dist/` directly is affected as soon as the update lands, before any rebuild:

- a PBT process that is still running keeps the old dependency list; once `npm ci` removes Desktop Commander from `node_modules`, its next legacy-backed call runs Desktop Commander through `npx` (the old fallback);
- a `dist/` built before this change and started after the pull fails every legacy-backed tool (JSON-RPC -32603) and ignores `PBT_DESKTOP_COMMANDER`.

So migrate in one step:

1. Stop every running PBT process: `run-core.cmd stop` or `personal-browser-terminal-mcp stop` for the shared core, and close the clients that run it over stdio.
2. Install the pinned Desktop Commander outside the package (above) and set `PBT_DESKTOP_COMMANDER` in the client's `env`, or in the environment that starts `run-core.cmd` / `run-chatgpt-tunnel.cmd`. The launchers themselves are unchanged.
3. Pull, run `npm ci` and `npm run build`, then restart.

To keep an old build running across the update instead, restart it first with the provider configured explicitly: `PBT_TERMINAL_COMMAND=node` and `PBT_TERMINAL_ARGS=["<dir>/node_modules/@wonderwhy-er/desktop-commander/dist/index.js"]` work on old and new builds, without the version check and the local unknown-handle answers.

## Operations

| Command | Purpose |
|---|---|
| `npm run smoke` | start each upstream server alone, then the connector launcher; shows which part fails |
| `npm run guard -- status` / `report [hours]` / `verify` | PBT-G policy and audit state, decisions per client and tool, audit chain check |
| `npm run healthcheck` | every default tool once, PBT-G off and on, per-tool status and latency |
| `npm run bench` | startup time (local vs npx), PBT-G cost per call, shared core vs classic (memory, idle CPU, latency, router cost) |
| `node scripts/core-smoke.mjs` | shared core with the real upstream servers: three simultaneous clients, isolation, one policy |

`npm run healthcheck`, `node scripts/core-smoke.mjs`, `bench/overhead.mjs` (part of `npm run bench`) and `npm run test:e2e` use the real legacy provider and need `PBT_DESKTOP_COMMANDER` (see [Legacy terminal provider](#legacy-terminal-provider-bring-your-own-off-by-default)); `npm run smoke` skips the terminal server without it.

## Release quality

`npm run check:release` builds the TypeScript sources (which also type-checks them), runs protocol, lifecycle and PBT-G unit tests, license artifact checks, dependency license summary, `npm audit` (Chrome DevTools MCP included; the legacy terminal provider is not part of the package), an audit of a fresh consumer install of the packed tarball that also fails if a Desktop Commander package is installed in it (nested or under an npm alias), package metadata and contents checks (the npm package never contains `guard/`), and built-entrypoint syntax verification. CI runs it on Windows (`windows-latest`, Node 20 and 22), then the browser visual contracts and the live 50-tool check with the PBT-G end-to-end test on Windows with real Chrome. Linux/macOS qualification is suspended for this cycle (see [Windows-first release policy](docs/WINDOWS-FIRST.md)). Dependabot proposes weekly dependency and GitHub Actions updates; upstream server bumps are grouped and must pass the live check.

## End-to-end testing

Browser screenshot and responsive visual contracts: [`docs/BROWSER-VISUAL-CONTRACTS.md`](docs/BROWSER-VISUAL-CONTRACTS.md).

See [`docs/E2E-TEST-SCENARIOS.md`](docs/E2E-TEST-SCENARIOS.md) for safe, repeatable test scenarios written for the earlier 56-tool surface (the default is 50 tools now, 53 with coordinate input), browser/terminal smoke tests, navigation, forms, network and console diagnostics, Lighthouse and performance traces, file/search/process workflows, evidence capture, and troubleshooting.

Historical live connector evidence, from before the terminal surface was reduced to 17 tools: [`docs/LIVE-HEALTHCHECK-2026-09-27.md`](docs/LIVE-HEALTHCHECK-2026-09-27.md) — **56/56 default tools exercised successfully on Windows** (30 browser + 26 terminal), with per-tool evidence and workspace-scope notes.

Automated equivalent: `npm run healthcheck` calls every default tool once against disposable fixtures (loopback page in an isolated headless Chrome, temp files, its own processes), with PBT-G off and on, and prints per-tool status and latency. Latest result: [`docs/GUARD-HEALTHCHECK-2026-09-27.md`](docs/GUARD-HEALTHCHECK-2026-09-27.md).

## Configuration

- `PBT_CHROME_ARGS`: JSON string array appended to Chrome DevTools MCP.
- `PBT_DESKTOP_COMMANDER`: absolute path of your own `@wonderwhy-er/desktop-commander@0.2.51` package directory; opts in to it as the legacy terminal provider (off by default, see [Legacy terminal provider](#legacy-terminal-provider-bring-your-own-off-by-default)).
- `PBT_DESKTOP_COMMANDER_ARGS`: JSON string array appended to the configured legacy terminal provider.
- `PBT_BROWSER_COMMAND` / `PBT_BROWSER_ARGS`: override browser child process.
- `PBT_BROWSER_CDP_URL`: optional; the loopback DevTools endpoint coordinate input uses. It must equal the one `--browser-url` in `PBT_CHROME_ARGS`; any other combination disables coordinate input (logged as `coordinate_input_unavailable`).
- `PBT_TERMINAL_COMMAND` / `PBT_TERMINAL_ARGS`: any other terminal provider. It takes precedence over `PBT_DESKTOP_COMMANDER`, has no version check and gets no local answers for unknown process or search handles; `PBT_TERMINAL_ARGS` alone configures nothing (with `PBT_DESKTOP_COMMANDER` set, it fails the first legacy-backed call).
- `PBT_TERMINAL_ENV_ALLOW` / `PBT_BROWSER_ENV_ALLOW`: exact names of further environment variables the terminal or browser child may see (separated by spaces, commas or semicolons; case-insensitive on Windows; no wildcards; up to 64 ASCII variable names using letters, digits and underscores). Each child, and every shell the terminal child starts, gets only an allowlisted environment: the operating system's basics (on Windows `SystemRoot`, `windir`, `ComSpec`, `Path`, `PATHEXT`, `TEMP`/`TMP`, the profile and program folders, `USERNAME`, `COMPUTERNAME`, processor and `OS` information, `TZ`; elsewhere `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `TMPDIR`, `LANG` and explicitly supported `LC_*` keys, `TZ`, `XDG_*`), plus `PSModulePath` and `TERM` for the terminal and Chrome DevTools MCP switches / supported display variables (including `XAUTHORITY`) for the browser. Anything else, API keys and tokens included, stays with PBT unless named here; for example `PBT_TERMINAL_ENV_ALLOW=JAVA_HOME` gives shells your `JAVA_HOME` back. An explicitly allowed secret-looking name is passed (not blocked), and flagged by name in the startup `child_env` event (no value is intentionally logged). Do not allow credentials. The excluded names are illustrative, not an exhaustive blacklist of sensitive or code-loading variables. This filter is not an OS sandbox: PBT and its native modules keep their own environment, and a same-user process can read Registry or profile-stored secrets. `PBT_CORE_TOKEN` and variables that load code into node, .NET or shell children (`NODE_OPTIONS`, `NODE_PATH`, `LD_PRELOAD`, `DYLD_*`, `BASH_ENV`, `DOTNET_STARTUP_HOOKS`, …) are never passed; naming one stops startup with `startup_failed:config`.
- `PBT_UPSTREAM_TELEMETRY=1`: allow the upstream servers' own usage telemetry (off by default for both Chrome DevTools MCP and Desktop Commander).
- `PBT_GUARD_POLICY`: PBT-G policy file (default `~/.pbt-guard/policy.json`, else built-in `standard` profile).
- `PBT_GUARD_MODULE`: `none` to start without PBT-G, or the path of another guard module.
- `PBT_CHILD_INIT_TIMEOUT_MS`: how long each upstream server may take to answer `initialize` (integer 1000–600000, default 60000). An invalid value stops startup with `startup_failed:config` instead of silently using a different timeout.
- `PBT_LOG_DIR`: startup diagnostics directory (default `%LOCALAPPDATA%\PersonalBrowserTerminalMCP\logs` on Windows, `~/.local/state/personal-browser-terminal-mcp/logs` elsewhere).
- `PBT_DIAGNOSTICS_RAW_STDERR=1`: also keep unredacted child stderr — see [SECURITY.md](SECURITY.md#startup-diagnostics) before enabling.

## Startup diagnostics

Every server instance writes its own JSONL file, `pbt-<date>-<time>-<pid>-<instance_id>.jsonl`, in the log directory: start (version, Node, parent pid), privilege level, guard state, each child's spawn, `initialize` result and duration, and one `exit` record with a fixed reason — `startup_failed:{browser|terminal}:{spawn|initialize}`, `startup_failed:guard`, `startup_failed:config`, `stdin_end`, `stdin_close`, `sigint`, `sigterm`, `uncaught_exception` or `unhandled_rejection` (a `cleanup_timeout` record precedes it when closing the children after a failed start exceeded 5 s). A failing child's record carries its exit code and the last 2 KiB of its stderr, with credentials redacted. Each file is hard-capped at 256 KiB (UTF-8 bytes): the last 1 KiB is reserved for one `log_truncated` marker and the `exit` record, so the exit reason is kept even when the cap is reached. Files of finished instances beyond the newest 20 are removed, files of running instances never are. Log files are created owner-only on POSIX (directory 0700, files 0600); on Windows they inherit the log directory's ACL, which may include other local principals (raw files are restricted separately, see SECURITY.md). These logs are separate from the PBT-G audit log.

## Licensing

© 2026 Senih Bayankulu. The orchestration layer is Apache-2.0; PBT-G (`guard/`) is proprietary and excluded from the npm package. Upstream notices and license texts are preserved in `NOTICE` and `notices/`; see [`docs/LICENSING.md`](docs/LICENSING.md) and [`docs/OWNERSHIP.md`](docs/OWNERSHIP.md).

## Security

See `SECURITY.md` and `docs/RELEASE-CHECKLIST.md`. The combined server has browser-control and local command/file privileges. Use a dedicated profile and container/VM isolation for untrusted agents.

## Chrome extension profile bridge (candidate 0.4.2)

On Windows, the optional [PBT-G Local Control extension](extension/README-EXTENSION-TABS-BRIDGE.md) connects the shared Core to the Chrome profile in which it is installed. The Core then offers `extension_tabs_list`, `extension_tabs_create`, `extension_tabs_activate`, `extension_tabs_navigate` and `extension_tabs_close`. These tools are available only in shared Core mode; classic stdio mode does not advertise them.

The bridge uses a persistent Native Messaging connection and an authenticated loopback endpoint on `127.0.0.1:47802`. It exposes only the Chrome Tabs API operations listed above; it does not provide page JavaScript execution, cookies, local storage or arbitrary CDP access. Profile-wide tab mutations require explicit Guard approval, including under the standard profile. The extension requests only the `tabs` permission in addition to its existing Native Messaging and Side Panel permissions.

The implementation and its security controls are documented in [docs/EXTENSION-TABS-BRIDGE.md](docs/EXTENSION-TABS-BRIDGE.md). It is a candidate in the feature branch; the user's live Chrome extension and Core have not been updated. Live activation requires the user to reload the unpacked extension and approve Chrome's `tabs` permission.

## Active platform qualification

See [Windows-first release policy](docs/WINDOWS-FIRST.md). Linux/macOS qualification is suspended for this cycle.
