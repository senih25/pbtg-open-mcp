# CI and Test Ownership (Open Core / PBT-G Pro)

PBT-G is an open-core product split across two repositories:

| Repository | License | Owns |
|---|---|---|
| `senih25/pbtg-open-mcp` | Apache-2.0 | Orchestration layer (`src/`, `dist/`), extension bridge, open-core tests, installers/manifests |
| `senih25/pbt-guard-pro` | Proprietary (`LicenseRef-PBT-G-Proprietary`) | PBT-G policy/audit engine (`guard/`), license enforcement, Guard unit tests, Guard + Core E2E, guarded visual contracts |

## Why the old CI failed

After the split, the open-core workflow still ran `node --test guard/test/e2e.test.mjs`.
That file is proprietary and lives only in `pbt-guard-pro/test/e2e.test.mjs`. In the public
checkout `guard/` does not exist (by design), so the job failed before any test ran. Two follow-on
issues were also present:

- `test/native-redaction.test.mjs` no longer exists in the public test inventory.
- `test/browser-visual-contract.test.mjs` requires `guard/index.mjs` and `guard/cli.mjs`; without
  the Pro tree the core correctly fails closed, and the test hung until the job timeout.

## Canonical ownership

| Suite | Owner repository | Workflow / command |
|---|---|---|
| Typecheck, protocol, lifecycle, core/extension unit tests, license artifacts, `npm audit`, package contents | `pbtg-open-mcp` | `.github/workflows/ci.yml` → `release-gate` (`npm run check:release`) |
| Real-Chrome 50-tool healthcheck without Guard (open-core baseline) | `pbtg-open-mcp` | `.github/workflows/ci.yml` → `live` (`scripts/ci-healthcheck.ps1 -Mode off`) |
| Guard unit, policy, redaction, audit, license-enforcement tests | `pbt-guard-pro` | `.github/workflows/ci.yml` → `guard-unit` (`npm test`) |
| Guard + Core real-Chrome E2E and guarded visual contracts and guarded healthcheck | `pbt-guard-pro` | `.github/workflows/ci.yml` → `guard-integration` (checks out public core, mounts Pro tree at `core/guard`) |

## Integration layout

The Guard tests resolve `CORE` as the parent of the Pro tree (`guard/..`) and reuse the core's
`test/fixtures/desktop-commander-home.mjs` and `@modelcontextprotocol/sdk` dependency. The private
workflow therefore checks out:

```
core/          <- senih25/pbtg-open-mcp (public, pinned via repository variable PBTG_OPEN_MCP_REF or main)
core/guard/    <- senih25/pbt-guard-pro (this repository, checked out with the job's own read token)
```

Cross-repository access is read-only and least-privilege:

- If `pbtg-open-mcp` is public, no secret is needed; the private workflow checks it out anonymously
  with its own read token.
- While `pbtg-open-mcp` is private, add an `OPEN_MCP_READ_TOKEN` secret to `pbt-guard-pro`: a
  fine-grained PAT with **Contents: read** on `senih25/pbtg-open-mcp` only (no write, no other
  repositories). Without it the integration checkout fails with `Repository not found`.

`guard/` is listed in the open-core `.gitignore` and excluded from the npm package
(`package.json` `files`, enforced by `scripts/release-check.mjs`).

## Test-license mode

Guard tests run with `PBT_GUARD_REQUIRE_LICENSE=0` and synthetic fixtures/mock Polar responses.
This is an explicit development/test opt-in; no real Polar purchase, license key, or device
activation is used in CI. Production installs keep enforcement enabled by default.

## CI evidence

- Open-core `healthcheck` artifact: `healthcheck.json` (or a `FAILED` record written by
  `scripts/ci-healthcheck.ps1` when the run crashes) plus `ci-scope.txt` stating what did not run
  and why.
- Guard `pbtg-guard-evidence` artifact: `ci-scope.txt`, `healthcheck-guard.json`, guarded visual
  contract evidence under `pbtg-visual`, captured even when a step fails.
