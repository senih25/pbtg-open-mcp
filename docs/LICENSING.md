# Licensing and ownership model

| Part | Path | Owner | License | Shipped in the npm package |
|---|---|---|---|---|
| Orchestration layer (unified endpoint, namespacing, guard hook) | `src/`, `scripts/`, `bench/`, `test/`, `docs/` | Senih Bayankulu | Apache-2.0 | yes (`dist/`, `docs/`) |
| PBT-G — security and control layer | `guard/` | Senih Bayankulu | Proprietary (`guard/LICENSE`), all rights reserved | **no** |
| Chrome DevTools MCP | pinned dependency `chrome-devtools-mcp@1.15.0`, run as a child process | Google LLC and contributors | Apache-2.0 | no (installed as its own npm package) |
| Desktop Commander MCP | optional legacy terminal provider (`@wonderwhy-er/desktop-commander@0.2.51`), installed by the user and run as a child process | Eduard Ruzga and contributors | MIT | no (not a dependency; installed separately by the user) |

This is an open-core layout: the orchestration layer is open source, PBT-G is closed. `package.json` `files` excludes `guard/`, so an npm build is the open core only; the core loads PBT-G automatically when `guard/index.mjs` is present next to `dist/` (licensed/private installs).

- The upstream servers run as independent child processes; their code is not copied, modified or relicensed, and their notices are preserved in `NOTICE` and `notices/`.
- Upstream licenses do not transfer ownership of upstream code. This repository never claims that upstream code is personally owned.
- Before commercial distribution, run dependency/license scanning against the exact lockfile and publish a complete third-party notices bundle.

See [`OWNERSHIP.md`](OWNERSHIP.md) for how authorship is evidenced.
