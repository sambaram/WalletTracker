# ==============================================================================
# CADELYT — Secure Staging pgpass Setup Script
# Target: Windows %APPDATA%\postgresql\pgpass.conf
# Scope: STAGING ONLY (aws-0-ap-southeast-1.pooler.supabase.com:5432:postgres:postgres.zafbemoqtnhtbccubfgu)
# ==============================================================================
#
# IMPORTANT SAFETY PRINCIPLES:
# 1. Strictly dedicated to Staging project ref 'zafbemoqtnhtbccubfgu'.
# 2. Validates %APPDATA% is an existing normal directory and not a reparse point.
# 3. Ensures %APPDATA%\postgresql directory exists and hardens its DACL BEFORE
#    creating or writing pgpass.conf:
#    - Inheritance removed from directory (AreAccessRulesProtected -eq $true).
#    - Current User granted exact Modify rights (0x1301BF / 1245631) without DACL/Owner elevation.
#    - SYSTEM & Administrators granted FullControl (0x1F01FF / 2032127).
#    - Strict rejection of unauthorized identities, Deny ACEs, or inherited rules on directory.
# 4. Creates empty pgpass.conf and hardens its file DACL BEFORE writing any secret:
#    - Inheritance removed from file.
#    - Exactly 3 authorized SIDs (User, SYSTEM, Administrators).
#    - All ACEs are AccessControlType.Allow.
#    - Disallows FullControl, Execute, ChangePermissions, TakeOwnership, or WriteDac.
#    - Exact (R,W) mask verified: 0x12019F / 1180063.
# 5. Full PostgreSQL pgpass parser aligned with src/lib/pgpass-loader.ts:
#    - Accounts for escaped colons (\:) and backslashes (\\).
#    - Evaluates exact matches and wildcard (*) matches across host, port, db, user.
#    - Replaces all existing matching Staging entries with one exact entry.
#    - Preserves comments, blank lines, and entries targeting other hosts/dbs.
#    - Never logs or prints existing or new credential strings.
#    - Rejects malformed lines.
# 6. Reparse point safety:
#    - Rejects symlinks, directory junctions, and reparse points on %APPDATA%, %APPDATA%\postgresql, and pgpass.conf.
# 7. Disposes SecureString and frees BSTR in finally blocks without claiming
#    guaranteed secure memory erasure beyond .NET capabilities.
# 8. Deterministic UTF-8 without BOM encoding matching Node.js fs.readFileSync.
# ==============================================================================

