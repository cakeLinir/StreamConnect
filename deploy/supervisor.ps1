$ErrorActionPreference = "Stop"

$Root = "C:\HKC\StreamConnect"
$AppRoot = Join-Path $Root "app"
$ConfigRoot = Join-Path $Root "config"
$LogsRoot = Join-Path $Root "logs"
$DataRoot = Join-Path $Root "data"

$Node = "C:\Program Files\nodejs\node.exe"

$StopFile = Join-Path $DataRoot "supervisor.stop"
$BridgeHoldFile = Join-Path $DataRoot "bridge.hold"
$SupervisorLog = Join-Path $LogsRoot "supervisor.log"

$MutexName = "Global\HKC_StreamConnect_Supervisor"

$PollSeconds = 2
$StartupTimeoutSeconds = 60
$RestartDelaySeconds = 5
$RestartWindowMinutes = 5
$MaxStartsPerWindow = 10

$AllBackendPorts = @(3002,3003,3004,3006,3007)

$PrivacyConfigurationModule = Join-Path $Root `
    "deploy\privacy-configuration.cjs"

$PrivacyAdminPort = $null

$Services = @{
    gateway = @{
        Name = "gateway"
        Script = Join-Path $AppRoot "apps\gateway\dist\index.js"
        Env = Join-Path $ConfigRoot "gateway.env"
        Ports = @(3002,3004,3006,3007)
    }

    bridge = @{
        Name = "bridge"
        Script = Join-Path $AppRoot "apps\bridge\dist\index.js"
        Env = Join-Path $ConfigRoot "bridge.env"
        Ports = @(3003)
    }
}

$Processes = @{}
$RestartHistory = @{}

$Mutex = $null
$HasMutex = $false
$SupervisorExitCode = 0

$Utf8 = [System.Text.UTF8Encoding]::new($false)

function Write-SupervisorLog {
    param(
        [string]$Message,
        [string]$Level = "INFO"
    )

    $Timestamp = [DateTime]::UtcNow.ToString("o")
    $Line = "[$Timestamp] [$Level] $Message"

    [IO.File]::AppendAllText(
        $SupervisorLog,
        $Line + [Environment]::NewLine,
        $Utf8
    )

    Write-Host $Line
}

function Test-StopRequested {
    return (
        Test-Path -LiteralPath $StopFile
    )
}

function Test-BridgeHeld {
    return (
        Test-Path -LiteralPath $BridgeHoldFile
    )
}

function Wait-Interruptible {
    param([int]$Seconds)

    $Timer = [Diagnostics.Stopwatch]::StartNew()

    while ($Timer.Elapsed.TotalSeconds -lt $Seconds) {
        if (Test-StopRequested) {
            return $false
        }

        Start-Sleep -Milliseconds 250
    }

    return (-not (Test-StopRequested))
}

function Test-ManagedProcessRunning {
    param([string]$Name)

    if (-not $Processes.ContainsKey($Name)) {
        return $false
    }

    $ManagedProcess = $Processes[$Name]

    $ManagedProcess.Refresh()

    return (-not $ManagedProcess.HasExited)
}

function Assert-PortsFree {
    param([int[]]$Ports)

    $ConflictingListeners = @(
        Get-NetTCPConnection -State Listen |
            Where-Object {
                $_.LocalPort -in $Ports
            }
    )

    if ($ConflictingListeners.Count -gt 0) {
        $ConflictDescription = (
            $ConflictingListeners |
                ForEach-Object {
                    "$($_.LocalAddress):$($_.LocalPort)/PID=$($_.OwningProcess)"
                }
        ) -join ", "

        throw "Backend port conflict: $ConflictDescription"
    }
}

function Assert-NoUnmanagedBackend {
    $ExistingProcesses = @(
        Get-CimInstance Win32_Process `
            -Filter "Name='node.exe'" |
            Where-Object {
                $_.CommandLine -match
                    '(?i)C:\\HKC\\StreamConnect\\app\\apps\\(gateway|bridge)\\dist\\index\.js'
            }
    )

    if ($ExistingProcesses.Count -gt 0) {
        $ExistingIds = (
            $ExistingProcesses |
                ForEach-Object {
                    $_.ProcessId
                }
        ) -join ","

        throw "Existing unmanaged backend processes: $ExistingIds"
    }
}

