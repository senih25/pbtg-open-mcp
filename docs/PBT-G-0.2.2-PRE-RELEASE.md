# PBT-G 0.2.2 - Internal release candidate

Date: 2026-11-10
Status: candidate prepared; not signed, tagged, merged, or released
Component: personal-browser-terminal-guard (proprietary, private package)
Repository: senih25/personal-browser-terminal-mcp

## Candidate scope

- Effective-policy summary schema V2, obtained synchronously from the same immutable in-memory Guard instance used for tool execution.
- Core /status forwarding with strict host-side schema validation and allowlisting.
- Fail-closed behavior for unavailable, malformed, incomplete, unsupported, or provenance-unverified summaries.
- SHA-256 fingerprint scope effective-enforcement-policy-v2, covering normalized effective policy and enforcement-model semantics, including tool risk classification, path and command rules, redaction, untrusted-content handling, output sanitization, implementation functions, and relevant runtime and path semantics.
- Audit destination and audit records are excluded from the enforcement fingerprint.
- Unknown tools are explicitly classified as unknown; upstream readOnlyHint metadata does not grant access. Unknown tools require approval unless explicitly classified by policy.
- Maintainer attestation of the V2 semantic inventory was recorded before activation.

## Local verification evidence

- Full release gate: npm run check:release - PASS.
- Repository tests: 271 passed, 0 failed, 1 skipped.
- TypeScript typecheck and build: PASS.
- Product and dependency license checks: PASS.
- npm audit --audit-level=high: 0 vulnerabilities.
- Release artifact and consumer audit: PASS.
- git diff --check: PASS, with an existing LF-to-CRLF warning in test/core.test.mjs.
- Live Core on the development machine: ready, endpoint http://127.0.0.1:47800/mcp.
- Live Guard summary verified as V2 with available=true, schemaVersion=2, source=in-memory-guard-instance, askFallback=deny, and fingerprint scope effective-enforcement-policy-v2.
- Live MCP acceptance: initialize and tools/list succeeded; representative allow, ask/fallback-deny, and protected-path deny calls behaved as expected.
- Real Chrome and Desktop Commander E2E: npm run test:e2e - PASS (1 test). Browser artifact output requires explicit elicitation approval even inside the workspace; the E2E verifies both fallback-deny and approved success paths.
- Audit chain integrity verified: 72,191 entries at the final verification checkpoint.

## Version and rollout boundary

The Guard package metadata and fingerprint engine revision are prepared as 0.2.2 and pbt-g-0.2.2-enforcement-model-6 on disk. The currently running Core process has not been restarted for this candidate and continues to report its previously loaded PBT-G/0.2.0 instance and its corresponding V2 fingerprint. Do not interpret the candidate metadata on disk as proof that 0.2.2 is active in the running process.

PBT-G is proprietary and guard/package.json remains private=true with an explicit prepublishOnly prohibition. It must not be published as an npm package. This candidate is an internal versioned component of the PBT Core release process.

## Outstanding release gates

1. Run an independent code review against the exact candidate diff, not the unrelated historical PR #21.
2. Complete review of this isolated release branch and its pull request.
3. Run remote CI on the exact candidate commit, including supported OS and Node matrix and live Chrome/PBT-G end-to-end jobs.
4. Re-run the complete release gate after any review-driven code changes.
5. Produce a signed commit/tag and provenance only after all checks pass.
6. Obtain separate explicit approval for any production Core restart/rollout, merge, or release action.

## Not performed

No merge, signed tag, GitHub Release, npm publication, deployment, or production restart was performed for the 0.2.2 candidate. Existing unrelated untracked files and working-tree changes were preserved.
