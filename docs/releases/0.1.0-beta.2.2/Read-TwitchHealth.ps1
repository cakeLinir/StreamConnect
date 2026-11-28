[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string[]] $BridgeLog,
    [ValidatePattern('^[0-9]{1,32}$')]
    [string[]] $TwitchUserId = @(),
    [string] $AppRoot = 'C:\HKC\StreamConnect\app',
    [ValidateRange(1, 100000)]
    [int] $TailLines = 8000
)

function Get-UtcLogTime($value) {
    # PowerShell 7 may have already converted an ISO timestamp from JSON.
    if ($value -is [datetime]) { return $value.ToUniversalTime() }
    if ($value -is [datetimeoffset]) { return $value.UtcDateTime }
    if ($value -isnot [string] -or
        $value -cnotmatch '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?Z$') { return $null }
    $parsed = [datetimeoffset]::MinValue
    if ([datetimeoffset]::TryParse($value, [cultureinfo]::InvariantCulture,
        [Globalization.DateTimeStyles]::AssumeUniversal, [ref] $parsed)) { return $parsed.UtcDateTime }
    return $null
}

function Get-AllowedValue($value, [string[]] $allowed) {
    if ($value -is [string] -and $allowed -ccontains $value) { return $value }
    return $null
}

$taskNames = @('HKC-StreamConnect', 'HKC-StreamConnect-HealthMonitor', 'HKC-StreamConnect-DatabaseHealth')
$taskStates = foreach ($name in $taskNames) {
    try {
        $tasks = @(Get-ScheduledTask -TaskName $name -ErrorAction Stop)
        foreach ($task in $tasks) {
            [ordered]@{
                name = $name
                state = Get-AllowedValue ([string] $task.State) @('Unknown', 'Disabled', 'Queued', 'Ready', 'Running')
            }
        }
    }
    catch { [ordered]@{ name = $name; state = 'Unavailable' } }
}

$installed = [ordered]@{}
foreach ($service in @('bridge', 'gateway')) {
    $installed[$service] = 'Unavailable'
    try {
        $path = Join-Path $AppRoot "apps/$service/package.json"
        $version = (Get-Content -LiteralPath $path -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop).version
        if ($version -is [string] -and $version -cmatch '^0\.1\.0-beta\.\d+(\.\d+)?$') {
            $installed[$service] = $version
        }
    }
    catch { }
}

$expected = @($TwitchUserId | Sort-Object -Unique)
$reauthorizationReasons = @('authorization_revoked', 'invalid_refresh_token', 'client_mismatch',
    'user_mismatch', 'missing_scope', 'disconnected_by_user')
$eventSubReasons = @('socket_open_failed', 'welcome_timeout', 'invalid_frame', 'invalid_message', 'socket_error',
    'socket_closed', 'invalid_welcome', 'subscription_timeout', 'missing_reconnect_url', 'untrusted_reconnect_url',
    'handover_timeout', 'notification_delivery_failed', 'keepalive_timeout')
$accounts = @{}
foreach ($id in $expected) {
    $accounts[$id] = @{ lifecycle = $null; eventSub = $null; refreshes = @{} }
}
$subscriptionFailures = @{}
$connectionErrors = 0
$connectionErrorsByReason = @{}
$chatReceived = 0
$chatAcknowledged = 0
$gatewayPersisted = 0
$gatewayClosed = 0
$gatewayReconnects = 0
$logsRead = 0
$logsUnavailable = 0

