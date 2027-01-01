# Test and evidence report

Date: 2026-09-27

## Scope

Verified the orchestration layer against two locally built upstream MCP servers:

- Chrome DevTools MCP: `1.10.1`, Apache-2.0 upstream.
- Desktop Commander MCP: `0.2.51`, MIT upstream.
- Product: `personal-browser-terminal-mcp`, `0.2.0`.

## Results

| Check | Result |
|---|---|
| Product TypeScript build | PASS |
| License artifact check | PASS |
| Production dependency license summary | PASS: MIT 82, ISC 7, BSD-3-Clause 2, BSD-2-Clause 1, Apache-2.0 1 |
| `npm audit --audit-level=high` | PASS, 0 vulnerabilities reported |
| Isolated MCP protocol integration test | PASS, 1/1 |
| Real Chrome DevTools child build | PASS; pinned `devtools-frontend` initialized |
| Real Desktop Commander child build | PASS |
| Unified default tool inventory | PASS, 56 tools: 30 browser + 26 terminal |
| Unified full-category tool inventory | PASS, 84 tools: 58 browser + 26 terminal |
| Clean npm tarball install and MCP smoke test | PASS: `browser_ping`, `terminal_ping`, routed `pong` |
| `npm pack --dry-run` and `npm publish --dry-run` | PASS |

## Live Windows connector health check

On 2026-09-27, the default live connector surface was exercised end-to-end on Windows through a real ChatGPT session. All **56 exported tools** completed a minimal observable operation: **30/30 browser tools** and **26/26 terminal tools**.

The run used an isolated loopback browser fixture plus disposable files, search sessions, and processes. Browser file-path operations also confirmed the Chrome MCP workspace-root boundary: upload and heap-snapshot operations succeeded from the allowed temporary workspace, while out-of-scope project paths were rejected as expected.

Detailed per-tool evidence: [`LIVE-HEALTHCHECK-2026-09-27.md`](LIVE-HEALTHCHECK-2026-09-27.md).

## PBT-G (0.2.0)

| Check | Result |
|---|---|
| Core protocol tests (forwarding, guard hook, bundled guard + shared workspace + audit, missing guard fails closed) | PASS, 4/4 |
| PBT-G unit tests (56-tool classification, both profiles, self-protection, link/junction/`..` escapes, script risk, redaction incl. false positives, injection incl. false positives, audit chain, 3 concurrent writers, crash tail, simulated `EPERM`/`EACCES`/`EBUSY` and write failures) | PASS, 16/16 (audit tests 10/10 repeated runs) |
| PBT-G end-to-end (real upstream servers, isolated headless Chrome, approvals via elicitation) | PASS, 1/1 |
| Automated 56-tool health check, PBT-G off | 55 PASS, 1 SKIP, 0 FAIL |
| Automated 56-tool health check, PBT-G on (`standard`) | 54 PASS, 2 documented policy blocks, 0 FAIL |
| PBT-G cost per call on real outputs (`bench/overhead.mjs`, budgets) | 34–280 µs up to 47 KB; 0.73 ms p50 on a 122 KB snapshot; path decisions 70–310 µs; all within budget |
| Lifecycle: client disconnect and hard kill leave no upstream process | PASS, 2/2 |
| Startup to first `tools/list` (`bench/startup.mjs`, PBT-G on) | local dependencies 1.2 s median; npx 2.1 s warm, up to 55 s cold |
| `npm audit` including the upstream servers (with `sharp`/`uuid` overrides) | 0 vulnerabilities |

Details: [`GUARD-HEALTHCHECK-2026-09-27.md`](GUARD-HEALTHCHECK-2026-09-27.md).

## Live ChatGPT Secure MCP Tunnel

- **PASS:** stale pre-0.2.0 bridge tree removed with PID ownership checks.
- **PASS:** fresh `personal-browser-terminal` tunnel client connected to `tunnel_6ab71682bd208191a4ef7049118cb0a2`.
- **PASS:** ChatGPT probe returned `currentClient.version: 0.2.0`; Desktop Commander server `0.2.51`.
- **PASS:** PBT-G standard policy denied `terminal_set_config_value` with `config tool (deny)`.
- **PASS:** audit seq 6/7 identifies client `openai-mcp/1.0.0` with `terminal_get_config=ok` and `terminal_set_config_value=blocked`.
- **PASS:** live Chrome child is local pinned dependency with canonical workspace and CrUX disabled; terminal child is local Desktop Commander `0.2.51`.

## Full-category verification

The inventory used `--memory-debugging`, `--category-extensions`, `--category-experimental-third-party`, `--category-experimental-webmcp`, `--category-pwa`, and `--experimental-screencast`, with `--headless` and `--no-usage-statistics`.

The browser and terminal tools were exposed by stable prefixes and returned through MCP `tools/list`. The isolated test also called one tool from each namespace and verified the child result.

## Environment

Verification environment: Linux x86_64, Node `v22.13.0`, npm `10.9.2`. The repository CI matrix covers Ubuntu, macOS, and Windows on Node 20 and 22.

## Release qualification

Local release gates are complete. Final main CI on `f5cc751206e206c89e9edec6569f22cd9be07569` passed on Ubuntu Node 20/22 and Windows Node 22, including the Windows real-Chrome 56-tool + PBT-G job; macOS remains manual/skipped by policy. The fresh ChatGPT Secure MCP Tunnel runtime also passed the 0.2.0/PBT-G live gates. Real browser profile, screenshot, performance trace, and terminal isolation tests must use a dedicated test profile/account and must never use production credentials.
