#requires -Version 7.3
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
$release = '0.1.0-beta.4'
$candidate = "$release-rc.2"
$baseCommit = 'b0ab72efe2198657c15da7997b492d3f49236da5'
$gatewayBaseCommit = 'a317bef403cb8d800a3743917190c09a98de9484'
$metadataPaths = @('package.json', 'package-lock.json', 'apps/gateway/package.json')
$manifestName = 'deployment-manifest.json'
$zipName = "HKC-StreamConnect-Backend-$candidate.zip"
$timestamp = [DateTimeOffset]::new(2020, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
$output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)

function Read-BaselineJson([string]$Path) {
    $json = & git show "${baseCommit}:$Path"
    if ($LASTEXITCODE -ne 0) { throw "Could not read baseline file $Path." }
    return ($json -join "`n" | ConvertFrom-Json -AsHashtable)
}

function Write-ReleaseText([string]$Path, [string]$Content) {
    [IO.File]::WriteAllText($Path, $Content.Replace("`r`n", "`n"))
}

Push-Location -LiteralPath (Join-Path $PSScriptRoot '..')
try {
    $sourceCommit = & git rev-parse HEAD
    if ($LASTEXITCODE -ne 0) { throw 'Could not read the source commit.' }
    & git merge-base --is-ancestor $baseCommit $sourceCommit
    if ($LASTEXITCODE -ne 0) { throw 'Source is not based on the Beta.2.2 production application baseline.' }
    $changes = @(& git status --porcelain)
    if ($LASTEXITCODE -ne 0 -or $changes.Count -gt 0) {
        throw 'Package a clean, committed worktree.'
    }
    if (Test-Path -LiteralPath $output) { throw "Output already exists at $output." }

    & git diff --quiet $gatewayBaseCommit $baseCommit -- apps/gateway packages/shared
    if ($LASTEXITCODE -ne 0) { throw 'Beta.2 Gateway or Shared content differs at the composite baseline.' }
    & git diff --quiet $baseCommit $sourceCommit -- apps/bridge packages/shared deploy tsconfig.base.json ':(exclude)deploy/maintenance'
    if ($LASTEXITCODE -ne 0) { throw 'Bridge, Shared, deployment or build configuration changed. Review the overlay.' }

    foreach ($path in $metadataPaths) {
        $baseline = Read-BaselineJson $path
        $current = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json -AsHashtable
        $expectedVersion = if ($path -ceq 'apps/gateway/package.json') { $candidate } else { $release }
        if ($current.version -cne $expectedVersion) { throw "Unexpected release version in $path." }
        $current.version = $baseline.version
        if ($path -ceq 'package.json') {
            $current.description = $baseline.description
        }
        if ($path -ceq 'package-lock.json') {
            foreach ($workspace in @('', 'apps/gateway')) {
                $expectedLocked = if ($workspace -ceq 'apps/gateway') { $candidate } else { $release }
                if ($current.packages[$workspace].version -cne $expectedLocked) {
                    throw "Unexpected locked version in workspace '$workspace'."
                }
                $current.packages[$workspace].version = $baseline.packages[$workspace].version
            }
        }
        if (($current | ConvertTo-Json -Depth 20 -Compress) -cne
            ($baseline | ConvertTo-Json -Depth 20 -Compress)) {
            throw "Unexpected changes in $path. Verify dependency and package compatibility before packaging."
        }
    }

    $sourceChanges = @(& git diff --name-status --no-renames $baseCommit $sourceCommit -- apps/gateway)
    if ($LASTEXITCODE -ne 0) { throw 'Could not identify Gateway changes.' }
    $modules = @(foreach ($change in $sourceChanges) {
        if ($change -ceq "M`tapps/gateway/package.json") { continue }
        if ($change -cnotmatch '^[AM]\tapps/gateway/src/(?<module>([A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+)\.ts$') {
            throw "Unsupported Gateway path or deletion: $change"
        }
        "$($Matches.module).js"
    })
    if ($modules.Count -eq 0) { throw 'No changed Gateway modules found.' }

    $scratch = [IO.Directory]::CreateTempSubdirectory('streamconnect-backend-').FullName
    try {
        $buildOutput = Join-Path $scratch 'dist'
        $staging = Join-Path $scratch 'staging'
        $null = New-Item -ItemType Directory -Path $staging
        & npm.cmd run build --workspace @hkc/streamconnect-shared
        if ($LASTEXITCODE -ne 0) { throw 'Shared build failed.' }
        & npm.cmd run build --workspace @hkc/streamconnect-gateway -- --outDir $buildOutput --sourceMap false --declaration false --newLine lf
        if ($LASTEXITCODE -ne 0) { throw 'Gateway build failed.' }

        $payload = @{}
        foreach ($path in $metadataPaths) {
            $stagedFile = Join-Path $staging $path
            $null = New-Item -ItemType Directory -Path (Split-Path $stagedFile -Parent) -Force
            Write-ReleaseText $stagedFile (Get-Content -LiteralPath $path -Raw)
            $payload[$path] = $stagedFile
        }
        foreach ($module in $modules) {
            $payload["apps/gateway/dist/$module"] = Join-Path $buildOutput $module
        }
        $files = @($payload.Keys | Sort-Object -CaseSensitive | ForEach-Object {
            $file = Get-Item -LiteralPath $payload[$_]
            [ordered]@{
                path = $_
                size = $file.Length
                sha256 = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
            }
        })
        $manifest = [ordered]@{
            schemaVersion = 1
            audience = 'operator-only'
            publicationStatus = 'release-candidate'
            releaseVersion = $release
            candidateVersion = $candidate
            baseCommit = $baseCommit
            sourceCommit = $sourceCommit
            gatewayBaseCommit = $gatewayBaseCommit
            components = [ordered]@{
                gateway = $candidate
                bridge = '0.1.0-beta.2.2'
                shared = '0.1.0-beta.2'
                protocol = 1
            }
            files = $files
        }
        $manifestPath = Join-Path $scratch $manifestName
        $zipPath = Join-Path $scratch $zipName
        Write-ReleaseText $manifestPath (($manifest | ConvertTo-Json -Depth 8) + "`n")
        $archive = [IO.Compression.ZipFile]::Open($zipPath, [IO.Compression.ZipArchiveMode]::Create)
        try {
            foreach ($path in @($manifestName) + @($files.path)) {
                $filePath = if ($path -ceq $manifestName) { $manifestPath } else { $payload[$path] }
                $entry = $archive.CreateEntry($path, [IO.Compression.CompressionLevel]::Optimal)
                $entry.LastWriteTime = $timestamp
                $source = [IO.File]::OpenRead($filePath)
                try {
                    $destination = $entry.Open()
                    try { $source.CopyTo($destination) }
                    finally { $destination.Dispose() }
                }
                finally { $source.Dispose() }
            }
        }
        finally {
            $archive.Dispose()
        }

        $archive = [IO.Compression.ZipFile]::OpenRead($zipPath)
        try {
            $manifestHash = (Get-FileHash -LiteralPath $manifestPath -Algorithm SHA256).Hash
            $manifestFile = [ordered]@{
                path = $manifestName
                size = (Get-Item -LiteralPath $manifestPath).Length
                sha256 = $manifestHash
            }
            if ($archive.Entries.Count -ne ($files.Count + 1)) { throw 'Unexpected ZIP entry count.' }
            foreach ($record in @($manifestFile) + $files) {
                $entry = $archive.GetEntry($record.path)
                if ($null -eq $entry -or $entry.Length -ne $record.size) {
                    throw "Unexpected ZIP entry size for $($record.path)."
                }
                $stream = $entry.Open()
                try {
                    if ((Get-FileHash -InputStream $stream -Algorithm SHA256).Hash -ne $record.sha256) {
                        throw "ZIP verification failed for $($record.path)."
                    }
                }
                finally {
                    $stream.Dispose()
                }
            }
        }
        finally {
            $archive.Dispose()
        }

        $null = New-Item -ItemType Directory -Path $output
        Copy-Item -LiteralPath $zipPath, $manifestPath -Destination $output
        Get-Item -LiteralPath (Join-Path $output $zipName), (Join-Path $output $manifestName)
    }
    finally {
        $temp = (Get-Item -LiteralPath ([IO.Path]::GetTempPath())).FullName.TrimEnd([IO.Path]::DirectorySeparatorChar)
        $resolved = (Get-Item -LiteralPath $scratch).FullName
        if ((Split-Path $resolved -Parent) -eq $temp -and
            (Split-Path $resolved -Leaf) -match '^streamconnect-backend-[A-Za-z0-9]+$') {
            Remove-Item -LiteralPath $resolved -Recurse -Force
        }
    }
}
finally {
    Pop-Location
}
