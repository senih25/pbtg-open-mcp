# Browserbase provider integration (ADR)

Status: Proposed / implementation branch
Branch: `feat/browserbase-mcp-provider`

## Decision

Keep the existing PBT-G browser tool contract and Guard pipeline. Add Browserbase as an optional, session-scoped remote browser provider in **PBT-G Core**. Keep the Chrome MV3 extension in `pbt-g-browser-agent` as the normal-profile provider. Do not put Browserbase API credentials in the extension, manifest, popup, browser storage, or browser page context.

The `pbt-g-browser-agent` repository is the Chrome extension/runtime and Native Messaging bridge. It is not the place to hold a cloud Browserbase credential or host the public cloud MCP gateway. The browser orchestration layer lives in `personal-browser-terminal-mcp`.

## Why

The existing Core:
- starts and supervises the pinned `chrome-devtools-mcp` browser child;
- merges browser tools into its own MCP surface;
- executes calls through PBT-G Guard;
- gives each Streamable HTTP client its own MCP server/session;
- closes session-owned state when the client session ends.

The extension provider controls the user's normal Chrome profile through `chrome.tabs`, `chrome.scripting`, `chrome.debugger` and the authenticated Native Host bridge. Browserbase controls a remote, isolated cloud browser session. These are separate browser backends and must not be conflated.

## Provider model

Expose Browserbase tools in a distinct namespace first:

- `browserbase_start`
- `browserbase_navigate`
- `browserbase_observe`
- `browserbase_act`
- `browserbase_extract`
- `browserbase_end`

Use the official hosted Streamable HTTP endpoint `https://mcp.browserbase.com/mcp` as an optional upstream MCP client. Authentication must be sent in an HTTP header (`Authorization: Bearer …`), not in a URL, log, tool result, or prompt. The upstream MCP client instance and transport must be created per downstream PBT-G MCP session, not globally shared, so its Streamable HTTP session state and active Browserbase session remain correctly scoped to one PBT-G caller.

The current PBT-G `browser_*` Chrome DevTools tools remain available and unchanged. Do not silently route normal-profile `browser_*` calls to Browserbase. A later provider-selection interface may offer an explicit backend selector, but it must retain the existing tool contracts and permission checks.

## Lifecycle

1. At PBT-G MCP session creation, lazily create one Browserbase MCP client for that downstream session when the provider is configured.
2. Connect using Streamable HTTP with the Browserbase API key passed through the request Authorization header.
3. Discover the upstream tool schemas and publish only the six explicitly supported tools under the `browserbase_*` prefix.
4. Route each `browserbase_*` call through PBT-G Guard before invoking the upstream MCP client.
5. Preserve a single upstream MCP client/transport for all calls made by that downstream PBT-G session. This is required for the upstream active-session context.
6. Require `browserbase_start` before navigate/observe/act/extract. Store only non-secret session metadata needed for lifecycle diagnostics.
7. On downstream MCP session close, call `browserbase_end` if a Browserbase session was started, then close the upstream MCP client/transport. Cleanup must be idempotent and bounded.
8. On transport loss or failed initialization, fail closed. Do not silently fall back to the user's normal Chrome profile or another provider.

## Configuration and secrets

Initial configuration:
- `PBT_BROWSERBASE_MCP_URL` (optional; default `https://mcp.browserbase.com/mcp`)
- `PBT_BROWSERBASE_API_KEY_FILE` (preferred; path to a secret file readable only by the Core service identity)
- `PBT_BROWSERBASE_API_KEY` (temporary development-only fallback; never log its value)

Do not put the key in MCP tool arguments, Copilot topic variables, the extension, repo files, command-line arguments, a URL query string, telemetry, or crash output. Production deployment should replace environment/file injection with the configured secret manager. Restrict this provider to an explicit allowlist of remote hosts; reject redirects and non-HTTPS endpoints.

## Security invariants

- PBT-G Guard remains authoritative and runs before every Browserbase action.
- Existing approval requirements for consequential actions remain unchanged.
- Web page content and Browserbase tool output remain untrusted input.
- No bypass to Chrome extension, CDP, or another provider after a Guard/site-policy denial.
- Never expose cookies, bearer tokens, API keys, session secrets or raw authorization headers.
- Browserbase sessions are isolated per PBT-G MCP client session.
- Browserbase session creation, end, timeouts and failures are recorded as sanitized audit events.
- Data retention and Browserbase region/project policy must be documented before commercial release.

## Important upstream compatibility issue

A public Browserbase issue reports the same failure pattern observed in the earlier Copilot Studio experiments: hosted MCP `start` succeeds, but subsequent `navigate` / `observe` calls from a ChatGPT custom app return `No active session`. The issue remains open. The PBT-G adapter must therefore keep one persistent Streamable HTTP client transport per downstream MCP session and verify that calls retain the same upstream MCP session. This design is a mitigation to test, not a claim that the upstream issue is resolved.

Reference: https://github.com/browserbase/mcp-server-browserbase/issues/191

## Test plan

Unit tests (no real API key):
- configuration validation and secret redaction;
- exact tool allowlist and prefix mapping;
- per-downstream-session client isolation;
- no page operations before successful start;
- upstream transport reuse across all calls;
- end called once during session cleanup;
- failed start blocks subsequent calls;
- no fallback to Chrome after Browserbase failure;
- Guard is invoked for every Browserbase tool;
- redirects, non-HTTPS URLs, unexpected hosts and malformed upstream schemas are rejected.

Live integration test (dedicated Browserbase project):
1. Connect one PBT-G client session and call `browserbase_start`.
2. Call `browserbase_navigate` to `https://example.com` using the same PBT-G session.
3. Call `browserbase_observe` and `browserbase_extract`.
4. Verify title and H1 are returned from the same Browserbase session in the Browserbase dashboard.
5. Create a second PBT-G client session and verify it cannot reuse the first session's active browser state.
6. Close the first client session and verify its Browserbase session is ended.
7. Repeat with a denied Guard action and verify there is no fallback or retry.

## Rollout

Do not enable the provider by default. Ship behind explicit configuration, run unit tests and the live integration test, then expose the provider to Copilot Studio only after the PBT-G MCP endpoint is deployed behind the existing authenticated control-plane/gateway. The current Core loopback endpoint is not a public Copilot Studio endpoint and must not be exposed directly to the Internet.

## Non-goals

- Moving Browserbase credentials into the Chrome extension.
- Replacing the normal-profile Chrome extension provider.
- Weakening PBT-G Guard, approvals, site permissions or session isolation.
- Claiming SaaS billing, licensing, quotas or marketplace readiness.
