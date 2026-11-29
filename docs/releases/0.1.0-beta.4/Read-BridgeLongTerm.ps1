[CmdletBinding()]
param(
    [Parameter(Mandatory)] [string[]] $BridgeLog,
    [Parameter(Mandatory)] [string[]] $CurrentBridgeLog,
    [Parameter(Mandatory)] [ValidatePattern('^[0-9]{1,32}$')] [string[]] $TwitchUserId,
    [datetimeoffset] $SinceUtc = '2026-11-27T23:00:00Z',
    [string] $AppRoot = 'C:\HKC\StreamConnect\app',
    [string] $SupervisorTimeZoneId
)

$ErrorActionPreference = 'Stop'
$start = $SinceUtc.UtcDateTime
$end = [datetime]::UtcNow
if ($start -gt $end) { throw 'The evaluation window starts in the future.' }

$zone = $null
if ($SupervisorTimeZoneId) {
    try { $zone = [TimeZoneInfo]::FindSystemTimeZoneById($SupervisorTimeZoneId) }
    catch { throw 'Unknown supervisor log time zone.' }
}

function Read-UtcTime($value) {
    if ($value -is [datetimeoffset]) { return $value.UtcDateTime }
    if ($value -is [datetime] -and $value.Kind -eq [DateTimeKind]::Utc) { return $value }
    if ($value -isnot [string]) { return $null }

    $pattern = '^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,7})?'
    if ($value -cmatch ($pattern + '(?:Z|[+-]\d{2}:?\d{2})$')) {
        $parsed = [datetimeoffset]::MinValue
        if ([datetimeoffset]::TryParse($value.Replace(',', '.'), [cultureinfo]::InvariantCulture,
            [Globalization.DateTimeStyles]::None, [ref] $parsed)) { return $parsed.UtcDateTime }
    }
    elseif ($zone -and $value -cmatch ($pattern + '$')) {
        $local = [datetime]::MinValue
        if ([datetime]::TryParse($value.Replace(',', '.'), [cultureinfo]::InvariantCulture,
            [Globalization.DateTimeStyles]::None, [ref] $local) -and
            !$zone.IsAmbiguousTime($local) -and !$zone.IsInvalidTime($local)) {
            return [TimeZoneInfo]::ConvertTimeToUtc($local, $zone)
        }
    }
    return $null
}

function Read-LineTime([string] $line) {
    if ($line -cmatch '^\s*\[?(?<time>\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,7})?(?:Z|[+-]\d{2}:?\d{2})?)') {
        return Read-UtcTime $Matches.time
    }
    return $null
}

function Add-Observation([hashtable] $buckets, [string] $key, $time) {
    if (!$buckets.ContainsKey($key)) {
        $buckets[$key] = @{ count = 0; undated = 0; firstUtc = $null; lastUtc = $null }
    }
    $item = $buckets[$key]
    if ($null -eq $time) { $item.undated++; return }
    $item.count++
    if ($null -eq $item.firstUtc -or $time -lt $item.firstUtc) { $item.firstUtc = $time }
    if ($null -eq $item.lastUtc -or $time -gt $item.lastUtc) { $item.lastUtc = $time }
}

function Select-Allowed([string] $value, [string[]] $allowed) {
    if ($value -cin $allowed) { return $value }
    return 'unknown'
}

$reauths = @('authorization_revoked', 'invalid_refresh_token', 'client_mismatch', 'user_mismatch',
    'missing_scope', 'disconnected_by_user')
$connectionErrors = @('socket_open_failed', 'welcome_timeout', 'invalid_frame', 'invalid_message', 'socket_error',
    'socket_closed', 'invalid_welcome', 'subscription_timeout', 'missing_reconnect_url', 'untrusted_reconnect_url',
    'handover_timeout', 'notification_delivery_failed', 'keepalive_timeout')
