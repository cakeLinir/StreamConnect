#Requires -Version 7.3
[CmdletBinding()]
param(
    [switch] $Apply,
    [switch] $RotateClosedLogs,
    [string] $TestRoot,
    [datetimeoffset] $TestUtc
)

Set-StrictMode -Version 3
$ErrorActionPreference = 'Stop'

$now = [datetime]::UtcNow
$root = 'C:\HKC\StreamConnect'
$servicePattern = '^(?:hkc-streamconnect-)?(?:gateway|bridge)(?:[.-](?:out|error|stdout|stderr))?\.log$'
$archivePattern = '^\d{8}T\d{6}Z-[a-f0-9]{12}-(?:hkc-streamconnect-)?(?:gateway|bridge)(?:[.-](?:out|error|stdout|stderr))?\.log$'
$caddyPattern = '^(?:caddy-)?streamconnect-access(?:-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(?:\.\d{3})?)?\.log(?:\.gz)?$'
$backupPattern = '^streamconnect-backup-(?<stamp>\d{8}T\d{6}Z)\.zip$'
$reportPattern = '^retention-\d{8}T\d{6}Z-[a-f0-9]{12}\.json$'
$rows = [System.Collections.Generic.List[object]]::new()
$runLock = $null
$replacementLock = $null
$exitCode = 0

function Add-Result([string] $kind, [string] $name, [string] $status, $stamp, $size) {
    $rows.Add([ordered]@{
        kind = $kind
        name = $name
        status = $status
        referenceUtc = if ($null -ne $stamp) { $stamp.ToString('o') } else { $null }
        bytes = $size
    })
}

function Assert-OwnPath([string] $path) {
    $prefix = $root + [IO.Path]::DirectorySeparatorChar
    if (!$path.Equals($root, [StringComparison]::OrdinalIgnoreCase) -and
        !$path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Maintenance path lies outside the StreamConnect root.'
    }
    $candidate = $path
    $ancestors = [System.Collections.Generic.Stack[string]]::new()
    while ($candidate) {
        $ancestors.Push($candidate)
        $candidate = [IO.Path]::GetDirectoryName($candidate)
    }
    foreach ($ancestor in $ancestors) {
        try { $attributes = [IO.File]::GetAttributes($ancestor) }
        catch [IO.FileNotFoundException] { return }
        catch [IO.DirectoryNotFoundException] { return }
        if ($attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw 'Maintenance path contains a symbolic link or reparse point.'
        }
    }
}

function Read-Children([string] $path) {
    Assert-OwnPath $path
    if (!(Test-Path -LiteralPath $path)) { return }
    if (!(Test-Path -LiteralPath $path -PathType Container)) {
        throw 'A maintenance directory is occupied by a file.'
    }
    Get-ChildItem -LiteralPath $path -Force
}

function Is-Link($item) {
    return [bool]($item.Attributes -band [IO.FileAttributes]::ReparsePoint)
}

function Is-SharingFailure([exception] $err) {
    for ($cause = $err; $cause; $cause = $cause.InnerException) {
        if ($cause -is [IO.IOException] -and ($cause.HResult -band 0xffff) -in @(32, 33)) {
            return $true
        }
    }
    return $false
}

function Open-ClosedFile([IO.FileInfo] $item, [switch] $ProtectFromRemoval) {
    Assert-OwnPath $item.FullName
    $sharing = if ($ProtectFromRemoval) { [IO.FileShare]::None } else { [IO.FileShare]::Delete }
    return [IO.File]::Open($item.FullName, [IO.FileMode]::Open, [IO.FileAccess]::Read, $sharing)
}

function Read-Utc($value) {
    if ($value -is [datetime] -and $value.Kind -eq [DateTimeKind]::Utc) { return $value }
    if ($value -isnot [string]) { throw 'Expected a UTC timestamp.' }
    return [datetime]::ParseExact($value, "yyyy-MM-dd'T'HH:mm:ss'Z'", [cultureinfo]::InvariantCulture,
        [Globalization.DateTimeStyles]::AssumeUniversal -bor [Globalization.DateTimeStyles]::AdjustToUniversal)
}

