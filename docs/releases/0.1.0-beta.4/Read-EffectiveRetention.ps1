[CmdletBinding()]
param(
    [hashtable] $GatewayEnvironment = @{},
    [switch] $ConfirmedAtGatewayStart,
    [string[]] $GatewayLog = @()
)

$ErrorActionPreference = 'Stop'
if ($ConfirmedAtGatewayStart -and !$PSBoundParameters.ContainsKey('GatewayEnvironment')) {
    throw 'Supply the three allowlisted startup inputs explicitly, including an empty table for verified unset inputs.'
}

$settings = [ordered]@{
    GATEWAY_CHAT_RETENTION_HOURS = @{ default = 24; min = 1; max = 168 }
    GATEWAY_DEDUP_RETENTION_DAYS = @{ default = 7; min = 1; max = 365 }
    GATEWAY_RETENTION_INTERVAL_MINUTES = @{ default = 60; min = 1; max = 1440 }
}
foreach ($key in $GatewayEnvironment.Keys) {
    if ($key -cnotin @($settings.Keys)) { throw 'Unexpected input. Only the three named retention settings are accepted.' }
}

$values = [ordered]@{}
foreach ($key in $settings.Keys) {
    $setting = $settings[$key]
    $value = $setting.default
    $source = 'compiled-default'
    if ($GatewayEnvironment.ContainsKey($key)) {
        $raw = [string] $GatewayEnvironment[$key]
        if ($raw -cnotmatch '^\d+$' -or ![int]::TryParse($raw, [ref] $value) -or
            $value -lt $setting.min -or $value -gt $setting.max) {
            throw "Invalid startup setting: $key."
        }
        $source = 'provided-startup-input'
    }
    $values[$key] = [ordered]@{ value = $value; source = $source }
}
if ($values.GATEWAY_DEDUP_RETENTION_DAYS.value * 24 -lt $values.GATEWAY_CHAT_RETENTION_HOURS.value) {
    throw 'Deduplication retention must be at least as long as chat retention.'
}

function Read-Cutoff($value) {
    if ($value -is [datetimeoffset]) { return $value.UtcDateTime }
    if ($value -is [datetime] -and $value.Kind -eq [DateTimeKind]::Utc) { return $value }
    if ($value -is [string] -and $value -cmatch '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?Z$') {
        $parsed = [datetimeoffset]::MinValue
        if ([datetimeoffset]::TryParse($value, [cultureinfo]::InvariantCulture,
            [Globalization.DateTimeStyles]::AssumeUniversal, [ref] $parsed)) { return $parsed.UtcDateTime }
    }
    return $null
}

$logRows = 0
$unreadableLogs = 0
$latest = $null
$marker = '[Retention] Cleanup completed:'
foreach ($log in ($GatewayLog | Sort-Object -Unique)) {
    try {
        Select-String -LiteralPath $log -SimpleMatch $marker -CaseSensitive -ErrorAction Stop | ForEach-Object {
            $offset = $_.Line.IndexOf($marker, [StringComparison]::Ordinal) + $marker.Length
            $result = $null
            try { $result = $_.Line.Substring($offset) | ConvertFrom-Json -ErrorAction Stop }
            catch { }
            $chat = Read-Cutoff $result.chatCutoff
            $dedup = Read-Cutoff $result.dedupCutoff
            if ($null -ne $chat -and $null -ne $dedup -and $dedup -le $chat) {
                $logRows++
                if ($null -eq $latest -or $chat -gt $latest.chatCutoffUtc) {
                    $gap = ($chat - $dedup).TotalHours
                    $expectedGap = $values.GATEWAY_DEDUP_RETENTION_DAYS.value * 24 -
                        $values.GATEWAY_CHAT_RETENTION_HOURS.value
                    $latest = [ordered]@{
                        chatCutoffUtc = $chat
                        dedupCutoffUtc = $dedup
                        cutoffGapHours = $gap
                        cutoffGapMatchesInputs = $gap -eq $expectedGap
                    }
                }
            }
        }
    }
    catch { $unreadableLogs++ }
}

[ordered]@{
    observedAtUtc = [datetime]::UtcNow
    configurationEvidence = if ($ConfirmedAtGatewayStart) { 'operator-confirmed-startup-inputs' }
        else { 'unconfirmed-inputs-or-source-defaults' }
    settings = $values
    cleanupLogRows = $logRows
    unreadableGatewayLogs = $unreadableLogs
    latestCleanupCutoffs = $latest
} | ConvertTo-Json -Depth 5
