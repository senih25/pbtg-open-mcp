# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP.
#
# Runs the 50-tool healthcheck for CI and guarantees a machine-readable artifact even when the
# healthcheck crashes before writing its own JSON report. Exits with the healthcheck exit code.
param(
  [ValidateSet('on', 'off', 'compare')]
  [string]$Mode = 'off',
  [string]$OutFile = 'healthcheck.json'
)

$ErrorActionPreference = 'Continue'
$code = 0
$failure = $null
try {
  & node scripts/healthcheck.mjs --mode $Mode --json $OutFile
  $code = if ($null -eq $LASTEXITCODE) { 1 } else { $LASTEXITCODE }
} catch {
  $failure = $_.Exception.Message
  $code = 1
}

if (-not (Test-Path -LiteralPath $OutFile)) {
  $record = [ordered]@{
    schemaVersion = 1
    status        = 'FAILED'
    mode          = $Mode
    exitCode      = $code
    error         = if ($failure) { $failure } else { 'healthcheck exited without producing a report' }
    timestamp     = (Get-Date).ToUniversalTime().ToString('o')
  }
  $record | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $OutFile -Encoding utf8
}

exit $code
