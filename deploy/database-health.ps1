$ErrorActionPreference = "Stop"

$Root = "C:\HKC\StreamConnect"
$NodePath = "C:\Program Files\nodejs\node.exe"
$DatabasePath = "$Root\data\gateway.sqlite"
$ResultPath = "$Root\monitoring\database-health.json"
$Encoding = New-Object Text.UTF8Encoding($false)

$StartedAt = [datetime]::UtcNow
$Mutex = $null
$HasMutex = $false
$Native = $null
$ExitCode = 0

function Write-Result {
    param($Value)

    $Temporary = "$ResultPath.$([guid]::NewGuid().ToString('N')).tmp"

    try {
        $Json = ConvertTo-Json -InputObject $Value -Depth 10

        [IO.File]::WriteAllText(
            $Temporary,
            $Json,
            $Encoding
        )

        if ([IO.File]::Exists($ResultPath)) {
            $Backup = "$Temporary.previous"

            [IO.File]::Replace(
                $Temporary,
                $ResultPath,
                $Backup
            )

            [IO.File]::Delete($Backup)
        }
        else {
            [IO.File]::Move($Temporary,$ResultPath)
        }
    }
    finally {
        if ([IO.File]::Exists($Temporary)) {
            [IO.File]::Delete($Temporary)
        }
    }
}

