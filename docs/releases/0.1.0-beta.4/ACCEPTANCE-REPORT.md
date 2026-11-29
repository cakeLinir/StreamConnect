# Integrierte Abnahme von 0.1.0-beta.4-rc.1

## Revisions- und Paketnachweis

Die Abnahme begann auf dem sauberen Branch `feature/community-edition` am
Commit `5767406e756e095656e3b118a23dadbd39e7c627`. Der Client und das Gateway
sind `0.1.0-beta.4`, die Bridge `0.1.0-beta.2.2` und Shared
`0.1.0-beta.2`. Protokollversion ist `1`.

| Prüfgegenstand | SHA-256 |
| --- | --- |
| `public/HKC-StreamConnect-Client-0.1.0-beta.4-rc.1.zip` | `9061cef814f314207fdcaa29f6d43673c2b2668fd374dd14cc986b728c1be6ce` |
| Paketierte `HKC.StreamConnect.Client.dll` | `eaadd2f659e7f03e8b32d6cd9eebf5c83b50abea9e91af3e4e2037e0d389b05e` |
| Paketierte `ModInfo.xml` | `52459de4a8822f466edee9a3d1a1bdd834cb1dc6f43a508a18efca8b7f6802d9` |
| `operator/HKC-StreamConnect-Backend-0.1.0-beta.4-rc.1.zip` | `ebdafa1edec080695acd1a23bcc51d2867b346df33b0d54b40314a2ffd693742` |
| `HKC-StreamConnect-0.1.0-beta.3.zip` (Update-Basis) | `5a83947fc46b9287a5c9fbd7dac5ccb06edb1a8a6c4cb1a4dc1729bcf9957b5c` |

Die Prüfsummenliste, Paketgrößen, ZIP-CRC-Werte sowie alle Dateigrößen und
SHA-256-Prüfsummen stimmen mit den Manifesten überein. Das eingebettete
Deployment-Manifest ist mit der separaten Fassung identisch. Die Client-Texte,
`ModInfo.xml` und die Backend-Paketmetadaten entsprechen dem dokumentierten
Quellstand. Der bereits in Phase 8.3 aus diesem Git-Stand exportierte und
reproduzierte Client ist bytegleich mit dem Kandidaten. Die acht Gateway-Module
des Betreiber-ZIPs entsprechen dem Quelldelta gegenüber der kombinierten
Produktionsbasis `b0ab72efe2198657c15da7997b492d3f49236da5`.

Für die Laufzeittests wurden die unveränderten Komponenten aus der
dokumentierten Basis gebaut und die verifizierten RC.1-Dateien darübergelegt.
Die Testläufe nutzten getrennte Loopback-Ports, Konfiguration und SQLite.
Der Quell- und Paketstand von RC.1 bleibt eingefroren. Die breit angelegten
Build-, Typecheck- und Regressionstests aus Phase 8.3 wurden als vorhandene
Evidenz übernommen.

## Lokale Integration und Spielabnahme

Der Chatfluss wurde mit zwei getrennten synthetischen EventSub-Sitzungen bis
zum HUD-WebSocket einschließlich Bridge- und HUD-Quittierung getestet.
Öffentliche und private Kanäle, Auswahl, Filter, Wiederverbindung sowie Replay
wurden an der jeweils verfügbaren Testgrenze geprüft. Zum lokalen Test wurde
keine externe Twitch-Autorisierung verwendet. Einzelheiten zur Reichweite
der Tests und zur Verwendung der paketierten DLLs stehen im
[Integrationsnachweis](LOCAL-INTEGRATION-ACCEPTANCE.md).

Die paketierte RC.1-DLL registrierte in einem frischen synthetischen Profil
genau ein Gerät, speicherte sein Credential und bezog ein HUD-Ticket.
Außerhalb des Spiels erzeugte auch die paketierte Beta.3-DLL mit synthetischer
Konfiguration ein neues Gerät am lokalen Gateway und speicherte das Credential
mit Windows DPAPI. RC.1 lud dieselbe Identität und erhielt ein gültiges
Ticket, ohne ein weiteres Gerät zu registrieren. Die drei Einstellungen und
die verschlüsselte Credential-Datei waren vor und nach dem Wechsel
bytegleich. Beide Tickets wurden im Testclient für einen HUD-Handshake
auf Protokollversion 1 benutzt.

Die tatsächliche Mod-Initialisierung, die sichtbare Chat-Anzeige und das
Update im gestarteten Spiel bleiben **OPEN**. Die schreibfreie Vorprüfung des
Betreiberskripts gegen beide ZIPs und die tatsächlichen Pfade war erfolgreich.
Die Rücksicherungsfunktionen stellten in zwei synthetischen
Verzeichnisproben sowohl ein vorhandenes Originalprofil als auch den
ursprünglichen Zustand ohne Profil wieder her.
Der vorbereitete Ablauf erfasst die drei Einstellungsdateien und den Hash des
DPAPI-Credentials vor und nach dem Wechsel. [Spielprüfplan und reversible
Installation](GAME-ACCEPTANCE.md)

## ACK-Lastfall

Ein gezielter Lastlauf auf dem RC.1-Overlay bestätigte 2.000 von 2.000
Zustellungen mit 2.000 empfangenen und persistierten ACKs, ohne Wiederholung
und ohne offene Zustellungen. Die maximale Zahl gleichzeitig offener
Zustellungen betrug 50. Beim Wiederverbinden und nach Gateway-Neustart blieben
bereits bestätigte Nachrichten vom Replay ausgeschlossen. Der Test lief mit
den unveränderten Fristen und bestand 13 Prüfgruppen. Die früheren sporadischen
Bestätigungsfristüberschreitungen bleiben ungeklärt. Für die älteren Abbrüche
ist kein Nachrichtenverlust nachgewiesen. [Messwerte und Einordnung](ACK-LOAD-ACCEPTANCE.md)

## Offene Freigaben

Der produktive Langzeitbetrieb wurde in dieser Phase nicht abgefragt. Die
lesenden Prüfungen, die separate Wartungsfenster-Prozedur und die Grenzen der
historischen Telemetrie sind dokumentiert. Die drei Buildwarnungen sind
untersucht. Ihre Laufzeitwirkung in RC.1 bleibt bis zum Spieltest offen.
Die Rechtsunterlagen bleiben Entwürfe. [Produktionsdiagnose](PRODUCTION-DIAGNOSTICS.md)
· [Referenzwarnungen](CLIENT-REFERENCE-WARNINGS.md) · [Offene Rechtsangaben](LEGAL-RELEASE-GAPS.md)
· [Readiness-Matrix](RELEASE-READINESS.md)
