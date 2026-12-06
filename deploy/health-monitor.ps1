$ErrorActionPreference = "Stop"

$Root = "C:\HKC\StreamConnect"
$MonitorRoot = Join-Path $Root "monitoring"
$StatusPath = Join-Path $MonitorRoot "health-status.json"
$EventPath = Join-Path $MonitorRoot "events.jsonl"
$NodePath = "C:\Program Files\nodejs\node.exe"
$Encoding = New-Object Text.UTF8Encoding($false)

$Checks = New-Object System.Collections.Generic.List[object]
$Mutex = $null
$HasMutex = $false
$ExitCode = 0

function Add-Check {
    param(
        [string]$Name,
        [string]$Status,
        [string]$Detail
    )

    $Checks.Add([pscustomobject]@{
        name = $Name
        status = $Status
        detail = $Detail
    })
}

function Invoke-PrivacyHealthInspection {

    param(
        [ValidateSet("configuration","admin","journal")]
        [string]$Mode
    )

    $Tool = Join-Path $Root "deploy\privacy-health.cjs"
    $ConfigurationFile = Join-Path $Root "config\gateway.env"

    if (-not (Test-Path -LiteralPath $Tool -PathType Leaf)) {
        throw "Privacy health module missing"
    }

    $StartInfo = New-Object Diagnostics.ProcessStartInfo

    $StartInfo.FileName = $NodePath
    $StartInfo.Arguments = (
        '"' + $Tool + '" ' +
        $Mode + ' "' +
        $ConfigurationFile + '"'
    )

    $StartInfo.WorkingDirectory = $Root
    $StartInfo.UseShellExecute = $false
    $StartInfo.RedirectStandardOutput = $true
    $StartInfo.RedirectStandardError = $true
    $StartInfo.CreateNoWindow = $true

    foreach ($Key in @($StartInfo.EnvironmentVariables.Keys)) {

        if (
            [string]$Key -match
                '^(?i:GATEWAY_|BRIDGE_|TWITCH_|STREAMCONNECT_)' -or
            [string]$Key -in @(
                "NODE_OPTIONS","NODE_PATH","NODE_ENV"
            )
        ) {
            $StartInfo.EnvironmentVariables.Remove(
                [string]$Key
            )
        }
    }

    $Process = New-Object Diagnostics.Process
    $Process.StartInfo = $StartInfo

    $Started = $false

    try {

        if (-not $Process.Start()) {
            throw "Privacy inspection process failed to start"
        }

        $Started = $true

        $OutputTask = $Process.StandardOutput.ReadToEndAsync()
        $ErrorTask = $Process.StandardError.ReadToEndAsync()

        if (-not $Process.WaitForExit(25000)) {

            $Process.Kill()
            $null = $Process.WaitForExit(5000)

            throw "Privacy inspection timed out"
        }

        $Output = $OutputTask.GetAwaiter().GetResult()
        $null = $ErrorTask.GetAwaiter().GetResult()

        if ($Process.ExitCode -ne 0) {
            throw "Privacy inspection failed"
        }

        return (
            ConvertFrom-Json -InputObject $Output
        )

    }
    finally {

        if ($Started -and -not $Process.HasExited) {

            $Process.Kill()
            $null = $Process.WaitForExit(5000)
        }

        $Process.Dispose()
    }
}

function Test-ProtectedPrivacyPath {

    param([string]$Path)

    $Item = Get-Item -LiteralPath $Path -Force

    if (
        $Item.Attributes -band
        [IO.FileAttributes]::ReparsePoint
    ) {
        return $false
    }

    $Acl = Get-Acl -LiteralPath $Path

    $AllowedSids = @(
        "S-1-5-18",
        "S-1-5-32-544"
    )

    $OwnerSid = $Acl.GetOwner(
        [Security.Principal.SecurityIdentifier]
    ).Value

    if ($OwnerSid -notin $AllowedSids) {
        return $false
    }

    $Rules = @(
        $Acl.GetAccessRules(
            $true,
            $true,
            [Security.Principal.SecurityIdentifier]
        )
    )

    foreach ($Rule in $Rules) {

        if (
            $Rule.AccessControlType -eq
                [Security.AccessControl.AccessControlType]::Allow -and
            $Rule.IdentityReference.Value -notin $AllowedSids
        ) {
            return $false
        }
    }

    $SystemRules = @(
        $Rules | Where-Object {
            $_.IdentityReference.Value -eq "S-1-5-18" -and
            $_.AccessControlType -eq
                [Security.AccessControl.AccessControlType]::Allow
        }
    )

    return ($SystemRules.Count -gt 0)
}

