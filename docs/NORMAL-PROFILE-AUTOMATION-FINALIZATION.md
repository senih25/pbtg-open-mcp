# Normal-profile browser automation finalization

## Core routing

The Core router now sends **all** `browser_*` tools to the authenticated extension bridge when `PBT_BROWSER_MODE=normal-profile-extension`, including `browser_click_at`, `browser_pointer`, and `browser_drag_at`. The dedicated-CDP coordinate adapter remains the route for dedicated-CDP mode only. Guard and session ownership remain in front of the extension dispatch.

Regression coverage in `test/core.test.mjs` creates an extension-owned page and verifies that all three coordinate tools are dispatched through the extension bridge.

## Active Chrome extension 0.6.1 changes

The unpacked extension loaded by Chrome Profile 18 is at:

`C:\PROJELER\PBT-G-native-host-safe-work-20261111\work`

Changes in the active extension directory:

- `browser-runtime.js`: validate finite CSS viewport coordinates and bounds, reject unsupported visual viewport transforms, focus the target tab/window before input, track pointer button state, and release the mouse after drag failures.
- `service-worker.js`: preserve `source=core-broker` and `decisionToken` for authenticated approval decisions; other RPC payloads remain allowlisted.
- `sidepanel.js`: queue concurrent approval requests, show tool/session context, send the broker decision token, and dismiss expired/closed requests.
- Tests cover viewport rejection, trusted click/drag dispatch semantics, release behavior, DOM permission policy, and broker payload forwarding.

## Validation

- Core `npm test`: 286 PASS, 0 FAIL, 1 SKIP.
- Active extension `npm test`: 15 PASS, 0 FAIL.
- Core normal-profile bridge regression: PASS, including coordinate tool routing.
- Live normal-profile smoke: PASS; 33 browser tools, 5 tabs observed, extension bridge reachable.
- Core deployed at `local-normal-profile-browser-coordinate-20261129`, SHA-256 `5A9620563AE023965FF7DF96BB369A3B5EF5FEDA7F219CFC0523FEA8C096FB42`.
- Core restarted and status verified: 0.3.0-rc.2, PBT-G/0.2.2, `normal-profile-extension`, ready.

## Live end-to-end prerequisite

The extension files are updated on disk, but Chrome has not been reloaded from `chrome://extensions` because PBT-G cannot automate Chrome's protected extensions page. The extension must be manually reloaded, then the user must enable PBT-G DOM access and grant the relevant site permission through its UI. Without that user-granted access, DOM and coordinate actions fail closed. No permission or Guard policy was bypassed.

The live coordinate smoke script is `scripts/live-normal-profile-coordinate-smoke.mjs`; run it after reloading the extension and granting the test page access. A live page-level trusted click/drag has not yet been confirmed in the current extension session.
