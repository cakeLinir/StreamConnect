# Windows-Betriebsbereinigung

Das [Wartungsskript](../../../deploy/maintenance/Invoke-RetentionCleanup.ps1)
setzt Windows und PowerShell ab 7.3 voraus. Ein Aufruf ohne Schalter liest
ausschließlich. Erst `-Apply` erlaubt Änderungen. Die Aufgabe
`HKC-StreamConnect-RetentionCleanup` wurde in dieser Phase nicht angelegt.

| Bereich | Altersbezug und Verhalten |
| --- | --- |
| Gateway und Bridge | 14 Tage seit letzter Änderung der abgeschlossenen Datei. Die Wartung löscht ausschließlich passende StreamConnect-Lognamen in `logs\retention-archive`. Dateien mit aktuellen Namen direkt unter `logs` bleiben geschützt. Der beobachtete Erstellungszeitpunkt dient dort als Hinweis auf fällige Rotation. |
| Caddy | Die Wartung liest Metadaten passender StreamConnect-Zugriffslogs unter `logs` und `logs\caddy`. Nach sieben Tagen seit letzter Änderung meldet sie einen Befund. Ablageort, Aktivierung und produktive Löschung bleiben zu bestätigen. Ein leeres Inventar belegt keine abgeschaltete Zugriffsprotokollierung. |
| Betriebssicherungen | 14 Tage ab bestätigtem Abschluss in UTC. Automatische Löschung betrifft einzeln freigegebene ZIP-Dateien in `backups\retention-managed` und setzt eine aktuelle, wiederherstellbare Ersatzsicherung voraus. |
| Wartungsberichte | 14 Tage ab letzter Änderung. `-Apply` kann je Durchlauf einen aggregierten Bericht in `maintenance\reports` erstellen. Er enthält UTC-Zeit, Ergebnis und Anzahl pro Aktion. |

Alle Verzeichnisse liegen unter `C:\HKC\StreamConnect`. Die Wartung prüft
die Pfadsegmente auf symbolische Links und Junctions, durchläuft keine
Sicherungsverzeichnisse rekursiv und verarbeitet nur die festgelegten
Dateinamen. Die Wartungs- und Archivverzeichnisse müssen unter der
Schreibkontrolle der autorisierten Betriebskonten stehen. Der Betreiber
verwendet die detaillierte Konsolenausgabe für die Inventur. Die dauerhaft
gespeicherten Berichte enthalten keine Dateinamen, Inhalte oder Zugangsdaten.

| Exitcode | Bedeutung |
| --- | --- |
| 0 | Durchlauf ohne Fehler oder Schutzbefund. |
| 1 | Laufzeit- oder Dateisystemfehler. |
| 2 | Ungültige Eingaben oder unsicheres Layout. Abbruch vor Änderungen. |
| 3 | Schutz- oder Aufbewahrungsbefund. Details in der Konsolenausgabe. |

Bei `1` oder `3` kann der Lauf bereits einzelne freigegebene Dateien
verarbeitet haben. Bei `1`, `2` oder `3` den Befund prüfen und im selben
Wartungszyklus beheben. Die Altersgrenze wird in UTC berechnet
einschließlich des exakten Fristendes. Der erste tägliche Lauf am oder
nach dem Fristende erfasst eine fällige Datei.

## Logrotation und lesende Caddy-Inventur

Die produktive Aufgabe `HKC-StreamConnect` führt den Windows-Supervisor
aus. Seine aktive Konfiguration liegt außerhalb des Repositorys. Die
PM2-Beispielkonfiguration beschreibt keinen produktiven Prozessmanager.
Ein sicheres Signal zum Wiederöffnen aktiver Logs konnte für den
produktiven Supervisor nicht verifiziert werden.

Mit `-RotateClosedLogs` ist eine begrenzte Rotation geschlossener Dateien
implementiert. Die Wartung benennt passende Gateway- und Bridge-Logs im
selben Dateisystem nach `logs\retention-archive` um und erhält ihren
letzten Änderungszeitpunkt. Ein bestehender Lese- oder Schreibzugriff
schützt die Datei. Der Verschiebevorgang löst keinen Dienstneustart aus.
Bei einem Writer, der pro Zeile öffnet und schließt, genügt ein momentan
freies Handle allein nicht als Bestätigung.

