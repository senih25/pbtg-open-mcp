# Browserbase provider setup

## Current implementation status

The optional Browserbase provider is implemented in PBT-G Core on the feature branch. It is disabled when no API key is configured. The existing Chrome DevTools provider and extension-tab provider remain unchanged.

Published tools when enabled:

- `browserbase_start`
- `browserbase_navigate`
- `browserbase_observe`
- `browserbase_act`
- `browserbase_extract`
- `browserbase_end`

## Configure the Core service

The provider reads configuration from the Core process environment:

- `PBT_BROWSERBASE_MCP_URL` — optional; defaults to `https://mcp.browserbase.com/mcp`. Only this exact HTTPS host/path is accepted.
- `PBT_BROWSERBASE_API_KEY_FILE` — recommended; absolute path to a UTF-8 file containing the Browserbase API key.
- `PBT_BROWSERBASE_API_KEY` — development-only fallback. Do not use it in a shared or production environment.

The API key is sent to Browserbase as an HTTP `Authorization: Bearer` header. It is never added to a URL, MCP tool arguments, browser page, extension storage, or logs.

### Windows example

Create a secret file in a directory accessible only to the Windows identity that runs PBT-G Core. Apply a restrictive ACL using the Windows security tools, then set the environment variable for the Core service identity:

```powershell
$env:PBT_BROWSERBASE_API_KEY_FILE = 'C:\ProgramData\PBT-G\secrets\browserbase-api-key.txt'
$env:PBT_BROWSERBASE_MCP_URL = 'https://mcp.browserbase.com/mcp'
```

Do not put the API key itself in the command line or commit the secret file. Restart PBT-G Core after changing its environment.

## MCP session behavior

Each downstream PBT-G MCP client session gets its own Browserbase Streamable HTTP client and transport. The same upstream transport is reused for every Browserbase tool call in that session. This preserves the upstream MCP session context across `start`, navigation, observation, interaction, extraction and `end`.

A page operation is refused until `browserbase_start` succeeds. When the downstream MCP session ends, PBT-G drains pending Browserbase calls, ends an active Browserbase browser session, and closes the upstream MCP transport. A second downstream MCP client cannot reuse the first client's Browserbase session.

Every Browserbase tool call is routed through PBT-G Guard. Browserbase page output is tagged as untrusted web content. A Guard denial does not fall back to the user's normal Chrome profile.

## Verification

Run:

```powershell
npm ci
npm run typecheck
npm test
```

The automated Browserbase provider tests use a mock MCP client; they do not consume a Browserbase API key or create a cloud session.

A live integration test still must be performed against a dedicated Browserbase project before enabling this provider for users:
1. Start a fresh PBT-G MCP client session.
2. Call `browserbase_start`.
3. Navigate to `https://example.com`.
4. Observe and extract the main heading.
5. Confirm the calls use the same Browserbase session in the Browserbase dashboard.
6. Open a second PBT-G MCP client session and confirm it has isolated state.
7. Close the first MCP client session and confirm its Browserbase session ends.

## Deployment boundary

The current PBT-G Core endpoint is loopback-only and must not be exposed directly to the Internet. For Copilot Studio or hosted ChatGPT clients, deploy the MCP endpoint behind the authenticated PBT-G gateway with per-user authentication, authorization, quotas and audit controls.

The Browserbase hosted-MCP `No active session` report remains an upstream compatibility risk. The per-client persistent transport is the integration strategy to validate; it is not a claim that Browserbase has fixed that issue.
