# PBT-G Chrome Profile Tabs Bridge

## Scope

This change adds a narrow, authenticated bridge from the shared PBT-G Core to the Chrome profile that has the PBT-G extension installed. It does not replace the existing CDP browser provider; it adds explicit profile-tab operations for the extension's own Chrome profile.

## Architecture

1. The Manifest V3 service worker opens a persistent Native Messaging connection to `com.bayankulu.pbt_g`.
2. The Native Host starts an HTTP bridge bound only to `127.0.0.1:47802`.
3. The Core calls that bridge using the existing owner-only PBT-G bearer token.
4. The Native Host relays each request to the extension over the Native Messaging channel.
5. The extension performs the operation with `chrome.tabs` and returns a minimal result.

## Exposed MCP tools

- `extension_tabs_list`
- `extension_tabs_create`
- `extension_tabs_activate`
- `extension_tabs_navigate`
- `extension_tabs_close`

These tools are published only by shared Core mode. The classic stdio server does not advertise them because it does not own a persistent extension bridge.

## Security controls

- Native Host accepts only the pinned extension origin.
- The bridge binds to loopback only and rejects requests carrying an Origin header or an unexpected Host header.
- Every bridge request requires the existing PBT-G bearer token; token comparison is constant-time.
- Request bodies are capped at 16 KiB.
- Navigation accepts only `http:`, `https:` and `about:blank`; script and data URL schemes are rejected.
- Tab mutations are classified as unknown-risk tools in PBT-G, so the standard profile requires explicit client approval and fails closed if approval is unavailable.
- Tab list output is restricted to tab id, title, URL, active state, window id, index and load status. No cookies, storage, page script or arbitrary CDP endpoint is exposed.
- The bridge is not started by the Core itself; the extension must establish the Native Messaging connection.

## Validation performed

- Core TypeScript build.
- Unit tests for tool schemas, token propagation, route selection and error handling.
- Core integration test with a fake authenticated loopback bridge.
- Native Host bridge test covering startup, unauthenticated request rejection, Origin rejection, unsafe URL rejection and a request/response round trip.
- Service worker test covering all five Chrome tabs operations through a mocked Chrome API.
- Native Host and service worker JavaScript syntax checks.
- PBT-G Guard test verifies tab mutations require approval.

## Deployment state

This is a candidate implementation in the isolated worktree `feat/extension-tabs-bridge-20261111` and the extension candidate folder. It has not been activated in the user's live Chrome profile. Activation requires reloading the extension and accepting the newly requested Chrome `tabs` permission. The live Core, Native Host registry, existing Chrome session and live policy have not been changed by this feature work.