Die tatsächlichen Lognamen und das Wiederöffnen der Ausgabe aus der
Supervisor-Konfiguration bestätigen. Den folgenden Block nur im ohnehin
freigegebenen Wartungsfenster nach bestätigtem Stillstand der tatsächlichen
Logwriter ausführen. Die tägliche Aufgabe erhält die Rotationsoption
nicht. Für einen dauerhaft offenen Writer bleibt ein rechtzeitiger
sicherer Wechsel organisatorisch umzusetzen und produktiv nachzuweisen.

```powershell
$supervisor = Get-ScheduledTask -TaskName 'HKC-StreamConnect' -TaskPath '\' -ErrorAction Stop
if ($supervisor.State -eq 'Running') {
    throw 'Der Supervisor ist noch aktiv.'
}
# Zusätzlich den Stillstand der tatsächlichen Logwriter bestätigen.
$script = 'C:\HKC\StreamConnect\maintenance\Invoke-RetentionCleanup.ps1'
$pwsh = (Get-Command pwsh.exe -CommandType Application -ErrorAction Stop).Source
& $pwsh -NoProfile -File $script -RotateClosedLogs
if ($LASTEXITCODE -in 1, 2) { throw "Rotationsprüfung fehlgeschlagen ($LASTEXITCODE)." }
# Nach Prüfung der Ausgabe die Rotation ausdrücklich auslösen.
& $pwsh -NoProfile -File $script -Apply -RotateClosedLogs
if ($LASTEXITCODE -ne 0) { Write-Warning "Wartungsergebnis $LASTEXITCODE prüfen." }
```

Bei Caddy ausschließlich in der tatsächlich aktiven Konfiguration
prüfen, ob ein Zugriffssink für `streamconnect.hundekuchenlive.de`
vorhanden ist. Für einen Pfad außerhalb des StreamConnect-Verzeichnisses
einzelne, nachweislich nur dieser Site zugehörige Dateien übergeben.
Gemeinsam genutzte Ausgaben getrennt behandeln. Der Block liest nur
Dateimetadaten.

```powershell
$paths = @()
while ($true) {
    $path = Read-Host 'Bestätigter StreamConnect-Access-Logpfad, leer zum Abschluss'
    if (!$path) { break }
    if (![IO.Path]::IsPathFullyQualified($path)) { throw 'Absoluter Dateipfad erforderlich.' }
    $paths += [IO.Path]::GetFullPath($path)
}
$cutoff = [datetime]::UtcNow.AddDays(-7)
foreach ($path in ($paths | Sort-Object -Unique)) {
    $chain = [Collections.Generic.Stack[string]]::new()
    for ($segment = $path; $segment; $segment = [IO.Path]::GetDirectoryName($segment)) {
        $chain.Push($segment)
    }
    foreach ($segment in $chain) {
        if ([IO.File]::GetAttributes($segment) -band [IO.FileAttributes]::ReparsePoint) {
            throw 'Reparse Point im Logpfad.'
        }
    }
    $file = Get-Item -LiteralPath $path -Force -ErrorAction Stop
    if ($file -isnot [IO.FileInfo] -or $file.Name -notmatch '\.log(?:\.gz)?$') {
        throw 'Reguläre Logdatei erforderlich.'
    }
    [pscustomobject]@{
        Name = $file.Name
        Bytes = $file.Length
        LastWriteUtc = $file.LastWriteTimeUtc
        SevenDayBoundaryReached = $file.LastWriteTimeUtc -le $cutoff
    }
}
```

## Sicherungen

Der erste Dry-Run listet vorhandene Sicherungen unter `backups` nach
Namen und vorläufigem Erstellungszeitpunkt. Erfasst werden nur
Dateimetadaten. Für jedes alte Verzeichnis anhand des Sicherungsprotokolls
bestätigen, zu welchem System es gehört, wann es abgeschlossen wurde
und ob der Vorgang beendet ist. Verzeichnisse aus alten
Sicherungsverfahren werden ausschließlich inventarisiert. Nach
dokumentierter Betreiberfreigabe bestätigte alte Sicherungen im
gleichen Wartungszyklus kontrolliert ausmustern. Ein unbekannter
Erstellungszeitpunkt oder fremde Zugehörigkeit erfordern Klärung.

