# PBT-G Local Control — Safe Native Host Candidate

This is an isolated candidate copy. The original untracked `chrome-extension/` source in the repository was not modified.

## Pinned runtime

- Core: `0.3.0-rc.2`
- Guard: `PBT-G/0.2.2`
- Commit: `d3c8e9a75c14c4fcbdcf6920b5c96d9b6db38cd1`
- Runtime: `%LOCALAPPDATA%\PersonalBrowserTerminalMCP\core-runtime\d3c8e9a75c14c4fcbdcf6920b5c96d9b6db38cd1`
- MCP endpoint: `http://127.0.0.1:47800/mcp`

## Security behavior

- Native Messaging accepts only extension origin `chrome-extension://onfclcamkflejmiocfhnmiefojgmenla/`.
- The bearer token is read only by this Native Host from `%USERPROFILE%\.pbt-guard\core-token`; it is not exposed to extension JavaScript.
- The host uses authenticated HTTP status and MCP calls against the pinned loopback endpoint.
- It refuses any Core version or Guard version other than the exact values above.
- Its Start action launches only the pinned Core entry point, with a fixed runtime path and fixed port; it does not execute a configured JavaScript entry or a RUN-N process.
- A running older Core is a hard blocker. The host will not start a second Core or silently accept Guard 0.2.0.
- The installer backs up the current Native Messaging registry value before changing it.

## Candidate files

- `native-host/pbt-g-native-host.mjs`: Native Host bridge.
- `native-host/pbt-g-host.cmd`: absolute Node launcher.
- `native-host/com.bayankulu.pbt_g.json`: Chrome Native Messaging manifest.
- `install-native-host.ps1`: registry registration only; does not load the extension or restart Core.
- `restore-native-host-registry.ps1`: restores the prior registry value from a backup file.
- `SAFE-ROLLOUT-REPORT.md`: test evidence and live-state boundary.

## Controlled rollout order

1. Approve a maintenance window; the current Core is still running with Guard 0.2.0.
2. Update `%LOCALAPPDATA%\PersonalBrowserTerminalMCP\core-autostart.ps1` to the pinned runtime above, retaining the existing Chrome and legacy-provider environment settings.
3. Stop the old Core using its own CLI, then start the pinned Core and verify `version=0.3.0-rc.2` and `guard=PBT-G/0.2.2` on port 47800.
4. Run the healthcheck against the live Core.
5. Run `install-native-host.ps1` from this directory. Keep the generated registry backup.
6. Load the unpacked extension from the repository's `chrome-extension` folder in the intended Chrome profile and verify its ID.
7. Smoke-test popup status/start, MCP connection, tool inventory, a permitted call, a Guard denial, approval flow, and local Ollama model discovery.
8. If any gate fails, restore the prior Native Messaging registry value with `restore-native-host-registry.ps1 -BackupFile <backup>`, restore the prior autostart script, and return to runtime `f971ca5`.

## Current state

No live rollout has been performed. The installer and restore scripts have only been parsed, not executed. The extension has not been loaded. The running Core and registry remain unchanged.
