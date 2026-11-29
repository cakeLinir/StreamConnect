# Lokale Integrationsabnahme von 0.1.0-beta.4-rc.1

Geprüft am 29.11.2026 im Worktree `StreamConnect-community-edition`.
Quellrevision des Release Candidates ist
`5767406e756e095656e3b118a23dadbd39e7c627`.

## Verwendete Programmdateien

| Artefakt | SHA-256 |
| --- | --- |
| Betreiber-ZIP Beta.4 RC.1 | `ebdafa1edec080695acd1a23bcc51d2867b346df33b0d54b40314a2ffd693742` |
| Client-ZIP Beta.4 RC.1 | `9061cef814f314207fdcaa29f6d43673c2b2668fd374dd14cc986b728c1be6ce` |
| Client-DLL Beta.4 RC.1 | `eaadd2f659e7f03e8b32d6cd9eebf5c83b50abea9e91af3e4e2037e0d389b05e` |
| Bestehendes Client-ZIP Beta.3 | `5a83947fc46b9287a5c9fbd7dac5ccb06edb1a8a6c4cb1a4dc1729bcf9957b5c` |
| Client-DLL Beta.3 | `ea432d27d4718cce7fdf33a1c721519cb161df8190b379655c5033a385d87a37` |

Das Betreiber-ZIP wurde über einem frischen Export der dokumentierten Basis
`b0ab72efe2198657c15da7997b492d3f49236da5` angewendet. Die lokale Basis
wurde mit dem Lockfile und `npm ci --offline --ignore-scripts` installiert.
Das eingebettete Deployment-Manifest stimmt bytegenau mit dem separaten
Manifest überein. Alle elf Dateien wurden beim Entpacken anhand ihrer
Größe und ihres SHA-256 und nach dem Kopieren erneut per SHA-256 geprüft.
Das Gateway Beta.4 nutzte diese acht ausgelieferten JS-Module.
Bridge Beta.2.2, Shared Beta.2 und die übrigen Gateway-Module stammen aus
der dokumentierten Anwendungsbasis. Der Handshake lief mit Protokoll 1.

## Lokaler Chatpfad

Die Bridge lief als eigener Prozess. Ein Test-Preload leitete ihre
EventSub-WebSocket-Verbindungen sowie die beiden benötigten Twitch-HTTP-Aufrufe
auf die Loopback-Testinstanz um und blockierte andere Ziele. Das Gateway
verwendete eine neue SQLite-Datei. Synthetische verschlüsselte Tokens,
Test-Geräte und Owner-Sitzungen lagen ausschließlich in diesem Labor.
Die Kanalveröffentlichung ging über die reguläre Owner-API.

| Fall | Status | Beobachtung |
| --- | --- | --- |
| Zwei unabhängige Konten | PASS | Zwei synthetische Konten validiert und in getrennten EventSub-WebSockets mit getrennten Abos verbunden. Beide Kanäle wurden von der Bridge im Gateway registriert. |
| EventSub → Bridge → Gateway → SQLite | PASS | Alle zehn gesendeten EventSub-IDs wurden in `incoming_chat_messages` mit dem erwarteten Kanal und Text gelesen. Bridge-Logs bestätigten für alle zehn die vom Gateway bestätigte Persistenz. |
| Öffentlich, privat und Auswahl | PASS | Alpha war öffentlich und gelistet. Privates Beta war aus der Liste ausgeschlossen. Die Auswahl wurde mit WebSocket-Close 1008 abgewiesen. Privater Chat wurde gespeichert, aber für das Testgerät weder als Zustellung angelegt noch gesendet. Nach der Veröffentlichung war Beta gelistet. Erst nach Auswahl erreichte Beta den HUD-WebSocket. Nach Rücknahme der Veröffentlichung wurde Beta aus der Auswahl entfernt. |
| Zustellung, Reconnect und Replay | PASS | Vor Abbruch der Sitzung blieb die Alpha-Zustellung `pending`. Nach neuer Anmeldung mit denselben Geräte-Credentials wurde sie erneut zugestellt und der HUD-ACK in SQLite persistiert. Beim nächsten Reconnect wurde die bestätigte Nachricht nicht erneut zugestellt. Der private Beta-Replay blieb gesperrt. |
| Serverseitiger Nutzerfilter | PASS | Ausschluss über `filter.user.add` und Rückmeldung über `filter.list.updated`. Die Testnachricht blieb vor und nach Reconnect aus dem HUD-WebSocket ausgeschlossen. Ohne den expliziten Ausschluss erreichte der Bot-Testframe den WebSocket. |
| Clientseitige Wort-, Befehls- und Botfilter | PASS | Die aus dem HUD-WebSocket erfassten Bot- und Befehls-Frames wurden an die Methode `TryAddVisibleMessage` der tatsächlich paketierten Client-DLL übergeben. Die Schalter änderten die sichtbare Warteschlange wie erwartet. Zudem wurde ein gesperrtes Wort ausgefiltert und normaler Text aufgenommen. Alle sechs Logikprüfungen bestanden. |
| SQLite-Integrität | PASS | `integrity_check` meldete `ok`, `foreign_key_check` ergab keine Zeilen. Gateway-Betriebszähler meldeten zehn Chat-Übergaben und fünf persistierte HUD-ACKs für die gezielt bestätigten Zustellungen. |
| Live-Twitch-Empfang | OPEN | Es lagen synthetische Twitch-Daten vor. |
| Darstellung im gestarteten Spiel | OPEN | Der lokale Nachweis endet beim Protokollclient und bei direkt aufgerufener Client-DLL-Logik. Die visuelle HUD-, Menü- und Spielabnahme erfolgt im getrennten Spieltest. |