function Read-BackupPlan([string] $path) {
    Assert-OwnPath $path
    $entries = @{}
    if (!(Test-Path -LiteralPath $path)) { return $entries }
    if (!(Test-Path -LiteralPath $path -PathType Leaf) -or (Get-Item -LiteralPath $path).Length -gt 1048576) {
        throw 'Invalid backup approval file.'
    }
    $plan = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json -AsHashtable
    if ($plan.schemaVersion -cne 1 -or $plan.archives -isnot [array]) {
        throw 'Invalid backup approval schema.'
    }
    foreach ($record in $plan.archives) {
        if ($record.name -isnot [string] -or $record.name -cnotmatch $backupPattern -or
            $record.sha256 -isnot [string] -or $record.sha256 -cnotmatch '^[a-f0-9]{64}$' -or
            $record.retire -isnot [bool] -or $entries.ContainsKey($record.name)) {
            throw 'Invalid or duplicate backup approval.'
        }
        $expected = $record.name.Substring('streamconnect-backup-'.Length, 'yyyyMMddTHHmmssZ'.Length)
        $completed = Read-Utc $record.completedAtUtc
        if ($completed -gt $now -or $completed.ToString("yyyyMMdd'T'HHmmss'Z'") -cne $expected) {
            throw 'Completion timestamp disagrees with backup name or clock.'
        }
        $restored = $null
        if ($record.restoreVerifiedAtUtc) {
            $restored = Read-Utc $record.restoreVerifiedAtUtc
            if ($restored -lt $completed -or $restored -gt $now) {
                throw 'Invalid restore verification timestamp.'
            }
        }
        $entries[$record.name] = @{
            completed = $completed
            restored = $restored
            sha256 = $record.sha256
            retire = $record.retire
        }
    }
    return $entries
}

function Test-Archive($file, $record, [IO.FileStream] $stream) {
    if ($file.LastWriteTimeUtc -gt $record.completed -or $stream.Length -le 0) {
        return $false
    }
    $hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)).ToLowerInvariant()
    if ($hash -cne $record.sha256) { return $false }
    $stream.Position = 0
    try {
        $archive = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Read, $true)
        try { return @($archive.Entries | Where-Object { $_.Length -gt 0 }).Count -gt 0 }
        finally { $archive.Dispose() }
    }
    catch [IO.InvalidDataException] { return $false }
}

function Retire-File($file, [string] $kind, [datetime] $stamp, $backup) {
    $stream = $null
    try {
        $stream = Open-ClosedFile $file
        $file.Refresh()
        if (($null -eq $backup -and $file.LastWriteTimeUtc -ne $stamp) -or
            ($null -ne $backup -and !(Test-Archive $file $backup $stream))) {
            Add-Result $kind $file.Name 'changed-or-incomplete' $stamp $file.Length
            return 3
        }
        $length = $file.Length
        if ($Apply) { [IO.File]::Delete($file.FullName) }
        Add-Result $kind $file.Name $(if ($Apply) { 'removed' } else { 'would-remove' }) $stamp $length
        return 0
    }
    catch {
        $blocked = Is-SharingFailure $_.Exception
        Add-Result $kind $file.Name $(if ($blocked) { 'in-use' } else { 'io-error' }) $stamp $null
        if ($blocked) { return 3 }
        return 1
    }
    finally { if ($stream) { $stream.Dispose() } }
}

function Merge-Code([int] $candidate) {
    if ($candidate -eq 1 -or $script:exitCode -eq 0) { $script:exitCode = $candidate }
}

