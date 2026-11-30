# Produktive Beta.2.2-Langzeitabnahme

**Status OPEN.** Die folgenden Schritte sind für das Betriebsteam vorbereitet. Die lokale Abnahme hat den Windows-VPS nicht verwendet.

## Seit dem Deployment am 28.11.2026 lesen

PowerShell 7 auf dem VPS verwenden. Beide Diagnose-Skripte in ihrer relativen Verzeichnisstruktur bereithalten. In der aktiven Supervisor-Konfiguration die Standard- und Fehlerausgabe der **Bridge** identifizieren. Zu den aktiven Logs alle noch vorhandenen, zeitlich passenden Rotationen hinzufügen. Text- und gzip-Logs können direkt gelesen werden. Für andere Archivformate vorhandene, zugriffsgeschützte Textkopien der betreffenden Einträge verwenden. Nur nicht überlappende Logs auswählen und fehlende oder gelöschte Rotationen im Abnahmebericht vermerken.

Im Verzeichnis dieser Anleitung ausführen. Für das Prüffenster die dokumentierte Deployment-Uhrzeit in UTC eintragen, sofern bekannt. Die Voreinstellung beginnt am **28.11.2026 um 00:00 Uhr Berlin** (`2026-11-27T23:00:00Z`). Sie kann bei einem Deployment später am Tag noch ältere Zeilen enthalten. Falls der Supervisor Präfixe ohne Offset schreibt, den dort tatsächlich verwendeten Windows-Zeitzonennamen eingeben.

~~~powershell
$current = @(
    (Read-Host 'Aktuelles Bridge-Stdout-Log')
    (Read-Host 'Aktuelles Bridge-Stderr-Log')
) | Where-Object { $_ }

$rotations = @(
    while ($path = Read-Host 'Weiterer Bridge-Logpfad seit Deployment, leer zum Abschluss') {
        $path
    }
)

$ids = (Read-Host 'Erwartete Twitch-Benutzer-IDs, komma-getrennt') -split '\s*,\s*' |
    Where-Object { $_ }

$start = Read-Host 'Deployment-UTC als ISO-Zeit mit Z, leer fuer Tagesbeginn'
$supervisorTimeZone = Read-Host 'Windows-Zeitzone der Logprefixe ohne Offset, bei UTC-Offset im Log leer'
$appRoot = Read-Host 'Installiertes App-Verzeichnis, leer fuer den dokumentierten Standard'
$arguments = @{
    BridgeLog = @($current) + $rotations
    CurrentBridgeLog = @($current)
    TwitchUserId = @($ids)
}
if ($start) {
    if ($start -cnotmatch '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,7})?Z$') {
        throw 'UTC-Angabe mit Z erforderlich.'
    }
    $arguments.SinceUtc = [datetimeoffset]::Parse($start, [cultureinfo]::InvariantCulture)
}
if ($supervisorTimeZone) { $arguments.SupervisorTimeZoneId = $supervisorTimeZone }
if ($appRoot) { $arguments.AppRoot = $appRoot }
.\Read-BridgeLongTerm.ps1 @arguments
~~~

Der Historienlauf liest die ausgewählten Dateien vollständig. Doppelt eingegebene Pfade werden einmal einbezogen. Datiertes Material wird auf das UTC-Fenster bis zum Beginn der Auswertung begrenzt. Zeilen ohne verwertbare UTC-Zeit werden separat als `undated` gezählt. Unvollständige Rotationen, Lesefehler und nicht datierbare Zeilen begrenzen die Aussage zum Zeitraum. Die Auswertung erfasst die ausgewählten Dateien. Das Betriebsteam prüft, ob diese Auswahl alle erhaltenen Rotationen enthält.

`currentSnapshot` verwendet das bestehende Beta.2.2-Verfahren für die aktuellen Logs, installierte Versionen und Windows-Aufgabenzustände. Die darin enthaltenen Logzähler beziehen sich auf den jüngsten Ausschnitt. Ausgaben bleiben im Betriebsteam. Sie enthalten die eingegebenen Twitch-IDs und bereinigte Zeit-, Status- und Zählwerte. [Beta.2.2-Diagnose](../0.1.0-beta.2.2/DIAGNOSIS.md)

## Befund pro Konto dokumentieren

