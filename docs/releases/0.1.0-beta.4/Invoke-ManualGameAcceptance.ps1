#requires -Version 7.3
[CmdletBinding(DefaultParameterSetName = 'Plan')]
param(
    [Parameter(ParameterSetName = 'Plan')]
    [Parameter(ParameterSetName = 'Execute', Mandatory)]
    [string]$Beta3Zip,
    [Parameter(ParameterSetName = 'Execute', Mandatory)]
    [switch]$Execute,
    [Parameter(ParameterSetName = 'Restore', Mandatory)]
    [string]$RestoreJournal,
    [string]$GameDirectory = 'E:\SteamLibrary\steamapps\common\7 Days To Die',
    [string]$UnityDirectory = (Join-Path $env:USERPROFILE 'AppData\LocalLow\The Fun Pimps\7 Days To Die')
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../..')).Path
$owner = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value

function Assert-GameClosed {
    if (Get-Process -Name 7DaysToDie, 7DaysToDie_EAC, 7dLauncher -ErrorAction SilentlyContinue) {
        throw 'Zuerst Spiel und Launcher beenden. Sicherungen bleiben bis dahin am ausgewiesenen Ort.'
    }
}

function Get-RegisteredDevices {
    $status = Invoke-RestMethod 'http://127.0.0.1:43189/test/status' -TimeoutSec 5
    if (-not $status.ready -or $null -eq $status.registeredDevices) {
        throw 'Die isolierte Testinstanz ist noch nicht bereit.'
    }
    return [long]$status.registeredDevices
}

function Get-PlainDirectory([string]$Path) {
    $item = Get-Item -LiteralPath $Path
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Kein direktes Verzeichnis: $Path"
    }
    return $item.FullName
}

function Move-LocalDirectory([string]$Parent, [string]$From, [string]$To) {
    $parentPath = Get-PlainDirectory $Parent
    $source = Get-PlainDirectory (Join-Path $parentPath $From)
    $destination = [IO.Path]::GetFullPath((Join-Path $parentPath $To))
    if ([IO.Path]::GetDirectoryName($source) -ne $parentPath -or
        [IO.Path]::GetDirectoryName($destination) -ne $parentPath -or
        (Test-Path -LiteralPath $destination)) {
        throw 'Quell- oder Zielverzeichnis entspricht nicht dem Sicherungsplan.'
    }
    Move-Item -LiteralPath $source -Destination $destination
}

function Restore-Originals($State) {
    Assert-GameClosed
    $restored = Join-Path $State.run 'restored'
    if (Test-Path -LiteralPath $restored -PathType Leaf) { return }
    foreach ($pair in @(
        @{ parent = $State.game; name = 'Mods'; label = 'mods'; existed = $State.hadMods },
        @{ parent = $State.unity; name = 'HKC_StreamConnect'; label = 'profile'; existed = $State.hadProfile }
    )) {
        $original = Join-Path $pair.parent $pair.name
        $backup = ".hkc-rc1-$($pair.label)-original-$($State.id)"
        $hasBackup = Test-Path -LiteralPath (Join-Path $pair.parent $backup)
        if ($hasBackup -or -not $pair.existed) {
            if (Test-Path -LiteralPath $original) {
                $marker = Join-Path (Get-PlainDirectory $original) ".hkc-rc1-$($State.id)"
                if (-not (Test-Path -LiteralPath $marker -PathType Leaf)) {
                    throw "Unbekannter Testordner. Wiederherstellung anhand des Journals prüfen: $original"
                }
                Move-LocalDirectory $pair.parent $pair.name ".hkc-rc1-$($pair.label)-used-$($State.id)"
            }
            if ($hasBackup) {
                Move-LocalDirectory $pair.parent $backup $pair.name
            }
        }
    }
    $registryBackup = Join-Path $State.run 'game-preferences.reg'
    if (Test-Path -LiteralPath $registryBackup -PathType Leaf) {
        & reg.exe import $registryBackup
        if ($LASTEXITCODE -ne 0) { throw "Import der Spielpräferenzen fehlgeschlagen: $registryBackup" }
    }
    $null = New-Item -ItemType File -Path $restored
    "Sicherungen wieder eingesetzt. Testnachweise: $($State.run)"
}

if ($PSCmdlet.ParameterSetName -eq 'Restore') {
    $journalPath = (Resolve-Path -LiteralPath $RestoreJournal).Path
    $state = Get-Content -LiteralPath $journalPath -Raw | ConvertFrom-Json
    $expectedRun = Join-Path $repo ".release\phase-8.4-manual-game\$($state.id)"
    if ($state.id -notmatch '^[0-9a-f]{32}$' -or $state.owner -ne $owner -or
        $state.run -ne $expectedRun -or $journalPath -ne (Join-Path $expectedRun 'restore.json')) {
        throw 'Sicherungsjournal passt nicht zu diesem Worktree oder Windows-Benutzer.'
    }
    Restore-Originals $state
    return
}