try {
    if (!$IsWindows) { throw 'Windows is required.' }
    if ($TestRoot) {
        $root = [IO.Path]::GetFullPath($TestRoot)
        $temp = [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetFullPath([IO.Path]::GetTempPath()))
        if ([IO.Path]::GetDirectoryName($root) -ine $temp -or [IO.Path]::GetFileName($root) -cnotmatch '^hkc-retention-test-[a-f0-9]{32}$') {
            throw 'Invalid isolated test root.'
        }
        if ($PSBoundParameters.ContainsKey('TestUtc')) { $now = $TestUtc.UtcDateTime }
    }
    elseif ($PSBoundParameters.ContainsKey('TestUtc')) { throw 'A fixed clock requires an isolated test root.' }

    $logs = Join-Path $root 'logs'
    $archivedLogs = Join-Path $logs 'retention-archive'
    $backups = Join-Path $root 'backups'
    $managed = Join-Path $backups 'retention-managed'
    $maintenance = Join-Path $root 'maintenance'
    $reports = Join-Path $maintenance 'reports'
    Assert-OwnPath $root
    if (!(Test-Path -LiteralPath $root -PathType Container)) { throw 'StreamConnect root is absent.' }
    $plan = Read-BackupPlan (Join-Path $maintenance 'retention-backups.json')
    $rootLogs = @(Read-Children $logs)
    $oldLogs = @(Read-Children $archivedLogs)
    $caddyLogs = @(Read-Children (Join-Path $logs 'caddy'))
    $backupRoots = @(Read-Children $backups)
    $archives = @(Read-Children $managed)
    $oldReports = @(Read-Children $reports)
    $cut = $now.AddDays(-14)
}
catch {
    [Console]::Error.WriteLine('Retention cleanup rejected the root, layout or approval metadata.')
    exit 2
}