## Offline-Abnahme der paketierten Client-DLLs

Die Authentifizierungs- und Speicherpfade wurden über die DLLs aus den
geprüften ZIP-Dateien aufgerufen. Ein .NET-Testclient verwendete die von
`RequestTicketAsync` erhaltenen Tickets für den authentifizierten
HUD-Handshake. Die Windows-DPAPI arbeitete mit `CurrentUser` und einem
neuen isolierten Testpfad.

| Fall | Status | Beobachtung |
| --- | --- | --- |
| Leeres Profil mit RC.1 | PASS | Die RC-DLL registrierte genau eine neue Identität per Geräte-API, speicherte ein DPAPI-Credential und erhielt ein gültiges HUD-Ticket. |
| Beta.3-Ausgangsprofil | PASS | Die Beta.3-DLL schrieb repräsentative allgemeine, HUD- und Filtereinstellungen und erzeugte bei der lokalen Anmeldung genau ein DPAPI-Credential. |
| Wechsel zu RC.1 mit demselben Profil | PASS | Die RC-DLL las dasselbe DPAPI-Credential, meldete sich mit derselben Geräte-ID an und erhielt ein HUD-Ticket. Die Gerätezahl in SQLite verlief vor Beta.3, nach Beta.3 und nach RC.1 als 1 → 2 → 2. Der erste Datensatz stammte aus dem Chat-Protokolltest. |
| Datenvergleich vor und nach Wechsel | PASS | `config.json`, `hud-settings.json`, `filters.json` und `device-*.bin` behielten Namen, Länge, SHA-256 und Änderungszeit. Geprüft wurden Loopback-Endpunkte, ausgewählter Kanal, HUD-Position und -Größe, Schriftgröße, Transparenz, Skalierung und Filterwerte. |
| Installation und Upgrade im gestarteten Spiel | OPEN | Die DLL-Nachweise prüfen die konfigurierte Client-Logik und das Datenformat. Die Erkennung durch den Mod-Loader, Spielstart, HUD-Darstellung, Menü und sichtbare Übernahme im Spiel bleiben Teil der manuellen Abnahme. |

## Isoliertes Labor für die manuelle Abnahme

Das verifizierte Asset-Overlay und die lokalen Testwerkzeuge liegen unter
`.release/phase-8.4-integration` im Community-Worktree. Sie können in
einem eigenen PowerShell-Fenster aus dem Worktree gestartet werden.

```powershell
node .release/phase-8.4-integration/lab.mjs
```

`LAB-READY` abwarten. Jeder Start erzeugt eine neue Testdatenbank und
isolierte Test-Credentials. Für den Beta.3-auf-RC.1-Spieltest die beiden
Versionen mit unveränderten Endpunkten gegen dieselbe Laborinstanz starten.
Alpha bleibt zu Beginn öffentlich, Beta bleibt privat.

| Einstellung | Wert |
| --- | --- |
| `GatewayUrl` | `ws://127.0.0.1:43185/hud` |
| `DeviceAuthBaseUrl` | `http://127.0.0.1:43184/` |
| Öffentlicher Testkanal | `810041`, Phase 8.4 Alpha |
| Privater Testkanal | `810042`, Phase 8.4 Beta |

Der lokale Status und die injizierten Chatnachrichten sind aus einem
zweiten PowerShell-Fenster erreichbar. Gerätezahl für die Neuinstallation
und erneut vor und nach dem Upgrade erfassen.

```powershell
Invoke-RestMethod 'http://127.0.0.1:43189/test/status' |
    Select-Object ready, registeredDevices

$chatUri = 'http://127.0.0.1:43189/test/message'
Invoke-RestMethod $chatUri -Method Post -ContentType 'application/json' `
    -Body '{"channelId":"810041","text":"Phase 8.4 Spieltest"}'
Invoke-RestMethod $chatUri -Method Post -ContentType 'application/json' `
    -Body '{"channelId":"810041","text":"Phase 8.4 Botfilter","authorLogin":"nightbot"}'
Invoke-RestMethod $chatUri -Method Post -ContentType 'application/json' `
    -Body '{"channelId":"810042","text":"Phase 8.4 privater Kanal"}'
```

Für die Prüfung der Auswahl zweier Kanäle Beta im Labor veröffentlichen
und danach wieder privat schalten.

```powershell
$publicationUri = 'http://127.0.0.1:43189/test/publication'
Invoke-RestMethod $publicationUri -Method Post -ContentType 'application/json' `
    -Body '{"channelId":"810042","isPublic":true}'
# Kanal im Spiel wählen und einen synthetischen Beta-Chatframe senden.
Invoke-RestMethod $publicationUri -Method Post -ContentType 'application/json' `
    -Body '{"channelId":"810042","isPublic":false}'
```

Zum Abschluss Bridge und Gateway kontrolliert beenden.

```powershell
Invoke-RestMethod 'http://127.0.0.1:43189/test/stop' -Method Post
```

Beim automatisierten Abnahmelauf wurden beide Prozesse auf diesem Weg
geordnet beendet. Ein separater Laborstart meldete vor der ersten
Registrierung `registeredDevices: 0` und wurde ebenfalls geordnet
beendet. Die Dateien für die Nachprüfung sind
`local-integration-evidence.json` und `client-update-evidence.json` im
lokalen Laborverzeichnis. Die Nachweise enthalten synthetische IDs und
Datei-Hashes.
