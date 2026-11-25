param(
    [string]$GamePath = 'E:\SteamLibrary\steamapps\common\7 Days To Die',
    [switch]$Install
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$clientRoot = Join-Path $projectRoot 'StreamConnect.Client'
$managed = Join-Path $GamePath '7DaysToDie_Data\Managed'

$assemblies = @(
    'mscorlib.dll',
    'System.dll',
    'System.Core.dll',
    'System.Security.dll',
    'System.Net.Http.dll',
    'Newtonsoft.Json.dll',
    'netstandard.dll',
    'Assembly-CSharp.dll',
    'InControl.dll',
    'UnityEngine.CoreModule.dll',
    'UnityEngine.IMGUIModule.dll',
    'UnityEngine.InputLegacyModule.dll',
    'UnityEngine.TextRenderingModule.dll'
)

$sources = @(
    'AssemblyInfo.cs',
    'ModEntry.cs',
    'StreamConnectHud.cs',
    'StreamConnectConfig.cs',
    'StreamConnectGatewayClient.cs',
    'StreamConnectCredentialStore.cs',
    'StreamConnectDeviceAuth.cs',
    'StreamConnectChannelState.cs',
    'StreamConnectMenu.cs',
    'StreamConnectInputController.cs'
)

foreach ($name in $assemblies) {
    $path = Join-Path $managed $name

    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Missing game assembly: $path"
    }
}

foreach ($name in $sources) {
    $path = Join-Path $clientRoot $name

    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Missing source file: $path"
    }
}

$manifest = Join-Path $clientRoot 'ModInfo.xml'

if (-not (Test-Path -LiteralPath $manifest -PathType Leaf)) {
    throw "Missing ModInfo.xml"
}

$target = Join-Path $GamePath 'Mods\HKC_StreamConnect'

if ($Install) {
    if (Get-Process -Name '7DaysToDie*' -ErrorAction SilentlyContinue) {
        throw 'Close 7 Days to Die before installation.'
    }

    if (Test-Path -LiteralPath $target) {
        throw "Install target already exists: $target"
    }
}

$sdks = & dotnet --list-sdks

if ($LASTEXITCODE -ne 0 -or -not $sdks) {
    throw 'No .NET SDK detected.'
}

$sdkCandidates = foreach ($line in $sdks) {
    if ($line -match '^([^ ]+)\s+\[(.+)\]$') {
        $candidate = Join-Path `
            (Join-Path $Matches[2] $Matches[1]) `
            'Roslyn\bincore\csc.dll'

        if (Test-Path -LiteralPath $candidate) {
            $candidate
        }
    }
}

$csc = $sdkCandidates | Select-Object -Last 1

if (-not $csc) {
    throw 'Roslyn csc.dll not found.'
}

$distRoot = Join-Path $projectRoot 'dist'
$outputRoot = Join-Path $distRoot 'HKC_StreamConnect'

$buildId = [Guid]::NewGuid().ToString('N')

$stagingRoot = Join-Path $distRoot ".build-$buildId"
$previousRoot = Join-Path $distRoot ".previous-$buildId"

New-Item -ItemType Directory -Path $stagingRoot -Force | Out-Null

try {
    $dll = Join-Path $stagingRoot 'HKC.StreamConnect.Client.dll'

    $argsForCompiler = @(
        'exec',
        $csc,
        '/nologo',
        '/noconfig',
        '/nostdlib+',
        '/target:library',
        '/optimize+',
        "/out:$dll"
    )

    foreach ($name in $assemblies) {
        $argsForCompiler += "/reference:$(Join-Path $managed $name)"
    }

    foreach ($name in $sources) {
        $argsForCompiler += (Join-Path $clientRoot $name)
    }

    Write-Host '[HKC] Compiling client...' -ForegroundColor Cyan

    & dotnet @argsForCompiler

    if ($LASTEXITCODE -ne 0) {
        throw "Compiler exited with code $LASTEXITCODE"
    }

    if (-not (Test-Path -LiteralPath $dll -PathType Leaf)) {
        throw "Compiler produced no DLL."
    }

    $identity = [System.Reflection.AssemblyName]::GetAssemblyName($dll)

    if ($identity.Name -ne 'HKC.StreamConnect.Client') {
        throw 'Unexpected assembly identity.'
    }

    Copy-Item -LiteralPath $manifest `
        -Destination (Join-Path $stagingRoot 'ModInfo.xml')

    if (Test-Path -LiteralPath $outputRoot) {
        Move-Item -LiteralPath $outputRoot `
            -Destination $previousRoot
    }

    try {
        Move-Item -LiteralPath $stagingRoot `
            -Destination $outputRoot
    }
    catch {
        if (
            (Test-Path -LiteralPath $previousRoot) -and
            -not (Test-Path -LiteralPath $outputRoot)
        ) {
            Move-Item -LiteralPath $previousRoot `
                -Destination $outputRoot
        }

        throw
    }

    if (Test-Path -LiteralPath $previousRoot) {
        Remove-Item -LiteralPath $previousRoot -Recurse -Force
    }

    Write-Host "[HKC] Built: $outputRoot" -ForegroundColor Green

    if ($Install) {
        Copy-Item -LiteralPath $outputRoot `
            -Destination $target -Recurse

        Write-Host "[HKC] Installed: $target" -ForegroundColor Green
    }
}
finally {
    if (Test-Path -LiteralPath $stagingRoot) {
        Remove-Item -LiteralPath $stagingRoot -Recurse -Force
    }
}
