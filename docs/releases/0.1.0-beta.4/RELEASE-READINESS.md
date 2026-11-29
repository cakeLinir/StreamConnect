# Release-Übergabe für 0.1.0-beta.4-rc.1

Interne Betreiberunterlage für den lokalen Release Candidate. Zielrelease ist
`0.1.0-beta.4`. Website und Discord sind vorgeschlagene Bezugs- und Supportwege,
bis der Betreiber sie freigibt.

## Release-Entscheidung nach den lokalen Prüfungen

**Keine Freigabe für Phase 8.5.** RC.1 bleibt der unveränderte
Abnahmekandidat. Die lokale Integration ist belegt. Die Spielabnahme,
die produktive Langzeitabnahme und die rechtliche Freigabe stehen aus.
[Abnahmebericht](ACCEPTANCE-REPORT.md)

| Prüfung | Status | Nachweis oder offener Schritt |
| --- | --- | --- |
| Identität und Inhalt der RC.1-Pakete | PASS | Beide ZIP-Prüfsummen, alle Dateihashes, Manifeste und Komponentenbasis verifiziert. |
| Lokaler Chatfluss mit zwei Konten | PASS | Synthetisches EventSub bis zum HUD-WebSocket mit SQLite- und ACK-Nachweis. Öffentliche und private Kanäle, Auswahl und Replay geprüft. |
| Client-Filter der paketierten DLL | PASS | Bot-, Befehls- und Wortfilter mit Testnachrichten außerhalb des Spiels geprüft. |
| Registrierungs- und Updatepfad der paketierten DLLs außerhalb des Spiels | PASS | RC.1 registriert aus leerem Profil genau ein Gerät. Beim Wechsel von Beta.3 behält RC.1 die Identität und alle vier Dateien bytegleich und erhält ein Ticket ohne Neuregistrierung. |
| Neuinstallation und Wechsel Beta.3 → Beta.4 im gestarteten Spiel | OPEN | Reversibler Betreiberablauf vorbereitet. Mod-Laden, sichtbares HUD, Menü und tatsächlicher Vorher-Nachher-Vergleich im Spiel fehlen. |
| Live-Twitch bis zum RC.1-Spielclient | OPEN | Ausdrücklich autorisierte Testkonten und dokumentierter Empfang im gestarteten Spiel erforderlich. |
| Gezielter ACK-Lauf mit RC.1 | PASS | 2.000 von 2.000 persistiert, keine offenen Zustellungen oder Replay bestätigter Nachrichten. |
| Ursache des intermittierenden historischen ACK-Abbruchs | OPEN | In einem gezielten Lauf nicht reproduziert. Historische Fristüberschreitung belegt. Es liegt kein Nachweis eines historischen Nachrichtenverlusts vor. |
| Produktiver Beta.2.2-Langzeitbetrieb | OPEN | Bereinigte Langzeitevidenz und gegebenenfalls ein ausdrücklich freigegebener Neustart nach frischer Token-Rotation ausstehend. |
| Wirkung der drei MSB3277-Warnungen im Spiel | OPEN | Referenzkonflikte benannt. Laufzeitauflösung in RC.1 bei der Spielabnahme prüfen. |
| Betreiberangaben, wirksame Löschfristen und Rechtstexte | OPEN | Entwürfe und lesende Prüfschritte liegen vor. Bestätigung und ausdrückliche Freigabe ausstehend. |
| Bezugs- und Supportwege | OPEN | Website sowie konkreten Discord-Kanal durch den Betreiber freigeben. |

Für den Kandidaten ist kein **FAIL** nachgewiesen. Der Produkteigentümer hat
noch keine Einschränkung als **ACCEPTED LIMITATION** freigegeben.

## Versionen und Revisionsbasis

Phase 8.3 basiert auf `cf180bce2e0938a595962d3ca409e4820a86de4c`
auf `feature/community-edition`. Das Release-Manifest enthält die
Zielrevision des Kandidaten.

| Komponente | Version | Änderung gegenüber der ausgelieferten Basis |
| --- | --- | --- |
| Gesamtrelease | `0.1.0-beta.4` | Kandidat `0.1.0-beta.4-rc.1` |
| Client | `0.1.0-beta.4` | Gegenüber Beta.3 begrenzte Diagnosewarteschlange. Menü und Anmeldung melden Beta.4. Die Dateiversion und ModInfo stehen auf `0.1.0.4`, die Assembly-Identität auf `0.1.0.0`. |
| Gateway | `0.1.0-beta.4` | Gegenüber Beta.2 Änderungen an Gerätezugriff, Filtern, HUD-ACK und Betriebszählern, ergänzt um die Produktseite. |
| Bridge | `0.1.0-beta.2.2` | Unverändert seit der produktiven Bridge-Revision `b0ab72efe2198657c15da7997b492d3f49236da5`. |
| Shared Contracts | `0.1.0-beta.2` | Unverändert seit Beta.2. |
| Protokoll | `1` | Nachrichtenschema und Protokollkennung bleiben erhalten. |

