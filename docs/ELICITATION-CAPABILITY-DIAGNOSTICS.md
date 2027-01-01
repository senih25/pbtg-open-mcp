# PBT-G Elicitation Capability Diagnostics

Status: isolated development branch; NOT deployed to the live PBT Core.
Target: personal-browser-terminal-mcp 0.3.0-rc.2 / MCP TypeScript SDK 1.32.1.

## Implemented

- Detects form and URL elicitation capabilities separately from the initialized MCP client.
- Preserves the MCP compatibility rule: an explicitly present empty elicitation capability object means form-mode support only; URL mode must be explicit.
- Guard's ordinary action approval callback requests form elicitation only when form mode is declared. Missing capability, decline, cancellation, false approval and transport errors fail closed.
- `terminal_get_config` returns only boolean capability metadata under `approvalClient.elicitation`: `declared`, `form`, `url`.
- Shared-core audit logs the capability metadata once, on the first real `tools/list` or `tools/call` request, after MCP initialization. It deliberately does not record capabilities in `session_open`, which fires before the Server SDK has populated the initialized client capabilities.
- URL-mode helper requires an exact host allowlist and HTTPS, rejects userinfo/hash/malformed URLs, and returns `CONSENTED_TO_OPEN_URL` on accept. This status means permission to open the external page only. It is NOT an action approval, owner authentication, signature, attestation, or permission to execute the pending tool.

## Verification

- TypeScript build: PASS.
- Full repository test command: 262 tests, 261 pass, 0 fail, 1 pre-existing platform-conditional skip.
- Focused Core + elicitation run: 42/42 pass.
- `git diff --check`: PASS.
- Tests cover absent, form-only, URL-only, dual, and legacy-empty capabilities; decline/cancel/error; URL host/protocol validation; and per-session Core reporting/audit.

## Not implemented / not claimed

- The running `mcp-auth-proxy.exe` is a binary-only component in the inspected installation; its source project was not present in the checked-out PBT worktree. It has NOT been modified.
- The currently connected `mcp-auth-proxy` capability declaration has NOT been changed or verified to advertise elicitation. This branch only makes PBT detect and report what a client actually declares.
- No independent Approval Host, owner-key enrollment, WebAuthn attestation, remote atomic nonce ledger, trusted action display or externally sealed audit has been deployed.
- URL elicitation is not used as a shortcut around the missing trusted approval authority.
- No live Core restart, Guard policy change, token change, OAuth proxy change, Cloudflare deployment, DNS change or public release was performed.

## Next acceptance work

1. Obtain and review the source/release provenance for `mcp-auth-proxy.exe`.
2. Confirm that the proxy both advertises the exact elicitation modes it supports and safely forwards server-initiated `elicitation/create` requests and client responses without synthesizing user decisions.
3. Verify actual connected-client capability metadata using the new `terminal_get_config` field after a separately reviewed staging build.
4. Only then connect a separately trusted owner Approval Host. Its signed receipt must be action-, device-, session-, client-, policy- and nonce-bound, verified against an independently pinned owner key, consumed in an independently protected durable replay ledger, and anchored by trusted audit.
5. Keep `strict/enforce` and `askFallback=deny` until independent security review and owner-present adversarial tests pass.

Branch: `feat/pbtg-elicitation-capability-diagnostics`
Worktree: `C:\PROJELER\pbt-approval-elicitation-lab`
