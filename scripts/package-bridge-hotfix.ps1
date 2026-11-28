[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$version = '0.1.0-beta.2.2'
$baseVersion = '0.1.0-beta.2.1'
$baseCommit = '701f064f28206bd085e9e084514992632479f80f'
$versionFiles = @('package.json', 'package-lock.json', 'apps/bridge/package.json')

Push-Location -LiteralPath (Join-Path $PSScriptRoot '..')
try {
    $repository = (Get-Location).Path
    $commit = & git rev-parse HEAD
    if ($LASTEXITCODE -ne 0) { throw 'Could not read the source commit.' }
    & git merge-base --is-ancestor $baseCommit $commit
    if ($LASTEXITCODE -ne 0) { throw 'The source is not based on the deployed hotfix commit.' }
    $changes = @(& git status --porcelain)
    if ($LASTEXITCODE -ne 0 -or $changes.Count -gt 0) {
        throw 'Package a clean, committed hotfix worktree.'
    }

    & git diff --quiet $baseCommit HEAD -- apps/gateway packages/shared deploy tsconfig.base.json
    if ($LASTEXITCODE -ne 0) { throw 'Gateway, shared, deployment or compiler configuration changed.' }

    foreach ($path in $versionFiles) {
        $previous = @(& git show "${baseCommit}:$path") -join "`n"
        if ($LASTEXITCODE -ne 0) { throw "Could not read the base revision of $path." }
        $current = @(Get-Content -LiteralPath $path) -join "`n"
        if ($current -ceq $previous -or
            $current -cne $previous.Replace('"' + $baseVersion + '"', '"' + $version + '"')) {
            throw "Unexpected changes in $path. Only the release version may change."
        }
    }

    $sourceChanges = @(& git diff --name-status --no-renames $baseCommit HEAD -- apps/bridge)
    if ($LASTEXITCODE -ne 0 -or $sourceChanges.Count -eq 0) {
        throw 'Could not identify Bridge changes.'
    }
    $payload = @($versionFiles)
    foreach ($change in $sourceChanges) {
        if ($change -ceq "M`tapps/bridge/package.json") { continue }
        if ($change -cnotmatch '^[AM]\tapps/bridge/src/(?<source>([A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+)\.ts$') {
            throw 'Unexpected Bridge path or deletion. Review the package layout.'
        }
        $module = 'apps/bridge/dist/' + $Matches.source + '.js'
        $payload += $module, ($module + '.map')
    }
    if ($payload.Count -le $versionFiles.Count) { throw 'No changed Bridge modules found.' }

    & npm.cmd run build --workspace @hkc/streamconnect-shared
    if ($LASTEXITCODE -ne 0) { throw 'Shared build failed.' }
    & npm.cmd run build --workspace @hkc/streamconnect-bridge
    if ($LASTEXITCODE -ne 0) { throw 'Bridge build failed.' }

    $files = @($payload | Sort-Object | ForEach-Object {
        $file = Get-Item -LiteralPath $_
        [ordered]@{
            path = $_
            size = $file.Length
            sha256 = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
        }
    })
    $manifest = [ordered]@{
        version = $version
        baseVersion = $baseVersion
        baseCommit = $baseCommit
        sourceCommit = $commit
        files = $files
    }

    $output = Join-Path $repository ('.release/bridge-hotfix-' + $version + '-' + $commit.Substring(0, 12))
    if (Test-Path -LiteralPath $output) { throw "Output already exists at $output." }
    $null = New-Item -ItemType Directory -Path $output
    $archiveName = "HKC-StreamConnect-Bridge-Hotfix-$version.zip"
    $archivePath = Join-Path $output $archiveName

    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::Open($archivePath, [IO.Compression.ZipArchiveMode]::Create)
    try {
        $writer = [IO.StreamWriter]::new($archive.CreateEntry('hotfix-manifest.json').Open())
        try { $writer.WriteLine(($manifest | ConvertTo-Json -Depth 5)) }
        finally { $writer.Dispose() }

        foreach ($file in $files) {
            $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $archive, (Join-Path $repository $file.path), $file.path)
        }
    }
    finally {
        $archive.Dispose()
    }

    $hash = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash
    "$hash  $archiveName" | Set-Content -LiteralPath (Join-Path $output 'SHA256SUMS.txt') -Encoding ASCII
    Get-Item -LiteralPath $archivePath, (Join-Path $output 'SHA256SUMS.txt')
}
finally {
    Pop-Location
}
