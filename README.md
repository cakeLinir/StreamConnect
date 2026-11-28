# HKC StreamConnect Community Edition

HKC StreamConnect bringt Twitch-Chat als konfigurierbares HUD in 7 Days to Die.
Die Community Edition wird dauerhaft kostenlos angeboten. Nutzung und
Softwareupdates sind kostenlos und erfordern weder Kauf, Abonnement noch
befristete Testphase. Auch für einen Gerätewechsel fällt keine Gebühr an.

Der Quellcode ist proprietär und liegt in einem privaten GitHub-Repository.
Rechteinhaber ist Justin Barth. Client-Pakete werden über autorisierte Quellen
verteilt. Das Spiel-HUD benötigt eine authentifizierte Geräteverbindung zum
StreamConnect-Dienst. Creator melden sich im Portal über Twitch an und erteilen
die Chat-Berechtigung separat.

Der [Nutzungsentwurf](./EULA.md) und die
[Produkt- und Distributionsvorgaben](./docs/licensing/PRODUCT-LICENSING.md)
beschreiben das Modell der Community Edition. Die Freigabe der Nutzungsbedingungen
durch den Produkteigentümer steht aus.

Das nächste Gesamtrelease ist `0.1.0-beta.4`. Die geplanten
Komponentenversionen, der Abnahmestand und die weiteren Entwicklungsschritte
stehen in der [Community-Roadmap](./docs/ROADMAP.md).
Die [Zugriffs- und Kapazitätsdokumentation](./docs/community/ACCESS-AND-LIMITS.md)
beschreibt Geräte-Credentials, Kanalrechte und Betriebsgrenzen. Die
[Betriebsdiagnose](./docs/community/OPERATIONS.md) erläutert die Auswertung von
Gateway- und Bridge-Messwerten.

## Installation und Update des Clients

Die Community Edition verwendet den Client `0.1.0-beta.3`. Die dokumentierte
Spielversion ist 7 Days to Die 3.4.0 (b10) unter Windows. Das Spiel muss für die
Mod mit deaktiviertem Easy Anti-Cheat starten. Für den Chatempfang benötigt
der Client eine gültige Geräteregistrierung am autorisierten Gateway.

Verwende für Neuinstallationen das autorisierte Client-Paket `0.1.0-beta.3`.
Wenn dieser Client bereits installiert ist, kann er für die Community Edition
weiterverwendet werden. Bewahre bei einer Installation oder einem Update die
lokalen Einstellungen und geschützten Geräte-Credentials getrennt vom
Mod-Ordner auf. Details stehen in der
[Client-Installation](./docs/releases/0.1.0-beta.3/CLIENT-INSTALLATION.md) und
in [Client-Update und Rollback](./docs/releases/0.1.0-beta.3/CLIENT-UPDATE.md).

## Client-HUD (Beta.3)

Das F8-Menue bietet die Tabs Kanaele, Darstellung, Filter und Verbindung.
Die bestehende Mehrkanalauswahl und Geraeteauthentifizierung bleiben erhalten.
HUD-Position und -Groesse sind prozentual zur Bildschirmaufloesung; Layout,
Schrift, Deckkraft, Zeilenumbruch, Anzeigedauer und Nachrichtenlimit lassen
sich ohne Spielneustart aendern.
X-/Y-Werte beziehen sich auf den nach HUD-Groesse verbleibenden sichtbaren
Bewegungsbereich. Bestehende Konfigurationen werden beim Laden automatisch von
Version 2 migriert, sodass ihre bisherige Bildschirmposition erhalten bleibt.
Die HUD-Positionen bleiben als relative Prozentwerte gespeichert und werden bei
Aufloesungsaenderungen nicht ueberschrieben. Die Menueskalierung ist separat
von der HUD-Schriftgroesse einstellbar (75-200 Prozent in 5-Prozent-Schritten).

Im Darstellungstab zeigt das Menue die erkannte Spielaufloesung und ihr
Seitenverhaeltnis an. Die Live-Vorschau kann die aktuelle Aufloesung,
vordefinierte Formate oder eine benutzerdefinierte Aufloesung verwenden.
Benutzerdefinierte Breite und Hoehe sind positive Ganzzahlen von 1 bis 16384;
die Vorschau passt das Format proportional in ihre Flaeche ein. Diese Auswahl
veraendert weder die Spielaufloesung noch die Bildschirmgrenzen des echten HUDs.
Die HUD-Einstellungen werden getrennt von der allgemeinen Konfiguration
gespeichert.