[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"

Write-Host "=== CADELYT: Secure Staging pgpass Setup ===" -ForegroundColor Cyan

# 1. Validate %APPDATA% exists and is a normal directory (not a reparse point)
if (-not $env:APPDATA) {
    Write-Error "[FATAL] APPDATA environment variable is not defined."
    exit 1
}

if (-not (Test-Path -LiteralPath $env:APPDATA)) {
    Write-Error "[FATAL] APPDATA directory does not exist: $env:APPDATA"
    exit 1
}

$appDataItem = Get-Item -LiteralPath $env:APPDATA -Force
if (($appDataItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
    Write-Error "[FATAL] APPDATA path $env:APPDATA is a reparse point / symlink. Aborting for security."
    exit 1
}

$pgDir = Join-Path $env:APPDATA "postgresql"
$pgFile = Join-Path $pgDir "pgpass.conf"

Write-Host "[1/7] Target path: $pgFile"

# 2. Check and reject reparse points on %APPDATA%\postgresql if it already exists
if (Test-Path -LiteralPath $pgDir) {
    $dirItem = Get-Item -LiteralPath $pgDir -Force
    if (($dirItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
        Write-Error "[FATAL] Directory $pgDir is a reparse point / symlink. Aborting for security."
        exit 1
    }
}

$stagingHost = "aws-0-ap-southeast-1.pooler.supabase.com"
$stagingPort = "5432"
$stagingDb = "postgres"
$stagingUser = "postgres.zafbemoqtnhtbccubfgu"

# Helper: Parse pgpass line matching src/lib/pgpass-loader.ts
function Parse-PgpassLine {
    param([string]$Line, [int]$LineNumber)

    $trimmed = $Line.Trim()
    if (-not $trimmed -or $trimmed.StartsWith("#")) {
        return $null
    }

    $fields = [System.Collections.Generic.List[string]]::new()
    $current = [System.Text.StringBuilder]::new()
    $escaped = $false

    for ($i = 0; $i -lt $Line.Length; $i++) {
        $c = $Line[$i]
        if ($escaped) {
            $null = $current.Append($c)
            $escaped = $false
        } elseif ($c -eq '\') {
            $escaped = $true
        } elseif ($c -eq ':') {
            $fields.Add($current.ToString())
            $null = $current.Clear()
        } else {
            $null = $current.Append($c)
        }
    }
    if ($escaped) {
        $null = $current.Append('\')
    }
    $fields.Add($current.ToString())

    if ($fields.Count -ne 5) {
        throw "[FATAL] Malformed entry in pgpass file at line ${LineNumber}: expected 5 colon-separated fields, found $($fields.Count)."
    }

    return [PSCustomObject]@{
        Host = $fields[0]
        Port = $fields[1]
        Database = $fields[2]
        User = $fields[3]
        Password = $fields[4]
        LineNumber = $LineNumber
        RawLine = $Line
    }
}

function Test-FieldMatch {
    param([string]$Pattern, [string]$Actual)
    if ($Pattern -eq "*") { return $true }
    return ($Pattern.ToLowerInvariant() -eq $Actual.ToLowerInvariant())
}

# 3. Inspect existing file and parse lines using src/lib/pgpass-loader.ts semantics
$fileExists = Test-Path -LiteralPath $pgFile
$preservedLines = [System.Collections.Generic.List[string]]::new()
$replacedMatchesCount = 0

if ($fileExists) {
    $fileItem = Get-Item -LiteralPath $pgFile -Force
    if (($fileItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
        Write-Error "[FATAL] File $pgFile is a reparse point / symlink. Aborting for security."
        exit 1
    }

    Write-Host "[NOTICE] Existing pgpass.conf detected. Parsing entries with authoritative loader rules..." -ForegroundColor Yellow
    $rawLines = [System.IO.File]::ReadAllLines($pgFile, [System.Text.Encoding]::UTF8)

    for ($idx = 0; $idx -lt $rawLines.Length; $idx++) {
        $lineNum = $idx + 1
        $raw = $rawLines[$idx]

        $entry = $null
        try {
            $entry = Parse-PgpassLine -Line $raw -LineNumber $lineNum
        } catch {
            Write-Error $_
            exit 1
        }

        if ($null -eq $entry) {
            # Comment or blank line: preserve verbatim
            $preservedLines.Add($raw)
            continue
        }

        # Check if entry matches the Staging query target (exact or wildcard)
        $hMatch = Test-FieldMatch -Pattern $entry.Host -Actual $stagingHost
        $pMatch = ($entry.Port -eq "*") -or ($entry.Port -eq $stagingPort)
        $dMatch = Test-FieldMatch -Pattern $entry.Database -Actual $stagingDb
        $uMatch = Test-FieldMatch -Pattern $entry.User -Actual $stagingUser

        if ($hMatch -and $pMatch -and $dMatch -and $uMatch) {
            $replacedMatchesCount++
        } else {
            # Unrelated entry: preserve verbatim
            $preservedLines.Add($raw)
        }
    }

    if ($replacedMatchesCount -gt 0) {
        Write-Host "[NOTICE] Found $replacedMatchesCount existing matching Staging entry/entries. They will be replaced." -ForegroundColor Yellow
    }
}

# 4. Ensure directory exists and apply strict directory-level ACL hardening
$currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent()
$userSid = $currentUser.User.Value
$systemSid = "S-1-5-18"      # NT AUTHORITY\SYSTEM
$adminsSid = "S-1-5-32-544"   # BUILTIN\Administrators

if (-not (Test-Path -LiteralPath $pgDir)) {
    New-Item -ItemType Directory -Path $pgDir -Force | Out-Null
    Write-Host "[2/7] Created directory: $pgDir"
} else {
    Write-Host "[2/7] Directory verified: $pgDir"
}

# Harden directory DACL: Strip inheritance, grant User Modify (M), SYSTEM Full (F), Admins Full (F)
$dirArgUser = "*${userSid}:(OI)(CI)(M)"
$dirArgSystem = "*${systemSid}:(OI)(CI)(F)"
$dirArgAdmins = "*${adminsSid}:(OI)(CI)(F)"

$dirIcaclsOutput = & icacls.exe $pgDir /inheritance:r /grant:r $dirArgUser $dirArgSystem $dirArgAdmins 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Error "[FATAL] Failed to configure ACL on directory ${pgDir}:`n$dirIcaclsOutput"
    exit 1
}

# 5. Verify directory DACL strictly BEFORE creating/modifying file
Write-Host "[3/7] Verifying directory DACL on ${pgDir}..."
$dirAcl = Get-Acl -LiteralPath $pgDir

if ($dirAcl.AreAccessRulesProtected -ne $true) {
    Write-Error "[FATAL] Directory ACL inheritance check FAILED. Directory still inherits permissions. Aborting."
    exit 1
}

$allowedDirSids = @($userSid, $systemSid, $adminsSid)
$foundDirSids = @{}

# Expected directory rights masks:
# User (M): Modify, Synchronize = 0x1301BF = 1245631
# SYSTEM & Admins (F): FullControl = 0x1F01FF = 2032127
$expectedUserDirRights = 1245631
$expectedAdminDirRights = 2032127

foreach ($access in $dirAcl.Access) {
    if ($access.IsInherited) {
        Write-Error "[FATAL] Inherited ACE detected on directory despite protected DACL. Aborting."
        exit 1
    }

    if ($access.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow) {
        Write-Error "[FATAL] Unexpected non-Allow ACE detected on directory ($($access.AccessControlType)). Deny ACEs prohibited. Aborting."
        exit 1
    }

    $ruleSid = $null
    try {
        $ruleSid = $access.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value
    } catch {
        $ruleSid = $access.IdentityReference.Value
    }

    if ($allowedDirSids -notcontains $ruleSid) {
        Write-Error "[FATAL] Unauthorized identity detected on directory ACL: $($access.IdentityReference.Value) (${ruleSid}). Aborting."
        exit 1
    }

    $foundDirSids[$ruleSid] = $true
    $rightsInt = [int]$access.FileSystemRights

    if ($ruleSid -eq $userSid) {
        if ($rightsInt -ne $expectedUserDirRights) {
            Write-Error "[FATAL] User directory rights mismatch: expected Modify (1245631), got ${rightsInt}. Aborting."
            exit 1
        }
    } else {
        if ($rightsInt -ne $expectedAdminDirRights) {
            Write-Error "[FATAL] Privileged directory rights mismatch for ${ruleSid}: expected FullControl (2032127), got ${rightsInt}. Aborting."
            exit 1
        }
    }
}

foreach ($reqSid in $allowedDirSids) {
    if (-not $foundDirSids[$reqSid]) {
        Write-Error "[FATAL] Required identity (${reqSid}) is missing from directory ACL. Aborting."
        exit 1
    }
}

Write-Host "[3/7] Directory DACL verification PASSED: Protected inheritance, exact SIDs only, user Modify, privileged FullControl." -ForegroundColor Green

# 6. Create empty file if not present
if (-not $fileExists) {
    New-Item -ItemType File -Path $pgFile -Force | Out-Null
    Write-Host "[4/7] Created initial empty credential file."
} else {
    Write-Host "[4/7] Existing file verified for ACL hardening."
}

# 7. Apply hardened Windows DACL to FILE before writing any credential
$fileArgUser = "*${userSid}:(R,W)"
$fileArgSystem = "*${systemSid}:(R,W)"
$fileArgAdmins = "*${adminsSid}:(R,W)"

$fileIcaclsOutput = & icacls.exe $pgFile /inheritance:r /grant:r $fileArgUser $fileArgSystem $fileArgAdmins 2>&1
if ($LASTEXITCODE -ne 0) {
    Write-Error "[FATAL] Failed to configure ACL on pgpass.conf:`n$fileIcaclsOutput"
    exit 1
}

Write-Host "[5/7] Hardened file ACL applied. Verifying effective file DACL..."

# 8. Verify FILE DACL strictly
$fileAcl = Get-Acl -LiteralPath $pgFile

# 8.1 Inheritance must be strictly disabled
if ($fileAcl.AreAccessRulesProtected -ne $true) {
    Write-Error "[FATAL] File ACL inheritance check FAILED. File still inherits permissions. Aborting before writing secret."
    exit 1
}

$allowedFileSids = @($userSid, $systemSid, $adminsSid)
$foundFileSids = @{}

# Exact allowed file mask for icacls (R,W):
# Read, Write, Synchronize = 0x12019F = 1180063
$expectedFileRightsInt = 1180063

foreach ($access in $fileAcl.Access) {
    if ($access.IsInherited) {
        Write-Error "[FATAL] Inherited ACE detected on file despite protected DACL. Aborting."
        exit 1
    }

    if ($access.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow) {
        Write-Error "[FATAL] Unexpected non-Allow ACE detected on file ($($access.AccessControlType)). Deny ACEs are prohibited. Aborting."
        exit 1
    }

    $ruleSid = $null
    try {
        $ruleSid = $access.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value
    } catch {
        $ruleSid = $access.IdentityReference.Value
    }

    if ($allowedFileSids -notcontains $ruleSid) {
        Write-Error "[FATAL] Unauthorized identity detected on file: $($access.IdentityReference.Value) (${ruleSid}). Aborting."
        exit 1
    }

    $foundFileSids[$ruleSid] = $true

    # Exact rights validation
    $actualRightsInt = [int]$access.FileSystemRights
    if ($actualRightsInt -ne $expectedFileRightsInt) {
        Write-Error "[FATAL] Rights mismatch for ${ruleSid}: expected exact (R,W) mask 0x12019F (1180063), got 0x$($actualRightsInt.ToString('X')) ($actualRightsInt). Aborting."
        exit 1
    }
}

foreach ($reqSid in $allowedFileSids) {
    if (-not $foundFileSids[$reqSid]) {
        Write-Error "[FATAL] Required identity (${reqSid}) is missing from file ACL. Aborting."
        exit 1
    }
}

Write-Host "[5/7] File DACL verification PASSED: Protected inheritance, exact authorized SIDs only, exact (R,W) mask 0x12019F verified." -ForegroundColor Green

# 9. Secure prompt for Staging password (no echo, AsSecureString)
Write-Host "[6/7] Ready to configure Staging credential."
Write-Host "Target: ${stagingHost}:${stagingPort}:${stagingDb}:${stagingUser}" -ForegroundColor Cyan

$securePass = Read-Host -Prompt "Enter CADELYT STAGING Database Password" -AsSecureString
if (-not $securePass -or $securePass.Length -eq 0) {
    Write-Error "[FATAL] Password cannot be empty. Aborted."
    exit 1
}

# 10. Unpack in memory, escape pgpass special characters, assemble lines, and write via UTF-8 without BOM
$bstr = [System.IntPtr]::Zero
$plainPass = $null
$escapedPass = $null
$newStagingLine = $null

try {
    $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePass)
    $plainPass = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)

    # Escape backslash first, then colon per libpq pgpass specification
    $escapedPass = $plainPass.Replace('\', '\\').Replace(':', '\:')

    # Format authoritative Staging entry
    $newStagingLine = "${stagingHost}:${stagingPort}:${stagingDb}:${stagingUser}:${escapedPass}"

    # Assemble lines: preserved unrelated lines + new staging line
    $finalLines = [System.Collections.Generic.List[string]]::new()
    foreach ($prev in $preservedLines) {
        $finalLines.Add($prev)
    }
    $finalLines.Add($newStagingLine)

    # Write using UTF-8 without BOM
    $utf8NoBom = [System.Text.UTF8Encoding]::new($false)
    [System.IO.File]::WriteAllLines($pgFile, $finalLines.ToArray(), $utf8NoBom)

    Write-Host "[7/7] Credential written successfully to pgpass.conf." -ForegroundColor Green
} finally {
    # 11. Clean up memory references in finally block as far as .NET allows
    if ($bstr -ne [System.IntPtr]::Zero) {
        [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
        $bstr = [System.IntPtr]::Zero
    }
    $plainPass = $null
    $escapedPass = $null
    $newStagingLine = $null
    if ($securePass -ne $null) {
        $securePass.Dispose()
        $securePass = $null
    }
}

# 12. Final Verification Step: check file existence and ACL only (NEVER print file content)
Write-Host "`n=== Verification Summary ===" -ForegroundColor Cyan
$finalItem = Get-Item -LiteralPath $pgFile
Write-Host "File Exists:       $($finalItem.Exists)"
Write-Host "File Size (bytes): $($finalItem.Length) bytes (content NOT displayed)"
Write-Host "Protected DACL:    $((Get-Acl -LiteralPath $pgFile).AreAccessRulesProtected)"
Write-Host "Configuration complete. pgpass.conf is ready for safe-migration-runner." -ForegroundColor Green
