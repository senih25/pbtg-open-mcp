$ErrorActionPreference = 'Stop'
$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$RuntimeRoot = Join-Path $env:LOCALAPPDATA 'PersonalBrowserTerminalMCP\core-runtime'
$Template = Join-Path $RuntimeRoot '8595c99d7ae47b399fd77e4c33859a20a1e56901'
$RuntimeName = 'local-normal-profile-browser-coordinate-20261129'
$Target = Join-Path $RuntimeRoot $RuntimeName
$Autostart = Join-Path $env:LOCALAPPDATA 'PersonalBrowserTerminalMCP\core-autostart.ps1'
$Node = Join-Path $env:ProgramFiles 'nodejs\node.exe'
$Port = 47800

if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) {
  throw "PBT Core is still listening on $Port. Stop it before deploying; do not overwrite a running runtime."
}
if (-not (Test-Path (Join-Path $Template 'dist\index.js'))) { throw 'Pinned runtime template is missing' }
if (Test-Path $Target) { throw "Deployment target already exists: $Target; inspect it rather than overwrite it" }

# Preserve the prior runtime. Copy its packaging layout, but use the source tree's tested code and exact dependencies.
$null = New-Item -ItemType Directory -Path $Target -Force
& robocopy $Template $Target /E /COPY:DAT /R:1 /W:1 /XD dist guard node_modules | Out-Null
if ($LASTEXITCODE -ge 8) { throw "Runtime template copy failed: robocopy exit $LASTEXITCODE" }
foreach ($name in @('dist','guard','node_modules')) {
  Copy-Item -LiteralPath (Join-Path $Repo $name) -Destination $Target -Recurse -Force
}
foreach ($name in @('package.json','package-lock.json','README.md','SECURITY.md','LICENSE','NOTICE')) {
  if (Test-Path (Join-Path $Repo $name)) { Copy-Item -LiteralPath (Join-Path $Repo $name) -Destination $Target -Force }
}
$docs = Join-Path $Target 'docs'
New-Item -ItemType Directory -Path $docs -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $Repo 'docs\NORMAL-PROFILE-BROWSER-ROUTING.md') -Destination $docs -Force
Copy-Item -LiteralPath (Join-Path $Repo 'scripts\live-normal-profile-smoke.mjs') -Destination (Join-Path $Target 'scripts') -Force

$commit = (& git -C $Repo rev-parse HEAD).Trim()
$distHash = (Get-FileHash (Join-Path $Target 'dist\index.js') -Algorithm SHA256).Hash
$guardHash = (Get-FileHash (Join-Path $Target 'guard\index.mjs') -Algorithm SHA256).Hash
$info = [ordered]@{
  deployId = $RuntimeName
  sourceCommit = $commit
  workingTreeDirty = $true
  coreVersion = '0.3.0-rc.2'
  guardVersion = '0.2.2'
  browserMode = 'normal-profile-extension'
  distIndexSha256 = $distHash
  guardIndexSha256 = $guardHash
  nodeModulesSource = (Join-Path $Repo 'node_modules')
  createdLocal = (Get-Date).ToString('o')
}
$info | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $Target 'BUILD-INFO.json') -Encoding UTF8

# Update only the runtime pointer. The previous content-addressed runtime remains intact for rollback.
$autostartBackup = $Autostart + '.bak-' + $RuntimeName
if (-not (Test-Path $autostartBackup)) { Copy-Item -LiteralPath $Autostart -Destination $autostartBackup }
$oldRuntimeLine = '$Runtime = Join-Path $env:LOCALAPPDATA ''PersonalBrowserTerminalMCP\core-runtime\local-normal-profile-browser-20261129'''
$newRuntimeLine = '$Runtime = Join-Path $env:LOCALAPPDATA ''PersonalBrowserTerminalMCP\core-runtime\' + $RuntimeName + ''''
$scriptText = Get-Content -LiteralPath $Autostart -Raw
if (-not $scriptText.Contains($oldRuntimeLine)) { throw 'Autostart runtime pointer did not match the expected pinned path; refusing to edit it' }
$scriptText = $scriptText.Replace($oldRuntimeLine, $newRuntimeLine)
Set-Content -LiteralPath $Autostart -Value $scriptText -Encoding UTF8

& $Node --check (Join-Path $Target 'dist\index.js')
if ($LASTEXITCODE -ne 0) { throw 'Deployed Core entry failed Node syntax validation' }
& $Node --check (Join-Path $Target 'dist\extension-tabs.js')
if ($LASTEXITCODE -ne 0) { throw 'Deployed extension bridge adapter failed Node syntax validation' }
Write-Output "Deployed runtime: $Target"
Write-Output "Source commit: $commit (working tree changes included)"
Write-Output "dist/index.js SHA256: $distHash"
Write-Output "Guard SHA256: $guardHash"
