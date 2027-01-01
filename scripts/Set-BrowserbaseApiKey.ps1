# Store the Browserbase API key in a user-restricted file without echoing it.
# Run from an interactive PowerShell window under the same Windows identity as PBT-G Core.
$ErrorActionPreference = 'Stop'

$secretDirectory = Join-Path $env:LOCALAPPDATA 'PBT-G\secrets'
$secretFile = Join-Path $secretDirectory 'browserbase-api-key.txt'
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name

New-Item -ItemType Directory -Path $secretDirectory -Force | Out-Null
if (-not (Test-Path -LiteralPath $secretFile -PathType Leaf)) {
    New-Item -ItemType File -Path $secretFile -Force | Out-Null
}

# Disable inherited permissions. Only this user, SYSTEM and local Administrators retain access.
$dirAcl = New-Object System.Security.AccessControl.DirectorySecurity
$dirAcl.SetAccessRuleProtection($true, $false)
$fileAcl = New-Object System.Security.AccessControl.FileSecurity
$fileAcl.SetAccessRuleProtection($true, $false)
$dirInheritance = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
$noInheritance = [System.Security.AccessControl.InheritanceFlags]::None
$propagation = [System.Security.AccessControl.PropagationFlags]::None
$allow = [System.Security.AccessControl.AccessControlType]::Allow
foreach ($principal in @($identity, 'NT AUTHORITY\SYSTEM', 'BUILTIN\Administrators')) {
    $dirRule = New-Object System.Security.AccessControl.FileSystemAccessRule($principal, 'FullControl', $dirInheritance, $propagation, $allow)
    $fileRule = New-Object System.Security.AccessControl.FileSystemAccessRule($principal, 'FullControl', $noInheritance, $propagation, $allow)
    $dirAcl.AddAccessRule($dirRule)
    $fileAcl.AddAccessRule($fileRule)
}
Set-Acl -LiteralPath $secretDirectory -AclObject $dirAcl
Set-Acl -LiteralPath $secretFile -AclObject $fileAcl

$secure = Read-Host 'Paste Browserbase API key (input is hidden)' -AsSecureString
if ($secure.Length -lt 1) { throw 'No key was entered; secret file was not changed.' }
$ptr = [IntPtr]::Zero
try {
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    [System.IO.File]::WriteAllText($secretFile, $plain, (New-Object System.Text.UTF8Encoding($false)))
}
finally {
    if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    if ($null -ne $plain) { $plain = $null }
    if ($null -ne $secure) { $secure.Dispose() }
}

# Reapply and verify restrictive ACLs after the write.
Set-Acl -LiteralPath $secretFile -AclObject $fileAcl
$verify = Get-Acl -LiteralPath $secretFile
$allowed = @($verify.Access | Where-Object { $_.AccessControlType -eq 'Allow' } | ForEach-Object { $_.IdentityReference.Value })
$unexpected = @($allowed | Where-Object { $_ -notin @($identity, 'NT AUTHORITY\SYSTEM', 'BUILTIN\Administrators') })
if ($unexpected.Count -gt 0) { throw 'Unexpected principals can access the Browserbase key file.' }

[pscustomobject]@{
    KeyFile = $secretFile
    KeyPresent = ((Get-Item -LiteralPath $secretFile).Length -gt 0)
    ACLVerified = ($unexpected.Count -eq 0)
    Identity = $identity
} | Format-List