$clientZip = Join-Path $repo '.release/0.1.0-beta.4-rc.1/public/HKC-StreamConnect-Client-0.1.0-beta.4-rc.1.zip'
$clientSha = '9061cef814f314207fdcaa29f6d43673c2b2668fd374dd14cc986b728c1be6ce'
$beta3Sha = '5a83947fc46b9287a5c9fbd7dac5ccb06edb1a8a6c4cb1a4dc1729bcf9957b5c'
if ((Get-FileHash -LiteralPath $clientZip).Hash -ne $clientSha) { throw 'Abweichendes Client-RC.1-ZIP.' }
if ($Beta3Zip -and (Get-FileHash -LiteralPath $Beta3Zip).Hash -ne $beta3Sha) { throw 'Abweichendes finales Beta.3-ZIP.' }
$game = Get-PlainDirectory $GameDirectory
$unity = Get-PlainDirectory $UnityDirectory
$exe = Join-Path $game '7DaysToDie.exe'
if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw '7DaysToDie.exe fehlt.' }
if (-not $Execute) {
    "Nur Vorprüfung. Spielpfad: $game. Unity-Pfad: $unity. ZIP-Prüfsummen stimmen."
    return
}

Assert-GameClosed
if ((Get-ChildItem -LiteralPath $game -Directory -Force -Filter '.hkc-rc1-mods-original-*') -or
    (Get-ChildItem -LiteralPath $unity -Directory -Force -Filter '.hkc-rc1-profile-original-*')) {
    throw 'Eine vorherige Abnahme hat noch Originalsicherungen. Zuerst deren Journal wiederherstellen.'
}
foreach ($port in 43184, 43185) {
    $tcp = [Net.Sockets.TcpClient]::new()
    try { $tcp.Connect([Net.IPAddress]::Loopback, $port) }
    finally { $tcp.Dispose() }
}
$initialDevices = Get-RegisteredDevices
$id = [guid]::NewGuid().ToString('N')
$run = Join-Path $repo ".release/phase-8.4-manual-game/$id"
$null = New-Item -ItemType Directory -Path $run
$null = New-Item -ItemType Directory -Path (Join-Path $run 'game-user-data')
$state = [ordered]@{
    id = $id
    owner = $owner
    game = $game
    unity = $unity
    run = $run
    hadMods = Test-Path -LiteralPath (Join-Path $game 'Mods')
    hadProfile = Test-Path -LiteralPath (Join-Path $unity 'HKC_StreamConnect')
}
$journal = Join-Path $run 'restore.json'
$state | ConvertTo-Json | Set-Content -LiteralPath $journal -Encoding utf8NoBOM
"Wiederherstellungsjournal: $journal"
if (Test-Path -LiteralPath 'HKCU:/Software/The Fun Pimps/7 Days To Die') {
    & reg.exe export 'HKCU\Software\The Fun Pimps\7 Days To Die' (Join-Path $run 'game-preferences.reg')
    if ($LASTEXITCODE -ne 0) { throw 'Spielpräferenzen konnten nicht gesichert werden.' }
}

$packages = @{ fresh = $clientZip; beta3 = $Beta3Zip }
foreach ($name in $packages.Keys) {
    Expand-Archive -LiteralPath $packages[$name] -DestinationPath (Join-Path $run $name)
}
$modsStaged = ".hkc-rc1-mods-staged-$id"
$profileStaged = ".hkc-rc1-profile-staged-$id"
$mod = Join-Path $game 'Mods/HKC_StreamConnect'
$profile = Join-Path $unity 'HKC_StreamConnect'
$null = New-Item -ItemType Directory -Path (Join-Path $game "$modsStaged/HKC_StreamConnect")
$null = New-Item -ItemType File -Path (Join-Path $game "$modsStaged/.hkc-rc1-$id")

function Set-Package([string]$Name, [string]$Destination) {
    $source = Join-Path $run "$Name/HKC_StreamConnect"
    foreach ($file in 'HKC.StreamConnect.Client.dll', 'ModInfo.xml') {
        Copy-Item -LiteralPath (Join-Path $source $file) -Destination (Join-Path $Destination $file)
    }
}

