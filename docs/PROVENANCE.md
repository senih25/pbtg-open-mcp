# Current provenance — 0.3.0-rc.2

> **Runtime provenance manifest (Görev 3):** Every `npm run build` now generates `dist/provenance.json`
> (schema v1) containing product/package, MCP version, Guard version when `guard/` is mounted,
> Git commit + dirty flag, build timestamp, Node version, lockfile SHA-256, SHA-256 tree digest of
> `dist/`, default policy fingerprint, extension/native-host versions, compatibility range, build mode
> (`release`/`test`), optional signature and a self-integrity hash. `scripts/verify-provenance.mjs`
> compares the manifest with the actual `dist/` tree and `package.json`; `scripts/release-check.mjs`
> fails the release gate on any mismatch. At startup `src/index.ts` calls `assertRuntimeProvenance()`:
> in development mismatches are logged as warnings, in production (`NODE_ENV=production` or
> `PBT_GUARD_ENV=production`) a missing, tampered, version-mismatched or unsigned/non-release manifest
> refuses startup (`startup_failed`). CI uploads the manifest and reports commit + artifact hash.
> Compatibility matrix: MCP `0.3.0-rc.2` ↔ Guard `>=0.2.3 <0.4.0` ↔ Native Host/Extension `0.4.2` ↔
> Node `>=20`. Update/rollback: keep the previous `dist/` and its `provenance.json`; after an update or
> rollback run `node scripts/verify-provenance.mjs` and compare the commit/artifact hash before start.
> Unsigned `test` builds are for development only; release tags may set `PBTG_PROVENANCE_SIGNATURE`
> (detached SSH signature, Task 10) and `PBTG_BUILD_MODE=release` on a clean worktree.


Status: private pre-release development. The production release remains on hold. This document describes the current package line and the Elicitation capability-diagnostics work; it is not a signed release record.

## Identity

| Item | Value |
|---|---|
| Product | Personal Browser & Terminal MCP (personal-browser-terminal-mcp) |
| Package version | 0.3.0-rc.2 |
| Source repository | github.com/senih25/personal-browser-terminal-mcp (private) |
| Default-branch base | origin/main at 61dcde8 before this development branch |
| Included prerequisite | dd49633 — safe recovery of expired PBT Core MCP sessions; this commit was one commit ahead of the then-current origin/main |
| Development branch | feat/pbtg-elicitation-capability-diagnostics |
| Candidate tag | No v0.3.0-rc.2 tag is created by this work. The existing v0.3.0-rc.1 tag is historical. |
| Publication | No npm publication, GitHub Release, merge to main, or production deployment is performed by this work. |

## Direct dependencies

| Component | Version | Role |
|---|---:|---|
| @modelcontextprotocol/sdk | 1.32.1 | MCP client/server protocol |
| chrome-devtools-mcp | 1.17.0 | Browser upstream (BSD-3-Clause) |
| typescript | 5.9.3 | Development/build |
| @types/node | 22.20.4 | Development types |

## Transitive security updates

The lockfile was updated using the non-forcing npm audit fix path; package.json root dependency pins were not changed. Patched resolutions: body-parser 2.4.0, zod 4.6.7, @hono/node-server 2.1.6, hono 4.13.16, fast-uri 3.1.9, ip-address 10.7.6 and qs 6.17.1. npm audit reports 0 vulnerabilities; the production consumer-install audit also passed with 0 findings at or above its configured threshold.

Desktop Commander is not a root runtime dependency. PBT-G remains in guard/ under its separate proprietary license and is excluded from the root npm package by the package file list and release checks. Third-party notices remain in notices/.

## Current security work

- The client’s MCP Elicitation form and URL modes are detected independently.
- Guard action approvals use form mode only. Missing support, a decline, cancellation, false approval, or transport failure cannot authorize the action.
- URL-mode acceptance means consent to navigate to the allowlisted HTTPS page only. It is not action approval, owner authentication, signature, attestation, or permission to execute the pending operation.
- terminal_get_config exposes only boolean capability metadata. Shared Core records the initialized client capability summary in the audit stream after the first real tools-list or tool-call request.
- The binary-only mcp-auth-proxy.exe has not been modified. Its advertisement and transparent forwarding of server-initiated Elicitation requests/responses remain separate acceptance work; see ELICITATION-CAPABILITY-DIAGNOSTICS.md.

## Local verification

Environment: Center, Windows x64, Node.js 24.14.0, MCP SDK 1.32.1.

- TypeScript build: PASS (as part of npm test).
- Full repository test command: 262 tests; 261 passed, 0 failed, 1 platform-conditional skip.
- git diff --check: PASS before the provenance/changelog edits; it is rerun as part of the final branch checks.
- npm audit --audit-level=high: PASS, 0 vulnerabilities.
- Production dependency license summary: PASS (82 MIT, 7 ISC, 2 Apache-2.0, 2 BSD-3-Clause, 1 BSD-2-Clause).
- Consumer install audit: PASS, 0 findings at or above the configured threshold; proprietary guard/ was not present in the packed package.
- GitHub Actions release-gate and live Windows/Chrome jobs: run on the pull request; local results do not replace those checks.

## Release integrity

This development branch is not a release tag and no new signature or artifact attestation is claimed. Historical signed-release details for v0.2.1-rc.1 are preserved in [PROVENANCE-0.2.1-rc.1.md](PROVENANCE-0.2.1-rc.1.md). Do not treat a pull-request commit or a local test result as a production release qualification.

## Not performed

No live PBT Core restart, Guard policy change, OAuth token/key rotation, proxy binary replacement, Cloudflare/DNS change, production deploy, npm publish, or merge to main is performed. The strict/enforce policy and deny fallback remain unchanged.