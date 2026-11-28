# Betriebsüberwachung der Community Edition

Gateway und Bridge laufen auf dem Windows-Host unter dem Supervisor der
Aufgabe `HKC-StreamConnect`. `HKC-StreamConnect-HealthMonitor` und
`HKC-StreamConnect-DatabaseHealth` sind separate Aufgaben. Ihre Skripte und
die aktive Supervisor-Konfiguration liegen außerhalb des Repositorys. Der
letzte dokumentierte Produktionsstand beschreibt Aufbau und Aufgaben.
[Windows-Betriebsarchitektur](../releases/0.1.0-beta.2.1/DEPLOYMENT-AND-ROLLBACK.md)

Für eine Betreiberprüfung die bestätigten Prozess-IDs, Listener und Pfade
des Supervisors verwenden. Task-Zustand und Ergebnis, Prozesszustand und
Anwendungssignale getrennt erfassen. Ein erfolgreicher Tasklauf bestätigt
allein keinen Chatempfang. Der optionale Loopback-Admin bietet nur
`POST /admin/grant`, `POST /admin/revoke` und `POST /admin/ticket`.
`GET /api/owner/me` ist an eine Creator-Sitzung gebunden und kann beim
Verlust der Chat-Autorisierung eine Kanalveröffentlichung zurücknehmen.
Für die Überwachung stattdessen die folgenden Betriebsquellen verwenden.

## Messpunkte und Grenzen

| Zustand | Betriebsquelle und Interpretation |
| --- | --- |
| Aktive Geräte | `hud.connectedDevices` zählt Geräte mit mindestens einer offenen, für Chat bereiten Sitzung. Gültige Registrierungen und kürzlich geprüfte Credentials lassen sich getrennt aus einem SQLite-Snapshot zählen. `last_seen_at` erfasst auch die Registrierung. |
| Aktive HUD-Verbindungen | `hud.authenticatedOpen` zählt authentifizierte offene Verbindungen, `hud.readyOpen` die offenen Verbindungen nach abgeschlossenem HUD-Handshake. Windows-TCP-Verbindungen zum HUD-Listener sind ein zusätzlicher Transportindikator, der auch HTTP- oder noch nicht authentifizierte Verbindungen enthalten kann. |
| Autorisierte Twitch-Kanäle und EventSub-Sitzungen | Für erwartete Konten die aktuellen Statuszeilen der Bridge prüfen. `connected: true` meldet eine nutzbare EventSub-Verbindung, einschließlich einer laufenden Übergabe mit weiter aktiver alter Verbindung. `revoked` und `reauthorizationReason` zeigen den Verlust der Freigabe. Der Veröffentlichungsstatus im Gateway ist eine eigene Eigenschaft. |
| Fehlgeschlagene Token-Erneuerungen | `twitch_oauth_lifecycle` liefert `refreshResult`, `httpStatus`, `nextAttemptAt` und den letzten erfolgreichen Refresh-Zeitpunkt. `deferred` oder `failed` zeigt eine ausstehende Erholung, `reauthorization_required` eine erforderliche erneute Freigabe. Validierungsfehler und Refresh-Versuche anhand der Felder unterscheiden. |
| Reconnect-Häufigkeit | Geplante Bridge-zu-Gateway-Reconnects über `gatewayReconnects` aus den gewählten Logdateien erfassen. Für EventSub Übergänge nach `reconnecting` aus aufeinanderfolgenden Statuszeilen desselben Kontos im Zeitfenster zählen. Regelmäßige Snapshots wiederholen den Zustand, mehrere Versuche können zur selben Reconnect-Phase gehören. HUD-Reconnects eines Testgeräts sind über dessen Verbindungslog beobachtbar. |
| Nachrichtenempfang und Zustellung | Bridge-Empfang und Gateway-Quittierung über `chatReceived`, `gatewayPersisted` und `chatAcknowledged` verfolgen. `gatewayPersisted` zählt akzeptierte Gateway-Quittungen einschließlich bereits deduplizierter Nachrichten. Eine bestätigte Bridge-Nachricht kann null, eine oder mehrere HUD-Zustellungen auslösen. `hud.chatFramesQueued` zeigt die vom Gateway zum Versand angenommenen Chat-Frames. HUD-Anzeige mit einer Testnachricht prüfen. |
| ACK-Probleme | Änderungen von `hud.ackTimeouts`, `hud.rejectedAcks` und `hud.acknowledgementsPersisted` gemeinsam mit Gateway-Warnungen zu Replay, Wiederholungsverarbeitung und Ausgabepuffern auswerten. Ein Client-Log `Chat received and ACK sent.` belegt nur den Versand des HUD-ACK. Auf einem konsistenten SQLite-Snapshot zeigen ACK-Status, das Alter der ältesten offenen Zustellung und die Anzahl wiederholter Zustellungen den gespeicherten Stand. |
| Datenbankwachstum | Größe der SQLite-Datei und ihrer `-wal`-Datei über Dateimetadaten im Zeitverlauf vergleichen. `[Retention] Cleanup completed:` liefert gelöschte Zeilen und Altersgrenzen. Dateigröße und fachlicher Datenbestand können sich unterschiedlich entwickeln, etwa bei wiederverwendeten SQLite-Seiten. |
| Speicherverbrauch | Working Set und Private Bytes je Supervisor-Prozess regelmäßig ablesen und bei vergleichbarer Last und Prozesslaufzeit vergleichen. Ein Neustart setzt den Vergleichszeitraum zurück. Windows-Prozesswerte messen den gesamten Prozess, V8-Heap-Werte sind damit nicht erfasst. |
| Rate-Limit-Ablehnungen | `deviceRateLimitRejections` zählt Geräte- und Ticket-Ablehnungen getrennt nach Route und Limit. Die HTTP-Antwort ist `429 RATE_LIMITED` mit `Retry-After: 60`. Twitch-429 über `subscriptionFailuresByHttpStatus` und `httpStatus` der OAuth-Lifecycle-Zeilen erfassen. Die Quellen getrennt zählen. |