Vor Ablauf der 14 Tage eine konsistente Ersatzsicherung fertigstellen,
ihren SHA-256 erfassen und eine isolierte Wiederherstellungsprüfung
durchführen. Den Prüfzeitpunkt erst nach erfolgreicher Wiederherstellung
in den Plan übernehmen. Bei der Wiederherstellung älterer Sicherungen
gelten die Vorgaben für bereits gelöschte Daten und aktuelle OAuth-Tokens.
[Deployment und Rollback](DEPLOYMENT-AND-ROLLBACK.md)

Fertige ZIPs im vorgesehenen Verzeichnis `backups\retention-managed`
aus einem temporären Namen atomar freigeben. Der Endname lautet
`streamconnect-backup-YYYYMMDDTHHMMSSZ.zip`. Der UTC-Abschlusszeitpunkt in
ganzen Sekunden muss zum Dateinamen passen und darf der letzten Änderung
des fertigen ZIPs nicht vorausgehen. Der Betreiber führt nach der Inventur
die geschützte Freigabedatei `maintenance\retention-backups.json`.
Dieses Beispiel zeigt die Rollen. Die Hashwerte und Zeiten sind
Platzhalter für die bestätigten Werte.

```json
{
  "schemaVersion": 1,
  "archives": [
    {
      "name": "streamconnect-backup-20261101T090000Z.zip",
      "completedAtUtc": "2026-11-01T09:00:00Z",
      "sha256": "1111111111111111111111111111111111111111111111111111111111111111",
      "restoreVerifiedAtUtc": null,
      "retire": true
    },
    {
      "name": "streamconnect-backup-20261129T090000Z.zip",
      "completedAtUtc": "2026-11-29T09:00:00Z",
      "sha256": "2222222222222222222222222222222222222222222222222222222222222222",
      "restoreVerifiedAtUtc": "2026-11-29T10:00:00Z",
      "retire": false
    }
  ]
}
```

`retire: true` ist die ausdrückliche Freigabe für die jeweilige alte
Sicherung. Nur lesbare, hashgleiche ZIPs, die abgeschlossen und
freigegeben sind, können entfernt werden. Die aktuelle Ersatzsicherung
muss jünger als 14 Tage sein, einen erfolgreichen Wiederherstellungstest
ausweisen und während des Vorgangs vor Änderungen und Entfernen
gesperrt bleiben. Ein fehlender validierter Ersatz erzeugt Exitcode
`3`. Die zuständige Person muss den Störfall umgehend beheben und
eine aktuelle Sicherung verifizieren. Eine regelmäßige Sicherung mit
ausreichendem Vorlauf vor der Frist bleibt betrieblich einzurichten.
Die Freigabedatei nach der Ausmusterung um abgeschlossene Einträge
bereinigen.

## Spätere Installation

Den Block erst auf dem VPS ausführen, wenn der Betreiber die Wartung
freigegeben und den SHA-256 der Staging-Datei unabhängig bezogen hat.
Vorher ACLs der Pfade prüfen. Bei Ausführung unter `SYSTEM` dürfen
die Wartungsdatei und Freigabedatei ausschließlich durch autorisierte
Administrationskonten geändert werden. Eine PowerShell-Installation
verwenden, die auch dem geplanten Aufgabenkonto zur Verfügung steht.

