# HKC StreamConnect

Creator Self-Service Portal – Zielversion `v0.1.0-beta.2`.

## Creator-Portal

Öffne die öffentliche Startseite und melde dich mit Twitch an. Nach der
verifizierten Anmeldung wird dein Kanal automatisch registriert und bleibt
standardmäßig privat. Im Dashboard kannst du anschließend die Chat-Berechtigung
separat erteilen, den serverseitig bestätigten Autorisierungs- und
EventSub-Status prüfen, die öffentliche Freigabe verwalten und die
Chat-Autorisierung wieder trennen.

Die Oberfläche verwendet keine externen Frontend-Bibliotheken. Twitch-Tokens
und interne Verbindungsdaten werden ausschließlich serverseitig verarbeitet.
Portal-APIs antworten mit `Cache-Control: no-store`; zustandsverändernde
Requests benötigen eine gleich-originige Anfrage und den
`X-HKC-Owner-Action`-Header. Im HTTPS-Betrieb sind die Session-Cookies
`HttpOnly`, `SameSite=Lax` und `Secure`.

## Twitch-OAuth-Redirect-URIs

Trage die URIs exakt in der jeweiligen Twitch-Anwendung ein. Owner-Login und
Chat-Autorisierung sind zwei getrennte OAuth-Anwendungen und verwenden jeweils
deren eigene Client-ID und ihr eigenes Client-Secret:

| Anwendung | Lokal | Produktion |
| --- | --- | --- |
| Owner-Login | `http://localhost:3007/auth/twitch/callback` | `https://streamconnect.hundekuchenlive.de/auth/twitch/callback` |
| Bridge-Chat-OAuth | `http://localhost:3003/bridge/auth/twitch/callback` | `https://streamconnect.hundekuchenlive.de/bridge/auth/twitch/callback` |

Der produktive Bridge-Callback `/bridge/auth/twitch/callback` wird durch
[deploy/Caddyfile.streamconnect](./deploy/Caddyfile.streamconnect) zum nur lokal
gebundenen Bridge-OAuth-Listener auf Port `3003` weitergeleitet. Die Portal- und
Owner-API-Routen werden an Port `3007` geleitet. Der interne Gateway-Bridge-
WebSocket, die lokale Admin-API und der OAuth-Listener werden nicht als
öffentliche Admin-Endpunkte freigegeben.

Für den Chat muss die Bridge-Twitch-Anwendung die Berechtigung
`user:read:chat` anfordern. Nach erfolgreicher Chat-Autorisierung leitet die
Bridge den Browser zu `BRIDGE_OAUTH_SUCCESS_REDIRECT_URI` zurück.

## Lokale Live-Twitch-Abnahme

Die folgenden Schritte starten Gateway und Bridge lokal. Dabei werden eine
eigene SQLite-Datenbank sowie eine separate, lokal verschlüsselte Token-Datei
verwendet. Niemals produktive Datenbankpfade, Token-Dateien, Secrets oder
Twitch-Credentials für diese Abnahme einsetzen. Die Anwendung lädt keine
`.env`-Dateien automatisch; setze die Variablen in den jeweiligen PowerShell-
Terminals.

Voraussetzungen: Node.js `>=24 <25`, npm `>=11` und zwei Twitch-Anwendungen,
jeweils mit den lokalen Redirect-URIs aus der Tabelle oben. Notiere Owner- und
Bridge-Credentials getrennt. Erzeuge zwei zufällige Werte und bewahre sie für
spätere lokale Starts sicher auf:

