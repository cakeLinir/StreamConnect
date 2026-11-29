# Backend-Deployment und Rollback für den Beta.4-Release-Candidate

Das Paket `HKC-StreamConnect-Backend-0.1.0-beta.4-rc.1.zip` ist für den
Betreiber bestimmt. Der Einsatz auf dem VPS ist ein eigener, freizugebender
Schritt. Phase 8.3 baut und prüft das Paket lokal.

## Basis und Paketumfang

| Komponente | Dokumentierte Ausgangsbasis | Ziel |
| --- | --- | --- |
| Gateway | Beta.2, Commit `a317bef403cb8d800a3743917190c09a98de9484` | Beta.4 |
| Bridge | Beta.2.2, Commit `b0ab72efe2198657c15da7997b492d3f49236da5` | Beta.2.2 |
| Shared Contracts | Beta.2 | Beta.2 |
| Protokoll | 1 | 1 |

Die Beta.2.2-Revision ist die dokumentierte kombinierte Anwendungsbasis
nach dem [Bridge-Hotfix](../0.1.0-beta.2.2/DEPLOYMENT-AND-ROLLBACK.md).
Ihr Gateway und ihre Shared Contracts entsprechen Beta.2. Das Delta
enthält die geänderten und neuen kompilierten Gateway-Laufzeitmodule sowie
die drei Paketmetadatendateien `package.json`, `package-lock.json` und
`apps/gateway/package.json`.

Die Laufzeitabhängigkeiten, Workspace-Pfade und Startkommandos entsprechen
der Ausgangsbasis. Bei bestätigter Basis genügt ein Overlay der in
`deployment-manifest.json` aufgeführten Pfade. Es gibt für dieses Delta
keine neue SQLite-Schemamigration. Bridge, Datenbank, verschlüsselter
Tokenbestand, Schlüssel und Konfiguration verbleiben am bisherigen
Speicherort. Die ZIP enthält nur die manifestierten Dateien und das
Manifest. Die kompilierten Gateway-Module werden als JavaScript ausgeliefert.

Geräteregistrierung und Ticketvergabe erwarten im Produktionsbetrieb den
vom lokalen Reverse Proxy gesetzten Header `X-HKC-Client-IP`. Die
versionierte [Caddy-Konfiguration](../../../deploy/Caddyfile.streamconnect)
enthält die passende Weitergabe sowie das Portal-Routing für `/`,
`/dashboard` und `/assets/*`. Der Betreiber muss die Übereinstimmung des
tatsächlich aktiven Routings vor einem späteren Deployment bestätigen.
Die Produktseite verwendet diese Routen. `GATEWAY_LOCAL_RELEASE_DIR` ist
eine lokale Vorschauoption und bleibt in der Produktionsumgebung
ungesetzt. Der öffentliche Download erfordert eine eigene Freigabe.

## Betreiberpaket erstellen und prüfen