function Initialize-PrivacyConfiguration {

    if (-not (
        Test-Path -LiteralPath $PrivacyConfigurationModule -PathType Leaf
    )) {
        throw "Privacy configuration module missing"
    }

    # Never print raw native process output or configuration values.
    $ConfigurationOutput = @(
        & $Node `
            $PrivacyConfigurationModule `
            $Services["gateway"].Env `
            2>$null
    )

    if ($LASTEXITCODE -ne 0) {
        throw "Privacy configuration validation failed"
    }

    try {
        $Configuration = ConvertFrom-Json -InputObject (
            $ConfigurationOutput -join "`n"
        )
    }
    catch {
        throw "Privacy configuration result invalid"
    }

    if (
        $null -eq $Configuration -or
        $Configuration.enabled -isnot [bool]
    ) {
        throw "Privacy configuration contract invalid"
    }

    if (-not $Configuration.enabled) {

        if (
            $null -ne $Configuration.adminPort -or
            $null -ne $Configuration.journalPath
        ) {
            throw "Disabled privacy configuration contract invalid"
        }

        $script:PrivacyAdminPort = $null

        Write-SupervisorLog "Privacy administration disabled"

        return
    }

    if (
        $Configuration.adminPort -ne 3005 -or
        [string]::IsNullOrWhiteSpace(
            $Configuration.journalPath
        )
    ) {
        throw "Enabled privacy configuration contract invalid"
    }

    $script:PrivacyAdminPort = 3005

    $Services["gateway"].Ports = @(
        @($Services["gateway"].Ports) +
        $script:PrivacyAdminPort |
        Sort-Object -Unique
    )

    $script:AllBackendPorts = @(
        @($script:AllBackendPorts) +
        $script:PrivacyAdminPort |
        Sort-Object -Unique
    )

    Write-SupervisorLog (
        "Privacy administration enabled; required gateway port: " +
        $script:PrivacyAdminPort
    )
}

function Test-ServiceReady {
    param([string]$Name)

    if (-not (Test-ManagedProcessRunning $Name)) {
        return $false
    }

    $ManagedProcess = $Processes[$Name]
    $ServiceDefinition = $Services[$Name]

    $Listeners = @(
        Get-NetTCPConnection -State Listen |
            Where-Object {
                $_.LocalPort -in $ServiceDefinition.Ports
            }
    )

    foreach ($RequiredPort in $ServiceDefinition.Ports) {
        $PortListeners = @(
            $Listeners |
                Where-Object {
                    $_.LocalPort -eq $RequiredPort
                }
        )

        if ($PortListeners.Count -eq 0) {
            return $false
        }

        if (
            $Name -eq "gateway" -and
            $null -ne $PrivacyAdminPort -and
            $RequiredPort -eq $PrivacyAdminPort
        ) {
            if (
                $PortListeners.Count -ne 1 -or
                $PortListeners[0].LocalAddress -ne "127.0.0.1"
            ) {
                throw "Invalid privacy administration listener binding"
            }
        }

        foreach ($PortListener in $PortListeners) {
            if ($PortListener.OwningProcess -ne $ManagedProcess.Id) {
                throw "Unexpected listener owner on port $RequiredPort"
            }

            if ($PortListener.LocalAddress -notin @(
                "127.0.0.1"
                "::1"
            )) {
                throw "Non-loopback backend listener on port $RequiredPort"
            }
        }
    }

    return $true
}

function Wait-ServiceReady {
    param([string]$Name)

    $Timer = [Diagnostics.Stopwatch]::StartNew()

    while ($Timer.Elapsed.TotalSeconds -lt $StartupTimeoutSeconds) {
        if (Test-StopRequested) {
            return $false
        }

        if ($Name -eq "bridge") {
            if (Test-BridgeHeld) {
                return $false
            }

            if (-not (Test-ServiceReady "gateway")) {
                throw "Gateway lost readiness during bridge startup"
            }
        }

        if (-not (Test-ManagedProcessRunning $Name)) {
            $ExitedProcess = $Processes[$Name]

            throw "$Name exited during startup: $($ExitedProcess.ExitCode)"
        }

        if (Test-ServiceReady $Name) {
            Write-SupervisorLog (
                "$Name ready; PID=$($Processes[$Name].Id)"
            )

            return $true
        }

        Start-Sleep -Milliseconds 500
    }

    throw "$Name startup readiness timeout"
}

