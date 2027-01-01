# Contributing

Thanks for taking the time to improve Personal Browser & Terminal MCP. This project combines browser automation and local command execution, so security and predictable behavior come before new surface area.

## Development setup

Requirements: Node.js 20 or newer (22 recommended for coordinate input), npm, and Git.

```bash
git clone <your-fork-url>
cd personal-browser-terminal-mcp
npm ci
npm run check:release
```

`npm ci` installs the pinned dependencies. Browser tests need a local Chrome installation; the live end-to-end suite runs on Windows and launches a real Chrome.

## Useful commands

| Command | What it does |
|---|---|
| `npm run build` / `npm run typecheck` | Compile TypeScript / type-check without emitting |
| `npm test` | Build and run the full unit, protocol, lifecycle and PBT-G suite |
| `npm run test:visual` | Guarded desktop/mobile browser visual contracts |
| `npm run check:release` | Release gate: tests, licenses, audit, package contents, consumer audit |
| `npm run check:security` | `npm audit` at high severity |
| `npm run check:consumer-audit` | Inspect the packed tarball for a fresh consumer install |

## Pull requests

1. Open an issue first for larger changes so the approach can be agreed before code is written.
2. Keep each pull request focused on one problem. Include tests for behavior changes.
3. Run `npm run check:release` locally and make sure it passes before requesting review.
4. Do not commit secrets, personal paths, generated logs, `node_modules/`, `dist/`, release archives or raw diagnostics.
5. Never add a tool or code path that bypasses PBT-G policy, audit, or the coordinate-input safety checks.
6. By contributing you agree that your contribution is licensed under the repository's licenses: Apache-2.0 for everything outside `guard/`, and the `guard/LICENSE` terms for files inside `guard/`.

## Reporting security issues

Do not use public issues for vulnerabilities. Follow [SECURITY.md](SECURITY.md#reporting-a-vulnerability).

## Code of conduct

Participation is covered by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
