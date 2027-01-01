# PBT-G Local Control 0.4.1 — Extension Tabs Bridge

## Build and install prerequisites

- Windows
- Node.js 20 or newer
- Chrome with the PBT-G extension ID `onfclcamkflejmiocfhnmiefojgmenla`
- PBT-G Core `0.3.0-rc.2` and Guard `0.2.2` installed in the pinned runtime

From this directory, run:

```powershell
npm ci
node --check .\service-worker.js
node --check .\native-host\pbt-g-native-host.mjs
node --test .\test-service-worker-bridge.mjs
node .\test-extension-tabs-bridge.mjs
```

Then register the Native Host (the script changes only the current user's Chrome Native Messaging registry value):

```powershell
.\install-native-host.ps1
```

Load or reload this directory as an unpacked extension in `chrome://extensions`. Chrome will request the `tabs` permission. The permission is needed to enumerate and operate tabs in this Chrome profile. Do not approve it unless the user explicitly intends to enable Profile 18 tab control.

## Core tools

The shared Core exposes `extension_tabs_list`, `extension_tabs_create`, `extension_tabs_activate`, `extension_tabs_navigate` and `extension_tabs_close`. Mutations require Guard approval under the standard policy. Stdio-only mode does not advertise these tools.

The Native Host bridge listens only on `127.0.0.1:47802`, requires the existing PBT-G bearer token, rejects browser Origin headers, and only accepts the supported tab operations. Navigation is restricted to HTTP(S) and `about:blank`.

## Rollback

Use `restore-native-host-registry.ps1` to restore the previous Native Messaging registry value from a backup. Unload or disable the unpacked extension in Chrome to stop the persistent Native Messaging connection. This bridge does not change the Core policy or CDP profile.
