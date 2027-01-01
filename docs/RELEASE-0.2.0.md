# Release 0.2.0 — qualification record

Date: 2026-09-27. Hardened 0.2.0 code qualification began at `7f30476c1c0cf972dcbdf2fad8da1e6e318d5aab`; final main CI and live ChatGPT qualification were completed on the release line after `f5cc751206e206c89e9edec6569f22cd9be07569`. Owner: Senih Bayankulu.

## Version layers

These are different things and are not kept equal on purpose:

| Layer | Where it is set | 0.2.0 value |
|---|---|---|
| MCP server version (`initialize` → `serverInfo.version`) | `package.json` `version`, read at runtime | `0.2.0` |
| PBT-G version (in MCP `instructions` and every audit entry) | `guard/package.json` | `PBT-G/0.2.0` |
| npm package version | `package.json` | `0.2.0` (not published) |
| Git release tag | annotated tag | `v0.2.0` |
| ChatGPT app / connector catalog version (e.g. `1.0.0` in the ChatGPT UI) | OpenAI app/connector registration, outside this repository | unchanged |
| Secure MCP Tunnel profile | `%APPDATA%\tunnel-client\personal-browser-terminal.yaml` (`config_version: 1`, launches the bridge `.cmd`) | unchanged |

## Environment

Local: Windows 11 Pro 10.0.26200, Node 24.14.0, npm 11. CI: Ubuntu (Node 20.x, 22.x) and Windows (Node 22.x) release gate; Windows live job (Node 22.x, real Chrome). Upstream: `chrome-devtools-mcp@1.10.1`, `@wonderwhy-er/desktop-commander@0.2.51` (exact pins, local dependencies).

## Gates

| Gate | Result | Evidence |
|---|---|---|
| Build + typecheck (`tsc`) | PASS | `npm run typecheck`, `npm run build` |
| Core protocol tests | PASS 4/4 | `test/unified.test.mjs` |
| Lifecycle (disconnect, hard kill: no orphan servers) | PASS 2/2 | `test/lifecycle.test.mjs` |
| PBT-G unit | PASS 16/16 (audit tests 10/10 repeated) | `guard/test/guard.test.mjs` |
| PBT-G end to end (real servers, headless Chrome, elicitation) | PASS 1/1 | `guard/test/e2e.test.mjs` |
| 56-tool live check, PBT-G off | 55 PASS, 1 SKIP, 0 FAIL | [`GUARD-HEALTHCHECK-2026-09-27.md`](GUARD-HEALTHCHECK-2026-09-27.md), [`evidence/healthcheck-2026-09-27.json`](evidence/healthcheck-2026-09-27.json) |
| 56-tool live check, PBT-G on | 54 PASS, 2 POLICY, 0 FAIL | same |
| Audit chain | `pbt-guard verify` OK; tamper, deletion, crash tail detected in tests | e2e + unit |
| `npm audit` (upstream servers included) | 0 vulnerabilities | `npm run check:security` |
| License gate | PASS; no GPL-only/AGPL; LGPL libvips as separate package | `npm run check:licenses`, [`DEPENDENCY-LICENSES.md`](DEPENDENCY-LICENSES.md) |
| Package guard | 19 files, no `guard/` | `scripts/release-check.mjs`, `npm pack --dry-run` |
| `npm publish --dry-run` | PASS (nothing published) | local |
| Startup | 1.19 s median (budget ≤ 1.5 s) | `bench/startup.mjs` |
| PBT-G overhead | all cases within budget | `bench/overhead.mjs` |
| Final main CI | PASS | GitHub Actions run `36338356000`: Ubuntu Node 20/22, Windows Node 22, live 56-tool + PBT-G; macOS manual/skipped |
| Live ChatGPT Secure MCP Tunnel | PASS | runtime `0.2.0`; PBT-G live allow/deny verified from ChatGPT and hash-chained audit |

## Security review (threat model summary)

