# Release-Readiness für HKC StreamConnect 0.1.0-beta.4

**Keine Freigabe für Phase 8.5.** RC.1 bleibt als abgeschlossenes historisches
Prüfobjekt erhalten. RC.2 ist der separate lokale Kandidat für die Gateway-
Änderungen aus Phase 8.4.5. [Historische RC.1-Abnahme](ACCEPTANCE-REPORT.md) · [Spätere Betreiberbefunde](OPERATOR-ACCEPTANCE-8.4.5.md)

## Integrierte Abnahme und Betrieb

| Prüfung | Status | Befund |
| --- | --- | --- |
| Identität und Inhalt der RC.1-Pakete | PASS | ZIP-Prüfsummen, Dateihashes, Manifeste und Komponentenbasis sind im historischen Abnahmebericht belegt. |
| Lokaler RC.1-Chatfluss mit zwei Konten | PASS | Synthetisches EventSub bis zum HUD-WebSocket samt SQLite- und ACK-Nachweis. Öffentliche und private Kanäle, Auswahl und Replay geprüft. |
| Gezielte Abnahme der gepackten RC.2-Dateien | PASS (lokal) | Opt-out, Replay-Schutz, Kanallöschung, bestätigter Widerruf im Twitch-Testsystem sowie Weiterbetrieb der zweiten Autorisierung. Bytegleiche Client-DLL authentifizierte sich gegen RC.2. [Paketprüfung](PRIVACY-RC2-VERIFICATION.md) |
| RC.1-Clientfilter, Registrierung und Beta.3-Update außerhalb des Spiels | PASS | Vorliegender lokaler Nachweis mit den paketierten DLLs. Registrierung aus leerem Profil, ursprüngliche Geräteidentität und vier Dateien beim Update belegt. |
| Manuelle Spielabnahme | PASS (Betreiber) | 22/22 für den historischen RC.1-Teststand. |
| Produktive Live-Twitch-Abnahme | PASS (Betreiber) | 11/11, 17 Token-Erneuerungen über drei Konten und 90 erfolgreiche Validierungen. |
| Manueller Neustart und EventSub | PASS (Betreiber) | 6/6 manuelle Neustartprüfung, 3/3 EventSub-Verbindungen, Monitoring wieder aktiviert. |
| Automatischer Chatnachweis zum Neustart | OPEN | Automatisch 0 empfangene Nachrichten und 0 Gateway-Bestätigungen entgegen manuellem PASS. Der Widerspruch bleibt offen. |
| Gezielter ACK-Lauf mit RC.1 | PASS | 2.000 von 2.000 persistiert, keine offenen Zustellungen oder Replay bestätigter Nachrichten. |
| Historischer intermittierender ACK-Timeout | ACCEPTED LIMITATION | Vom Betreiber als Beta-Einschränkung akzeptiert. Ursache bleibt offen. Weiter überwachen. |
| MSB3277-Referenzwarnungen | OPEN | Die drei Konflikte sind dokumentiert. Die gemeldete Spielabnahme war erfolgreich. Eine warnungsspezifische Laufzeitursache oder allgemeine Kompatibilität ist damit nicht belegt. |
| Bezugs- und Supportwege | PASS (Betreiberentscheidung) | Eigene Website, autorisierte Discord-Dateianhänge, Support-Pfade und Kontakte bestätigt. Die öffentliche Veröffentlichung ist eine separate Entscheidung. |
| RC.2-Gateway und Windows-Wartung, isolierter Entwicklungsstand | PASS | Lokale Tests für Gerätebereinigung, Datenschutzverwaltung und Windows-Wartung bestanden. Die Paketprüfung wird separat anhand der RC.2-Prüfsummen geführt. |
| Twitch-Vertragsanfrage | `AWAITING_TWITCH_RESPONSE` | Fall `10714963`, Developer Services Agreement Clarification – HKC StreamConnect. Automatische Eingangsbestätigung am 30.11.2026 um 06:05 Uhr MEZ empfangen. Inhaltliche Antwort, Genehmigung und rechtliche Freigabe stehen aus. Weiterleitung an Developer Relations oder Legal unbestätigt. [Anfrage und Umfang](LEGAL-RELEASE-GAPS.md#vertragsanfrage-bei-twitch-support) |
| Nutzungsbedingungen und Datenschutz | OPEN | Entwürfe aktualisiert. Impressum4u-Umfang, konkrete Rechtsgrundlagen, Empfängerrollen, Drittlandbedingungen, Aufsicht und rechtliche Freigabe ausstehend. |

[Spielabnahme](GAME-ACCEPTANCE.md) · [RC.1-Integration](LOCAL-INTEGRATION-ACCEPTANCE.md) · [ACK-Messwerte](ACK-LOAD-ACCEPTANCE.md) · [Referenzwarnungen](CLIENT-REFERENCE-WARNINGS.md) · [Rechtliche Freigabepunkte](LEGAL-RELEASE-GAPS.md)

## Aufbewahrungsregeln und Maßnahmen

| Regel | Stand | Nächster Nachweis |
| --- | --- | --- |
| Chat und Zustellungen, 24 Stunden | **Produktiv nachgewiesen** (Betreiber) | Rechtliche Einordnung von Cache, HUD-Weitergabe und physischen Bereinigungsgrenzen abschließen. |
| Deduplizierung, 7 Tage | **Produktiv nachgewiesen** (Betreiber) | Zweck und Twitch-Vertragsgrenzen für die gespeicherten Kennungen bestätigen. |
| Anwendungsbereinigung, 60 Minuten | **Produktiv nachgewiesen** (Betreiber) | 23 Durchläufe, 22 Intervalle und 60 Minuten im Mittel. |
| Gateway-/Bridge-Betriebslogs, 14 Tage | **Implementiert und lokal geprüft** | Wartung abgeschlossener Logs lokal geprüft. Betriebsfreigabe, Rotation und tägliche Aufgabe sind produktiv organisatorisch umzusetzen. |
| Caddy-Zugriffslogs, 7 Tage sofern aktiv | **Offen** | Nur StreamConnect-Logscope lesend verifizieren und wirksame site-spezifische Umsetzung belegen. |
| Betriebssicherungen, 14 Tage | **Implementiert und lokal geprüft** für freigegebene verwaltete Sicherungen | Produktives Gesamtinventar, Rotation, neuere verwendbare Sicherung und datenschutzgerechte Restore-Kontrolle sind organisatorisch umzusetzen. Die gemeldete 12-Dateien-Hashprüfung gilt für die betreffende Offline-Sicherung. |
| Geräte, 365 Tage tatsächliche Inaktivität | **Implementiert und lokal geprüft** | Gateway-Tests belegen Altersgrenze, aktive Geräte und konsistente Bereinigung abhängiger Zeilen. Produktive Einführung steht aus. |
| Kanalregistrierung, bis Löschung oder Zweckende | **Implementiert und lokal geprüft** | Gateway-Löschpfad, Schutz vor Wiederregistrierung und ausstehende Bridge-Bestätigung getestet. Altfälle und Zweckwegfall organisatorisch bearbeiten. |
| OAuth-Tokens, bis Autorisierungsende | **Implementiert und lokal geprüft** für den Widerrufspfad | Reguläre Rotation produktiv beobachtet. Die produktive Durchführung verifizierter Löschfälle und Klärung unbestätigter Remote-Widerrufe stehen aus. |
| Support, 90 Tage nach Fallabschluss | **Organisatorisch umzusetzen** | Umsetzung für IONOS, Discord, Fallkopien und begründete Einzelfallausnahmen nachweisen. |

[Löschkonzept und Restore](DELETION-AND-RESTORE.md) · [Windows-Wartung](RETENTION-OPERATIONS.md) · [Betroffenenanfragen und Support](DATA-SUBJECT-REQUESTS.md)

## Kandidaten und Versionen

| Komponente | Archivierter RC.1 | Separater RC.2 |
| --- | --- | --- |
| Zielrelease | 0.1.0-beta.4 | 0.1.0-beta.4 |
| Windows-Client | 0.1.0-beta.4 | 0.1.0-beta.4, identische DLL |
| Gateway | 0.1.0-beta.4 | 0.1.0-beta.4-rc.2 |
| Twitch Bridge | 0.1.0-beta.2.2 | 0.1.0-beta.2.2 |
| Shared Contracts | 0.1.0-beta.2 | 0.1.0-beta.2 |
| Protokoll | 1 | 1 |

Phase 8.4.5 begann auf dem sauberen Branch feature/community-edition am
Commit 503527bfc27a6667bfb65da0d4ffa948f548a1e5. Die fünf in der RC.1-
Prüfsummenliste erfassten Dateien wurden erneut erfolgreich geprüft.

Die Paketidentität wird über die getrennten SHA-256-Listen und Manifeste
der jeweiligen Kandidaten bestimmt. Der in
`.release/0.1.0-beta.4-rc.1` archivierte Stand enthält weiterhin die zur
damaligen Prüfung verwendeten Dokumente. Phase 8.4.5 aktualisiert die
Entwürfe und Betreiberunterlagen des Arbeitsstands für RC.2. Die
historische Spielabnahme bleibt Evidenz für die bytegleiche Client-DLL
und ihren damaligen Backend-Teststand.

Der Paketierer für diesen Stand wird im sauberen Worktree am
Paketquellcommit mit `python scripts/package-community-privacy-rc.py`
ausgeführt. Er prüft die vorhandenen RC.1-ZIPs und erwartet ein neues
RC.2-Ausgabeverzeichnis. Der historische RC.1-Paketquellstand bleibt
`5767406e756e095656e3b118a23dadbd39e7c627`.

## Voraussetzungen für Phase 8.5

- Den Widerspruch im automatischen und manuellen Chatnachweis nach
  Neustart anhand zeitlich zuordenbarer Evidenz klären. Die akzeptierte
  ACK-Einschränkung weiter überwachen.
- Die Löschabläufe im kontrollierten Wartungsfenster einführen und
  produktiv verifizieren. Dazu gehören Logrotation, Sicherungsablauf,
  Restore-Sperrliste und fallbezogene Support-Löschung. Zunächst
  den StreamConnect-Scope von Caddy und bisherige Sicherungen erfassen.
- Die inhaltliche Twitch-Antwort zu Fall `10714963` auswerten.
  Auflagen und gegebenenfalls zusätzliche Genehmigungen für HUD-Weitergabe,
  temporäre Speicherung, Replay, Deduplizierung und Betriebssicherungen
  klären.
- DSGVO-Prüfpositionen abschließen, Impressum4u-Umfang sowie verbleibende
  Betreiber- und Empfängerangaben bestätigen und die Rechtsdokumente
  freigeben.
- Die Entscheidung über produktive Einführung und öffentliche Freigabe
  ausdrücklich treffen.


## Technischer Entwicklungsstand vom 05.12.2026

Der integrierte autorisierungsgebundene Privacy Operator
wurde lokal technisch abgenommen.

| Prüfung | Ergebnis |
| --- | --- |
| Shared, Bridge und Gateway Build | PASS |
| Workspace Typecheck | PASS |
| Vollständige Gateway-/Bridge-Lifecycle-Abnahme | PASS |
| Dedicated Journal Security Regression | 11/11 PASS |
| Bestehende automatische Release-Testsuite | 73/73 PASS |
| Verifikation der akzeptierten Quelldateien | PASS |
| Produktive Einführung des neuen Backends | OPEN |
| Vollständige externe Twitch-Widerrufsverifikation | OPEN |
| Vertragliche und rechtliche Freigabe | OPEN |

RC.6 ist die vorgeschlagene nächste Kandidatenbezeichnung.
Eine neue Paketidentität muss separat erstellt und geprüft
werden. Historische RC-Pakete werden nicht überschrieben.

Die technische Abnahme hebt die bestehende Sperre für
Phase 8.5 und die öffentliche Veröffentlichung nicht auf.

[Integrierte Privacy-Abnahme](RC6-PRIVACY-OPERATOR-ACCEPTANCE.md)