$subscriptionErrors = @('authentication', 'permission', 'validation', 'rate_limit', 'upstream', 'network', 'internal')
$eventSubStates = @('authorized_not_connected', 'connecting', 'connected', 'reconnecting', 'subscription_failed', 'revoked')
$lifecycleStates = @('validated', 'refreshed', 'retry_scheduled', 'reauthorization_required')
$refreshStates = @('not_attempted', 'pending', 'succeeded', 'deferred', 'failed', 'reauthorization_required')
$accounts = @{}
$ids = @($TwitchUserId | Sort-Object -Unique)
foreach ($id in $ids) {
    $accounts[$id] = @{
        validations = [System.Collections.Generic.HashSet[datetime]]::new()
        refreshes = @{}
        lifecycle = $null
        eventSub = $null
        eventSubStates = @{}
        reauths = @{}
        errors = @{}
    }
}

$chatMarkers = @{
    'Twitch chat received' = 'chatReceived'
    'Twitch chat acknowledged' = 'chatAcknowledged'
    'Gateway persisted' = 'gatewayPersisted'
}
$chat = @{}
foreach ($name in $chatMarkers.Values) { Add-Observation $chat $name $null; $chat[$name].undated = 0 }
$paths = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
$filesComplete = 0
$filesIncomplete = 0
$undatedAccountRows = 0
$invalidRows = 0