Nachrichtenfilter arbeiten lokal vor der Aufnahme in den sichtbaren
Nachrichtenpuffer. Befehls-Praefixe, Bot-Konten, Benutzer-Blacklist und
Wort-/Phrasenfilter lassen sich getrennt konfigurieren. Die Filter veraendern
weder Gateway-Protokoll noch Kanalberechtigungen.

### Lokale Client-Einstellungen (Config v4)

Alle Dateien liegen unter `Application.persistentDataPath/HKC_StreamConnect`,
also ausserhalb des Mod-Verzeichnisses:

- `config.json` (ConfigVersion 4): Gateway-URL, Device-Auth-Basis-URL und
  Kanalauswahl.
- `hud-settings.json` (SettingsVersion 1): HUD-Position und -Darstellung,
  Nachrichtenoptionen sowie UI- und Vorschauaufloesung.
- `filters.json` (SettingsVersion 1): Befehls-/Bot-Filter, benutzerdefinierte
  Blacklists und Wortfilter.
- `credentials/`: bestehender geschuetzter Credential-Speicher; die drei
  Einstellungsdateien enthalten keine Tokens oder Geraetegeheimnisse.

Beim Upgrade von Config v3 werden HUD- und Filterwerte aus der alten
`config.json` nur fuer jeweils fehlende Einstellungsdateien uebernommen.
Vorhandene gueltige Dateien haben Vorrang. Fehlende Felder erhalten
Feldstandardwerte; explizit leere Listen und `false` bleiben erhalten. Die
Config v3 wird erst nach validierter Speicherung beider Einstellungsdateien
durch die allgemeine Config v4 ersetzt. Wiederholte Starts ueberschreiben
gueltige Einstellungsdateien nicht mit alten Werten.

Dateien werden mit temporaeren Dateien im selben Verzeichnis ersetzt und die
vorherige gueltige Fassung bleibt als `.bak` erhalten. Bei beschaedigtem JSON
wird eine gueltige Sicherung wiederhergestellt und die beschaedigte Datei
aufbewahrt. Sind Hauptdatei und Sicherung ungueltig, wird der Start mit einem
Fehler abgebrochen, statt Einstellungen still mit Defaults zu ueberschreiben.
Darstellungs- und Filterstandards lassen sich getrennt und erst nach
ausdruecklicher Bestaetigung wiederherstellen.

Den Client gegen die installierten Spielreferenzen bauen:

```powershell
dotnet build apps\client\bootstrap-phase3.1\StreamConnect.Client\StreamConnect.Client.csproj `
  --configuration Release `
  -p:GameManagedDirectory='C:\Path\To\7DaysToDie\7DaysToDie_Data\Managed'
```

Der Release-Build legt `HKC.StreamConnect.Client.dll` und `ModInfo.xml` unter
`apps\client\bootstrap-phase3.1\StreamConnect.Client\bin\Release\netstandard2.1`
ab. Fuer die Ingame-Abnahme diese Dateien zuerst in einen separaten lokalen
Test-Modordner kopieren; der Build installiert nichts automatisch.

## Creator-Portal

Öffne die öffentliche Startseite und melde dich mit Twitch an. Nach der
verifizierten Anmeldung wird dein Kanal automatisch registriert und bleibt
standardmäßig privat. Im Dashboard kannst du anschließend die Chat-Berechtigung
separat erteilen, den serverseitig bestätigten Autorisierungs- und
EventSub-Status prüfen, die öffentliche Freigabe verwalten und die
Chat-Autorisierung wieder trennen.

Die Bridge `0.1.0-beta.2.2` verwaltet pro autorisiertem Twitch-Konto eine eigene
EventSub-WebSocket-Sitzung. Sie validiert gespeicherte Chat-Autorisierungen
beim Start und regelmäßig im Betrieb. Wenn Twitch ein Access-Token ablehnt,
versucht die Bridge die Erneuerung mit dem gespeicherten Refresh-Token und
persistiert erneuerte Tokens verschlüsselt. Eine nutzbare EventSub-Sitzung
läuft während der Erneuerung weiter. Betriebsdetails stehen in der
[Bridge-Hotfix-Diagnose](./docs/releases/0.1.0-beta.2.2/DIAGNOSIS.md).