## Pakete reproduzieren

In PowerShell ab 7.3 aus dem Community-Worktree arbeiten. Die Verzeichnisse unter
`.release` sind lokal. Für den Client sind .NET SDK und die Managed-Referenzen
von 7 Days to Die 3.4.0 (b10) erforderlich. Beide Builds eines Prüfpaares mit
demselben SDK, denselben Referenzen und demselben Git-Checkout ausführen.
Das Betreiberpaket verwendet Node 24, npm und die Abhängigkeiten aus dem
Lockfile. Zur geprüften Zielrevision wechseln und einen sauberen Worktree
verwenden.

```powershell
$managed = Read-Host 'Pfad zum 7DaysToDie_Data\Managed-Verzeichnis'
./scripts/package-community-client.ps1 -GameManagedDirectory $managed `
  -OutputDirectory .release/0.1.0-beta.4-rc.1/public
npm.cmd ci --ignore-scripts --no-audit --no-fund
./scripts/package-community-backend.ps1 `
  -OutputDirectory .release/0.1.0-beta.4-rc.1/operator
```

Das öffentliche Client-Verzeichnis enthält das ZIP und
`release-metadata.json`. Die Produktseite bindet beide über feste Routen unter
`/assets/releases/` ein. Für die lokale Vorschau
`GATEWAY_LOCAL_RELEASE_DIR` auf dieses Verzeichnis setzen und das Owner-Portal
mit HTTP-Loopback-Origin und Nicht-Produktionsmodus starten. Für den reinen
Downloadtest genügen synthetische OAuth-Konfigurationswerte und eine eigene
temporäre Gateway-Datenbank. Die Produktseite ist unter `/assets/product`
erreichbar, für Gäste auch unter `/`. Für ein angemeldetes Konto führt `/`
weiter zu `/dashboard`.

Die ZIP-Dateien und Manifestpfade stehen in `release-manifest.json`. Von der
Kandidatenwurzel aus stimmen die relativen Pfade in `SHA256SUMS.txt` mit
den beiden Paketverzeichnissen überein. Das betreiberinterne
[Deployment und Rollback](DEPLOYMENT-AND-ROLLBACK.md) beschreibt den
Gateway-Dateiaustausch und den Erhalt des aktuellen Twitch-Tokenbestands.

## Voraussetzungen für Phase 8.5

- Die [Spielabnahme](GAME-ACCEPTANCE.md) für Neuinstallation und Update mit
  den verifizierten Paketen protokollieren. Windows-Credentials und
  persönliche Einstellungen vergleichen. Den Live-Twitch- und HUD-Pfad
  mit ausdrücklich freigegebenen Testkonten belegen.
- [Produktive Langzeitdiagnose](PRODUCTION-DIAGNOSTICS.md) seit dem
  28.11.2026 durchführen. Den Nachweis für Chat und ACK je erwartetes Konto
  erbringen und den Neustart nach Token-Rotation gesondert im freigegebenen
  Wartungsfenster behandeln.
- Die [historischen ACK-Abbrüche](ACK-LOAD-ACCEPTANCE.md) und die
  [Warnungen](CLIENT-REFERENCE-WARNINGS.md) anhand der vorhandenen und
  ergänzten Evidenz bewerten. Bleibt ein Risiko offen, ist eine dokumentierte
  Entscheidung des Produkteigentümers erforderlich.
- [Fehlende Betreiberangaben](LEGAL-RELEASE-GAPS.md), Aufbewahrungspraxis,
  Weitergaberechte und Supportwege bestätigen. Die vollständigen Entwürfe
  zu [Nutzungsbedingungen](../../../EULA.md) und
  [Datenschutz](PRIVACY-DRAFT.md) ausdrücklich freigeben.
- Phase 8.5 ausdrücklich freigeben. Wenn Programmdateien korrigiert werden
  müssen, RC.2 getrennt paketieren und die betroffenen Funktionen anhand
  der neuen Prüfsummen erneut abnehmen.
