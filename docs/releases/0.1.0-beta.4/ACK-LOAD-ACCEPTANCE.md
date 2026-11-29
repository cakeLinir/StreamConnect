# ACK-Lastfall des Release Candidate 0.1.0-beta.4-rc.1

## Versuchsaufbau

Gemessen wurde mit dem unveränderten Gateway aus dem Betreiber-ZIP
`HKC-StreamConnect-Backend-0.1.0-beta.4-rc.1.zip` auf der dokumentierten
Backend-Basis `b0ab72efe2198657c15da7997b492d3f49236da5`. Vor dem
Start wurden die ZIP-Prüfsumme
`ebdafa1edec080695acd1a23bcc51d2867b346df33b0d54b40314a2ffd693742`,
die Paketrevision `5767406e756e095656e3b118a23dadbd39e7c627` und Größe
und Prüfsumme aller elf installierten Overlay-Dateien geprüft.

Der [historische Laufzeittest](../../../tests/gateway/hud-memory-continuous-ack-runtime.mjs)
aus der Paketrevision lief unter Windows x64 in einem eigenen Node-Prozess
mit temporärer synthetischer SQLite-Datenbank und dynamischem Loopback-Port.
Der Test legt 2.000 Nachrichten und Zustellungen an und bestätigt sie in
80 Gruppen mit je 25 ACKs. Die zwei Sekunden Wartezeit je Gruppe, die
10-Sekunden-Frist der SQLite-Prüfung und das 60-Sekunden-Wiederholungsintervall
des Gateway-Tests blieben unverändert.

Nur die lokale Testkopie wurde instrumentiert. Sie zählte ACK-Sendeaufrufe
am Testclient, ACK-Frames beim serverseitigen WebSocket-Ereignis und
erfolgreiche SQLite-Schreibaufrufe. Bestätigte Zustellungen, offene Zeilen
und Nachrichtenbestand wurden über eine separate SQLite-Verbindung gelesen.
Das Event-Loop-Histogramm nutzte 10 ms Auflösung und begann nach dem Vorbefüllen
der Datenbank. Der Speicher enthält den Gateway, SQLite, den Testclient mit
seinem Paketpuffer und die Messung im selben Prozess.

Der Aufruf und die Messdateien liegen lokal unter
`.release/phase-8.4-ack/` und bleiben außerhalb des Git-Commits. In
`metrics.json` stehen die aggregierten Messwerte ohne Chattexte, Tickets
oder Credentials. `runtime.log` enthält die ursprünglichen Prüfgruppen
und Fortschrittszähler.

```powershell
node .release/phase-8.4-ack/run-probe.mjs .release/phase-8.4-integration/app
```

## Ergebnis vom 29.11.2026

**PASS für den gemessenen Lastfall.** Der einzelne Lauf endete mit Exitcode 0
und 13 bestandenen Prüfgruppen nach 224,09 Sekunden einschließlich
Vorbereitung und Replay-Prüfungen. Node.js war 24.15.0 und SQLite 3.51.3.

| Messgröße | Ergebnis |
| --- | ---: |
| Gateway-Chatframes für die Erstzustellung | 2.000 |
| Eindeutige Chatnachrichten beim Testclient | 2.000 |
| ACK-Sendeaufrufe beim Testclient | 2.000 |
| Eindeutige ACK-Frames beim Gateway | 2.000 |
| Erfolgreiche ACK-Updates und bestätigte SQLite-Zeilen | 2.000 |
| Zustellversuche insgesamt | 2.000 |
| Maximales Fenster für gesendete, unbestätigte Zustellungen | 50 |
| Offene Zustellungen am Ende | 0 |
| Gateway-ACK-Timeouts, abgewiesene ACKs und zusätzliche Zustellversuche | je 0 |
| Replay bestätigter Nachrichten nach Wiederverbindung und Gateway-Neustart | je 0 |

Die separate SQLite-Abfrage erfasste vor der Zustellung 2.000 gespeicherte
Chatnachrichten und 2.000 offene Zeilen ohne Zustellversuch. Im initialen
Fenster wurde für 50 offene Zeilen je ein Versuch erfasst. Nach der letzten
Gruppe und nach Neustart lagen alle 2.000 Nachrichten weiter vor. Jede
Zustellung war mit genau einem Versuch bestätigt. SQLite meldete bei
`integrity_check` den Wert `ok` und keine Fremdschlüsselverletzungen.

