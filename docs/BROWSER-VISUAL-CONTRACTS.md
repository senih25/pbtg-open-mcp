# Browser visual contracts

## Purpose

This suite verifies the browser automation contract exposed by PBT-G. It is deliberately separate from the security E2E suite and does not scan public or customer websites.

The test starts the built PBT Core with its bundled Guard, launches an isolated headless Chrome through the pinned chrome-devtools-mcp 1.17.0, and serves one deterministic HTML fixture from loopback only.

## Coverage

- Desktop viewport: 1280 × 800 CSS pixels.
- Mobile viewport: 390 × 844 CSS pixels, mobile and touch emulation enabled.
- Device-pixel ratio is read from the page; screenshot dimensions are checked against CSS viewport × DPR.
- Responsive breakpoint behavior is checked from computed layout geometry.
- PNG screenshots are decoded and sampled at deterministic coordinates to verify the expected background, primary panel and accent colors.
- The screenshot operation is explicitly approved through the synthetic MCP elicitation handler.
- The PBT-G audit chain is verified before the test passes.

## Run locally

    npm ci
    npm run test:visual

The test removes inherited PBT_* variables from the Core child environment and sets only its temporary policy and isolated browser arguments. It does not attach to a user's normal Chrome profile and does not require the legacy terminal provider.

## CI

The browser-visual job runs on ubuntu-latest and windows-latest with Node 22 after the release gate. It uploads the desktop/mobile PNGs and visual-contract-report.json as seven-day artifacts.

Set PBT_VISUAL_ARTIFACT_DIR to retain evidence outside the temporary fixture workspace. The report records viewport dimensions, DPR, screenshot SHA-256 hashes and audit-chain verification.

## Scope boundary

The suite now compares each captured PNG against a deterministic golden PNG generated from the fixture contract. Geometry is checked against the expected CSS rectangles before pixel comparison. The comparator allows a per-channel delta of 2/255 and at most 0.1% differing pixels; a deliberate 1% mutation probe verifies that material regressions are rejected. Golden PNGs are emitted beside screenshots when PBT_VISUAL_ARTIFACT_DIR is set. This remains a fixture-specific contract, not a baseline library for arbitrary websites.

The CI matrix currently exercises Chromium on Windows and Linux. It does not claim Firefox/WebKit coverage or physical iOS/Android device coverage. Those require separate browser runtimes or a device provider and should be added without coupling them to the core release gate.
