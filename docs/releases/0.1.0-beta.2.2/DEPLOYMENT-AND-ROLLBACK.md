# Bridge-Hotfix 0.1.0-beta.2.2

Der Hotfix baut auf dem für Beta.2.1 dokumentierten produktiven Anwendungscommit
`701f064f28206bd085e9e084514992632479f80f` auf. Der Beta.3-Tag enthält dieselbe
Bridge-, Gateway- und Shared-Implementierung und dieselben Backend-Abhängigkeiten.
Ein vorhandener Beta.3-Client kann daher über das bestehende Gateway-Protokoll
weiterverwendet werden.

Die Windows-Aufgabe `HKC-StreamConnect` startet den Supervisor, der Gateway und
Bridge verwaltet. Die separaten Aufgaben `HKC-StreamConnect-HealthMonitor` und
`HKC-StreamConnect-DatabaseHealth` überwachen den Betrieb. Caddy bleibt der
Reverse Proxy. Details zum dokumentierten Stand stehen in den
[Beta.2.1-Deploy-Aufzeichnungen im Beta.3-Tag](https://github.com/cakeLinir/StreamConnect/blob/v0.1.0-beta.3/docs/releases/0.1.0-beta.2.1/DEPLOYMENT-AND-ROLLBACK.md).

## Paket vorbereiten

Das Delta ist für eine bestehende Beta.2.1-Installation mit dem dokumentierten
Anwendungscommit bestimmt. Die ZIP enthält die betroffenen kompilierten
Bridge-Module und ihre Source Maps, Versionsmetadaten und eine Dateiliste
mit SHA-256-Werten.
Bestehende Abhängigkeiten und das Laufzeit-Layout werden weiterverwendet.

Im sauberen Hotfix-Worktree nach den lokalen Abnahmetests mit Node.js 24 und
npm ab Version 11 ausführen:

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
.\scripts\package-bridge-hotfix.ps1
```

Der Paketpfad unter `.release` enthält den abgekürzten Hotfix-Commit. Bewahre
die ZIP und die benachbarte `SHA256SUMS.txt` gemeinsam auf.

## Vor dem Wartungsfenster

1. Tatsächlich installierte Anwendung und Bridge-Version anhand des
   Deployment-Protokolls und der installierten Paketmetadaten prüfen.
   Falls die Basis abweicht, den Overlay-Abgleich vor dem Austausch durchführen.
2. Auf dem VPS die ZIP gegen `SHA256SUMS.txt` prüfen und in ein separates
   Staging-Verzeichnis extrahieren. `sourceCommit` und `baseCommit` in
   `hotfix-manifest.json` mit Freigabe und installierter Basis abgleichen.
   Jede aufgeführte Datei anhand von Größe und SHA-256 prüfen.
3. Das Delta auf einer separaten Beta.2.1-Testinstallation prüfen. Deren
   Node-Abhängigkeiten im Staging installieren, damit unter Windows die
   Workspace-Links in `node_modules` auf die Testinstallation zeigen.
   Die bestehenden Gateway- und Bridge-Startpfade müssen mit einer
   isolierten Testkonfiguration auflösbar sein.

Beispiel für die Integritätsprüfung in PowerShell im Paketverzeichnis:

```powershell
$zip = 'HKC-StreamConnect-Bridge-Hotfix-0.1.0-beta.2.2.zip'
$hashRecord = (Get-Content -LiteralPath 'SHA256SUMS.txt' -Raw).Trim()
if ($hashRecord -notmatch '^([A-Fa-f0-9]{64})  HKC-StreamConnect-Bridge-Hotfix-0\.1\.0-beta\.2\.2\.zip$' -or
    (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $Matches[1]) {
    throw 'ZIP-Pruefsumme stimmt nicht.'
}
$staged = Join-Path (Get-Location).Path 'beta2.2-payload'
if (Test-Path -LiteralPath $staged) { throw 'Staging-Verzeichnis existiert bereits.' }
Expand-Archive -LiteralPath $zip -DestinationPath $staged
$manifest = Get-Content -LiteralPath (Join-Path $staged 'hotfix-manifest.json') -Raw | ConvertFrom-Json
foreach ($record in $manifest.files) {
    if ($record.path -cnotmatch '^(package(-lock)?\.json|apps/bridge/package\.json|apps/bridge/dist/([A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+\.js(\.map)?)$') {
        throw 'Unerwarteter Dateipfad.'
    }
    $file = Get-Item -LiteralPath (Join-Path $staged $record.path) -ErrorAction Stop
    if ($file.Length -ne $record.size -or
        (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash -ne $record.sha256) {
        throw "Dateipruefung fehlgeschlagen ($($record.path))."
    }
}
```

## Versionswechsel

1. Im freigegebenen Wartungsfenster die dokumentierte Supervisor-Prozedur für
   `HKC-StreamConnect` verwenden. Vor dem Kopieren oder Umschalten prüfen,
   dass Gateway und Bridge beendet sind und der Supervisor sie während des
   Wechsels nicht neu startet.
2. Die vorherigen Dateien an allen Payload-Pfaden sichern und festhalten,
   welche Pfade neu hinzukommen. Ein konsistentes,
   zugriffsgeschütztes Backup von Datenbank, verschlüsseltem Tokenbestand,
   zugehörigem Schlüssel, Umgebung und Supervisor-Konfiguration bereitstellen.
   Bei SQLite auch den erforderlichen WAL/SHM-Zustand berücksichtigen und
   die Integrität der Sicherung prüfen.
3. Nur die im Payload-Manifest aufgeführten und geprüften Dateien an ihren
   relativen Pfaden im bestehenden Anwendungsverzeichnis einsetzen.
   Die bestehende produktive Datenbank, den
   Tokenbestand und seinen Schlüssel, die Twitch-OAuth-Konfiguration und
   die Supervisor-Startpfade beibehalten.
4. `HKC-StreamConnect` starten und kontrollieren, dass der Supervisor das
   Gateway vor der Bridge startet und genau eine Bridge-Instanz auf den
   produktiven Tokenbestand zugreift. Im Bridge-Startlog muss
   `v0.1.0-beta.2.2` erscheinen. Im Creator-Dashboard und mit einem
   vorhandenen Beta.3-Client den Chatempfang für zwei unabhängig autorisierte
   Testkonten prüfen. Dabei auch den gewollten Veröffentlichungsstatus der
   Kanäle prüfen. Wenn ein Kanal während des alten Fehlers privat wurde,
   kann der Owner ihn bei Bedarf im Dashboard erneut veröffentlichen.
   Die beiden Monitoring-Aufgaben wie gewohnt ausführen.

## Produktive Langzeitabnahme

1. Den unten verlinkten lesenden Diagnoseblock mit den aktuellen Bridge-Logs
   und den Twitch-IDs der zwei Testkonten ausführen. Ausgaben innerhalb des
   Betriebsteams halten. Bereits vor dem Versionswechsel können die
   verfügbaren alten Fehlerindikatoren erfasst werden.
2. Chat-Nachrichten beider Kanäle vor und nach regulären, tatsächlich von
   Twitch bestimmten Ablaufzeitpunkten im Beta.3-Client vergleichen. Für jedes
   Konto mindestens zwei unterschiedliche erfolgreiche Refresh-Zeitpunkte,
   die neuen Ablaufzeitpunkte und weiter empfangene Nachrichten beobachten.
   Bei wenig Chatverkehr aktiv Testnachrichten senden.
3. Nach einer aufgezeichneten Erneuerung einen kontrollierten Bridge-Neustart
   über den Supervisor einplanen. Beide Konten sollen mit dem gespeicherten
   Tokenbestand validiert und verbunden werden. Mit erneutem Chatempfang
   bestätigen, dass keine neue Twitch-Freigabe erforderlich war.
4. Bei einem erneuten Ausfall die Uhrzeit in UTC und das betroffene Konto
   erfassen. Validierung, Refresh, EventSub-Status, zuletzt beobachtete
   Nachricht und tatsächliche Zustellung im Client zeitlich vergleichen.
   Dabei zwischen einem einzelnen Konto, mehreren Konten und einem Client
   unterscheiden. Eine ruhige Unterhaltung oder fehlende alte Logdaten sind
   allein kein Befund über den Ausfall.

Die Bridge validiert beim Start, im gesunden Betrieb spätestens nach 55
Minuten plus Abfrageintervall und zusätzlich beim bekannten
Access-Token-Ablauf. Eine temporäre Twitch-Störung kann die Validierung
verschieben. Erfolgreich persistierte Refresh-Token-Rotationen überstehen
einen Neustart. Wenn Twitch einen Refresh-Token bereits rotiert hat und
die Antwort durch Netzwerk- oder Prozessausfall verloren geht oder der
Prozess vor der dauerhaften Speicherung endet, kann nur noch der vorherige
Refresh-Token auf der Festplatte liegen. Eine neue Twitch-Freigabe ist nötig,
falls Twitch die Wiederherstellung mit diesem Token ablehnt.

Eine Log-basierte EventSub-Anwendungsgesundheitsprüfung steht separat für
explizit erwartete Twitch-Konten bereit. Sie kann aufgerufen werden, sobald
die Logpfade des Windows-Supervisors bekannt sind. Das Verhalten des bestehenden
HealthMonitor-Tasks bleibt bis zu einer separaten Integration unverändert.
Die Lesekriterien und der Aufruf stehen in
[DIAGNOSIS.md](DIAGNOSIS.md).

## Rollback

Bei einem fehlgeschlagenen Start, ausbleibendem Chatempfang für gültig
autorisierte Testkonten oder ausbleibender Erholung nach dem Versionswechsel
den Zeitpunkt und die im Diagnoseblock aufgeführten Logindikatoren sichern.

1. Die Windows-Aufgabe/Supervisor gemäß Betriebsverfahren stoppen und prüfen,
   dass Gateway und Bridge beendet sind.
2. Die gesicherten Beta.2.1-Dateien an ihren ursprünglichen Pfaden
   zurückspielen. Nur die beim Wechsel neu hinzugekommenen Dateien
   anhand der vorher erfassten Pfade aus dem Produktionsverzeichnis
   entfernen. Datenbank und aktueller verschlüsselter Tokenbestand
   bleiben am bestehenden Speicherort. Das
   verschlüsselte Format ist kompatibel, und Twitch kann einen Refresh-Token
   beim Erneuern rotiert haben. Ein älterer Tokenbestand könnte dann
   produktiv nicht mehr erneuerbar sein.
3. Per Supervisor starten und Beta.2.1-Startmeldung, Gateway-Verbindung,
   Kontostatus und Chat im vorhandenen Client prüfen. Die ausgetauschte
   Anwendung, Logs und Sicherungen für die Ursachenanalyse aufbewahren.

Eine Datenwiederherstellung erfordert einen eigenen Befund zum Datenbestand.
Vor einer solchen Maßnahme den aktuellen Zustand sichern und Datenverlust
bzw. bereits erfolgte Refresh-Token-Rotation bewerten.