```powershell
$root = 'C:\HKC\StreamConnect'
$source = Join-Path $root 'staging\Invoke-RetentionCleanup.ps1'
$expectedSha = (Read-Host 'Unabhängig bestätigter SHA-256 der Betreiberfassung').Trim()
if ($expectedSha -notmatch '^[0-9a-fA-F]{64}$' -or
    (Get-FileHash -LiteralPath $source -Algorithm SHA256 -ErrorAction Stop).Hash -ine $expectedSha) {
    throw 'SHA-256 der Wartungsdatei stimmt nicht überein.'
}
$pwsh = (Get-Command pwsh.exe -CommandType Application -ErrorAction Stop).Source
& $pwsh -NoProfile -Command 'if ($PSVersionTable.PSVersion -lt [version]"7.3") { exit 1 }'
if ($LASTEXITCODE -ne 0) { throw 'PowerShell 7.3 oder neuer erforderlich.' }
& $pwsh -NoProfile -File $source
if ($LASTEXITCODE -in 1, 2) { throw "Wartungsprüfung fehlgeschlagen ($LASTEXITCODE)." }

$maintenance = Join-Path $root 'maintenance'
$target = Join-Path $maintenance 'Invoke-RetentionCleanup.ps1'
if (Test-Path -LiteralPath $target) {
    $file = Get-Item -LiteralPath $target -Force -ErrorAction Stop
    if (($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Get-FileHash -LiteralPath $target -Algorithm SHA256 -ErrorAction Stop).Hash -ine $expectedSha) {
        throw 'Abweichendes oder verlinktes Wartungsskript bereits vorhanden.'
    }
}
else {
    [void][IO.Directory]::CreateDirectory($maintenance)
    [IO.File]::Copy($source, $target, $false)
}
$taskName = 'HKC-StreamConnect-RetentionCleanup'
if (Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction SilentlyContinue) {
    throw 'Aufgabe existiert bereits und muss vor Änderungen geprüft werden.'
}
$arguments = '-NoLogo -NoProfile -NonInteractive -File "{0}"' -f $target
$action = New-ScheduledTaskAction -Execute $pwsh -WorkingDirectory $root -Argument $arguments
$trigger = New-ScheduledTaskTrigger -Daily -At ([datetime]::Today.AddHours(3).AddMinutes(15))
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $taskName -TaskPath '\' -Action $action `
    -Trigger $trigger -Principal $principal -Settings $settings `
    -Description 'StreamConnect Retention, zunächst nur Dry-Run' -ErrorAction Stop
Get-ScheduledTaskInfo -TaskName $taskName -TaskPath '\'
```

Der gewählte Standardzeitpunkt ist **03:15 Ortszeit des Hosts**. Die
tägliche Aufgabe startet zunächst im Dry-Run. Nach Prüfung des
Taskkontexts, der tatsächlichen Inventur, Backup-Kontinuität und
Schreibrechte kann der Betreiber die schreibende Ausführung freigeben.
Die ausführliche Inventur bei Bedarf interaktiv mit dem unveränderten
Dry-Run-Aufruf anzeigen. Der Taskstatus enthält nur das Laufergebnis.

```powershell
$root = 'C:\HKC\StreamConnect'
$script = Join-Path $root 'maintenance\Invoke-RetentionCleanup.ps1'
$pwsh = (Get-Command pwsh.exe -CommandType Application -ErrorAction Stop).Source
$taskName = 'HKC-StreamConnect-RetentionCleanup'
$task = Get-ScheduledTask -TaskName $taskName -TaskPath '\' -ErrorAction Stop
if ($task.State -eq 'Running') { throw 'Den laufenden Durchlauf zuerst beenden lassen.' }
$arguments = '-NoLogo -NoProfile -NonInteractive -File "{0}" -Apply' -f $script
$action = New-ScheduledTaskAction -Execute $pwsh -WorkingDirectory $root -Argument $arguments
Set-ScheduledTask -TaskName $taskName -TaskPath '\' -Action $action -ErrorAction Stop
Get-ScheduledTaskInfo -TaskName $taskName -TaskPath '\'
```

Bei einem Betriebsproblem Aufgabe mit
`Disable-ScheduledTask -TaskName 'HKC-StreamConnect-RetentionCleanup' -TaskPath '\'`
aussetzen und Fehlerbefund prüfen.

## Lokale Abnahme

```powershell
pwsh -NoProfile -File .\tests\maintenance\retention-cleanup-runtime.ps1
```

Die lokalen Prüfungen verwenden temporäre Verzeichnisse, synthetische
ZIPs, Logdateien und Junctions. Sie prüfen Dry-Run, Fristgrenzen,
Schutz aktiver Dateien, geschlossene Rotation, Wiederholung,
Dateisystemfehler und die Integrität der Ersatzsicherung. Die
produktiven Log- und Backup-Pfade und ein automatischer Lauf auf dem
VPS bleiben abzunehmen.