```powershell
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

Verwende einen Wert als gemeinsamen `BRIDGE_GATEWAY_SECRET` für beide Prozesse
und einen anderen als `TWITCH_TOKEN_ENCRYPTION_KEY` (64 Hex-Zeichen). Erzeuge
den Token-Schlüssel einmalig und ändere ihn nicht, solange die dazugehörige
lokale Token-Datei weiterverwendet wird.

Im Repository-Verzeichnis:

```powershell
npm ci
npm run build
New-Item -ItemType Directory -Force data\creator-acceptance | Out-Null
```

**PowerShell-Terminal 1 – Gateway:**

```powershell
$env:NODE_ENV = 'development'
$env:BRIDGE_GATEWAY_SECRET = '<lokaler gemeinsamer Gateway-Bridge-Schlüssel>'
$env:GATEWAY_DATABASE_PATH = Join-Path $PWD 'data\creator-acceptance\gateway.sqlite'
$env:GATEWAY_OWNER_PORT = '3007'
$env:GATEWAY_OWNER_PUBLIC_ORIGIN = 'http://localhost:3007'
$env:GATEWAY_OWNER_REDIRECT_URI = 'http://localhost:3007/auth/twitch/callback'
$env:GATEWAY_OWNER_TWITCH_CLIENT_ID = '<Owner-Twitch-Client-ID>'
$env:GATEWAY_OWNER_TWITCH_CLIENT_SECRET = '<Owner-Twitch-Client-Secret>'
npm run start:gateway
```

**PowerShell-Terminal 2 – Bridge:** Verwende dieselbe lokale Datenbank nur für
Gateway-Tabellen, aber eine separate lokale verschlüsselte Token-Datei für die
Bridge.

```powershell
$env:NODE_ENV = 'development'
$env:BRIDGE_GATEWAY_SECRET = '<derselbe lokale Gateway-Bridge-Schlüssel>'
$env:BRIDGE_GATEWAY_URL = 'ws://127.0.0.1:3002'
$env:BRIDGE_OAUTH_ENABLED = 'true'
$env:BRIDGE_OAUTH_HOST = '127.0.0.1'
$env:BRIDGE_OAUTH_PORT = '3003'
$env:TWITCH_CLIENT_ID = '<Bridge-Twitch-Client-ID>'
$env:TWITCH_CLIENT_SECRET = '<Bridge-Twitch-Client-Secret>'
$env:TWITCH_OAUTH_REDIRECT_URI = 'http://localhost:3003/bridge/auth/twitch/callback'
$env:BRIDGE_OAUTH_SUCCESS_REDIRECT_URI = 'http://localhost:3007/dashboard'
$env:TWITCH_OAUTH_SCOPES = 'user:read:chat'
$env:TWITCH_TOKEN_ENCRYPTION_KEY = '<eigener-lokaler-64-stelliger-Hex-Schlüssel>'
$env:TWITCH_TOKEN_FILE = Join-Path $PWD 'data\creator-acceptance\twitch-tokens.enc'
npm run start:bridge
```

Öffne `http://localhost:3007`, melde dich mit dem Test-Creator an und führe im
Dashboard die Chat-Autorisierung aus. Prüfe, dass der Browser zum Bridge-
Callback und anschließend zurück zum Dashboard geleitet wird. Verifiziere die
registrierte Kanalidentität, den vom Gateway/Bridge gemeldeten
Autorisierungsstatus sowie den EventSub-Status. Teste danach die Freigabe und
das Trennen der Chat-Autorisierung; nach dem Trennen müssen Token und
Subscription serverseitig entfernt und eine öffentliche Freigabe deaktiviert
sein.

Eine echte Twitch-Autorisierung ist nur dann abgenommen, wenn diese Schritte mit
echten, lokalen Test-Credentials tatsächlich ausgeführt wurden. Build- und
Regressionstests allein stellen keine Live-Twitch-Abnahme dar.

## Backend-Schnittstellen

- `GET /auth/twitch/start` beginnt den gebundenen Owner-OAuth-Flow.
- `GET /api/owner/me` liefert Creator-, Registrierungs- und serverseitig
  bestätigte Chat-/EventSub-Statusdaten.
- `POST /api/owner/chat-authorization` startet die ID-gebundene Bridge-
  Autorisierung.
- `POST /api/owner/chat-authorization/disconnect` widerruft das Chat-Token,
  entfernt die Chat-Subscription und setzt eine öffentliche Freigabe zurück.
- `POST /api/owner/channel/publication` ändert die Sichtbarkeit. Eine
  Veröffentlichung wird ohne bestätigte gültige Chat-Autorisierung abgelehnt.
- `POST /api/owner/logout` beendet die Owner-Session.

Die Bridge-Status- und Disconnect-Anfragen laufen ausschließlich über die
authentifizierte interne WebSocket-Verbindung. Wenn die Bridge nicht erreichbar
ist, zeigt das Portal den Status als nicht verfügbar und behauptet keine
erfolgreiche Verbindung.
