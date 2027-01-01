# Production release checklist

## Before publishing

| Gate | Command or evidence |
|---|---|
| Reproducible install | `npm ci` |
| Type and protocol tests | `npm run typecheck && npm test` |
| Product and upstream notices | `npm run check:licenses` |
| Production dependency license report | `npm run check:dependency-licenses` |
| Vulnerability audit | `npm run check:security` |
| Release artefacts | `node scripts/release-check.mjs` |
| Package contents | `npm pack --dry-run` |
| Clean consumer audit | `npm run check:consumer-audit` (part of `check:release`): installs the packed tarball into a new empty project with `--ignore-scripts --omit=dev` and fails on high or critical production advisories, when the audit returns no report, or when a Desktop Commander package is installed in that tree (nested or under an npm alias) |
| Clean installation | Install the generated tarball into a new empty project and run the package smoke test |
| Cross-platform CI | Ubuntu, macOS, Windows on Node 20 and 22 |
| Browser safety | Dedicated non-production Chrome profile; loopback-only remote debugging |
| Terminal safety | Docker/VM isolation for untrusted clients |

The combined command is `npm run check:release`. It is also executed by `prepublishOnly` and the committed CI workflow.

## Rollback

Stop the MCP client using the package, restore the previous package version in the client configuration, and rerun the release gates against the previous lockfile. Preserve logs without credentials, cookies, profile paths, or command secrets.

## User profile connection

Use a dedicated Chrome profile. Do not reuse a daily profile containing banking, password-manager, or private sessions. For `--browser-url`, bind Chrome remote debugging to loopback and close the debugging browser after the test.
