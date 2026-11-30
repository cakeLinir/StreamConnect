#Requires -Version 7.3
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3

$script:scriptFile = (Resolve-Path (Join-Path $PSScriptRoot '../../deploy/maintenance/Invoke-RetentionCleanup.ps1')).Path
$script:pwsh = (Get-Process -Id $PID).Path
$script:now = [datetime]::Parse('2026-11-29T12:00:00Z', [cultureinfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal)
$parent = [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetFullPath([IO.Path]::GetTempPath()))
$script:root = Join-Path $parent ('hkc-retention-test-' + [guid]::NewGuid().ToString('N'))
$cut = $now.AddDays(-14)

function Check([bool] $assertion, [string] $message) {
    if (!$assertion) { throw $message }
    Write-Output "PASS $message"
}

function Put([string] $relative, [datetime] $stamp) {
    $file = Join-Path $root $relative
    [IO.File]::WriteAllText($file, 'synthetic')
    [IO.File]::SetCreationTimeUtc($file, $stamp)
    [IO.File]::SetLastWriteTimeUtc($file, $stamp)
    return $file
}

function Backup([datetime] $completed, [bool] $retire, $restored) {
    $name = 'streamconnect-backup-' + $completed.ToString("yyyyMMdd'T'HHmmss'Z'") + '.zip'
    $file = Join-Path $root "backups/retention-managed/$name"
    $archive = [IO.Compression.ZipFile]::Open($file, [IO.Compression.ZipArchiveMode]::Create)
    try {
        $entry = $archive.CreateEntry('synthetic-recovery.txt')
        $writer = [IO.StreamWriter]::new($entry.Open())
        try { $writer.Write('isolated test only') } finally { $writer.Dispose() }
    }
    finally { $archive.Dispose() }
    [IO.File]::SetLastWriteTimeUtc($file, $completed.AddSeconds(-1))
    return [ordered]@{
        name = $name
        completedAtUtc = $completed.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")
        sha256 = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()
        restoreVerifiedAtUtc = $restored
        retire = $retire
    }
}

function Run-Cleanup([string[]] $extra = @()) {
    $result = & $pwsh -NoProfile -File $scriptFile -TestRoot $root -TestUtc $now.ToString('o') @extra
    $code = $LASTEXITCODE
    return @{ code = $code; report = if ($result) { $result | Out-String | ConvertFrom-Json } else { $null } }
}

function Write-Plan($entries) {
    @{ schemaVersion = 1; archives = @($entries) } | ConvertTo-Json -Depth 4 |
        Set-Content -LiteralPath (Join-Path $root 'maintenance/retention-backups.json')
}

$junction = Join-Path $root 'logs/retention-archive/20260201T000000Z-aaaaaabbbbbb-gateway-error.log'
$folderLink = Join-Path $root 'logs/caddy'
$activeHandle = $null
try {
    foreach ($dir in @('logs/retention-archive', 'backups/retention-managed', 'maintenance/reports', 'outside-policy')) {
        [void][IO.Directory]::CreateDirectory((Join-Path $root $dir))
    }
    $old = Put 'logs/retention-archive/20260201T000000Z-aaaaaaaabbbb-gateway-out.log' $cut
    $recent = Put 'logs/retention-archive/20260201T000000Z-aaaaaaaabbba-gateway-out.log' ($cut.AddSeconds(1))
    $foreign = Put 'logs/retention-archive/20260201T000000Z-aaaaaaaabbbd-discord-bot.log' ($cut.AddDays(-1))
    $currentLog = Put 'logs/bridge-out.log' ($cut.AddSeconds(-1))
    $caddy = Put 'logs/streamconnect-access.log' ($now.AddDays(-7))
    $otherCaddy = Put 'logs/foreign-access.log' ($now.AddDays(-8))
    $oldReport = Put 'maintenance/reports/retention-20260201T000000Z-aaaaaaaaaaaa.json' ($cut.AddSeconds(-1))
    $oldZip = Backup ($cut.AddSeconds(-1)) $true $null
    $youngZip = Backup ($cut.AddSeconds(1)) $false '2026-11-28T00:00:00Z'
    $unapprovedZip = Backup ($cut.AddSeconds(-5)) $false $null
    $oldPath = Join-Path $root ('backups/retention-managed/' + $oldZip.name)
    $youngPath = Join-Path $root ('backups/retention-managed/' + $youngZip.name)
    $unapprovedPath = Join-Path $root ('backups/retention-managed/' + $unapprovedZip.name)
    $incomplete = Put 'backups/retention-managed/streamconnect-backup-20260201T000000Z.zip.partial' ($cut.AddDays(-2))
    $legacy = Join-Path $root 'backups/pre-beta2.1-offline-20261127-020341-504'
    [void][IO.Directory]::CreateDirectory($legacy)
    [IO.Directory]::SetCreationTimeUtc($legacy, $cut.AddDays(-1))
    $legacyData = Put 'backups/pre-beta2.1-offline-20261127-020341-504/tokens.enc' ($cut.AddDays(-1))
    $outsideFile = Put 'outside-policy/keep.txt' ($cut.AddDays(-1))
    New-Item -Path $junction -ItemType Junction -Target (Join-Path $root 'outside-policy') | Out-Null

    Write-Plan @($oldZip, $unapprovedZip)
    $dry = Run-Cleanup
    Check ($dry.report.dryRun -and $dry.code -eq 3 -and (Test-Path -LiteralPath $old)) 'Dry-run has no deletion and flags an unverified replacement'
    Check ('inventory-expired' -in @($dry.report.entries | Where-Object kind -eq 'caddy' | ForEach-Object status)) 'Caddy reaches the seven-day inventory threshold'

    $unverified = Run-Cleanup @('-Apply')
    Check ($unverified.code -eq 3 -and (Test-Path -LiteralPath $oldPath)) 'An approved expired ZIP survives without a verified newer backup'
    Check (!(Test-Path -LiteralPath $old) -and (Test-Path -LiteralPath $recent)) 'Archived logs at the 14-day boundary expire and a file one second younger survives'
    Check (!(Test-Path -LiteralPath $oldReport)) 'Expired aggregate maintenance reports are removed'

    $actualSha = $youngZip.sha256
    $youngZip.sha256 = '0' * 64
    Write-Plan @($oldZip, $youngZip, $unapprovedZip)
    $mismatch = Run-Cleanup @('-Apply')
    Check ($mismatch.code -eq 3 -and (Test-Path -LiteralPath $oldPath)) 'A mismatching replacement hash prevents backup deletion'

    $youngZip.sha256 = $actualSha
    Write-Plan @($oldZip, $youngZip, $unapprovedZip)
    $activeHandle = [IO.File]::Open($currentLog, [IO.FileMode]::Open, [IO.FileAccess]::Write, [IO.FileShare]::ReadWrite)
    $locked = Run-Cleanup @('-Apply', '-RotateClosedLogs')
    Check ($locked.code -eq 3 -and (Test-Path -LiteralPath $currentLog) -and 'in-use' -in @($locked.report.entries | ForEach-Object status)) 'The active writer prevents rotation'
    Check (!(Test-Path -LiteralPath $oldPath) -and (Test-Path -LiteralPath $youngPath)) 'An approved expired backup is removed with the validated newer ZIP protected'
    $activeHandle.Dispose()
    $activeHandle = $null

    $rotated = Run-Cleanup @('-Apply', '-RotateClosedLogs')
    Check (!(Test-Path -LiteralPath $currentLog) -and 'rotated' -in @($rotated.report.entries | ForEach-Object status)) 'A closed service log can rotate with no service operation'
    $again = Run-Cleanup @('-Apply')
    $repeat = Run-Cleanup @('-Apply')
    Check ('removed' -in @($again.report.entries | Where-Object kind -eq 'archived-service-log' | ForEach-Object status)) 'Rotated logs preserve source age'
    Check ('removed' -notin @($repeat.report.entries | ForEach-Object status)) 'A repeated cleanup does not remove additional files'
    Check ((Test-Path -LiteralPath $foreign) -and (Test-Path -LiteralPath $outsideFile) -and (Test-Path -LiteralPath $junction)) 'Foreign files and junctions are preserved'
    Check ((Test-Path -LiteralPath $caddy) -and (Test-Path -LiteralPath $otherCaddy)) 'The Caddy inventory never changes access logs'
    Check ((Test-Path -LiteralPath $incomplete) -and (Test-Path -LiteralPath $legacyData) -and (Test-Path -LiteralPath $unapprovedPath)) 'Incomplete, legacy and unapproved backups are preserved'
    $reports = Get-ChildItem -LiteralPath (Join-Path $root 'maintenance/reports') -File
    Check (@($reports | Where-Object { (Get-Content -LiteralPath $_.FullName -Raw) -match 'streamconnect-backup|bridge-out|outside-policy' }).Count -eq 0) 'Persistent reports contain aggregate action names only'

    New-Item -Path $folderLink -ItemType Junction -Target (Join-Path $root 'outside-policy') | Out-Null
    $unsafe = Run-Cleanup @('-Apply')
    Check ($unsafe.code -eq 2 -and (Test-Path -LiteralPath $outsideFile)) 'A reparse point in the configured layout aborts before mutation'

    [IO.Directory]::Delete($folderLink)
    $lockPath = Join-Path $root 'maintenance/cleanup.lock'
    $activeHandle = [IO.File]::Open($lockPath, [IO.FileMode]::Open, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
    $fault = Run-Cleanup @('-Apply')
    Check ($fault.code -eq 1 -and (Test-Path -LiteralPath $youngPath)) 'Concurrent lock failure returns exit 1 and leaves data intact'
}
finally {
    if ($activeHandle) { $activeHandle.Dispose() }
    foreach ($link in @($junction, $folderLink)) {
        if (Test-Path -LiteralPath $link) { [IO.Directory]::Delete($link) }
    }
    if ((Test-Path -LiteralPath $root -PathType Container) -and
        [IO.Path]::GetDirectoryName($root).Equals($parent, [StringComparison]::OrdinalIgnoreCase) -and
        [IO.Path]::GetFileName($root) -cmatch '^hkc-retention-test-[a-f0-9]{32}$') {
        [IO.Directory]::Delete($root, $true)
    }
}