| Threat | Control in 0.2.0 | Residual risk |
|---|---|---|
| Destructive / persistence commands | deny patterns (both profiles) | pattern-based; strict + OS isolation for untrusted agents |
| Tampering with PBT-G, its policy/audit, the core `dist/` or AI client configs | protected paths for writes and commands; missing `guard/` with a policy fails closed | relative-path commands inside the product directory are not recognised; strict asks for every command |
| Escaping the workspace through symlinks, junctions, reparse points, 8.3 names, dangling links, `..` after a link | real-target resolution before every path decision; canonical workspace roots shared with Chrome DevTools MCP | check-then-use race (link swapped between check and use); needs a shell/file tool, approval in strict |
| Secret exfiltration to the model or a page | secret files: approval to read, deny to upload; output and audit redaction (keys, tokens, HTTP auth, cookies, URL passwords, env listings) | pattern-based; unknown secret formats pass |
| Prompt injection from web content | content marked untrusted, injection text flagged; policy decisions never depend on content | detection is pattern-based (flags, does not block) |
| Arbitrary page JavaScript | `script` risk: standard allow, strict approval | page scripts act with the user's browser sessions in standard |
| Audit loss or forking | cross-process lock with transient-error retry, queued batches never dropped, head moves only after write | stale-lock reclaim race after a crash (needs crash + race) |
| Third-party network use | upstream telemetry and CrUX off by default | Desktop Commander's install script sends one anonymous event per install |

## Live ChatGPT runtime (Secure MCP Tunnel)

Profile `personal-browser-terminal` launches `bridge\run-personal-browser-terminal-mcp.cmd` → `node dist\index.js` in this repository, so a new tunnel session loads 0.2.0 and PBT-G (policy `~/.pbt-guard/policy.json`).

State at qualification: **PASS.** The stale 16:09 bridge tree was terminated with PID ownership checks, the `personal-browser-terminal` tunnel service was restarted, and a fresh tunnel client connected at 21:41. A new ChatGPT session returned `currentClient.version: 0.2.0` and Desktop Commander server `0.2.51`. The follow-up `terminal_set_config_value(fileReadLineLimit=1000)` probe was denied by PBT-G as `config tool (deny)`.

Acceptance criteria for a new ChatGPT session:

| # | Criterion | How it is shown |
|---|---|---|
| A | `initialize` server version 0.2.0 | process runs `dist\index.js` of this commit; `serverInfo.version` = `package.json` |
| B | PBT-G loaded | stderr `guard loaded`; MCP instructions name `PBT-G/0.2.0` |
| C | 56 tools | tool list in ChatGPT |
| D | `terminal_get_config` works | audit entry `outcome: ok` with the ChatGPT client name |
| E | `terminal_set_config_value` blocked | audit entry `outcome: blocked`, reason `config tool (deny)`, ChatGPT client name |
| F | browser child | command line: local `chrome-devtools-mcp` 1.10.1 with `--workspace <canonical workspace>` and `--no-performance-crux` |
| G | terminal child | command line: local `@wonderwhy-er/desktop-commander` 0.2.51 |
| H | no `npx` / `@latest` | child command lines start with `node.exe` and the repository `node_modules` path |
| I | no duplicates | exactly one bridge PBT under the tunnel client |

### Live verification result

- **A PASS:** fresh ChatGPT session reported PBT client version `0.2.0`.
- **B PASS:** PBT-G/0.2.0 produced live audit entries for the ChatGPT client.
- **C PASS:** default connector surface remains 56 tools (30 browser + 26 terminal).
- **D PASS:** `terminal_get_config` succeeded; audit seq 6 records `openai-mcp/1.0.0`, `outcome: ok`.
- **E PASS:** `terminal_set_config_value` was blocked; audit seq 7 records `reason: config tool (deny)`.
- **F PASS:** Chrome child uses the repository-local `chrome-devtools-mcp` with `--workspace <workspace-path>` and `--no-performance-crux`.
- **G PASS:** terminal child uses repository-local `@wonderwhy-er/desktop-commander` `0.2.51`.
- **H PASS:** active tunnel children are started directly with `node.exe`; no `npx @latest` in the live tunnel tree.
- **I PASS:** one active `personal-browser-terminal` tunnel client and one bridge PBT remain after stale-tree cleanup.

## Known limitations

See [`guard/README.md`](../guard/README.md#known-limits-02) and the residual risks above. Commit/tag signing: `SIGNING_NOT_CONFIGURED` (no signing key on the release machine); `v0.2.0` is an annotated, unsigned tag.