Für den folgenden Aufruf einen sauberen, eingecheckten Release-Worktree,
PowerShell ab 7.3, Node.js 24 und npm ab 11 verwenden.

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
.\scripts\package-community-backend.ps1 -OutputDirectory '.release/0.1.0-beta.4-rc.1/operator'
```

Der Paketierer prüft die Basis, die unveränderten Abhängigkeiten und den
zulässigen Umfang. Er baut Gateway und die zum Build benötigten Shared
Contracts, schreibt das Manifest und liest jede ZIP-Datei zur
Hash-Prüfung zurück. Eine Wiederholung mit demselben Commit, derselben
Toolchain und einem frischen Zielverzeichnis ermöglicht den bytegenauen
Vergleich von ZIP und Manifest.

1. ZIP und SHA-256-Referenz aus der freigegebenen Betreiberablage beziehen.
   Die ZIP-Prüfsumme gegen den entsprechenden Eintrag in
   `SHA256SUMS.txt` prüfen, bevor die ZIP in ein neues Staging-Verzeichnis
   extrahiert wird.
2. `baseCommit` und `sourceCommit` im extrahierten
   `deployment-manifest.json` mit Deployment-Protokoll und Freigabe
   vergleichen. Bei einer abweichenden Basis zuerst die installierten
   Gateway-, Bridge- und Shared-Artefakte und die Abhängigkeitsauflösung
   abgleichen.
3. Überprüfen, dass jede Datei im Staging manifestiert ist und jede Größe
   und SHA-256-Prüfsumme stimmt. Dazu dürfen außer dem Manifest nur die
   aufgeführten Paketmetadaten und kompilierten Gateway-Module vorliegen.
4. Das Overlay auf einer separaten Installation mit dieser Basis
   erproben. Die Testinstallation benötigt eigene Workspace-Links und
   separate Laufzeitverzeichnisse. Für die lokale Release-Prüfung
   ausschließlich synthetische Konfiguration, Testdaten und lokale
   Endpunkte verwenden.

## Wechsel im freigegebenen Wartungsfenster

1. Die Windows-Aufgabe `HKC-StreamConnect` gemäß bestehendem
   Supervisor-Verfahren stoppen. Bestätigen, dass Gateway und Bridge
   beendet sind und während des Austauschs kein automatischer Neustart
   erfolgt.
2. Alle zu ersetzenden Anwendungsdateien sichern und je neuem Pfad
   dokumentieren, dass er auf der Basis fehlt. Getrennt eine konsistente,
   zugriffsgeschützte Sicherung der SQLite-Datenbank mit relevantem
   WAL-/SHM-Zustand, des verschlüsselten Tokenbestands, des zugehörigen
   Schlüssels, der Umgebung und der tatsächlich verwendeten
   Supervisor-Konfiguration bereithalten.
3. Die verifizierten Dateien aus `files` im Manifest an ihren relativen
   Pfaden in das bestehende Anwendungsverzeichnis kopieren. Dateigrößen
   und Prüfsummen am Ziel kontrollieren. Der Supervisor verwendet
   weiterhin seine vorhandenen Startpfade.
4. Die Aufgabe starten und prüfen, dass der Supervisor das Gateway vor
   der Bridge startet und genau eine Bridge auf den aktiven Tokenbestand
   zugreift. Im Startlog Gateway Beta.4 und Bridge Beta.2.2 bestätigen.
   Produktseite, Dashboard, Gerätezugang, HUD und den Chatfluss für bereits
   autorisierte Konten im Rahmen der freigegebenen Abnahme prüfen. Die
   bestehenden Monitoring-Aufgaben und die internen
   [Betriebshinweise](../../community/OPERATIONS.md) verwenden.

## Rollback

1. Zeitpunkt, Grund und relevante Diagnosen sichern. Die Windows-Aufgabe
   wieder nach Betriebsverfahren stoppen und das Prozessende bestätigen.
2. Die zuvor gesicherten Anwendungsdateien an ihren ursprünglichen
   manifestierten Pfaden wiederherstellen. Nur die beim Wechsel
   dokumentierten neuen Pfade entfernen. Die SQLite-Datenbank, den
   **aktuellen** verschlüsselten Twitch-Tokenbestand und seinen Schlüssel
   am bestehenden Speicherort belassen. Die Bridge behält ihr Format und
   kann inzwischen einen erneuerten Refresh-Token dauerhaft gespeichert
   haben.
3. Den Supervisor starten. Gateway Beta.2 und Bridge Beta.2.2 anhand der
   Startmeldungen prüfen, anschließend Gateway-Verbindung, Dashboard,
   Gerätezugang und Chatfluss für die autorisierten Testkonten
   kontrollieren.

Eine Datenwiederherstellung ist ein eigener Vorfall. Vor ihr den aktuellen
Zustand sichern und das Risiko von Datenverlust und OAuth-Token-Rotation
bewerten.