try {
    if ($Apply) {
        Assert-OwnPath (Join-Path $maintenance 'cleanup.lock')
        [void][IO.Directory]::CreateDirectory($maintenance)
        $runLock = [IO.File]::Open((Join-Path $maintenance 'cleanup.lock'), [IO.FileMode]::OpenOrCreate,
            [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
    }

    foreach ($file in $rootLogs) {
        if ($file -isnot [IO.FileInfo] -or $file.Name -notmatch $servicePattern) { continue }
        if (Is-Link $file) {
            Add-Result 'service-log' $file.Name 'reparse-protected' $null $null
            Merge-Code 3
            continue
        }
        if (!$RotateClosedLogs) {
            Add-Result 'service-log' $file.Name $(if ($file.CreationTimeUtc -le $cut) { 'rotation-due' } else { 'active-name-protected' }) $file.CreationTimeUtc $file.Length
            if ($file.CreationTimeUtc -le $cut) { Merge-Code 3 }
            continue
        }
        $stream = $null
        try {
            $stream = Open-ClosedFile $file
            $file.Refresh()
            $stamp = $file.LastWriteTimeUtc
            $length = $file.Length
            if ($Apply) {
                $name = $now.ToString("yyyyMMdd'T'HHmmss'Z'") + '-' + [guid]::NewGuid().ToString('N').Substring(0, 12) + '-' + $file.Name
                Assert-OwnPath $archivedLogs
                [void][IO.Directory]::CreateDirectory($archivedLogs)
                [IO.File]::Move($file.FullName, (Join-Path $archivedLogs $name), $false)
            }
            Add-Result 'service-log' $file.Name $(if ($Apply) { 'rotated' } else { 'would-rotate' }) $stamp $length
        }
        catch {
            $blocked = Is-SharingFailure $_.Exception
            Add-Result 'service-log' $file.Name $(if ($blocked) { 'in-use' } else { 'io-error' }) $null $null
            if ($blocked) { Merge-Code 3 } else { Merge-Code 1 }
        }
        finally { if ($stream) { $stream.Dispose() } }
    }

    foreach ($group in @(
        @{ files = $oldLogs; pattern = $archivePattern; kind = 'archived-service-log' },
        @{ files = $oldReports; pattern = $reportPattern; kind = 'maintenance-report' }
    )) {
        foreach ($file in $group.files) {
            if ($file -isnot [IO.FileInfo] -or $file.Name -notmatch $group.pattern) { continue }
            if (Is-Link $file) {
                Add-Result $group.kind $file.Name 'reparse-protected' $null $null
                Merge-Code 3
                continue
            }
            if ($file.LastWriteTimeUtc -le $cut) { Merge-Code (Retire-File $file $group.kind $file.LastWriteTimeUtc $null) }
        }
    }

    foreach ($file in $rootLogs + $caddyLogs) {
        if ($file -isnot [IO.FileInfo] -or $file.Name -notmatch $caddyPattern) { continue }
        if (Is-Link $file) { Add-Result 'caddy' $file.Name 'reparse-protected' $null $null; continue }
        $expired = $file.LastWriteTimeUtc -le $now.AddDays(-7)
        Add-Result 'caddy' $file.Name $(if ($expired) { 'inventory-expired' } else { 'inventory' }) $file.LastWriteTimeUtc $file.Length
        if ($expired) { Merge-Code 3 }
    }

    foreach ($item in $backupRoots) {
        if ($item.Name -ieq 'retention-managed') { continue }
        if (Is-Link $item) {
            Add-Result 'legacy-backup' $item.Name 'reparse-protected' $null $null
            Merge-Code 3
            continue
        }
        Add-Result 'legacy-backup' $item.Name 'inventory-needs-completion-evidence' $item.CreationTimeUtc $null
        if ($item.CreationTimeUtc -le $cut) { Merge-Code 3 }
    }

    $eligible = [System.Collections.Generic.List[object]]::new()
    $current = @()
    foreach ($file in $archives) {
        if ($file -is [IO.FileInfo] -and $file.Name -cmatch '^streamconnect-backup-\d{8}T\d{6}Z\.zip\.partial$' -and !(Is-Link $file)) {
            Add-Result 'backup' $file.Name 'incomplete' $file.CreationTimeUtc $file.Length
            if ($file.CreationTimeUtc -le $cut) { Merge-Code 3 }
            continue
        }
        if ($file -isnot [IO.FileInfo] -or $file.Name -cnotmatch $backupPattern) { continue }
        if (Is-Link $file) {
            Add-Result 'backup' $file.Name 'reparse-protected' $null $null
            Merge-Code 3
            continue
        }
        $record = $plan[$file.Name]
        if (!$record) {
            Add-Result 'backup' $file.Name 'awaiting-completion-and-approval' $file.CreationTimeUtc $file.Length
            if ($file.CreationTimeUtc -le $cut) { Merge-Code 3 }
            continue
        }
        if ($record.completed -le $cut -and $record.retire) {
            $eligible.Add($file)
        }
        elseif ($record.completed -le $cut) {
            Add-Result 'backup' $file.Name 'awaiting-retirement-approval' $record.completed $file.Length
            Merge-Code 3
        }
        elseif ($record.restored -and !$record.retire) {
            $current += $file
        }
    }

    if ($eligible.Count) {
        foreach ($file in ($current | Sort-Object { $plan[$_.Name].completed } -Descending)) {
            try {
                $replacementLock = Open-ClosedFile $file -ProtectFromRemoval
                $file.Refresh()
                if (Test-Archive $file $plan[$file.Name] $replacementLock) {
                    Add-Result 'backup' $file.Name 'verified-replacement' $plan[$file.Name].completed $file.Length
                    break
                }
                Add-Result 'backup' $file.Name 'replacement-not-verified' $plan[$file.Name].completed $file.Length
            }
            catch { if (!(Is-SharingFailure $_.Exception)) { Merge-Code 1 } }
            if ($replacementLock) { $replacementLock.Dispose(); $replacementLock = $null }
        }
        foreach ($file in $eligible) {
            $record = $plan[$file.Name]
            if ($replacementLock) { Merge-Code (Retire-File $file 'backup' $record.completed $record) }
            else {
                Add-Result 'backup' $file.Name 'no-current-verified-replacement' $record.completed $file.Length
                Merge-Code 3
            }
        }
    }

    if ($Apply) {
        Assert-OwnPath $reports
        [void][IO.Directory]::CreateDirectory($reports)
        $summary = [ordered]@{ timestampUtc = $now.ToString('o'); exitCode = $exitCode; counts = @(
            $rows | Group-Object { $_.kind + '/' + $_.status } | ForEach-Object { @{ action = $_.Name; count = $_.Count } }
        ) }
        $name = 'retention-' + $now.ToString("yyyyMMdd'T'HHmmss'Z'") + '-' + [guid]::NewGuid().ToString('N').Substring(0, 12) + '.json'
        [IO.File]::WriteAllText((Join-Path $reports $name), ($summary | ConvertTo-Json -Depth 4))
    }
}
catch {
    [Console]::Error.WriteLine('Retention cleanup could not complete a filesystem operation.')
    Merge-Code 1
}
finally {
    if ($replacementLock) { $replacementLock.Dispose() }
    if ($runLock) { $runLock.Dispose() }
}
[ordered]@{ dryRun = !$Apply; timestampUtc = $now.ToString('o'); exitCode = $exitCode; entries = $rows.ToArray() } |
    ConvertTo-Json -Depth 4
exit $exitCode