function New-Profile([switch]$Representative) {
    $dir = Join-Path $unity $profileStaged
    $null = New-Item -ItemType Directory -Path $dir
    $null = New-Item -ItemType File -Path (Join-Path $dir ".hkc-rc1-$id")
    $selection = @()
    if ($Representative) { $selection = @('810041') }
    [ordered]@{
        ConfigVersion = 4
        GatewayUrl = 'ws://127.0.0.1:43185/hud'
        DeviceAuthBaseUrl = 'http://127.0.0.1:43184/'
        ChannelId = $null
        SelectedChannelIds = $selection
    } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $dir 'config.json') -Encoding utf8NoBOM
    if ($Representative) {
        @{
            SettingsVersion = 1; HudVisible = $false; HudXPercent = 19; HudYPercent = 27
            HudWidthPercent = 47; HudHeightPercent = 33; HudFontSize = 19; HudBackgroundOpacity = 44
        } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $dir 'hud-settings.json') -Encoding utf8NoBOM
        @{
            SettingsVersion = 1; HideCommands = $true; CommandPrefixes = @('!','?')
            HideKnownBots = $true; KnownBotUsers = @('nightbot'); BlockedUsers = @('fixturebot')
            BlockedTerms = @('fixtureblock'); MatchWholeWords = $true
        } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $dir 'filters.json') -Encoding utf8NoBOM
    }
}

function Invoke-GameRun([string]$Step) {
    Assert-GameClosed
    $userData = Join-Path $run 'game-user-data'
    $log = Join-Path $run "$Step.log"
    $null = Read-Host "Eingabe startet $Step. Prüfplan ausführen und danach Spiel regulär beenden"
    $arguments = '-noeac -UserDataFolder="{0}" -logfile "{1}"' -f $userData, $log
    $process = Start-Process -FilePath $exe -WorkingDirectory $game -PassThru -ArgumentList $arguments
    $process.WaitForExit()
    Assert-GameClosed
    if ($process.ExitCode -ne 0) { throw "Spiel wurde mit Exitcode $($process.ExitCode) beendet." }
}

function Save-ProfileSnapshot([string]$Step) {
    $dir = Join-Path $run $Step
    $null = New-Item -ItemType Directory -Path $dir
    $credentials = @(Get-ChildItem -LiteralPath (Join-Path $profile 'credentials') -File -Filter 'device-*.bin')
    if ($credentials.Count -ne 1) { throw "Erwartet wird genau ein geschütztes Geräte-Credential ($Step)." }
    $records = @(foreach ($name in 'config.json', 'hud-settings.json', 'filters.json') {
        $source = Join-Path $profile $name
        Copy-Item -LiteralPath $source -Destination (Join-Path $dir $name)
        [pscustomobject]@{ file = $name; sha256 = (Get-FileHash -LiteralPath $source).Hash }
    })
    $records += [pscustomobject]@{
        file = "credentials/$($credentials[0].Name)"
        sha256 = (Get-FileHash -LiteralPath $credentials[0].FullName).Hash
    }
    $records | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $dir 'hashes.json') -Encoding utf8NoBOM
    return $records
}

Set-Package fresh (Join-Path $game "$modsStaged/HKC_StreamConnect")
New-Profile
try {
    if ($state.hadMods) { Move-LocalDirectory $game 'Mods' ".hkc-rc1-mods-original-$id" }
    if ($state.hadProfile) { Move-LocalDirectory $unity 'HKC_StreamConnect' ".hkc-rc1-profile-original-$id" }
    Move-LocalDirectory $game $modsStaged 'Mods'
    Move-LocalDirectory $unity $profileStaged 'HKC_StreamConnect'
    Invoke-GameRun '01-rc1-neu'
    $null = Save-ProfileSnapshot '01-rc1-neu'
    $freshDevices = Get-RegisteredDevices
    if ($freshDevices -ne $initialDevices + 1) { throw 'Frische Installation muss genau ein Testgerät registrieren.' }

    Move-LocalDirectory $unity 'HKC_StreamConnect' ".hkc-rc1-profile-fresh-$id"
    New-Profile -Representative
    Move-LocalDirectory $unity $profileStaged 'HKC_StreamConnect'
    Set-Package beta3 $mod
    Invoke-GameRun '02-beta3-vor-update'
    $before = Save-ProfileSnapshot '02-beta3-vor-update'
    $beta3Devices = Get-RegisteredDevices
    if ($beta3Devices -ne $freshDevices + 1) { throw 'Beta.3 muss genau ein weiteres Testgerät registrieren.' }

    Set-Package fresh $mod
    Invoke-GameRun '03-rc1-nach-update'
    $after = Save-ProfileSnapshot '03-rc1-nach-update'
    $updatedDevices = Get-RegisteredDevices
    [ordered]@{ start = $initialDevices; fresh = $freshDevices; beta3 = $beta3Devices; updated = $updatedDevices } |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $run 'device-counts.json') -Encoding utf8NoBOM
    if ($updatedDevices -ne $beta3Devices) { throw 'Gerätebestand hat sich beim Update verändert.' }
    $difference = @(Compare-Object $before $after -Property file, sha256)
    $difference
    if ($difference.Count -gt 0) {
        throw 'Vorher-Nachher-Dateien weichen ab. Feldänderungen und Absicht anhand der gesicherten JSON prüfen.'
    }
    'Die drei Einstellungsdateien und das verschlüsselte Credential sind bytegleich.'
}
finally {
    Restore-Originals ([pscustomobject]$state)
}