## Gateway-Snapshots

Der Gateway schreibt bei Start und danach jede Minute
`gateway_community_health` als JSON in die interne Standardausgabe. Die
Zeilen enthalten UTC-Zeit und aggregierte Zähler ohne Geräte- oder
Nachrichtenkennungen.

- Die Messwerte `hud.authenticatedOpen`, `hud.readyOpen` und
  `hud.connectedDevices` gelten zum Zeitstempel. `readyOpen` enthält
  auch ältere HUD-Sitzungen. `connectedDevices` fasst mehrere bereite
  Verbindungen desselben registrierten Geräts zusammen.
- `persistedChatHandoffs` zählt Übergaben vorhandener Chatnachrichten
  an die HUD-Zustelllogik. Ist die Originalzeile noch gespeichert,
  kann auch ein Duplikat zu einer weiteren Übergabe führen.
- `hud.chatFramesQueued` umfasst auch erneut gesendete Frames.
  `hud.acknowledgementsPersisted` zählt in SQLite neu bestätigte
  Zustellungen. `hud.ackTimeouts` zählt abgelaufene Wartezeiten nur
  für noch offene, weiter berechtigte Zustellungen, auch beim letzten
  Versandversuch. `hud.rejectedAcks` zählt abgewiesene ACKs aus der
  ACK-Verarbeitung. Nachrichten mit ungültigem Protokollformat werden
  bereits vorher abgelehnt.
- `deviceRateLimitRejections` unterscheidet `registrationIp`,
  `registrationGlobal`, `ticketIp`, `ticketGlobal` und `ticketDevice`.
  `null` bedeutet, dass der Geräte-HTTP-Listener nicht aktiv ist.
  Eine Häufung bei einem IP-Limit kann auch mehrere legitime Nutzer
  hinter einer gemeinsam genutzten Adresse betreffen.

Für Raten die Differenz der kumulativen Zähler zwischen zwei Stichproben
desselben Prozesses bilden. Nach einem Neustart beginnen sie bei null.
Zeitfenster ohne auswertbaren Snapshot als unbekannt erfassen. Die
Verbindungszahlen sind Momentaufnahmen. [Gateway-Bericht](../../apps/gateway/src/index.ts) [HUD-Zähler](../../apps/gateway/src/connections/hud-server.ts) [HTTP-Zähler](../../apps/gateway/src/auth/device-auth-http-server.ts)

## Lesende Windows-Prüfung

Die Beta.2.2-Diagnose liest ausschließlich ausgewählte Bridge-Logs,
installierte Paketversionen und Windows-Task-Zustände. Die Ausgabe beschränkt
sich auf freigegebene Statuswerte, Zeitstempel, Zähler und Twitch-Benutzer-IDs.
Mit explizit erwarteten Twitch-Konten liefert sie `eventSubApplicationHealth`.
Aktuelle verbundene Sitzungen ergeben `HEALTHY`, aktuelle nicht verbundene
Sitzungen `DEGRADED` und fehlende oder veraltete Evidenz `UNKNOWN`, sofern
kein aktueller negativer Status vorliegt. Die Zähler decken nur das eingelesene
Logfenster ab. Für Zeitreihen die UTC-Fenster und Logrotation berücksichtigen.
[Aufruf und Auswertung von Read-TwitchHealth.ps1](../releases/0.1.0-beta.2.2/DIAGNOSIS.md)

