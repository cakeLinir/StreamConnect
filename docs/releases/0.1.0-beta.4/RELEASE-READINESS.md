# Release-Übergabe für 0.1.0-beta.4-rc.1

Interne Betreiberunterlage für den lokalen Release Candidate. Zielrelease ist
`0.1.0-beta.4`. Website und Discord sind vorgeschlagene Bezugs- und Supportwege,
bis der Betreiber sie freigibt.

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

## Voraussetzungen für Phase 8.4 und offene Freigaben

- Den Prüflauf ausdrücklich beauftragen und die im Release-Manifest
  festgehaltenen Pakete und Prüfsummen als Testbasis verwenden. Eine isolierte
  Spiel- und Gateway-Umgebung mit relevanten Beta.3-Einstellungen und
  Test-Credentials vorbereiten.
- Neuinstallation und Update im Spiel prüfen. Geräteidentität, HUD- und
  Filterwerte vor und nach dem Austausch vergleichen. Öffentliche
  Kanalauswahl, Zustellung, ACK, Wiederverbindung und Creator-Funktionen
  durchgängig prüfen.
- Den ACK-Lastfall mit unveränderten Fristen in der Testumgebung wiederholen
  und zeitlichen Verlauf, Wiederholungen, persistierte ACKs und Replay
  dokumentieren. Die [sporadischen Fristüberschreitungen](../../community/GATEWAY-ACK.md)
  und die Bridge-Langzeitabnahme sind offene Abnahmepunkte.
- Betreiberbasis und Rückrollverfahren in einer isolierten Umgebung prüfen.
  Für integrierte Twitch-Prüfungen getrennte Zugangsdaten und ausdrücklich
  freigegebene Testkonten bereitstellen. Die geprüfte Rollback-Prozedur muss
  den jeweils aktuellen Tokenbestand erhalten.
- Vor öffentlicher Veröffentlichung Betreiberangaben und verbindliche
  Aufbewahrungspraxis ergänzen. Nutzungsbedingungen und Datenschutzhinweise
  freigeben, Weitergaberechte prüfen und Website sowie den konkreten
  Discord-Link als Bezugs- bzw. Supportwege bestätigen.