try {
    $Mutex = New-Object Threading.Mutex(
        $false,
        "Global\HKC_StreamConnect_DatabaseHealth"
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

    if (-not (Test-Path -LiteralPath $DatabasePath -PathType Leaf)) {
        throw "Database file missing."
    }

    $JavaScript = @"
const { DatabaseSync } = require('node:sqlite');

const databasePath = process.argv[2];
let db;
let transactionOpen = false;

try {
    db = new DatabaseSync(databasePath, {
        readOnly: true
    });

    db.exec('PRAGMA query_only = ON');
    db.exec('PRAGMA busy_timeout = 5000');

    const queryOnly = db.prepare(
        'PRAGMA query_only'
    ).get().query_only;

    if (queryOnly !== 1) {
        throw new Error('Query-only mode not verified');
    }

    db.exec('BEGIN');
    transactionOpen = true;

    const integrity = db.prepare(
        'PRAGMA integrity_check'
    ).all();

    const foreignKeys = db.prepare(
        'PRAGMA foreign_key_check'
    ).all();

    const journalMode = db.prepare(
        'PRAGMA journal_mode'
    ).get().journal_mode;

    const integrityOk =
        integrity.length === 1 &&
        Object.values(integrity[0])[0] === 'ok';

    db.exec('ROLLBACK');
    transactionOpen = false;

    process.stdout.write(JSON.stringify({
        readOnly: true,
        queryOnly: true,
        integrityOk,
        integrityResultCount: integrity.length,
        foreignKeyViolations: foreignKeys.length,
        journalMode
    }));
} catch (error) {
    process.stderr.write(
        JSON.stringify({
            errorType: error.name,
            errorCode: error.code || null
        })
    );

    process.exitCode = 1;
} finally {
    if (db) {
        try {
            if (transactionOpen) {
                db.exec('ROLLBACK');
            }
        } finally {
            db.close();
        }
    }
}
"@

    $StartInfo = New-Object Diagnostics.ProcessStartInfo

    $StartInfo.FileName = $NodePath
    $StartInfo.Arguments = (
        '--input-type=commonjs - "' +
        $DatabasePath + '"'
    )

    $StartInfo.WorkingDirectory = $Root
    $StartInfo.UseShellExecute = $false
    $StartInfo.RedirectStandardInput = $true
    $StartInfo.RedirectStandardOutput = $true
    $StartInfo.RedirectStandardError = $true
    $StartInfo.CreateNoWindow = $true

    foreach ($Key in @(
        "NODE_OPTIONS",
        "NODE_PATH",
        "NODE_ENV"
    )) {
        $StartInfo.EnvironmentVariables.Remove($Key)
    }

    $Native = New-Object Diagnostics.Process
    $Native.StartInfo = $StartInfo

    if (-not $Native.Start()) {
        throw "SQLite inspection process could not start."
    }

    $null = $Native.Handle

    $OutputTask = $Native.StandardOutput.ReadToEndAsync()
    $ErrorTask = $Native.StandardError.ReadToEndAsync()

    $Native.StandardInput.Write($JavaScript)
    $Native.StandardInput.Close()

    if (-not $Native.WaitForExit(120000)) {
        $Native.Kill()
        $null = $Native.WaitForExit(10000)

        throw "SQLite inspection timed out."
    }

    $Output = $OutputTask.GetAwaiter().GetResult()
    $ErrorOutput = $ErrorTask.GetAwaiter().GetResult()

    if ($Native.ExitCode -ne 0) {
        throw "SQLite inspection returned nonzero exit code."
    }

    $Inspection = ConvertFrom-Json -InputObject $Output

    if (
        $Inspection.readOnly -ne $true -or
        $Inspection.queryOnly -ne $true
    ) {
        throw "Read-only inspection contract not verified."
    }

    $Status = "HEALTHY"

    if (
        $Inspection.integrityOk -ne $true -or
        $Inspection.foreignKeyViolations -ne 0
    ) {
        $Status = "CRITICAL"
        $ExitCode = 2
    }

    # Inspect the dedicated Privacy journal separately.
    # Do not recreate, migrate or repair it.

    $PrivacyJournalResult = $null

    try {

        $PrivacyTool = Join-Path `
            $Root "deploy\privacy-health.cjs"

        $GatewayConfiguration = Join-Path `
            $Root "config\gateway.env"

        if (-not (
            Test-Path -LiteralPath $PrivacyTool -PathType Leaf
        )) {
            throw "Privacy health module missing"
        }

        $PrivacyStartInfo = New-Object Diagnostics.ProcessStartInfo

        $PrivacyStartInfo.FileName = $NodePath
        $PrivacyStartInfo.Arguments = (
            '"' + $PrivacyTool + '" journal "' +
            $GatewayConfiguration + '"'
        )

        $PrivacyStartInfo.WorkingDirectory = $Root
        $PrivacyStartInfo.UseShellExecute = $false
        $PrivacyStartInfo.RedirectStandardOutput = $true
        $PrivacyStartInfo.RedirectStandardError = $true
        $PrivacyStartInfo.CreateNoWindow = $true

        foreach ($Key in @(
            $PrivacyStartInfo.EnvironmentVariables.Keys
        )) {

            if (
                [string]$Key -match
                    '^(?i:GATEWAY_|BRIDGE_|TWITCH_|STREAMCONNECT_)' -or
                [string]$Key -in @(
                    "NODE_OPTIONS","NODE_PATH","NODE_ENV"
                )
            ) {
                $PrivacyStartInfo.EnvironmentVariables.Remove(
                    [string]$Key
                )
            }
        }

        $PrivacyProcess = New-Object Diagnostics.Process
        $PrivacyProcess.StartInfo = $PrivacyStartInfo

        $PrivacyStarted = $false

        try {

            if (-not $PrivacyProcess.Start()) {
                throw "Privacy journal inspection start failed"
            }

            $PrivacyStarted = $true

            $PrivacyOutputTask = `
                $PrivacyProcess.StandardOutput.ReadToEndAsync()

            $PrivacyErrorTask = `
                $PrivacyProcess.StandardError.ReadToEndAsync()

            if (-not $PrivacyProcess.WaitForExit(25000)) {

                $PrivacyProcess.Kill()
                $null = $PrivacyProcess.WaitForExit(5000)

                throw "Privacy journal inspection timed out"
            }

            $PrivacyOutput = `
                $PrivacyOutputTask.GetAwaiter().GetResult()

            $null = $PrivacyErrorTask.GetAwaiter().GetResult()

            if ($PrivacyProcess.ExitCode -ne 0) {
                throw "Privacy journal inspection failed"
            }

            $PrivacyJournalResult = ConvertFrom-Json `
                -InputObject $PrivacyOutput

        }
        finally {

            if (
                $PrivacyStarted -and
                -not $PrivacyProcess.HasExited
            ) {
                $PrivacyProcess.Kill()
                $null = $PrivacyProcess.WaitForExit(5000)
            }

            $PrivacyProcess.Dispose()
        }

        if (
            $null -eq $PrivacyJournalResult -or
            $PrivacyJournalResult.enabled -isnot [bool] -or
            $PrivacyJournalResult.automaticRepairPerformed -ne $false
        ) {
            throw "Privacy journal inspection contract invalid"
        }

        if ($PrivacyJournalResult.enabled) {

            if (
                $PrivacyJournalResult.readOnly -ne $true -or
                $PrivacyJournalResult.queryOnly -ne $true -or
                $PrivacyJournalResult.status -notin @(
                    "HEALTHY","CRITICAL"
                )
            ) {
                throw "Privacy journal inspection contract invalid"
            }

        }
        elseif (
            $PrivacyJournalResult.status -ne "NOT_CONFIGURED"
        ) {
            throw "Disabled privacy journal contract invalid"
        }

    }
    catch {

        $PrivacyJournalResult = [ordered]@{
            enabled = $null
            status = "UNKNOWN"
            executionFailed = $true
            automaticRepairPerformed = $false
        }
    }

    $Result = [ordered]@{
        schemaVersion = 1
        checkedAtUtc = $StartedAt.ToString("o")
        completedAtUtc = [datetime]::UtcNow.ToString("o")
        executionIdentity = (
            [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        )
        status = $Status
        executionFailed = $false
        database = $DatabasePath
        readOnly = $Inspection.readOnly
        queryOnly = $Inspection.queryOnly
        integrityOk = $Inspection.integrityOk
        integrityResultCount = $Inspection.integrityResultCount
        foreignKeyViolations = $Inspection.foreignKeyViolations
        journalMode = $Inspection.journalMode
        automaticRepairPerformed = $false
        privacyJournal = $PrivacyJournalResult
    }

    Write-Result $Result

    Write-Output "DATABASE_HEALTH_CHECK_COMPLETED"
    Write-Output "DATABASE_STATUS: $Status"
    Write-Output "PRIVACY_JOURNAL_STATUS: $($PrivacyJournalResult.status)"

    if ($PrivacyJournalResult.status -eq "CRITICAL") {
        $ExitCode = 2
    }
    elseif (
        $PrivacyJournalResult.status -eq "UNKNOWN" -and
        $ExitCode -eq 0
    ) {
        $ExitCode = 1
    }
}
catch {
    $ExitCode = 1

    $Failure = [ordered]@{
        schemaVersion = 1
        checkedAtUtc = $StartedAt.ToString("o")
        completedAtUtc = [datetime]::UtcNow.ToString("o")
        executionIdentity = (
            [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        )
        status = "UNKNOWN"
        executionFailed = $true
        errorType = $_.Exception.GetType().FullName
        automaticRepairPerformed = $false
    }

    try {
        Write-Result $Failure
    }
    catch {
        [Console]::Error.WriteLine(
            "Unable to persist database health result."
        )
    }

    [Console]::Error.WriteLine(
        "Database health inspection failed."
    )
}
finally {
    if ($null -ne $Native) {
        try {
            if (-not $Native.HasExited) {
                $Native.Kill()
                $null = $Native.WaitForExit(10000)
            }
        }
        catch {
        }

        $Native.Dispose()
    }

    if ($HasMutex -and $null -ne $Mutex) {
        $Mutex.ReleaseMutex()
    }

    if ($null -ne $Mutex) {
        $Mutex.Dispose()
    }
}

exit $ExitCode
