$ErrorActionPreference = "Stop"
$regPath = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.bayankulu.pbt_g"
if (Test-Path $regPath) {
  Remove-Item -Path $regPath -Recurse -Force
  Write-Host "PBT-G native host registration removed."
} else {
  Write-Host "PBT-G native host registration was not present."
}
