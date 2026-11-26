# HKC StreamConnect - Backend-Deployment

Release: 0.1.0-beta.2

Status: Deployment-Vorbereitung. Kein produktives Deployment und keine VPS-Änderung wurden durchgeführt.

## Voraussetzungen

- Windows-Server mit Node.js `>=24 <25` und npm `>=11`.
- PM2.
- Caddy mit gültigem HTTPS-Zertifikat.
- Bestehende oder neu freigegebene, aber unveränderte produktive Twitch-Anwendungen.
- Persistenter Datenbankpfad.
- Persistente verschlüsselte Token-Datei.
- Separater Persistenzbereich für Konfiguration und Backups.

## Release-Pakete und Konfiguration

Lege für beide Services separate Environment-Dateien außerhalb des
Anwendungsverzeichnisses an:

- `C:\HKC\StreamConnect\config\gateway.env`
- `C:\HKC\StreamConnect\config\bridge.env`

Die Vorlagen sind [gateway.env.example](../../../deploy/gateway.env.example)
und [bridge.env.example](../../../deploy/bridge.env.example).

Die PM2-Konfiguration in
[ecosystem.config.cjs](../../../deploy/ecosystem.config.cjs) startet Gateway
vor Bridge, verwendet jedoch keine automatische Datenbank- oder Secret-Migration.

## Erforderliche Gateway-Umgebungsvariablen

- `NODE_ENV=production`
- `BRIDGE_GATEWAY_SECRET`
- `GATEWAY_BRIDGE_PORT=3002`
- `GATEWAY_HUD_PORT=3004`
- `GATEWAY_DEVICE_AUTH_PORT=3006`
- `GATEWAY_OWNER_PORT=3007`
- `GATEWAY_DATABASE_PATH`
- `GATEWAY_OWNER_PUBLIC_ORIGIN`
- `GATEWAY_OWNER_REDIRECT_URI`
- `GATEWAY_OWNER_TWITCH_CLIENT_ID`
- `GATEWAY_OWNER_TWITCH_CLIENT_SECRET`
- Optional: `GATEWAY_CHAT_RETENTION_HOURS`
- Optional: `GATEWAY_DEDUP_RETENTION_DAYS`
- Optional: `GATEWAY_RETENTION_INTERVAL_MINUTES`
- Optional: HUD-Grenzwerte aus der Vorlagendatei.

## Erforderliche Bridge-Umgebungsvariablen

- `NODE_ENV=production`
- `BRIDGE_GATEWAY_SECRET`
- `BRIDGE_GATEWAY_URL`
- `BRIDGE_OAUTH_ENABLED=true`
- `BRIDGE_OAUTH_HOST=127.0.0.1`
- `BRIDGE_OAUTH_PORT=3003`
- `TWITCH_CLIENT_ID`
- `TWITCH_CLIENT_SECRET`
- `TWITCH_OAUTH_REDIRECT_URI`
- `BRIDGE_OAUTH_SUCCESS_REDIRECT_URI`
- `TWITCH_OAUTH_SCOPES=user:read:chat`
- `TWITCH_TOKEN_ENCRYPTION_KEY`
- `TWITCH_TOKEN_FILE`

Werte der gemeinsamen Gateway-Bridge-Secrets müssen in beiden Dateien identisch sein.

## Twitch-Redirect-URIs

In der bestehenden Twitch-Anwendung müssen exakt folgende produktive URIs
registriert sein:

| Anwendung | Produktive Redirect-URI |
| --- | --- |
| Owner-Login | `https://streamconnect.hundekuchenlive.de/auth/twitch/callback` |
| Bridge-Chat-OAuth | `https://streamconnect.hundekuchenlive.de/bridge/auth/twitch/callback` |

Kein bestehendes Twitch-Konto oder bestehende Twitch-Anwendung wird durch dieses
Release verändert.

## Caddy-Konfiguration

