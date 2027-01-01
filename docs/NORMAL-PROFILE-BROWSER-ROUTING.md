# Normal Chrome profile browser routing

## Scope

In shared Core mode, browser tools can be dispatched through the PBT-G Local Control extension bridge instead of the separate Chrome DevTools MCP browser child. This binds `browser_*` calls to the Chrome profile where PBT-G Local Control is installed and connected.

The supported live extension bridge exposes `POST /browser` on `127.0.0.1:47802` and accepts `{ "tool": "browser_<name>", "arguments": { ... } }`. The bridge uses the existing owner-only Core bearer token and extension Native Messaging connection. No remote-debugging TCP port is required for normal-profile tab access.

## Requirements and activation

- Shared Core mode (`personal-browser-terminal-mcp core`).
- Set `PBT_BROWSER_MODE=normal-profile-extension`. The default remains `cdp` for compatibility and test isolation.
- A compatible PBT-G Local Control extension/native-host deployment with the normal-profile browser runtime and `/browser` bridge (the verified local deployment is extension 0.6.1).
- The extension's Native Messaging bridge must be connected and listening on the configured bridge port.
- For DOM/script tools, the extension's global DOM access switch and Chrome host permission for the target site must be granted. The extension's popup controls these permissions.
- Chrome's `debugger` permission must be accepted by the user. PBT-G does not grant Chrome permissions itself.

## Dispatch and policy

- Tool descriptors and input schemas remain sourced from the pinned Chrome DevTools MCP provider.
- In shared Core mode with normal-profile mode enabled, `browser_*` calls are sent to the extension bridge; the dedicated browser child remains available for descriptor/resource discovery.
- The hardened coordinate-input tools intentionally remain on the dedicated CDP validation path, which performs hit-testing and geometry checks. Core does not use the extension adapter's direct coordinate methods.
- Every call still passes through PBT-G Guard and the shared session router before dispatch.
- `browser_new_page` structured `pageId` results are recognized by the session router, so pages created by a session remain owned by that session.
- Manual trace cleanup is routed back through the extension profile.
- Extension results are URL-sanitized by Core; Guard redacts secrets and marks page-derived output as untrusted where applicable.
- Existing user tabs remain unowned until opened by a PBT session; session ownership does not turn the shared profile into a confidentiality boundary.

## Known adapter limits

The extension runtime is an extension-native adapter, not a byte-for-byte replica of every upstream DevTools implementation. The deployed runtime documents limited adapters for Lighthouse, Performance Insights and accessibility snapshots; console/network history begins when the extension enables the relevant debugger domain. See the active extension's `README-50-TOOL-BRIDGE.md` for its current inventory and boundaries.

## Verification

The Core integration test uses an authenticated loopback bridge fixture and confirms that `browser_list_pages` reaches `/browser`. A live read-only call to the connected extension bridge also returned the normal Chrome profile's current tab list. The full local release gate is still required before publishing a package.

Post-deploy live check: `node scripts/live-normal-profile-smoke.mjs`. It verifies the Core mode, published browser tool inventory and normal-profile tab list without reading page contents.
