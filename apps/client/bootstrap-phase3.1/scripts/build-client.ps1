param(
    [string]$GamePath = 'E:\SteamLibrary\steamapps\common\7 Days To Die',
    [switch]$Install
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$clientRoot = Join-Path $projectRoot 'StreamConnect.Client'
$managed = Join-Path $GamePath '7DaysToDie_Data\Managed'

foreach ($name in @('mscorlib.dll','System.dll','System.Core.dll','Newtonsoft.Json.dll','netstandard.dll','Assembly-CSharp.dll','InControl.dll','UnityEngine.CoreModule.dll','UnityEngine.IMGUIModule.dll','UnityEngine.InputLegacyModule.dll')) {
    $path = Join-Path $managed $name
    if (-not (Test-Path -LiteralPath $path)) { throw "Missing game assembly: $path" }
}
$sdks = & dotnet --list-sdks
if ($LASTEXITCODE -ne 0 -or -not $sdks) { throw 'No .NET SDK detected.' }
$sdkCandidates = foreach ($line in $sdks) {
    if ($line -match '^([^ ]+)\s+\[(.+)\]$') {
        $candidate = Join-Path (Join-Path $Matches[2] $Matches[1]) 'Roslyn\bincore\csc.dll'
        if (Test-Path -LiteralPath $candidate) { $candidate }
    }
}
$csc = $sdkCandidates | Select-Object -Last 1
if (-not $csc) { throw 'Roslyn csc.dll not found in installed .NET SDKs.' }
$outputRoot = Join-Path $projectRoot 'dist\HKC_StreamConnect'
New-Item -ItemType Directory -Path $outputRoot -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $clientRoot 'ModInfo.xml') -Destination (Join-Path $outputRoot 'ModInfo.xml') -Force
$dll = Join-Path $outputRoot 'HKC.StreamConnect.Client.dll'
$argsForCompiler = @(
    'exec', $csc, '/nologo', '/noconfig', '/nostdlib+', '/target:library', '/optimize+',
    "/out:$dll",
    "/reference:$(Join-Path $managed 'mscorlib.dll')",
    "/reference:$(Join-Path $managed 'System.dll')",
    "/reference:$(Join-Path $managed 'System.Core.dll')",
    "/reference:$(Join-Path $managed 'Newtonsoft.Json.dll')",
    "/reference:$(Join-Path $managed 'netstandard.dll')",
    "/reference:$(Join-Path $managed 'Assembly-CSharp.dll')",
    "/reference:$(Join-Path $managed 'InControl.dll')",
    "/reference:$(Join-Path $managed 'UnityEngine.CoreModule.dll')",
    "/reference:$(Join-Path $managed 'UnityEngine.IMGUIModule.dll')",
    "/reference:$(Join-Path $managed 'UnityEngine.InputLegacyModule.dll')",
    "/reference:$(Join-Path $managed 'UnityEngine.TextRenderingModule.dll')",
    (Join-Path $clientRoot 'ModEntry.cs'),
    (Join-Path $clientRoot 'StreamConnectHud.cs'),
    (Join-Path $clientRoot 'StreamConnectConfig.cs'),
    (Join-Path $clientRoot 'StreamConnectGatewayClient.cs'),
    (Join-Path $clientRoot 'StreamConnectMenu.cs'),
    (Join-Path $clientRoot 'StreamConnectInputController.cs')
)
Write-Host '[HKC] Compiling against installed 7DTD assemblies...' -ForegroundColor Cyan
& dotnet @argsForCompiler
if ($LASTEXITCODE -ne 0) { throw "Compiler exited with code $LASTEXITCODE" }
if (-not (Test-Path -LiteralPath $dll)) { throw "Compiler produced no DLL: $dll" }
Write-Host "[HKC] Built: $dll" -ForegroundColor Green
if ($Install) {
    $target = Join-Path $GamePath 'Mods\HKC_StreamConnect'
    if (Test-Path -LiteralPath $target) { throw "Install target already exists: $target. No files were overwritten." }
    New-Item -ItemType Directory -Path $target -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $outputRoot 'ModInfo.xml') -Destination (Join-Path $target 'ModInfo.xml')
    New-Item -ItemType Directory -Path (Join-Path $target 'Scripts') -Force | Out-Null
    Copy-Item -LiteralPath $dll -Destination (Join-Path $target 'HKC.StreamConnect.Client.dll')
    Write-Host "[HKC] Installed: $target" -ForegroundColor Green
}