function Start-ManagedProcess {
    param([string]$Name)

    if (Test-StopRequested) {
        return $false
    }

    if ($Name -eq "bridge") {
        if (Test-BridgeHeld) {
            return $false
        }

        if (-not (Test-ServiceReady "gateway")) {
            throw "Bridge start blocked: gateway not ready"
        }
    }

    if (Test-ManagedProcessRunning $Name) {
        throw "Duplicate managed process start: $Name"
    }

    $ServiceDefinition = $Services[$Name]

    Assert-PortsFree $ServiceDefinition.Ports

    $Now = [DateTime]::UtcNow

    $History = @(
        $RestartHistory[$Name] |
            Where-Object {
                $null -ne $_ -and
                $_ -gt $Now.AddMinutes(-$RestartWindowMinutes)
            }
    )

    if ($History.Count -ge $MaxStartsPerWindow) {
        throw "Restart limit reached for $Name"
    }

    $RestartHistory[$Name] = @($History) + @($Now)

    if ($Processes.ContainsKey($Name)) {
        $Processes[$Name].Dispose()
        $Processes.Remove($Name)
    }

    $Stamp = Get-Date -Format "yyyyMMdd-HHmmss-fff"

    $OutputPath = Join-Path $LogsRoot "$Name-$Stamp-out.log"
    $ErrorPath = Join-Path $LogsRoot "$Name-$Stamp-error.log"

    $Arguments = @(
        "--env-file=`"$($ServiceDefinition.Env)`""
        "`"$($ServiceDefinition.Script)`""
    )

    $ManagedProcess = Start-Process `
        -FilePath $Node `
        -ArgumentList $Arguments `
        -WorkingDirectory $AppRoot `
        -RedirectStandardOutput $OutputPath `
        -RedirectStandardError $ErrorPath `
        -WindowStyle Hidden `
        -PassThru

    $Processes[$Name] = $ManagedProcess

    Write-SupervisorLog (
        "$Name started; PID=$($ManagedProcess.Id); " +
        "startsInWindow=$($RestartHistory[$Name].Count)"
    )

    return $true
}

function Stop-ManagedProcess {
    param([string]$Name)

    if (-not $Processes.ContainsKey($Name)) {
        return
    }

    $ManagedProcess = $Processes[$Name]

    $ManagedProcess.Refresh()

    if (-not $ManagedProcess.HasExited) {
        Write-SupervisorLog (
            "$Name forced termination; PID=$($ManagedProcess.Id)"
        ) "WARN"

        $ManagedProcess.Kill()

        if (-not $ManagedProcess.WaitForExit(10000)) {
            throw "Process termination timeout: $Name"
        }
    }

    $ManagedProcess.Dispose()
    $Processes.Remove($Name)
}

function Stop-AllManagedProcesses {
    $CleanupFailed = $false

    foreach ($Name in @("bridge","gateway")) {
        try {
            Stop-ManagedProcess $Name
        }
        catch {
            $CleanupFailed = $true

            Write-Host (
                "CLEANUP_FAILED: ${Name}: " +
                $_.Exception.GetType().FullName
            )
        }
    }

    if ($CleanupFailed) {
        throw "One or more managed processes could not be stopped"
    }
}

function Start-ServiceWithReadiness {
    param([string]$Name)

    if (-not (Start-ManagedProcess $Name)) {
        return $false
    }

    if (-not (Wait-ServiceReady $Name)) {
        Stop-ManagedProcess $Name
        return $false
    }

    return $true
}

try {
    $Mutex = [Threading.Mutex]::new(
        $false,
        $MutexName
    )

    try {
        $HasMutex = $Mutex.WaitOne(0)
    }
    catch [Threading.AbandonedMutexException] {
        $HasMutex = $true
    }

    if (-not $HasMutex) {
        throw "StreamConnect supervisor already running"
    }

    if (-not (Test-Path -LiteralPath $LogsRoot -PathType Container)) {
        throw "Production log directory missing"
    }

    if (Test-StopRequested) {
        Write-SupervisorLog "Startup blocked by supervisor.stop"
    }
    else {
        if (-not (Test-Path -LiteralPath $Node -PathType Leaf)) {
            throw "Node.js executable missing"
        }

        foreach ($ServiceDefinition in $Services.Values) {
            foreach ($RequiredPath in @(
                $ServiceDefinition.Script
                $ServiceDefinition.Env
            )) {
                if (-not (
                    Test-Path -LiteralPath $RequiredPath -PathType Leaf
                )) {
                    throw "Required production file missing: $RequiredPath"
                }
            }
        }

        Assert-NoUnmanagedBackend

        # Node --env-file does not override existing
        # process environment variables.
        # Remove inherited application configuration keys
        # from this dedicated supervisor process.

        foreach ($EnvironmentKey in @(
            [Environment]::GetEnvironmentVariables("Process").Keys
        )) {
            if (
                [string]$EnvironmentKey -match
                    '^(?i:BRIDGE_|GATEWAY_|TWITCH_|STREAMCONNECT_)' -or
                [string]$EnvironmentKey -in @(
                    "NODE_ENV"
                    "NODE_OPTIONS"
                    "NODE_PATH"
                )
            ) {
                [Environment]::SetEnvironmentVariable(
                    [string]$EnvironmentKey,
                    $null,
                    "Process"
                )
            }
        }

        Initialize-PrivacyConfiguration

        Assert-PortsFree $AllBackendPorts

        Write-SupervisorLog "Beta supervisor started"

        $GatewayReady = $false
        $PreviousBridgeHold = $null

        while (-not (Test-StopRequested)) {
            if (-not (Test-ServiceReady "gateway")) {
                $GatewayReady = $false

                Stop-ManagedProcess "bridge"
                Stop-ManagedProcess "gateway"

                try {
                    $GatewayReady = Start-ServiceWithReadiness "gateway"
                }
                catch {
                    Write-SupervisorLog (
                        "Gateway startup failed: " +
                        $_.Exception.Message
                    ) "ERROR"

                    Stop-ManagedProcess "gateway"

                    if (
                        @(
                            $RestartHistory["gateway"] |
                                Where-Object {
                                    $_ -gt [DateTime]::UtcNow.AddMinutes(
                                        -$RestartWindowMinutes
                                    )
                                }
                        ).Count -ge $MaxStartsPerWindow
                    ) {
                        throw
                    }

                    if (-not (Wait-Interruptible $RestartDelaySeconds)) {
                        break
                    }

                    continue
                }

                if (-not $GatewayReady) {
                    continue
                }
            }
            else {
                $GatewayReady = $true
            }

            if (Test-StopRequested) {
                break
            }

            $BridgeHeld = Test-BridgeHeld

            if (
                $null -eq $PreviousBridgeHold -or
                $PreviousBridgeHold -ne $BridgeHeld
            ) {
                Write-SupervisorLog "Bridge hold state: $BridgeHeld"
                $PreviousBridgeHold = $BridgeHeld
            }

            if ($BridgeHeld) {
                Stop-ManagedProcess "bridge"
            }
            elseif ($GatewayReady) {
                if (-not (Test-ServiceReady "bridge")) {
                    Stop-ManagedProcess "bridge"

                    try {
                        $BridgeReady = Start-ServiceWithReadiness "bridge"
                    }
                    catch {
                        Write-SupervisorLog (
                            "Bridge startup failed: " +
                            $_.Exception.Message
                        ) "ERROR"

                        Stop-ManagedProcess "bridge"

                        if (
                            @(
                                $RestartHistory["bridge"] |
                                    Where-Object {
                                        $_ -gt [DateTime]::UtcNow.AddMinutes(
                                            -$RestartWindowMinutes
                                        )
                                    }
                            ).Count -ge $MaxStartsPerWindow
                        ) {
                            throw
                        }

                        if (-not (
                            Wait-Interruptible $RestartDelaySeconds
                        )) {
                            break
                        }

                        continue
                    }
                }
            }

            if (-not (Wait-Interruptible $PollSeconds)) {
                break
            }
        }

        Write-SupervisorLog "Supervisor stop requested"
    }
}
catch {
    $SupervisorExitCode = 1

    try {
        if ($HasMutex) {
            Write-SupervisorLog (
                "Supervisor failure: " +
                $_.Exception.Message
            ) "ERROR"
        }
        else {
            Write-Host "Supervisor mutex unavailable"
        }
    }
    catch {
        Write-Host "Supervisor error logging failed"
    }
}
finally {
    try {
        Stop-AllManagedProcesses
    }
    catch {
        $SupervisorExitCode = 1
        Write-Host "Supervisor process cleanup failed"
    }

    if ($HasMutex) {
        try {
            Write-SupervisorLog (
                "Supervisor stopped; exitCode=$SupervisorExitCode"
            )
        }
        catch {
            $SupervisorExitCode = 1
        }

        $Mutex.ReleaseMutex()
    }

    if ($null -ne $Mutex) {
        $Mutex.Dispose()
    }
}

exit $SupervisorExitCode