| Feld | Auswertung |
| --- | --- |
| `successfulValidationTimesUtc` | Unterschiedliche belegte erfolgreiche Validierungen nach dem Deployment. |
| `successfulRefreshes` | Unterschiedliche Zeitpunkte gespeicherter Refresh-Erfolge. `expiresAfterRefreshUtc` kommt aus der jeweiligen erfolgreichen Refresh-Zeile. Fehlt diese Zeile in der Rotation, kann ein Folgelog den Refresh-Zeitpunkt belegen, während die zugehörige Ablaufzeit offen bleibt. `latestLifecycle` zeigt den zuletzt beobachteten Ablaufzeitpunkt und gegebenenfalls den nächsten Versuch. |
| `latestEventSub` und `eventSubStatusObservations` | Letzter datierter Status und Verteilung der Statusmeldungen über den Zeitraum. Periodische Snapshots können einen Zustand mehrfach melden. `lastEventAtUtc` kann auch durch eine Revocation aktualisiert werden. |
| `reauthorizationIndicators` und `errorAndRetryIndicators` | Pro Konto beobachtete Neuautorisierungs-, Verbindungs-, Subscription- und Wiederholungsindikatoren nach freigegebenen Gründen oder HTTP-Status. Erste und letzte vorhandene UTC-Zeit helfen beim Abgleich mit späterer Erholung. Mehrere Zeilen können sich auf denselben Vorfall beziehen. |
| `chatLogLinesAcrossAccounts` | Logzeilen für Bridge-Empfang, akzeptierte Gateway-Quittierung und abgeschlossene Bridge-Zustellung, jeweils mit datiertem und undatiertem Anteil. Eine Gateway-Quittierung kann auch ein bereits verarbeitetes Duplikat bestätigen. |

Die drei Chat- und Quittierungszeilen enthalten in Beta.2.2 die EventSub-Nachrichtenkennung. Eine Twitch-Konto-ID steht in diesen Zeilen nicht zur Verfügung. Deshalb bleibt die Zuordnung der historischen Chat- und Quittierungszähler pro Konto offen. Zeitliche Nähe zu einem EventSub-Status allein erlaubt keine eindeutige Zuordnung.

Je erwartetem Konto mindestens zwei unterschiedliche erfolgreiche Refresh-Zeitpunkte, die unmittelbar danach belegten Ablaufzeiten und den Chatempfang vor und nach tatsächlichen Twitch-Token-Ablaufereignissen erfassen. Zur betrieblichen Abnahme eine Testnachricht pro freigegebenem Kanal in getrennten UTC-Fenstern verwenden. Ausgaben der Bridge vor und nach jedem Fenster vergleichen und die tatsächliche Anzeige mit Kanalzuordnung im vorhandenen Client bestätigen. Gleichzeitig laufenden übrigen Chatverkehr bei der Interpretation der globalen Zähler berücksichtigen. Bei einer Störung die UTC-Zeit, betroffene Konten, Autorisierungszustand, EventSub, Bridge-Zähler und tatsächliche HUD-Anzeige getrennt protokollieren.

## Separater Neustart nach beobachteter Rotation

**Ausführung ausschließlich durch den Betreiber im freigegebenen Wartungsfenster.** Der lesende Diagnoseaufruf ändert keine Dienste.

1. Vorab für jedes erwartete Testkonto den letzten erfolgreichen Refresh samt aktualisiertem Ablaufzeitpunkt, EventSub-Zustand und tatsächlich beobachtetem Chat notieren. Den bestätigten, aktuell verwendeten Supervisor-Startweg und die bereits bestehende, zugriffsgeschützte Sicherungsprozedur bereithalten. Den aktuellen verschlüsselten Tokenbestand und den zugehörigen Schlüssel am konfigurierten Ort belassen.
2. Im freigegebenen UTC-Fenster die Bridge über das dokumentierte Windows-Supervisor-Verfahren kontrolliert neu starten. Falls der vorhandene Supervisor nur einen gemeinsamen Neustart über `HKC-StreamConnect` unterstützt, dessen zusätzlichen Gateway-Unterbruch in das Fenster einplanen. Vor dem Wiederanlauf bestätigen, dass der alte Bridge-Prozess beendet ist. Beim gemeinsamen Neustart muss der Supervisor das Gateway vor der Bridge starten.
3. Prozesszustand und Startmeldung `v0.1.0-beta.2.2` prüfen. Die Diagnose erneut ausführen. Für jedes erwartete Konto eine erfolgreiche **Validierung nach Neustart**, eine verbundene EventSub-Sitzung und tatsächlichen Chatempfang mit Gateway-Quittierungsindikatoren in einem frischen UTC-Testfenster belegen. Der aktuelle Prozess kann den vor dem Neustart protokollierten Refresh-Zeitpunkt erst in der historischen Auswertung zeigen.
4. Bei fehlender Erholung Uhrzeit, Konten, Status und Fehlertyp festhalten. Die Ursache mit dem Betriebsteam anhand der bestehenden Diagnose eingrenzen. Der aktuelle rotierte Tokenbestand ist die Basis für weitere Wiederherstellungsschritte. Ein älterer Bestand kann einen von Twitch bereits verworfenen Refresh-Token enthalten. [Beta.2.2-Betriebsverfahren und Rollback](../0.1.0-beta.2.2/DEPLOYMENT-AND-ROLLBACK.md)

