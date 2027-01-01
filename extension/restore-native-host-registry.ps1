param(
  [Parameter(Mandatory = $true)]
  [string]$BackupFile
)
$ErrorActionPreference = "Stop"
if (-not (Test-Path -LiteralPath $BackupFile -PathType Leaf)) { throw "Backup file missing: $BackupFile" }
$backup = Get-Content -Raw -Path $BackupFile | ConvertFrom-Json
if ($backup.registryPath -ne "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.bayankulu.pbt_g") {
  throw "Unexpected registry path in backup"
}
if ($backup.existed -eq $true -and [string]$backup.previousValue) {
  New-Item -Path $backup.registryPath -Force | Out-Null
  Set-Item -Path $backup.registryPath -Value ([string]$backup.previousValue)
  $actual = (Get-Item -Path $backup.registryPath).GetValue("")
  if ($actual -ne [string]$backup.previousValue) { throw "Registry restore verification failed" }
  Write-Host "Previous Native Host registry path restored."
} else {
  if (Test-Path $backup.registryPath) { Remove-Item -Path $backup.registryPath -Force }
  Write-Host "Native Host registry entry removed (it did not exist before the install)."
}