Für die lokalen Windows-Messwerte die durch den Supervisor bestätigten IDs
und den konfigurierten SQLite-Pfad eingeben. Der Block liest nur
Prozess- und Dateimetadaten. Er gibt weder die Pfade noch Kommandozeilen oder
Dateiinhalte aus.

```powershell
$observedAtUtc = [DateTime]::UtcNow.ToString('o')
$processIds = [ordered]@{
    Gateway = [int](Read-Host 'Gateway-Prozess-ID')
    Bridge = [int](Read-Host 'Bridge-Prozess-ID')
}
foreach ($service in $processIds.Keys) {
    $process = Get-Process -Id $processIds[$service] -ErrorAction SilentlyContinue
    if ($null -ne $process) {
        [pscustomobject]@{
            observedAtUtc = $observedAtUtc
            service = $service
            workingSetBytes = $process.WorkingSet64
            privateBytes = $process.PrivateMemorySize64
        }
    }
}
$sqlitePath = Read-Host 'Konfigurierter Gateway-SQLite-Dateipfad'
foreach ($suffix in @('', '-wal', '-shm')) {
    $file = Get-Item -LiteralPath ($sqlitePath + $suffix) -ErrorAction SilentlyContinue
    [pscustomobject]@{
        observedAtUtc = $observedAtUtc
        component = 'sqlite' + $suffix
        bytes = if ($file -is [IO.FileInfo]) { $file.Length } else { $null }
    }
}
```

Für eine regelmäßige Windows-Auswertung kann die vorhandene
HealthMonitor-Aufgabe den letzten `gateway_community_health`-Snapshot,
diese Metadaten und `Read-TwitchHealth.ps1` in ihr lokales Berichtsschema
übernehmen. Kandidat für die lokale Erprobung ist ein Fünf-Minuten-Intervall
passend zu den EventSub-Snapshots. Die Aufgabe kann die Zahl verbundener
erwarteter Konten und den Gesamtstatus ablegen. Fehlende Eingaben,
Logzugriffe oder Snapshots als `UNKNOWN` behandeln. Vor einer späteren
Übernahme die tatsächliche Supervisor-Konfiguration berücksichtigen und
mit isolierten gesunden, gestörten und fehlenden Logdaten prüfen.

## Konsistenter SQLite-Snapshot und End-to-End-Prüfung

Die folgenden Abfragen ausschließlich auf einer isolierten Testdatenbank
oder einer bereits konsistent gesicherten Kopie im Read-only-Modus
ausführen. Die SQLite-Hauptdatei im laufenden WAL-Betrieb allein ist keine
konsistente Kopie. Abfragen nur als aggregierte Ergebnisse erfassen.

```sql
WITH clock AS (SELECT unixepoch() * 1000 AS now_ms)
SELECT COUNT(*) AS valid_devices,
       COUNT(CASE WHEN last_seen_at >= now_ms - 86400000 THEN 1 END) AS seen_last_24h
  FROM hud_devices, clock
 WHERE revoked_at IS NULL AND expires_at > now_ms;

SELECT COUNT(CASE WHEN delivery_status = 'pending' THEN 1 END) AS pending,
       COUNT(CASE WHEN delivery_status = 'acknowledged' THEN 1 END) AS acknowledged,
       COUNT(CASE WHEN attempt_count > 1 THEN 1 END) AS retried,
       MIN(CASE WHEN delivery_status = 'pending' THEN created_at END) AS oldest_pending_utc
  FROM hud_message_deliveries;
```

Für einen Chat-Prüflauf die UTC-Zeit eines eigens gesendeten Testereignisses
erfassen. Empfang in der Bridge, Persistenz und Bridge-ACK im Gateway,
Anzeige im angemeldeten HUD und bei Bedarf persistierten HUD-ACK getrennt
prüfen. Die Bridge-Quittierung und die HUD-Zustellquittung sind zwei
verschiedene Protokollschritte. Ein vorübergehender Anstieg offener
Zustellungen ist bei Verbindungsverlust oder Replay möglich. Bei
anhaltendem Rückstand weitere Proben im selben Zeitfenster vergleichen
und Laufzeit, SQLite-Retention und Ressourcengrenzen mitprotokollieren.

Diagnoseberichte enthalten Statuswerte, Messgrößen und UTC-Zeiten. Rohe
Request- und Response-Bodies, Cookies, OAuth-URLs, Autorisierungsheader,
Geräte-Credentials, Ticketwerte und private Chatnachrichten gehören
außerhalb dieser Berichte. Twitch-Benutzer-IDs bleiben im zugriffsgeschützten
Betriebsbericht. Für Weitergabe nur aggregierte Werte verwenden.
