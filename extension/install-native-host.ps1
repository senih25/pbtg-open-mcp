$ErrorActionPreference = "Stop"

# This script changes only the current user's Chrome Native Messaging registration.
# It does NOT install/load the extension, stop/start Core, or change core-autostart.ps1.
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$nativeHostDir = Join-Path $root "native-host"
$hostManifest = Join-Path $nativeHostDir "com.bayankulu.pbt_g.json"
$hostLauncher = Join-Path $nativeHostDir "pbt-g-host.cmd"
$hostEntry = Join-Path $nativeHostDir "pbt-g-native-host.mjs"
$runtime = Join-Path $env:LOCALAPPDATA "PersonalBrowserTerminalMCP\core-runtime\8595c99d7ae47b399fd77e4c33859a20a1e56901"
$nodeExe = Join-Path $env:ProgramFiles "nodejs\node.exe"
$sdkPackage = Join-Path $root "node_modules\@modelcontextprotocol\sdk\package.json"

foreach ($file in @($hostManifest, $hostLauncher, $hostEntry, (Join-Path $runtime "dist\index.js"), (Join-Path $runtime "guard\index.mjs"), $nodeExe, $sdkPackage)) {
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Required file missing: $file" }
}

$sdk = Get-Content -Raw -Path $sdkPackage | ConvertFrom-Json
if ($sdk.version -ne "1.32.1") { throw "Unexpected MCP SDK version: $($sdk.version)" }

$core = Get-Content -Raw -Path (Join-Path $runtime "package.json") | ConvertFrom-Json
$guard = Get-Content -Raw -Path (Join-Path $runtime "guard\package.json") | ConvertFrom-Json
if ($core.version -ne "0.3.0-rc.2") { throw "Unexpected Core version: $($core.version)" }
if ($guard.version -ne "0.2.2") { throw "Unexpected Guard version: $($guard.version)" }

$manifest = Get-Content -Raw -Path $hostManifest | ConvertFrom-Json
if ($manifest.name -ne "com.bayankulu.pbt_g" -or $manifest.type -ne "stdio") { throw "Native host manifest identity/type mismatch" }
if (@($manifest.allowed_origins).Count -ne 1 -or $manifest.allowed_origins[0] -ne "chrome-extension://onfclcamkflejmiocfhnmiefojgmenla/") {
  throw "Native host allowed_origins mismatch"
}
$manifest.path = $hostLauncher
$manifestJson = $manifest | ConvertTo-Json -Depth 5
[System.IO.File]::WriteAllText($hostManifest, $manifestJson, [System.Text.UTF8Encoding]::new($false))

$regPath = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.bayankulu.pbt_g"
$previousValue = $null
$existed = Test-Path $regPath
if ($existed) { $previousValue = (Get-Item -Path $regPath).GetValue("") }

$backupDir = Join-Path $root "registry-backups"
New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupFile = Join-Path $backupDir "native-host-registry-$stamp.json"
$backup = [ordered]@{
  registryPath = $regPath
  existed = $existed
  previousValue = $previousValue
  candidateValue = $hostManifest
  createdAt = (Get-Date).ToUniversalTime().ToString("o")
}
[System.IO.File]::WriteAllText($backupFile, ($backup | ConvertTo-Json -Depth 4), [System.Text.UTF8Encoding]::new($false))

New-Item -Path $regPath -Force | Out-Null
Set-Item -Path $regPath -Value $hostManifest
$actual = (Get-Item -Path $regPath).GetValue("")
if ($actual -ne $hostManifest) { throw "Registry verification failed; backup: $backupFile" }

Write-Host "PBT-G safe Native Host registered for current user."
Write-Host "Core: $($core.version); Guard: PBT-G/$($guard.version); port: 47800"
Write-Host "Extension ID: onfclcamkflejmiocfhnmiefojgmenla"
Write-Host "Registry backup: $backupFile"
Write-Host "Extension load/unload and Core restart were NOT performed."