function Test-SystemOwner {
    param($Process)

    $Owner = Invoke-CimMethod `
        -InputObject $Process `
        -MethodName GetOwnerSid

    return (
        $Owner.ReturnValue -eq 0 -and
        $Owner.Sid -eq "S-1-5-18"
    )
}

function Write-AtomicJson {
    param([string]$Path, $Value)

    $Temporary = "$Path.$([guid]::NewGuid().ToString('N')).tmp"

    try {
        $Json = ConvertTo-Json `
            -InputObject $Value -Depth 12

        [IO.File]::WriteAllText(
            $Temporary,
            $Json,
            $Encoding
        )

        if ([IO.File]::Exists($Path)) {
            $Backup = "$Temporary.previous"

            [IO.File]::Replace(
                $Temporary,
                $Path,
                $Backup
            )

            [IO.File]::Delete($Backup)
        }
        else {
            [IO.File]::Move($Temporary, $Path)
        }
    }
    finally {
        if ([IO.File]::Exists($Temporary)) {
            [IO.File]::Delete($Temporary)
        }
    }
}

function Get-BackendProcess {
    param(
        [string]$Role,
        [int]$ParentId,
        [object[]]$Processes
    )

    $Entry = "$Root\app\apps\$Role\dist\index.js"

    $Pattern = '(?i)(?:^|[\s"])' +
        [regex]::Escape($Entry) +
        '(?:$|[\s"])'

    return @(
        $Processes | Where-Object {
            $_.Name -eq "node.exe" -and
            $_.ExecutablePath -eq $NodePath -and
            $_.ParentProcessId -eq $ParentId -and
            $_.CommandLine -match $Pattern
        }
    )
}

function Test-ListenerGroup {
    param(
        [string]$Role,
        [int]$ProcessId,
        [int[]]$Ports,
        [object[]]$Listeners
    )

    foreach ($Port in $Ports) {
        $Entries = @(
            $Listeners | Where-Object {
                $_.LocalPort -eq $Port
            }
        )

        $Invalid = @(
            $Entries | Where-Object {
                $_.OwningProcess -ne $ProcessId -or
                $_.LocalAddress -notin @("127.0.0.1","::1")
            }
        )

        if ($Entries.Count -eq 0 -or $Invalid.Count -gt 0) {
            Add-Check "$Role-port-$Port" "CRITICAL" `
                "Missing listener or unexpected ownership/binding"
        }
        else {
            Add-Check "$Role-port-$Port" "HEALTHY" `
                "Expected loopback listener"
        }
    }
}

try {
    $Mutex = New-Object Threading.Mutex(
        $false,
        "Global\HKC_StreamConnect_HealthMonitor"
    )

    try {
        $HasMutex = $Mutex.WaitOne(0)
    }
    catch [Threading.AbandonedMutexException] {
        $HasMutex = $true
    }

    if (-not $HasMutex) {
        exit 0
    }

    $Now = [datetime]::UtcNow
    $Previous = $null

    if (Test-Path -LiteralPath $StatusPath) {
        try {
            $Previous = ConvertFrom-Json -InputObject (
                [IO.File]::ReadAllText($StatusPath)
            )
        }
        catch {
            Add-Check "previous-status" "DEGRADED" `
                "Previous monitoring state unreadable"
        }
    }

    $StopRequested = Test-Path `
        -LiteralPath "$Root\data\supervisor.stop"

    $BridgeHeld = Test-Path `
        -LiteralPath "$Root\data\bridge.hold"

    $Task = Get-ScheduledTask `
        -TaskName "HKC-StreamConnect" `
        -TaskPath "\"

    $Processes = @(
        Get-CimInstance Win32_Process
    )

    $Listeners = @(
        Get-NetTCPConnection -State Listen
    )

    $SupervisorPattern = '(?i)(?:^|[\s"])' +
        [regex]::Escape("$Root\deploy\supervisor.ps1") +
        '(?:$|[\s"])'

    $Supervisors = @(
        $Processes | Where-Object {
            $_.Name -eq "powershell.exe" -and
            $_.ExecutablePath -eq (
                "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
            ) -and
            $_.CommandLine -match $SupervisorPattern
        }
    )

    $SupervisorId = $null
    $GatewayId = $null
    $BridgeId = $null

    if ($StopRequested) {
        Add-Check "supervisor" "MAINTENANCE" `
            "Supervisor stop marker present"
    }
    elseif (
        $Task.State -eq "Running" -and
        $Supervisors.Count -eq 1 -and
        (Test-SystemOwner $Supervisors[0])
    ) {
        $SupervisorId = [int]$Supervisors[0].ProcessId

        Add-Check "supervisor" "HEALTHY" `
            "Scheduled task and SYSTEM process verified"
    }
    else {
        Add-Check "supervisor" "CRITICAL" `
            "Supervisor task or process verification failed"
    }

    if ($null -ne $SupervisorId) {
        $Gateways = @(
            Get-BackendProcess "gateway" `
                $SupervisorId $Processes
        )

        if (
            $Gateways.Count -eq 1 -and
            (Test-SystemOwner $Gateways[0])
        ) {
            $GatewayId = [int]$Gateways[0].ProcessId

            Add-Check "gateway" "HEALTHY" `
                "Managed SYSTEM process verified"

            Test-ListenerGroup "gateway" $GatewayId `
                @(3002,3004,3006,3007) $Listeners
        }
        else {
            Add-Check "gateway" "CRITICAL" `
                "Expected gateway process missing or invalid"
        }

        $Bridges = @(
            Get-BackendProcess "bridge" `
                $SupervisorId $Processes
        )

        if ($BridgeHeld) {
            if ($Bridges.Count -eq 0) {
                Add-Check "bridge" "MAINTENANCE" `
                    "Bridge hold marker present"
            }
            else {
                Add-Check "bridge" "DEGRADED" `
                    "Bridge hold present but process still running"
            }
        }
        elseif (
            $Bridges.Count -eq 1 -and
            (Test-SystemOwner $Bridges[0])
        ) {
            $BridgeId = [int]$Bridges[0].ProcessId

            Add-Check "bridge" "HEALTHY" `
                "Managed SYSTEM process verified"

            Test-ListenerGroup "bridge" $BridgeId `
                @(3003) $Listeners
        }
        else {
            Add-Check "bridge" "CRITICAL" `
                "Expected bridge process missing or invalid"
        }
    }
    else {
        $BackendStatus = "UNKNOWN"

        if ($StopRequested) {
            $BackendStatus = "MAINTENANCE"
        }

        Add-Check "gateway" $BackendStatus `
            "Supervisor unavailable for process correlation"

        Add-Check "bridge" $BackendStatus `
            "Supervisor unavailable for process correlation"
    }

    # Privacy administration is checked independently
    # of Bridge availability.

    $PrivacyConfiguration = $null

    try {

        $PrivacyConfiguration = Invoke-PrivacyHealthInspection `
            "configuration"

        if (
            $null -eq $PrivacyConfiguration -or
            $PrivacyConfiguration.enabled -isnot [bool]
        ) {
            throw "Invalid privacy configuration result"
        }

        if ($PrivacyConfiguration.enabled) {

            if (
                $PrivacyConfiguration.adminPort -ne 3005 -or
                [string]::IsNullOrWhiteSpace(
                    $PrivacyConfiguration.journalPath
                )
            ) {
                throw "Invalid active privacy configuration"
            }

            Add-Check "privacy-configuration" "HEALTHY" `
                "Active privacy configuration verified"

        }
        else {

            Add-Check "privacy-configuration" "HEALTHY" `
                "Privacy administration not configured"
        }

    }
    catch {

        $PrivacyConfiguration = $null

        Add-Check "privacy-configuration" "CRITICAL" `
            "Privacy configuration missing or invalid"
    }

    if ($null -eq $PrivacyConfiguration) {

        foreach ($CheckName in @(
            "gateway-port-3005",
            "privacy-journal-access",
            "privacy-admin-authentication",
            "privacy-journal-integrity"
        )) {
            Add-Check $CheckName "UNKNOWN" `
                "Privacy configuration could not be verified"
        }

    }
    elseif (-not $PrivacyConfiguration.enabled) {

        $UnexpectedAdminListeners = @(
            $Listeners | Where-Object {
                $_.LocalPort -eq 3005 -and
                $null -ne $GatewayId -and
                $_.OwningProcess -eq $GatewayId
            }
        )

        if ($UnexpectedAdminListeners.Count -gt 0) {

            Add-Check "gateway-port-3005" "CRITICAL" `
                "Unexpected administration listener"

        }
        else {

            Add-Check "gateway-port-3005" "HEALTHY" `
                "Administration listener not required"
        }

        foreach ($CheckName in @(
            "privacy-journal-access",
            "privacy-admin-authentication",
            "privacy-journal-integrity"
        )) {
            Add-Check $CheckName "HEALTHY" `
                "Not applicable: privacy administration disabled"
        }

    }
    else {

        $AdminListenerVerified = $false
        $JournalAccessVerified = $false
        $AdminPort = [int]$PrivacyConfiguration.adminPort

        $AdminListeners = @(
            $Listeners | Where-Object {
                $_.LocalPort -eq $AdminPort
            }
        )

        if (
            $null -ne $GatewayId -and
            $AdminListeners.Count -eq 1 -and
            $AdminListeners[0].OwningProcess -eq $GatewayId -and
            $AdminListeners[0].LocalAddress -eq "127.0.0.1"
        ) {

            $AdminListenerVerified = $true

            Add-Check "gateway-port-3005" "HEALTHY" `
                "Exact Gateway-owned IPv4 loopback listener verified"

        }
        elseif (
            $StopRequested -and
            $AdminListeners.Count -eq 0
        ) {

            Add-Check "gateway-port-3005" "MAINTENANCE" `
                "Supervisor stop marker present"

        }
        else {

            Add-Check "gateway-port-3005" "CRITICAL" `
                "Missing or unexpected privacy listener"
        }

        try {

            $JournalPath = [string]$PrivacyConfiguration.journalPath

            $JournalParent = Split-Path `
                -Path $JournalPath `
                -Parent

            $ConfigurationPath = Join-Path `
                $Root "config\gateway.env"

            if (
                -not (Test-Path -LiteralPath $JournalPath -PathType Leaf) -or
                -not (Test-ProtectedPrivacyPath $JournalPath) -or
                -not (Test-ProtectedPrivacyPath $JournalParent) -or
                -not (Test-ProtectedPrivacyPath $ConfigurationPath)
            ) {
                throw "Privacy path access policy not verified"
            }

            $JournalAccessVerified = $true

            Add-Check "privacy-journal-access" "HEALTHY" `
                "Journal and configuration ACL allowlist verified"

        }
        catch {

            Add-Check "privacy-journal-access" "CRITICAL" `
                "Journal or configuration access policy failed"
        }

        if ($StopRequested) {

            Add-Check "privacy-admin-authentication" "MAINTENANCE" `
                "Supervisor stop marker present"

        }
        elseif (
            -not $AdminListenerVerified -or
            -not $JournalAccessVerified
        ) {

            Add-Check "privacy-admin-authentication" "UNKNOWN" `
                "Required listener or protected paths unavailable"

        }
        else {

            try {

                $AdminResult = Invoke-PrivacyHealthInspection `
                    "admin"

                if (
                    $AdminResult.enabled -ne $true -or
                    $AdminResult.status -ne "HEALTHY" -or
                    $AdminResult.missingSecretStatus -ne 401 -or
                    $AdminResult.wrongSecretStatus -ne 401 -or
                    $AdminResult.authenticatedStatus -ne 404 -or
                    $AdminResult.securityHeadersVerified -ne $true -or
                    $AdminResult.credentialsIncluded -ne $false -or
                    $AdminResult.executionRequestSent -ne $false
                ) {
                    throw "Privacy authentication not verified"
                }

                Add-Check "privacy-admin-authentication" "HEALTHY" `
                    "Unauthorized 401 and authenticated status 404 verified"

            }
            catch {

                Add-Check "privacy-admin-authentication" "CRITICAL" `
                    "Non-destructive privacy API inspection failed"
            }
        }

        try {

            $PrivacyDatabaseResult = ConvertFrom-Json -InputObject (
                [IO.File]::ReadAllText(
                    "$MonitorRoot\database-health.json"
                )
            )

            if (
                $PrivacyDatabaseResult.schemaVersion -ne 1 -or
                $PrivacyDatabaseResult.executionIdentity -ne "S-1-5-18" -or
                $PrivacyDatabaseResult.executionFailed -ne $false -or
                $null -eq $PrivacyDatabaseResult.privacyJournal
            ) {
                throw "Privacy database report invalid"
            }

            $PrivacyReport = $PrivacyDatabaseResult.privacyJournal

            $PrivacyReportCompleted = [datetimeoffset]::Parse(
                [string]$PrivacyDatabaseResult.completedAtUtc,
                [Globalization.CultureInfo]::InvariantCulture
            ).UtcDateTime

            $PrivacyAgeHours = (
                [datetime]::UtcNow - $PrivacyReportCompleted
            ).TotalHours

            if (
                $PrivacyAgeHours -lt 0 -or
                $PrivacyReport.enabled -ne $true -or
                $PrivacyReport.journalPath -ne
                    $PrivacyConfiguration.journalPath -or
                $PrivacyReport.readOnly -ne $true -or
                $PrivacyReport.queryOnly -ne $true -or
                $PrivacyReport.automaticRepairPerformed -ne $false
            ) {
                throw "Privacy database report contract invalid"
            }

            if (
                $PrivacyReport.status -eq "CRITICAL" -or
                $PrivacyReport.schemaVerified -ne $true -or
                $PrivacyReport.integrityOk -ne $true -or
                $null -eq $PrivacyReport.foreignKeyViolations -or
                $PrivacyReport.foreignKeyViolations -ne 0
            ) {

                Add-Check "privacy-journal-integrity" "CRITICAL" `
                    "Privacy journal inspection reported violations"

            }
            elseif ($PrivacyReport.status -ne "HEALTHY") {

                throw "Privacy journal health result invalid"

            }
            elseif ($PrivacyAgeHours -gt 26) {

                Add-Check "privacy-journal-integrity" "DEGRADED" `
                    "Privacy journal integrity report older than 26 hours"

            }
            else {

                Add-Check "privacy-journal-integrity" "HEALTHY" `
                    "Read-only dedicated journal integrity verified"
            }

        }
        catch {

            Add-Check "privacy-journal-integrity" "UNKNOWN" `
                "Privacy journal integrity report unavailable or invalid"
        }
    }

    if ($null -ne $BridgeId -and $null -ne $GatewayId) {
        $Connections = @(
            Get-NetTCPConnection -State Established `
                -ErrorAction SilentlyContinue
        )

        $BridgeConnections = @(
            $Connections | Where-Object {
                $_.OwningProcess -eq $BridgeId
            }
        )

        $GatewayLinks = @(
            $BridgeConnections | Where-Object {
                $_.RemotePort -eq 3002 -and
                $_.RemoteAddress -in @("127.0.0.1","::1")
            }
        )

        $MatchedLinks = @(
            foreach ($Link in $GatewayLinks) {
                $Connections | Where-Object {
                    $_.OwningProcess -eq $GatewayId -and
                    $_.LocalPort -eq 3002 -and
                    $_.RemotePort -eq $Link.LocalPort -and
                    $_.LocalAddress -eq $Link.RemoteAddress -and
                    $_.RemoteAddress -eq $Link.LocalAddress
                }
            }
        )

        if ($MatchedLinks.Count -ge 1) {
            Add-Check "bridge-gateway-tcp" "HEALTHY" `
                "Established connection correlated at both endpoints"
        }
        else {
            Add-Check "bridge-gateway-tcp" "DEGRADED" `
                "No matching established gateway connection"
        }

        $Remote443 = @(
            $BridgeConnections | Where-Object {
                $_.RemotePort -eq 443 -and
                $_.RemoteAddress -notin @("127.0.0.1","::1")
            }
        )

        if ($Remote443.Count -ge 1) {
            Add-Check "bridge-remote-tcp" "HEALTHY" `
                "Established remote TCP connection on port 443"
        }
        else {
            Add-Check "bridge-remote-tcp" "DEGRADED" `
                "No established remote TCP connection on port 443"
        }
    }

    Add-Check "eventsub-application-health" "UNKNOWN" `
        "No verified application-level health interface"

    $Caddy = Get-Service -Name "caddy"

    if ($Caddy.Status -eq "Running") {
        Add-Check "caddy" "HEALTHY" "Service running"
    }
    else {
        Add-Check "caddy" "CRITICAL" "Service not running"
    }

    $HttpStatus = $null

    try {
        $Request = [Net.HttpWebRequest]::Create(
            "https://streamconnect.hundekuchenlive.de/api/owner/me"
        )

        $Request.Method = "GET"
        $Request.Timeout = 10000
        $Request.ReadWriteTimeout = 10000
        $Request.AllowAutoRedirect = $false
        $Request.Proxy = $null

        try {
            $Response = $Request.GetResponse()
        }
        catch [Net.WebException] {
            if ($null -eq $_.Exception.Response) {
                throw
            }

            $Response = $_.Exception.Response
        }

        try {
            $HttpStatus = [int]$Response.StatusCode
        }
        finally {
            $Response.Close()
        }

        if ($HttpStatus -eq 401) {
            Add-Check "https-owner-route" "HEALTHY" `
                "HTTPS request returned expected HTTP 401"
        }
        elseif ($StopRequested) {
            Add-Check "https-owner-route" "MAINTENANCE" `
                "Supervisor maintenance marker present"
        }
        else {
            Add-Check "https-owner-route" "CRITICAL" `
                "Unexpected HTTP status: $HttpStatus"
        }
    }
    catch {
        Add-Check "https-owner-route" "DEGRADED" `
            "HTTPS request failed"
    }

    $OS = Get-CimInstance Win32_OperatingSystem

    $Disk = Get-CimInstance Win32_LogicalDisk `
        -Filter "DeviceID='C:'"

    $FreeMemoryMiB = [Math]::Round(
        $OS.FreePhysicalMemory / 1024, 2
    )

    $DiskFreePercent = [Math]::Round(
        100 * $Disk.FreeSpace / $Disk.Size, 2
    )

    $MemoryStatus = "HEALTHY"

    if ($FreeMemoryMiB -lt 1024) {
        $MemoryStatus = "CRITICAL"
    }
    elseif ($FreeMemoryMiB -lt 2048) {
        $MemoryStatus = "DEGRADED"
    }

    Add-Check "system-memory" $MemoryStatus `
        "Free memory: $FreeMemoryMiB MiB"

    $DiskStatus = "HEALTHY"

    if ($DiskFreePercent -lt 10) {
        $DiskStatus = "CRITICAL"
    }
    elseif ($DiskFreePercent -lt 20) {
        $DiskStatus = "DEGRADED"
    }

    Add-Check "system-disk" $DiskStatus `
        "Free disk space: $DiskFreePercent percent"

    $LogFiles = @(
        Get-ChildItem -LiteralPath "$Root\logs" -File
    )

    $LogBytes = [long](
        ($LogFiles | Measure-Object Length -Sum).Sum
    )

    $LogStatus = "HEALTHY"

    if ($LogBytes -ge 100MB) {
        $LogStatus = "DEGRADED"
    }

    Add-Check "application-log-size" $LogStatus `
        "Application log bytes: $LogBytes"

    $DatabaseResultPath = "$MonitorRoot\database-health.json"

    try {
        if (-not (Test-Path -LiteralPath $DatabaseResultPath -PathType Leaf)) {
            throw "Database health result missing."
        }

        $DatabaseResult = ConvertFrom-Json -InputObject (
            [IO.File]::ReadAllText($DatabaseResultPath)
        )

        if (
            $DatabaseResult.schemaVersion -ne 1 -or
            $DatabaseResult.executionIdentity -ne "S-1-5-18" -or
            $DatabaseResult.executionFailed -isnot [bool] -or
            $DatabaseResult.executionFailed
        ) {
            throw "Database health execution not verified."
        }

        if (
            $DatabaseResult.database -ne "$Root\data\gateway.sqlite" -or
            $DatabaseResult.readOnly -ne $true -or
            $DatabaseResult.queryOnly -ne $true -or
            $DatabaseResult.integrityOk -isnot [bool] -or
            $null -eq $DatabaseResult.foreignKeyViolations -or
            $DatabaseResult.foreignKeyViolations -lt 0
        ) {
            throw "Database health result contract invalid."
        }

        $DatabaseStarted = [datetimeoffset]::Parse(
            $DatabaseResult.checkedAtUtc
        ).UtcDateTime

        $DatabaseCompleted = [datetimeoffset]::Parse(
            $DatabaseResult.completedAtUtc
        ).UtcDateTime

        $DatabaseAgeHours = (
            [datetime]::UtcNow - $DatabaseCompleted
        ).TotalHours

        if (
            $DatabaseCompleted -lt $DatabaseStarted -or
            $DatabaseAgeHours -lt 0
        ) {
            throw "Database health timestamp invalid."
        }

        if (
            -not $DatabaseResult.integrityOk -or
            $DatabaseResult.foreignKeyViolations -gt 0
        ) {
            Add-Check "sqlite-integrity" "CRITICAL" `
                "Last database inspection reported integrity violations"
        }
        elseif ($DatabaseResult.status -ne "HEALTHY") {
            throw "Database health status inconsistent."
        }
        elseif ($DatabaseAgeHours -gt 26) {
            Add-Check "sqlite-integrity" "DEGRADED" `
                "Last successful database inspection older than 26 hours"
        }
        else {
            $DatabaseAgeText = "{0:F2}" -f $DatabaseAgeHours

            Add-Check "sqlite-integrity" "HEALTHY" `
                "Last read-only integrity check passed; age hours: $DatabaseAgeText"
        }
    }
    catch {
        Add-Check "sqlite-integrity" "UNKNOWN" `
            "Database health result missing, failed or invalid"
    }

    $RetentionTemporary = $null

    try {
        $RetentionCutoff = [datetime]::UtcNow.AddDays(-30)
        $RetainedLines = New-Object System.Collections.Generic.List[string]
        $ExpiredCount = 0
        $InvalidCount = 0

        if (Test-Path -LiteralPath $EventPath -PathType Leaf) {
            $EventItem = Get-Item -LiteralPath $EventPath

            if (
                $EventItem.Attributes -band
                [IO.FileAttributes]::ReparsePoint
            ) {
                throw "Unexpected event log reparse point."
            }

            if ($EventItem.Length -gt 10MB) {
                throw "Monitoring event log exceeds safe processing limit."
            }

            foreach ($Line in [IO.File]::ReadLines($EventPath)) {
                try {
                    $Event = ConvertFrom-Json -InputObject $Line

                    if (
                        $null -eq $Event.timestampUtc -or
                        $null -eq $Event.currentStatus -or
                        $null -eq $Event.checks
                    ) {
                        throw "Invalid event record."
                    }

                    $EventTimestamp = [datetimeoffset]::Parse(
                        $Event.timestampUtc
                    ).UtcDateTime

                    if ($EventTimestamp -gt [datetime]::UtcNow) {
                        throw "Future event timestamp."
                    }

                    if ($EventTimestamp -lt $RetentionCutoff) {
                        $ExpiredCount++
                    }
                    else {
                        $RetainedLines.Add($Line)
                    }
                }
                catch {
                    $InvalidCount++
                    $RetainedLines.Add($Line)
                }
            }

            if ($ExpiredCount -gt 0) {
                $RetentionTemporary = (
                    "$EventPath." +
                    [guid]::NewGuid().ToString("N") +
                    ".tmp"
                )

                [IO.File]::WriteAllLines(
                    $RetentionTemporary,
                    $RetainedLines.ToArray(),
                    $Encoding
                )

                $RetentionBackup = "$RetentionTemporary.previous"

                [IO.File]::Replace(
                    $RetentionTemporary,
                    $EventPath,
                    $RetentionBackup
                )

                [IO.File]::Delete($RetentionBackup)
            }
        }

        if ($InvalidCount -gt 0) {
            Add-Check "monitor-event-retention" "DEGRADED" `
                "Invalid records preserved: $InvalidCount"
        }
        else {
            Add-Check "monitor-event-retention" "HEALTHY" `
                "30-day retention applied; expired records removed: $ExpiredCount"
        }
    }
    catch {
        Add-Check "monitor-event-retention" "DEGRADED" `
            "Monitoring event retention could not complete"
    }
    finally {
        if (
            $null -ne $RetentionTemporary -and
            [IO.File]::Exists($RetentionTemporary)
        ) {
            [IO.File]::Delete($RetentionTemporary)
        }
    }

    $Overall = "HEALTHY"

    if (@($Checks | Where-Object status -eq "CRITICAL").Count -gt 0) {
        $Overall = "CRITICAL"
    }
    elseif (@($Checks | Where-Object status -eq "DEGRADED").Count -gt 0) {
        $Overall = "DEGRADED"
    }
    elseif ($StopRequested -or $BridgeHeld) {
        $Overall = "MAINTENANCE"
    }
    elseif (@($Checks | Where-Object status -eq "UNKNOWN").Count -gt 0) {
        $Overall = "UNKNOWN"
    }

    $State = [ordered]@{
        schemaVersion = 1
        checkedAtUtc = $Now.ToString("o")
        completedAtUtc = [datetime]::UtcNow.ToString("o")
        executionIdentity = (
            [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        )
        overallStatus = $Overall
        supervisorPid = $SupervisorId
        gatewayPid = $GatewayId
        bridgePid = $BridgeId
        stopRequested = $StopRequested
        bridgeHeld = $BridgeHeld
        resources = [ordered]@{
            freeMemoryMiB = $FreeMemoryMiB
            diskFreePercent = $DiskFreePercent
            applicationLogBytes = $LogBytes
            applicationLogFiles = $LogFiles.Count
        }
        checks = @($Checks.ToArray())
    }

    $Fingerprint = (
        @(
            $Checks |
                Sort-Object name |
                ForEach-Object {
                    "$($_.name):$($_.status)"
                }
        ) -join "|"
    )

    $State["stateFingerprint"] = $Fingerprint

    if (
        $null -eq $Previous -or
        $Previous.stateFingerprint -ne $Fingerprint
    ) {
        $Event = [ordered]@{
            timestampUtc = $Now.ToString("o")
            previousStatus = $Previous.overallStatus
            currentStatus = $Overall
            checks = @(
                $Checks | Select-Object name,status
            )
        }

        $EventJson = ConvertTo-Json `
            -InputObject $Event -Depth 8 -Compress

        [IO.File]::AppendAllText(
            $EventPath,
            $EventJson + [Environment]::NewLine,
            $Encoding
        )
    }

    Write-AtomicJson $StatusPath $State

    Write-Output "MONITOR_EXECUTION_COMPLETED"
    Write-Output "OVERALL_STATUS: $Overall"
}
catch {
    $ExitCode = 1

    $Failure = [ordered]@{
        schemaVersion = 1
        checkedAtUtc = [datetime]::UtcNow.ToString("o")
        overallStatus = "UNKNOWN"
        executionFailed = $true
        errorType = $_.Exception.GetType().FullName
    }

    try {
        Write-AtomicJson $StatusPath $Failure
    }
    catch {
        [Console]::Error.WriteLine(
            "Unable to persist monitor failure state."
        )
    }

    [Console]::Error.WriteLine(
        "Monitoring execution failed."
    )
}
finally {
    if ($HasMutex -and $null -ne $Mutex) {
        $Mutex.ReleaseMutex()
    }

    if ($null -ne $Mutex) {
        $Mutex.Dispose()
    }
}

exit $ExitCode
