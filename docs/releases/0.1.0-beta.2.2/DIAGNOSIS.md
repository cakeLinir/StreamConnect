# Lesende Twitch-Diagnose auf dem Windows-VPS

Die Diagnose liest nur installierte Paketversionen, Zustände der benannten
Windows-Aufgaben und die letzten Zeilen der ausgewählten Bridge-Logs. Die
Ausgabe enthält freigegebene Statuswerte, Zahlen, UTC-Zeitpunkte und
Twitch-Benutzer-IDs. Pfade der Logdateien sind aus der bekannten
Supervisor-Konfiguration zu übernehmen. Wähle aktive Standardausgabe und
Fehlerausgabe der Bridge sowie bei Bedarf rotierte Dateien aus. Der
Aufruf benötigt keine Twitch-Zugangsdaten.

```powershell
$logs = @(
    (Read-Host 'Pfad zum Bridge-Standardausgabelog')
    (Read-Host 'Pfad zum Bridge-Fehlerlog')
) | Where-Object { $_ }
$ids = (Read-Host 'Erwartete Twitch-Benutzer-IDs, mit Komma getrennt') -split '\s*,\s*' |
    Where-Object { $_ }
.\Read-TwitchHealth.ps1 -BridgeLog $logs -TwitchUserId $ids -TailLines 8000
```

Die Standardeinstellung für die Installation ist `C:\HKC\StreamConnect\app`.
Bei abweichendem Anwendungsverzeichnis `-AppRoot` angeben. Ohne
`-TwitchUserId` werden alle im Log gefundenen Konten aufgelistet.

## Aktuellen Ausfall eingrenzen

- Im vorhandenen Beta.3-Client und einem zweiten Testkanal um dieselbe
  UTC-Uhrzeit eine Testnachricht senden. Untersuche das betroffene Konto
  im Dashboard parallel zum Chatempfang im Spiel. In Beta.2.1 kann der lokal
  gespeicherte Token-Ablauf die Weiterleitung bei einer weiter offenen
  EventSub-Verbindung stoppen. Der Fehlerpfad wurde lokal reproduziert. Der
  zeitliche Zusammenhang mit dem gemeldeten VPS-Ausfall bleibt zu prüfen.
- `chatReceived`, `chatAcknowledged` und `gatewayPersisted` helfen, Bridge-
  Empfang, Quittierung und Gateway-Speicherung einzugrenzen. Steigende
  Empfangs-, Quittierungs- und Persistenzzähler bei fehlender Anzeige im
  Client erfordern einen Abgleich der gewählten Kanäle und der
  Gateway-HUD-Verbindung. `gatewayClosed` und `gatewayReconnects` beziehen
  sich auf Bridge zu Gateway.
- `subscriptionFailuresByHttpStatus` und `eventSubConnectionErrorsByReason`
  zeigen Häufungen. Ein HTTP 401 kann auf ein Access-Token zurückgehen.
  Erst der Lifecycle-Ausgang oder eine Twitch-Revocation kann zeigen, ob
  die bestehende Autorisierung weiterhin erneuert werden kann.
- Beta.2.1 erfasst keine regelmäßige Token-Validierung und keinen
  laufenden EventSub-Snapshot. Die aggregierten alten Indikatoren sind auf
  den gelesenen Logausschnitt beschränkt. Für eine zeitliche Aussage
  sind die Zeitstempel aus der Supervisor-Logrotation oder beobachtete
  Testnachrichten mit UTC-Uhrzeit nötig.

## Beta.2.2 auswerten

- `lifecycle` liefert den letzten bekannten Validierungs- und Refresh-Stand,
  das von Twitch bestimmte Ablaufdatum und bei Bedarf den Anlass für eine
  erneute Autorisierung. `retry_scheduled` weist auf einen ausstehenden
  erneuten Versuch hin. Vergleiche `nextAttemptAt` mit späteren Logs und
  der tatsächlichen Zustellung.
- `successfulRefreshTimesUtc` listet die unterschiedlichen im gelesenen
  Logausschnitt belegten Refresh-Zeitpunkte pro Konto. In der Langzeitabnahme
  bei jeder beobachteten Erneuerung auch `expiresAt` und Chatempfang prüfen.
  Nach einem Bridge-Neustart kann die erste neue Zeile noch keinen
  Refresh-Zeitpunkt für den aktuellen Prozess enthalten. Die älteren
  Logdateien zeigen den Refresh vor dem Neustart.
- `eventSub.lastEventAt` zeigt den letzten zum Beobachtungszeitpunkt
  erfassten EventSub-Nachrichtenzeitpunkt. Bei geringem Chatverkehr den
  Zeitwert mit einer konkreten Testnachricht abgleichen. `connected` kann
  während der von Twitch initiierten Übergabe wahr bleiben, solange der
  bisherige WebSocket noch nutzbar ist.
- `eventSubApplicationHealth` meldet für explizit erwartete Konten
  `HEALTHY`, wenn alle innerhalb von 12 Minuten einen Status mit
  `connected: true` gemeldet haben. Ein aktueller Status mit
  `connected: false` ergibt `DEGRADED`. Fehlende, veraltete oder
  unbekannte Statuswerte ergeben `UNKNOWN`, sofern kein Konto aktuell
  als `DEGRADED` erkannt wurde. Konto-IDs setzen den Prüfumfang.
  End-to-End-Chatempfang wird separat durch Testnachrichten verifiziert.

Der Diagnoseblock lässt sich über die vorhandene Windows-Überwachung
regelmäßig aufrufen, sobald Logpfade und erwartete Konten feststehen.
Ein dauerhaftes `UNKNOWN` sollte zunächst auf Leserechte, Logrotation
und die tatsächlich installierte Bridge-Version geprüft werden.