### Latenz und Schreibverhalten

Die Angaben sind Millisekunden. Der ACK-Eingang ist der Aufruf des lokalen
WebSocket-Nachrichtenhandlers. Ein SQLite-Schreibwert enthält das
Vorbereiten und Ausführen des synchronen Updates bis zur Rückkehr des
Store-Aufrufs.

| Messstrecke | p50 | p95 | p99 | Maximum |
| --- | ---: | ---: | ---: | ---: |
| ACK vom Sendebeginn zum Gateway-Eingang | 18,82 | 445,99 | 1.448,40 | 2.761,15 |
| Gateway-Eingang bis Persistierung | 1,19 | 30,06 | 88,10 | 562,62 |
| ACK vom Sendebeginn bis Persistierung | 20,12 | 484,26 | 1.450,77 | 2.801,53 |
| Einzelnes SQLite-ACK-Update | 1,09 | 29,88 | 87,89 | 562,34 |
| Einzelnes SQLite-Update für einen Zustellversuch | 0,95 | 28,21 | 102,16 | 376,69 |
| Gruppe vom ersten ACK-Sendeaufruf bis zum letzten erfolgreichen Update | 33,08 | 827,83 | 2.802,23 | 2.802,23 |
| Gruppe vom ersten ACK-Sendeaufruf bis zur erfolgreichen Testabfrage | 74,50 | 1.516,09 | 6.286,55 | 6.286,55 |
| Event-Loop-Verzögerung (10.811 Stichproben) | – | 16,37 | 23,82 | 6.287,26 |

WAL und `synchronous=FULL` waren auf der schreibenden Verbindung aktiv.
Der kompilierte Store setzt `busy_timeout=5000` und SQLite meldete einen
automatischen WAL-Checkpoint nach 1.000 Seiten. Die größte gemessene
WAL-Datei betrug 4.144.752 Byte. Alle 2.000 ACK-Updates und 2.000
Updates für Zustellversuche änderten jeweils genau die erwartete Zeile.
Es wurden keine SQLite-Schreibfehler erfasst.

Die langsamste Gruppe endete bei 1.675 bestätigten Zustellungen. Ihr letztes
SQLite-Update war nach 2.802,23 ms beendet. Die Testabfrage beobachtete
die vollständige Gruppe nach 6.286,55 ms und blieb innerhalb ihrer Frist.

### Speicher

| Prüfpunkt | RSS (MiB) | Verwendeter JS-Heap (MiB) |
| --- | ---: | ---: |
| Initiales Zustellfenster | 76,98 | 13,40 |
| 1.000 persistierte ACKs | 71,56 | 16,96 |
| 2.000 persistierte ACKs | 76,25 | 20,41 |
| Nach Wiederöffnung der Stores und Gateway-Neustart | 77,14 | 16,67 |

Der größte als Stichprobe erfasste RSS betrug 97,28 MiB und der
Prozess-Spitzenwert 102,14 MiB. Der größte erfasste verwendete JS-Heap
betrug 20,79 MiB. Die Werte gelten für das einzelne lokale Laufprofil mit
einer HUD-Verbindung.

## Abgleich mit den historischen Abbrüchen

Der [historische Bericht](../../community/GATEWAY-ACK.md) dokumentiert
Abbrüche beim Warten auf die nächste persistierte Gruppe. Der jeweils letzte
vollständig geprüfte Zustand lag bei 1.775 bestätigten Zustellungen für
Beta.2.2 und 925 für den Community-Ausgangsstand. Für Phase 8.3 wurde ein
vollständiger Durchlauf mit 2.000 Bestätigungen dokumentiert. Der RC.1-Lauf
hat beide früheren Abbruchstände passiert und alle Testnachrichten behalten.

Für die historischen Fehlläufe ist die überschrittene Testfrist belegt.
Die fehlenden ACK-Eingangs- und SQLite-Zustände am Abbruch lassen die
Frage nach Nachrichtenverlust oder später Persistierung offen. Der
erfolgreiche RC.1-Lauf zeigt, dass die Beobachtung einer bereits
persistierten Gruppe auch lokal verzögert sein kann. Die Ursache der
sporadischen Abbrüche bleibt **OPEN**. Weitere Läufe wurden in dieser
Phase zu diesem Lastfall nicht gestartet. Es wurden keine Fristen
und keine Paketbytes geändert.
