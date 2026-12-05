# HKC StreamConnect 0.1.0-beta.4-rc.2

**Lokaler Release Candidate für 0.1.0-beta.4. Die öffentliche Freigabe steht aus.**

HKC StreamConnect zeigt Twitch-Chat in einem einstellbaren HUD in 7 Days to Die. Unterstützt wird **7 Days to Die 3.4.0 (b10)** unter Windows mit deaktiviertem Easy Anti-Cheat.

## Änderungen seit Beta.3

- Die dauerhaft kostenlose Community Edition verwendet die Geräteanmeldung für den Zugriff auf öffentlich freigegebene Twitch-Kanäle. Der Rechteinhaber gibt die Bezugsquellen für die proprietäre Software frei.
- Das Gateway begrenzt den Zustell- und Filterzustand und zeichnet zusätzliche interne Betriebskennzahlen auf. Der Client begrenzt seine Diagnosewarteschlange bei hoher Last.
- Eine lokal vorbereitete Produktseite bündelt Installation, Changelog, Einschränkungen und den Zugang zum Creator-Dashboard. In der lokalen Downloadprüfung zeigt die Seite Größe und SHA-256-Prüfsumme des Client-ZIPs.
- Einstellungen für HUD und Filter aus Beta.3 können beim Wechsel übernommen werden. Das bestehende Protokoll bleibt bei Version 1.

## Änderungen in RC.2

- Der Gateway-Kandidat ergänzt die Bereinigung inaktiver Geräte und betreiberseitige Verarbeitung verifizierter Lösch-, Opt-out- und Kanalanträge.
- Die Client-DLL ist mit RC.1 bytegleich. Die Nutzungs- und Datenschutzhinweise liegen aktualisiert als Entwurf vor.

## Versionen

| Komponente | Version |
| --- | --- |
| Gesamtrelease | 0.1.0-beta.4 |
| Release Candidate | 0.1.0-beta.4-rc.2 |
| Windows-Client | 0.1.0-beta.4 |
| Gateway | 0.1.0-beta.4-rc.2 |
| Twitch Bridge | 0.1.0-beta.2.2 |
| Shared Contracts | 0.1.0-beta.2 |
| Protokoll | 1 |

[Installation](CLIENT-INSTALLATION.md) · [Update von Beta.3](CLIENT-UPDATE.md) · [Bekannte Einschränkungen](KNOWN-LIMITATIONS.md) · [Datenschutzentwurf](PRIVACY-DRAFT.md)


## Nachfolgender Entwicklungsstand

Die integrierte Remote-Operator-Erweiterung vom 05.12.2026
ist separat dokumentiert:

[RC6 Privacy Operator Acceptance](RC6-PRIVACY-OPERATOR-ACCEPTANCE.md).

Dieser Entwicklungsstand ist kein nachträglicher Austausch
der historischen RC.2-Pakete und keine öffentliche Freigabe.