Die Twitch-WebSocket-Limits gelten pro `Client-ID`/`User-ID`-Kombination, nicht
global für alle Creator. Beim Bridge-Start werden höchstens zwei
Kontoverbindungen gleichzeitig vorbereitet und aufgebaut; diese betriebliche
Anlaufbegrenzung beschränkt nicht die Zahl dauerhaft aktiver Creator-Sessions.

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

Voraussetzungen: Node.js `>=24 <25`, npm `>=11` und die vorhandenen DEV-
Twitch-Anwendungen für Owner-Portal und Bridge, jeweils mit den lokalen
Redirect-URIs aus der Tabelle oben. Verwende keine produktiven Twitch-
Anwendungen oder Credentials. Notiere DEV-Owner- und DEV-Bridge-Credentials
getrennt. Erzeuge zwei zufällige Werte und bewahre sie für spätere lokale
Starts sicher auf:

```powershell
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

Verwende einen Wert als gemeinsamen `BRIDGE_GATEWAY_SECRET` für beide Prozesse
und einen anderen als `TWITCH_TOKEN_ENCRYPTION_KEY` (64 Hex-Zeichen). Erzeuge
den Token-Schlüssel einmalig und ändere ihn nicht, solange die dazugehörige
lokale Token-Datei weiterverwendet wird.

Führe den Build aus dem Stammverzeichnis des Community-Worktrees aus.

```powershell
git branch --show-current
npm ci
npm run build --workspace @hkc/streamconnect-shared
npm run build
New-Item -ItemType Directory -Force data\creator-acceptance | Out-Null
```

Die [lokale Konfigurationsvorlage](./.env.example) enthält die Variablen für
beide Prozesse. Für die unten gezeigten Befehle werden sie direkt in den
jeweiligen PowerShell-Terminals gesetzt.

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

**PowerShell-Terminal 2 für die Bridge**

Die Bridge verwendet eine separate, lokal verschlüsselte Token-Datei.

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

Für die Mehrkonto-Abnahme öffne zwei getrennte Browserprofile oder private
Browserkontexte. Melde in Profil A unter
`http://localhost:3007/auth/twitch/start` das erste DEV-Testkonto an; melde
Profil B mit einem anderen Twitch-Testkonto an. Schließe für beide Creator die
lokale Registrierung ab. Öffne anschließend in jedem Profil das Dashboard und
starte dort separat **Chat autorisieren**. Beide Konten verwenden dieselbe
lokale Bridge-DEV-Anwendung, aber jeweils ihren eigenen Twitch-Login und
User-Access-Token.

Prüfe für beide Creator, dass der Browser über den lokalen Bridge-Callback zum
Dashboard zurückkehrt, beide Konten als chat-autorisiert und EventSub-verbunden
angezeigt werden und Nachrichten mit der jeweils richtigen Kanalidentität
ankommen. Trenne danach nur Konto A: dessen Token und Subscription müssen
entfernt sein, während Konto B verbunden bleibt und weiter Nachrichten
empfängt. Nach erneutem Bridge-Start müssen noch autorisierte Konten ohne
erneute Anmeldung wieder verbinden.

Twitch erlaubt höchstens drei WebSocket-Verbindungen mit aktiven
Subscriptions pro `Client-ID`/`User-ID`-Kombination, bis zu 300 aktive
Subscriptions je Verbindung und `max_total_cost` 10 über die Subscriptions
dieser Kombination. Eine Reconnect-URL zählt nicht als zusätzliche Verbindung.
Das ist kein globales Limit für die Zahl verschiedener Creator. Unabhängig
davon startet die Bridge höchstens zwei
Kontoverbindungen parallel. Twitch verlangt die Subscription innerhalb von
zehn Sekunden nach dem Welcome-Event; Token-Erneuerung erfolgt deshalb vor dem
WebSocket-Start und der Subscription-Request hat ein kürzeres Timeout. Bei HTTP
429 berücksichtigt die Bridge Twitch-Rate-Limit-Header und verwendet
zusätzlich begrenzten exponentiellen Backoff.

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