Übernehme nur die relevanten Route-Handler aus
[Caddyfile.streamconnect](../../../deploy/Caddyfile.streamconnect):

- `/bridge/auth/*` an `127.0.0.1:3003`.
- `/auth/*` und `/api/owner/*` an `127.0.0.1:3007`.
- `/api/v1/devices/register` und `/api/v1/hud/ticket` an `127.0.0.1:3006`.
- `/hud` an `127.0.0.1:3004`.
- `/`, `/dashboard` und `/assets/*` an `127.0.0.1:3007`.

Prüfe die bestehende Caddy-Konfiguration auf Konflikte mit anderen Hostnamen
oder Routen. Überschreibe keine fremden Caddy-Abschnitte.

## Datenbankkompatibilität

Die Gateway-Startlogik erzeugt fehlende Tabellen bei Bedarf und ergänzt bekannte
Spalten additive:

- `twitch_channel_registry.publication_generation`
- `incoming_chat_messages.channel_id`
- `incoming_chat_messages.publication_generation`

Eine bestehende productive SQLite-Datenbank muss vor dem ersten Beta.2-Start
gesichert werden. Die Beta.2-Migrationen sind nicht als Ersatz für ein Backup
oder eine Datenbankkopie anzusehen.

## Token-Dateikompatibilität

Das verschlüsselte Token-Dateiformat verwendet Formatversion 1. Behalte bei einem
Upgrade dieselbe `TWITCH_TOKEN_FILE` und denselben
`TWITCH_TOKEN_ENCRYPTION_KEY` bei.

Eine Änderung des Schlüssels macht bestehende verschlüsselte Einträge nicht
mehr lesbar. Lokale Daten, Testdatenbanken und Testtoken-Dateien dürfen nicht
als produktive Tokenbestände verwendet werden.

## Backup

Vor dem Deployment offline oder über eine konsistente SQLite-Backupmethode
sichern:

1. Gateway-Produktionsdatenbank samt zuständiger WAL-/SHM-Dateien.
2. Verschlüsselte Twitch-Token-Datei.
3. Gateway- und Bridge-Environment-Dateien.
4. Aktive Caddy-Konfiguration.
5. Aktuelle PM2-Konfiguration.

Nicht als alleinige Kopie ausreichend: eine live kopierte SQLite-Hauptdatei;
dabei können WAL-Inhalte fehlen. Kopiere im Offline-Zustand oder nutze die
SQLite-Backupfunktion.

## Deploy-Reihenfolge

1. Services stoppen und Backups verifizieren.
2. Anwendungscode extrahieren.
3. Dependencies mit `npm.cmd ci --omit=dev --ignore-scripts --no-audit --no-fund` installieren.
4. Production-Environment-Dateien prüfen, keine lokalen Werte übernehmen.
5. Caddy-Route-Abschnitte prüfen und neu laden.
6. Gateway starten.
7. Bridge starten.
8. HTTPS, Owner-Login, Bridge-OAuth, Geräteauthentifizierung und einen konkreten
   Twitch-Nachrichtenempfang prüfen.

## Rollback

1. Gateway und Bridge stoppen.
2. Beta.2-Prozess- und Caddy-Konfiguration deaktivieren bzw. vorherige Caddy-Datei
   wiederherstellen.
3. Vorherige Anwendungsversion einsetzen.
4. Gesicherte Produktivdatenbank offline zurückspielen.
5. Gesicherte verschlüsselte Token-Datei und den dazugehörigen ursprünglichen
   Verschlüsselungsschlüssel wiederherstellen.
6. Vorherige Environment-Dateien und PM2-Konfiguration wiederherstellen.
7. Gateway vor Bridge starten.
8. Datenbankintegrität, Token-Lesbarkeit und öffentliche Erreichbarkeit prüfen.

Keine gemischten Datenstände aus Beta.2-Datenbank, alten Tokens und einer
neuen Encryption-Key-Konfiguration verwenden.
