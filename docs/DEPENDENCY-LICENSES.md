# Production dependency license report

Verification date: 2027-01-01 (chrome-devtools-mcp 1.17.0 upgraded from 1.15.0; its license changed from Apache-2.0 to BSD-3-Clause and is preserved in notices/CHROME-DEVTOOLS-MCP-LICENSE.txt). Command: `npx --yes license-checker --production --summary` (502 packages; the upstream MCP servers and their trees are included since they became pinned dependencies).

| SPDX family reported | Count |
|---|---:|
| MIT | 430 |
| ISC | 32 |
| Apache-2.0 | 12 |
| BSD-3-Clause | 7 |
| BSD-2-Clause | 4 |
| BlueOak-1.0.0 | 4 |
| MIT* / (MIT AND Zlib) / 0BSD | 2 / 2 / 2 |
| Python-2.0, Unlicense | 1 each |
| (MIT OR GPL-3.0-or-later), (MIT OR GPL-3.0) | 1 each — `jszip`, `pizzip`: used under MIT |
| Custom | 1 — `buffers@0.1.1`: MIT/X11 per its repository; its package.json has no license field |
| Apache-2.0 AND LGPL-3.0-or-later | 1 — `@img/sharp-<platform>`: prebuilt libvips for `sharp`, a separate package loaded dynamically, not bundled or modified |

No package is GPL-only or AGPL. None of these packages is part of the npm package of this product (they are installed as its dependencies), and none is linked into PBT-G.

The release gate reruns the command against the exact installed lockfile; counts change when dependencies are updated, so the gate must pass on every release. Upstream product notices are preserved in `NOTICE` and `notices/`.