foreach ($path in $BridgeLog) {
    try {
        $lines = @(Get-Content -LiteralPath $path -Tail $TailLines -ErrorAction Stop)
        $logsRead++
    }
    catch { $logsUnavailable++; continue }

    foreach ($line in $lines) {
        if ($line.Contains('[Bridge] Twitch chat received:')) { $chatReceived++ }
        if ($line.Contains('[Bridge] Twitch chat acknowledged:')) { $chatAcknowledged++ }
        if ($line.Contains('[Bridge] Gateway persisted:')) { $gatewayPersisted++ }
        if ($line.Contains('[Bridge] Gateway connection closed:')) { $gatewayClosed++ }
        if ($line.Contains('[Bridge] Gateway reconnect in ')) { $gatewayReconnects++ }
        $start = $line.IndexOf('{"event":', [StringComparison]::Ordinal)
        if ($start -lt 0) { continue }
        try { $record = $line.Substring($start) | ConvertFrom-Json -ErrorAction Stop }
        catch { continue }

        if ($record.event -ceq 'eventsub_connection_error') {
            $connectionErrors++
            $reason = Get-AllowedValue $record.reason $eventSubReasons
            if ($null -eq $reason) { $reason = 'unknown' }
            $connectionErrorsByReason[$reason] = 1 + $connectionErrorsByReason[$reason]
            continue
        }
        if ($record.event -ceq 'eventsub_subscription_failed') {
            $code = [string] $record.httpStatus
            if ($code -cnotmatch '^[1-5][0-9]{2}$') { $code = 'unknown' }
            $subscriptionFailures[$code] = 1 + $subscriptionFailures[$code]
            continue
        }
        if ($record.event -cnotin @('twitch_oauth_lifecycle', 'eventsub_connection_status')) { continue }
        $id = $record.twitchUserId
        if ($id -isnot [string] -or $id -cnotmatch '^[0-9]{1,32}$' -or
            ($expected.Count -gt 0 -and $id -cnotin $expected)) { continue }

        $time = Get-UtcLogTime $record.timestamp
        if ($null -eq $time) { continue }
        if (!$accounts.ContainsKey($id)) {
            $accounts[$id] = @{ lifecycle = $null; eventSub = $null; refreshes = @{} }
        }
        $account = $accounts[$id]

        if ($record.event -ceq 'twitch_oauth_lifecycle') {
            $lastRefreshed = Get-UtcLogTime $record.lastRefreshedAt
            if ($null -ne $lastRefreshed) { $account.refreshes[$lastRefreshed.ToString('o')] = $true }
            if ($null -eq $account.lifecycle -or $time -ge $account.lifecycle.timestamp) {
                $code = [string] $record.httpStatus
                $account.lifecycle = [ordered]@{
                    timestamp = $time
                    status = Get-AllowedValue $record.status @('validated', 'refreshed', 'retry_scheduled', 'reauthorization_required')
                    lastValidatedAt = Get-UtcLogTime $record.lastValidatedAt
                    lastRefreshedAt = $lastRefreshed
                    expiresAt = Get-UtcLogTime $record.expiresAt
                    refreshResult = Get-AllowedValue $record.refreshResult @('not_attempted', 'pending', 'succeeded', 'deferred', 'failed', 'reauthorization_required')
                    reauthorizationReason = Get-AllowedValue $record.reauthorizationReason $reauthorizationReasons
                    httpStatus = if ($code -cmatch '^[1-5][0-9]{2}$') { [int] $code } else { $null }
                    nextAttemptAt = Get-UtcLogTime $record.nextAttemptAt
                }
            }
        }
        elseif ($null -eq $account.eventSub -or $time -ge $account.eventSub.timestamp) {
            $account.eventSub = [ordered]@{
                timestamp = $time
                status = Get-AllowedValue $record.status @('authorized_not_connected', 'connecting', 'connected', 'reconnecting', 'subscription_failed', 'revoked')
                connected = if ($record.connected -is [bool]) { $record.connected } else { $null }
                lastEventAt = Get-UtcLogTime $record.lastEventAt
                authorizationRequiredReason = Get-AllowedValue $record.authorizationRequiredReason $reauthorizationReasons
            }
        }
    }
}

$now = [datetime]::UtcNow
$rows = @(
    foreach ($id in ($accounts.Keys | Sort-Object)) {
        $account = $accounts[$id]
        $snapshot = $account.eventSub
        $health = 'UNKNOWN'
        if ($null -ne $snapshot.status -and $null -ne $snapshot.connected -and
            $snapshot.timestamp -ge $now.AddMinutes(-12) -and
            $snapshot.timestamp -le $now.AddMinutes(1)) {
            $health = if ($snapshot.connected) { 'HEALTHY' } else { 'DEGRADED' }
        }
        [ordered]@{
            twitchUserId = $id
            eventSubHealth = $health
            eventSub = $snapshot
            lifecycle = $account.lifecycle
            successfulRefreshTimesUtc = @($account.refreshes.Keys | Sort-Object)
        }
    }
)
$overall = 'UNKNOWN'
if ($expected.Count -gt 0) {
    $states = @($rows | ForEach-Object { $_.eventSubHealth })
    if ($states -contains 'DEGRADED') { $overall = 'DEGRADED' }
    elseif ($states -notcontains 'UNKNOWN') { $overall = 'HEALTHY' }
}

[ordered]@{
    observedAtUtc = $now
    installedVersions = $installed
    scheduledTasks = @($taskStates)
    logsRead = $logsRead
    logsUnavailable = $logsUnavailable
    scannedLinesPerLogMaximum = $TailLines
    subscriptionFailuresByHttpStatus = $subscriptionFailures
    eventSubConnectionErrors = $connectionErrors
    eventSubConnectionErrorsByReason = $connectionErrorsByReason
    chatReceived = $chatReceived
    chatAcknowledged = $chatAcknowledged
    gatewayPersisted = $gatewayPersisted
    gatewayClosed = $gatewayClosed
    gatewayReconnects = $gatewayReconnects
    eventSubApplicationHealth = $overall
    accounts = $rows
} | ConvertTo-Json -Depth 6
