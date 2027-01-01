# Upstream compatibility report — chrome-devtools-mcp 1.17.0

Date: 2027-01-01. Scope: Dependabot PR #1 (`chrome-devtools-mcp` 1.15.0 → 1.17.0) technical acceptance.

## License change

| Version | License | Copyright |
|---|---|---|
| 1.15.0 | Apache-2.0 | Google LLC and contributors |
| 1.17.0 | BSD-3-Clause | The Chromium Authors |

The full BSD-3-Clause text is preserved in `notices/CHROME-DEVTOOLS-MCP-LICENSE.txt`, `NOTICE`,
`docs/LICENSING.md` and `docs/DEPENDENCY-LICENSES.md` were updated.

## Tool inventory (MCP `tools/list`, headless isolated)

| Metric | 1.15.0 | 1.17.0 |
|---|---:|---:|
| Browser tools | 33 | 38 |
| Added | — | `get_devtools_comments`, `open_devtools`, `performance_analyze_custom_track`, `resolve_devtools_comment`, `reveal_in_devtools` |
| Removed | — | none |
| Input schema changes | — | `screencast_start` (new optional fields; backward compatible) |
| Annotation changes | — | none |

## Risk classification (PBT-G)

| New tool | Upstream hint | PBT-G class | Rationale |
|---|---|---|---|
| `get_devtools_comments` | readOnly | `read` + web content | Reads page/DevTools comment threads; output treated as untrusted web content. |
| `performance_analyze_custom_track` | readOnly | `read` | Read-only performance analysis. |
| `open_devtools` | readOnly | `browser_act` | Opens the DevTools UI for a page. |
| `reveal_in_devtools` | readOnly | `browser_act` | Navigates DevTools UI to a request/node. |
| `resolve_devtools_comment` | non-readOnly | `browser_act` | Sends a reply into a comment thread (browser write action). |

Upstream annotations are never trusted for classification; unknown tools remain `unknown` (`ask` /
`askFallback=deny`), so a future tool cannot auto-allow itself.

## Verification

- `npm ci`, `npm run build`, `npm test`, `npm run check:licenses`, `npm run check:dependency-licenses`,
  `npm run check:security`, `node scripts/release-check.mjs`, `npm run check:consumer-audit` on the PR.
- Guarded E2E/visual/live checks run in `pbt-guard-pro` CI with the new upstream pin.