## Wirksame Gateway-Aufbewahrung prüfen

Die Anwendung liest beim Start drei Umgebungsvariablen des **Gateway-Prozesses**. Den tatsächlich angewandten Supervisor-Startpfad, dessen Konfigurationsquellen und deren Vorrang prüfen. In den Block ausschließlich diese drei Einzelwerte übernehmen. Ein leerer Eintrag bedeutet, dass die betreffende Variable im Startkontext nachweislich fehlt. Ist der Startkontext ungeklärt, die Eingaben ohne Bestätigung auswerten und im Bericht als unbestätigt kennzeichnen.

~~~powershell
$names = @(
    'GATEWAY_CHAT_RETENTION_HOURS'
    'GATEWAY_DEDUP_RETENTION_DAYS'
    'GATEWAY_RETENTION_INTERVAL_MINUTES'
)
$values = @{}
foreach ($name in $names) {
    $value = Read-Host "$name (effektiver Startwert, leer falls ungeklärt oder nicht gesetzt)"
    if ($value -ne '') { $values[$name] = $value }
}
$logs = @(
    while ($path = Read-Host 'Textlog des aktuellen Gateway-Prozesses, leer zum Abschluss') {
        $path
    }
)
$arguments = @{ GatewayEnvironment = $values; GatewayLog = $logs }
$verified = Read-Host 'Ist der wirksame Startkontext einschließlich fehlender Werte bestätigt? JA/NEIN'
if ($verified -ceq 'JA') { $arguments.ConfirmedAtGatewayStart = $true }
.\Read-EffectiveRetention.ps1 @arguments
~~~

Der Block validiert die drei Einstellungen, verwendet für fehlende Variablen die kompilierten Standardwerte und zeigt nur ihre Werte, Herkunft und bereinigte Bereinigungsgrenzen. Die Angabe `operator-confirmed-startup-inputs` dokumentiert die Bestätigung durch das Betriebsteam. Sie ist keine eigenständige Abfrage des aktiven Prozess-Umgebungsblocks.

Die Cutoff-Differenz aus `[Retention] Cleanup completed:` dient als Plausibilitätsprüfung. Bei verfügbarem UTC-Logprefix die einzelnen Cutoffs zusätzlich mit der Logzeit des aktuellen Prozesses vergleichen. Abschließend prüfen, ob nach der Startbereinigung weitere Durchläufe ungefähr im konfigurierten Intervall protokolliert sind. SQLite-Laufzeit und Scheduling können die beobachteten Abstände beeinflussen. Fehlende Logevidenz und abweichende Werte im Bericht offen ausweisen. Der Block öffnet die Datenbank nicht. [Weitere Aufbewahrungsfristen und Betreiberangaben](LEGAL-RELEASE-GAPS.md)

## Betreiberbefunde nach Phase 8.4

Der Betreiber meldet die manuelle Spielabnahme, die produktive Live-Twitch-
Abnahme und den manuellen Neustart als bestanden. Der abschließende
automatische Chatnachweis meldete 0 Nachrichten und 0 Gateway-Bestätigungen.
Für die Bewertung gilt der offene Widerspruch im ergänzten Betreiberbefund.
Die hier dokumentierten lesenden Prüfungen bleiben für seinen Abgleich
verwendbar. [Spätere Betreiberbefunde](OPERATOR-ACCEPTANCE-8.4.5.md)

Für Aufbewahrung der Betriebslogs, Sicherungsrotation und die vorgesehene
Wartungsaufgabe gelten die zusätzlichen Betreiberunterlagen.
[Windows-Wartung](RETENTION-OPERATIONS.md) · [Löschkonzept und Restore](DELETION-AND-RESTORE.md)
