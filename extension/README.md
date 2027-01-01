# PBT-G Local Control Chrome Extension

Manifest V3 custom Chrome extension for local PBT-G control and a guarded local AI workspace.

## v0.4 workspace

- Side panel chat backed by local Ollama models; no cloud API key is required.
- Tool-capable local models are discovered automatically.
- The Chat agent can use the full tool inventory published by the running PBT-G MCP session.
- The Tools tab exposes the same inventory for explicit manual JSON calls.
- PBT-G elicitation approvals are rendered inside the side panel.
- Status remains available in the popup and workspace.
- The default balanced model preference is `qwen3:4b-instruct`, with other installed tool-capable models selectable.

## Security model

- The extension never reads or stores the PBT-G bearer token.
- Browser JavaScript does not connect directly to the PBT-G HTTP endpoint.
- Chrome Native Messaging is the extension-to-host bridge.
- The native host accepts only the fixed extension origin.
- The bearer token is read only by the local native host and used only for the loopback MCP core.
- Chat and manual tool calls both execute through the PBT-G MCP client.
- PBT-G policy, approval, redaction, session ownership and audit remain authoritative.
- A denied/blocked tool call is returned to the agent; the agent is instructed not to bypass it.
- Web/tool output is treated as untrusted data.

## Local model

The workspace uses an already installed Ollama service on `127.0.0.1:11434`.
Only models reporting Ollama's `tools` capability are offered in the model picker.

The extension does not install models automatically and does not download a model without the user's action.

## Install / update

1. Build PBT-G from the repository root: `npm run build`.
2. Run `extension\\install-native-host.ps1` once if the native host was never registered.
3. Open `chrome://extensions`.
4. Enable Developer mode.
5. Select **Load unpacked** and choose this `extension` directory, or press **Reload** if already loaded.
6. Open the popup and select **Workspace Aç**.

Expected unpacked extension ID: `onfclcamkflejmiocfhnmiefojgmenla`.

## Remove

Remove the unpacked extension in Chrome, then run `extension\\uninstall-native-host.ps1`.

## Scope

This is a local custom extension surface, not a Chrome Web Store publication package.


## Runtime compatibility (0.4.2)

The Native Host pins the local Core runtime to source commit `8595c99d7ae47b399fd77e4c33859a20a1e56901`. That runtime reports Core `0.3.0-rc.2` and PBT-G `0.2.2`. Keep the runtime directory, host pin, and `guard/index.mjs` build from the same source commit; do not silently edit an installed pinned runtime in place. The previous runtime is retained for rollback.
