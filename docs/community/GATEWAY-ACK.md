# Gateway-ACK unter Dauerlast

Der Test [`hud-memory-continuous-ack-runtime.mjs`](../../tests/gateway/hud-memory-continuous-ack-runtime.mjs)
legt 2.000 synthetische Zustellungen in einer temporären SQLite-Datenbank an.
Ein lokaler WebSocket-Client bestätigt sie in Gruppen von 25. Nach jeder
Gruppe prüft der Test die bestätigten SQLite-Zeilen, das automatische
Nachfüllen des Zustellfensters und die WebSocket-Antwort auf einen Ping.
Die anschließende Ruhezeit beträgt zwei Sekunden pro Gruppe. Bei vollständigem
Durchlauf prüft der Test die eindeutige Zustellung aller Nachrichten und den
Ausschluss bestätigter Nachrichten beim Replay nach Wiederverbindung und
Gateway-Neustart.

## Revisionen und Ergebnisse

Gateway, Shared und Testdatei sind zwischen `v0.1.0-beta.2.1` (`701f064`),
`v0.1.0-beta.3` (`3fec57a`) und der Community-Ausgangsrevision (`cfc7f2d`)
identisch. Für den unabhängigen Vergleich wurden Shared und Gateway aus
einem temporären Export des Beta.3-Tags gebaut. Die lokalen Läufe nutzen
Windows x64, Node.js 24.15.0 und SQLite 3.51.3. Der Test verwendet isolierte
lokale WebSocket-Ports und Testdatenbanken.

| Lauf | Letzter vollständiger Prüfpunkt | Ergebnis |
| --- | --- | --- |
| Historischer Beta.2.2-Lauf | 1.825 empfangen, 1.775 in SQLite bestätigt, 50 ausstehend im Zustellfenster | Abbruch bei `persisted ACK batch`, Exit 1 |
| Community `cfc7f2d` | 975 empfangen, 925 in SQLite bestätigt, 50 ausstehend im Zustellfenster | Gleicher Abbruch, Exit 1 |
| Unabhängiger Beta.3-Export | 2.000 empfangen und in SQLite bestätigt, 2.000 Zustellversuche, keine ausstehende Zustellung | 13 Prüfgruppen, Exit 0, rund 220 Sekunden |
| Community-Wiederholung mit Phase-8.2-Build | 2.000 empfangen und in SQLite bestätigt, 2.000 Zustellversuche, keine ausstehende Zustellung | 13 Prüfgruppen, Exit 0, rund 199 Sekunden |

Der historische und der aktuelle Lauf brachen beim Warten auf den
SQLite-Zähler für die nächste Gruppe ab. Dieses Warten hat eine
Testfrist von zehn Sekunden. Die Wiederholungsfrist pro unbestätigter
Gateway-Zustellung beträgt in diesem Test 60 Sekunden. Die Prüfpunktzahlen
der abgebrochenen Läufe beziehen sich auf die vollständig geprüfte
vorherige Gruppe. Beide erfolgreichen Läufe prüften alle 2.000 eindeutigen
Zustellungen, SQLite-Integrität, Fremdschlüssel und Replay nach
Wiederverbindung und Gateway-Neustart.

Eine zusätzliche Messung in den beiden erfolgreichen Läufen zählte jeweils
2.000 ACK-Sendeaufrufe des Clients, 2.000 eingehende ACK-Frames des Gateways
und 2.000 erfolgreiche SQLite-Updates. Der Testcode und die Fristen waren
in allen Läufen identisch.

| Messgröße | Beta.3-Export | Community-Wiederholung |
| --- | --- | --- |
| Längstes einzelnes SQLite-ACK-Update | 171,46 ms | 505,18 ms |
| Längste Gruppe vom ersten Sendeaufruf bis zum 25. SQLite-Update | Nicht erfasst | 2.946,41 ms |
| Event-Loop-Verzögerung, 99. Perzentil | 91,75 ms | 108,99 ms |
| Event-Loop-Verzögerung, Maximum | 7.218,40 ms | 5.138,02 ms |

## Beobachtungen zu Kapazität und Wiederholung

Bei allen vollständigen Prüfpunkten des Community-Laufs blieben höchstens 50
Zustellungen gleichzeitig offen. Der Gateway-Scheduler liest je Replay-Seite
bis zu 100 Zeilen und verwendet ACKs, um Zustellplätze freizugeben.
Der Gateway-Code begrenzt Bestätigungsverlauf, Zustellverfolgung,
Wiederholungseinträge und Sitzungsversuche jeweils auf 1.000 Einträge pro
Verbindung. Der Prozess-Working-Set bei einer laufenden Community-Messung
betrug 67,83 MiB, der bis dahin registrierte Spitzenwert 97,87 MiB. Die
größten gemessenen momentanen RSS-Werte der erfolgreichen Läufe betrugen
97,50 MiB im Beta.3-Export und 97,59 MiB in der Community-Wiederholung.
Die Messungen umfassen Gateway, SQLite und den Testclient, der alle
empfangenen Testpakete speichert. Sie gelten für eine HUD-Verbindung und
das getestete Nachrichtenvolumen. Die produktive Kapazität und das
Speicherverhalten über längere Laufzeiten bleiben offen.

## Befund

Der gelegentliche Abbruch bleibt offen. Die beiden fehlgeschlagenen Läufe
belegen eine überschrittene Testfrist. Es fehlen die ACK-Eingangs- und
SQLite-Zähler sowie der WebSocket-Zustand beim Abbruch. Ein
Nachrichtenverlust, ein SQLite-Fehler oder eine verspätete Testabfrage
lassen sich für diese Gruppe aus den vorhandenen Daten nicht ableiten.
Die gemessenen Event-Loop-Verzögerungen zeigen, dass der lokale Prozess
während der Tests zeitweise mehrere Sekunden verzögert lief. Ob dies die
Abbrüche ausgelöst hat, ist ungeklärt. Die erfolgreichen Läufe verwenden
denselben ACK-Verarbeitungspfad und dieselbe Testfrist.

Bei einem weiteren Abbruch helfen aggregierte Werte für gesendete,
eingegangene und in SQLite bestätigte ACKs, offene Zustellungen, den
WebSocket-Closecode und die Event-Loop-Verzögerung. Diese Werte lassen sich
mit einer temporären Testdatenbank und ohne Chattexte, Tickets oder
Credentials erfassen.

Zum Wiederholen auf einer gebauten Revision genügt im Arbeitsverzeichnis
des Repositories dieser Aufruf.

```powershell
node tests/gateway/hud-memory-continuous-ack-runtime.mjs
```