foreach ($path in @($BridgeLog) + @($CurrentBridgeLog)) {
    $fileStream = $null
    $decodeStream = $null
    $reader = $null
    try {
        $file = Get-Item -LiteralPath $path
        if ($file -isnot [IO.FileInfo] -or $file.Extension -iin @('.zip', '.7z')) { throw 'Expected a text or gzip log.' }
        if (!$paths.Add($file.FullName)) { continue }
        $fileStream = [IO.File]::Open($file.FullName, [IO.FileMode]::Open, [IO.FileAccess]::Read,
            [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete)
        $decodeStream = $fileStream
        if ($file.Extension -ieq '.gz') {
            $decodeStream = [IO.Compression.GZipStream]::new($fileStream, [IO.Compression.CompressionMode]::Decompress)
        }
        $reader = [IO.StreamReader]::new($decodeStream, [Text.Encoding]::UTF8, $true)

        while ($null -ne ($line = $reader.ReadLine())) {
            if ($line -cmatch '\[Bridge\] (?<marker>Twitch chat received|Twitch chat acknowledged|Gateway persisted):') {
                $name = $chatMarkers[$Matches.marker]
                $time = Read-LineTime $line
                if ($null -eq $time -or ($time -ge $start -and $time -le $end)) { Add-Observation $chat $name $time }
                continue
            }
            $offset = $line.IndexOf('{"event":', [StringComparison]::Ordinal)
            if ($offset -lt 0) { continue }
            try { $row = $line.Substring($offset) | ConvertFrom-Json -ErrorAction Stop }
            catch { $invalidRows++; continue }
            if ($row.twitchUserId -isnot [string] -or !$accounts.ContainsKey($row.twitchUserId) -or
                $row.event -cnotin @('twitch_oauth_lifecycle', 'eventsub_connection_status',
                    'eventsub_connection_error', 'eventsub_subscription_failed')) { continue }

            $account = $accounts[$row.twitchUserId]
            $time = Read-UtcTime $row.timestamp
            if ($null -eq $time) { $time = Read-LineTime $line }
            if ($null -eq $time) { $undatedAccountRows++ }
            elseif ($time -lt $start -or $time -gt $end) { continue }
            $http = 'unknown'
            if ([string] $row.httpStatus -cmatch '^[1-5][0-9]{2}$') { $http = [string] $row.httpStatus }

            switch -CaseSensitive ($row.event) {
                'eventsub_connection_error' {
                    $reason = Select-Allowed $row.reason $connectionErrors
                    Add-Observation $account.errors "eventsub_connection:$reason" $time
                }
                'eventsub_subscription_failed' {
                    $category = Select-Allowed $row.category $subscriptionErrors
                    Add-Observation $account.errors ('eventsub_subscription:{0}:{1}' -f $category, $http) $time
                }
                'eventsub_connection_status' {
                    $status = Select-Allowed $row.status $eventSubStates
                    Add-Observation $account.eventSubStates $status $time
                    if ($status -eq 'revoked') {
                        $reason = Select-Allowed $row.authorizationRequiredReason $reauths
                        Add-Observation $account.reauths "eventsub:$reason" $time
                    }
                    if ($null -ne $time -and ($null -eq $account.eventSub -or $time -ge $account.eventSub.timestampUtc)) {
                        $account.eventSub = [ordered]@{
                            timestampUtc = $time
                            status = $status
                            connected = if ($row.connected -is [bool]) { $row.connected } else { $null }
                            lastEventAtUtc = Read-UtcTime $row.lastEventAt
                        }
                    }
                }
                'twitch_oauth_lifecycle' {
                    $status = Select-Allowed $row.status $lifecycleStates
                    $result = Select-Allowed $row.refreshResult $refreshStates
                    $validated = Read-UtcTime $row.lastValidatedAt
                    $refreshed = Read-UtcTime $row.lastRefreshedAt
                    $expires = Read-UtcTime $row.expiresAt
                    if ($null -ne $validated -and $validated -ge $start -and $validated -le $end) {
                        $null = $account.validations.Add($validated)
                    }
                    if ($null -ne $refreshed -and $refreshed -ge $start -and $refreshed -le $end) {
                        $key = $refreshed.ToString('o')
                        if (!$account.refreshes.ContainsKey($key)) {
                            $account.refreshes[$key] = [ordered]@{ timestampUtc = $refreshed; expiresAfterRefreshUtc = $null }
                        }
                        if ($status -eq 'refreshed' -and $result -eq 'succeeded') {
                            $account.refreshes[$key].expiresAfterRefreshUtc = $expires
                        }
                    }
                    if ($status -eq 'reauthorization_required') {
                        $reason = Select-Allowed $row.reauthorizationReason $reauths
                        Add-Observation $account.reauths "oauth:$reason" $time
                    }
                    elseif ($status -eq 'retry_scheduled' -or $result -in @('deferred', 'failed')) {
                        Add-Observation $account.errors ('oauth:{0}:{1}' -f $result, $http) $time
                    }
                    if ($null -ne $time -and ($null -eq $account.lifecycle -or $time -ge $account.lifecycle.timestampUtc)) {
                        $account.lifecycle = [ordered]@{
                            timestampUtc = $time
                            status = $status
                            refreshResult = $result
                            expiresAtUtc = $expires
                            nextAttemptAtUtc = Read-UtcTime $row.nextAttemptAt
                        }
                    }
                }
            }
        }
        $filesComplete++
    }
    catch { $filesIncomplete++ }
    finally {
        if ($reader) { $reader.Dispose() }
        elseif ($decodeStream) { $decodeStream.Dispose() }
        elseif ($fileStream) { $fileStream.Dispose() }
    }
}

$snapshotPath = Join-Path $PSScriptRoot '../0.1.0-beta.2.2/Read-TwitchHealth.ps1'
$snapshot = $null
try {
    $snapshot = & $snapshotPath -BridgeLog $CurrentBridgeLog -TwitchUserId $ids -AppRoot $AppRoot |
        ConvertFrom-Json -ErrorAction Stop
}
catch { }

[ordered]@{
    windowStartUtc = $start
    windowEndUtc = $end
    completeFiles = $filesComplete
    unreadableOrIncompleteFiles = $filesIncomplete
    undatedAccountRows = $undatedAccountRows
    invalidStructuredRows = $invalidRows
    currentSnapshot = $snapshot
    chatLogLinesAcrossAccounts = $chat
    accounts = @(
        foreach ($id in $ids) {
            $account = $accounts[$id]
            [ordered]@{
                twitchUserId = $id
                successfulValidationTimesUtc = @($account.validations | Sort-Object)
                successfulRefreshes = @($account.refreshes.Values | Sort-Object { $_.timestampUtc })
                latestLifecycle = $account.lifecycle
                latestEventSub = $account.eventSub
                eventSubStatusObservations = $account.eventSubStates
                reauthorizationIndicators = $account.reauths
                errorAndRetryIndicators = $account.errors
                chatAndGatewayAcknowledgements = 'not-attributable-from-bridge-logs'
            }
        }
    )
} | ConvertTo-Json -Depth 9
