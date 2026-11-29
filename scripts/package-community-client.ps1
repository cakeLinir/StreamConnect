#requires -Version 7.3
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$GameManagedDirectory,

    [Parameter(Mandatory)]
    [string]$OutputDirectory
)

$ErrorActionPreference = 'Stop'
$repository = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$managed = (Resolve-Path -LiteralPath $GameManagedDirectory).Path
$output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDirectory)
if (Test-Path -LiteralPath $output) { throw "Output already exists: $output" }

$version = '0.1.0-beta.4'
$candidate = "$version-rc.1"
$fileVersion = '0.1.0.4'
$modName = 'HKC_StreamConnect'
$dllName = 'HKC.StreamConnect.Client.dll'
$archiveName = "HKC-StreamConnect-Client-$candidate.zip"
$project = Join-Path $repository 'apps/client/bootstrap-phase3.1/StreamConnect.Client/StreamConnect.Client.csproj'
[xml]$projectXml = Get-Content -Raw -LiteralPath $project
if ($projectXml.Project.PropertyGroup.Version -cne $version) {
    throw 'Unexpected client project version.'
}

foreach ($reference in $projectXml.SelectNodes('/Project/ItemGroup/Reference')) {
    $referencePath = Join-Path $managed ($reference.Include + '.dll')
    if (-not (Test-Path -LiteralPath $referencePath -PathType Leaf)) {
        throw "Missing game reference: $($reference.Include).dll"
    }
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$scratch = [IO.Directory]::CreateTempSubdirectory('streamconnect-client-')
try {
    $build = Join-Path $scratch.FullName 'bin'
    $intermediate = Join-Path $scratch.FullName 'obj/'
    & dotnet build $project -c Release -o $build "-p:GameManagedDirectory=$managed" `
        "-p:BaseIntermediateOutputPath=$intermediate" -p:DebugType=None -p:DebugSymbols=false `
        -p:Deterministic=true
    if ($LASTEXITCODE -ne 0) { throw 'Client build failed.' }

    $dll = Join-Path $build $dllName
    $dllVersion = [Diagnostics.FileVersionInfo]::GetVersionInfo($dll)
    $identity = [Reflection.AssemblyName]::GetAssemblyName($dll)
    if ($dllVersion.FileVersion -cne $fileVersion -or $dllVersion.ProductVersion -cne $version -or
        $identity.Name -cne 'HKC.StreamConnect.Client' -or $identity.Version.ToString() -cne '0.1.0.0') {
        throw 'Unexpected client assembly version or identity.'
    }

    $modInfo = Join-Path $build 'ModInfo.xml'
    [xml]$mod = Get-Content -Raw -LiteralPath $modInfo
    if ($mod.xml.Name.value -cne $modName -or $mod.xml.Version.value -cne $fileVersion -or
        $mod.xml.SkipWithAntiCheat.value -cne 'true') {
        throw 'Unexpected mod folder, version or EAC setting.'
    }

    $payload = [ordered]@{
        'LICENSE' = Join-Path $repository 'LICENSE'
        'EULA.md' = Join-Path $repository 'EULA.md'
    }
    $docs = "docs/releases/$version"
    foreach ($document in @(
        'CLIENT-INSTALLATION.md', 'CLIENT-UPDATE.md', 'KNOWN-LIMITATIONS.md',
        'PRIVACY-DRAFT.md', 'RELEASE-NOTES.md', 'THIRD-PARTY-NOTICES-CLIENT.md'
    )) {
        $entryName = "$docs/$document"
        $payload[$entryName] = Join-Path $repository $entryName
    }
    $payload["$modName/$dllName"] = $dll
    $payload["$modName/ModInfo.xml"] = $modInfo

    $entryNames = @($payload.Keys)
    for ($i = 0; $i -lt $entryNames.Count; $i++) {
        $entryName = $entryNames[$i]
        if ($entryName -eq "$modName/$dllName") { continue }
        $normalizedPath = Join-Path $scratch "text-$i"
        $content = [IO.File]::ReadAllText($payload[$entryName]).Replace("`r`n", "`n")
        [IO.File]::WriteAllText($normalizedPath, $content)
        $payload[$entryName] = $normalizedPath
    }

    $archivePath = Join-Path $scratch.FullName $archiveName
    $archive = [IO.Compression.ZipFile]::Open($archivePath, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($entryName in $payload.Keys) {
            $entry = $archive.CreateEntry($entryName, [IO.Compression.CompressionLevel]::Optimal)
            $entry.LastWriteTime = [DateTimeOffset]::new(2000, 1, 1, 0, 0, 0, [TimeSpan]::Zero)
            $entry.ExternalAttributes = 0
            $source = [IO.File]::OpenRead($payload[$entryName])
            try {
                $destination = $entry.Open()
                try { $source.CopyTo($destination) }
                finally { $destination.Dispose() }
            }
            finally {
                $source.Dispose()
            }
        }
    }
    finally {
        $archive.Dispose()
    }

    $archive = [IO.Compression.ZipFile]::OpenRead($archivePath)
    try {
        if ($archive.Entries.Count -ne $payload.Count) { throw 'Unexpected public ZIP entry count.' }
        foreach ($entryName in $payload.Keys) {
            $entry = $archive.GetEntry($entryName)
            if ($null -eq $entry) { throw "Missing public ZIP entry: $entryName" }
            $contents = $entry.Open()
            try {
                $archivedHash = (Get-FileHash -InputStream $contents -Algorithm SHA256).Hash
                $inputHash = (Get-FileHash -LiteralPath $payload[$entryName] -Algorithm SHA256).Hash
                if ($archivedHash -cne $inputHash) { throw "ZIP entry differs from input: $entryName" }
            }
            finally {
                $contents.Dispose()
            }
        }
    }
    finally {
        $archive.Dispose()
    }

    $metadata = [ordered]@{
        releaseVersion = $version
        clientVersion = $dllVersion.ProductVersion
        candidateVersion = $candidate
        status = 'release-candidate'
        supportedGameVersion = '7 Days to Die 3.4.0 (b10)'
        eacRequired = $false
        eacMustBeDisabled = $true
        fileName = $archiveName
        sizeBytes = (Get-Item -LiteralPath $archivePath).Length
        sha256 = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
        changelog = @(
            'Kostenlose Geräteanmeldung und Zugriff auf öffentlich freigegebene Twitch-Kanäle.',
            'Stabilere HUD-Zustellung und begrenzte Diagnosewarteschlange im Client.',
            'Produktseite mit Installationshinweisen und SHA-256-Prüfsumme für den Client-Download.'
        )
        downloadPath = "/assets/releases/$archiveName"
    }
    $metadataName = 'release-metadata.json'
    $metadataPath = Join-Path $scratch.FullName $metadataName
    $metadataJson = ($metadata | ConvertTo-Json -Depth 4).Replace("`r`n", "`n") + "`n"
    [IO.File]::WriteAllText($metadataPath, $metadataJson)

    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($output)) | Out-Null
    $null = New-Item -ItemType Directory -Path $output
    Copy-Item -LiteralPath $archivePath, $metadataPath -Destination $output
    Get-Item -LiteralPath (Join-Path $output $archiveName), (Join-Path $output $metadataName)
}
finally {
    $tempRoot = [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetTempPath())
    if ($scratch.Parent.FullName -eq $tempRoot) {
        $scratch.Delete($true)
    }
}
