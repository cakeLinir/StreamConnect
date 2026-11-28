# Community-Zugriff und Kapazitätsgrenzen

Ein neuer Nutzer registriert das Gerät über `POST /api/v1/devices/register`
mit einem leeren JSON-Objekt. Das Gateway verlangt dafür weder einen Kauf
noch eine E-Mail-Adresse oder ein Twitch-Konto. Der Windows-Client fordert
danach über `POST /api/v1/hud/ticket` ein HUD-Ticket an. Öffentlich
freigegebener Chat ist nach der Geräteauthentifizierung verfügbar. Creator
nutzen Twitch OAuth für den Login und einen separaten Chat-OAuth-Flow für
ihren eigenen Kanal.

## Geräte, Tickets und Wiederverbindung

- Das Gateway erzeugt eine Geräte-ID und ein zufälliges 32-Byte-Credential.
  Es speichert den SHA-256-Digest in SQLite und vergleicht Hashes
  zeitkonstant. Der Windows-Client speichert das Credential mit DPAPI
  (`CurrentUser`), gebunden an die konfigurierten Endpunkte. HTTPS und WSS
  sind für entfernte Endpunkte erforderlich. Die Ausnahme für HTTP und WS
  gilt für die lokale Entwicklung am Loopback.
- Das Credential läuft standardmäßig nach **365 Tagen ab Ausstellung** ab.
  Ticketanforderungen aktualisieren `last_seen_at` und lassen die absolute
  Frist bestehen. Ablauf und Widerruf sperren die Ticketausstellung mit
  HTTP 401. Die HUD-Identität wird auch auf dem WebSocket geprüft. Der
  Client beendet nach HTTP 401 seine automatischen Wiederverbindungsversuche
  und registriert nur dann ein Gerät, wenn lokal kein Credential vorliegt.
  Eine sichere automatische Rotation oder Wiederherstellung derselben
  Identität ist noch offen.
- Ein HUD-Ticket gilt standardmäßig **60 Sekunden**. Es wird nur als Hash
  im Gateway-Prozess gehalten und bei der Einlösung verbraucht. Die
  HUD-Verbindung benötigt zuerst `auth.authenticate` und anschließend
  `client.hello`. Für beide Schritte beginnt der Server nach fünf Sekunden
  ohne passende Nachricht mit dem Schließen der Verbindung.
- Nach einer unterbrochenen Verbindung verwendet der Client sein vorhandenes
  Geräte-Credential für ein frisches Ticket. Er authentifiziert die neue
  Sitzung und stellt die Kanalauswahl anhand der aktuellen Kanalliste wieder
  her. Der Client wartet bei Verbindungsfehlern exponentiell etwa zwei bis
  60 Sekunden mit Jitter. Die Bridge versucht die Verbindung zum lokalen
  Gateway mit einer offenen Wiederverbindungsaufgabe und einer Wartezeit
  von 250 Millisekunden bis zehn Sekunden erneut.

## Öffentliche und private Kanäle

Ein Creator-Kanal beginnt privat. Seine Veröffentlichung erfordert einen
verifizierten Owner und eine von der Bridge bestätigte Chat-Autorisierung.
Beide Twitch-OAuth-Flows verwenden kurzlebigen, einmalig verbrauchten
OAuth-State. Das Dashboard verwendet eine serverseitige Session mit
`HttpOnly`-Cookie, im HTTPS-Betrieb zusätzlich `Secure`.
Änderungen erfordern dieselbe Origin und den Owner-Aktionsheader.
Die öffentliche Kanalliste und die Kanalauswahl filtern serverseitig.
Anonyme Verbindungen und gültige Geräte-Credentials öffnen private
Kanäle nicht. Eine bekannte Twitch-ID oder eine gemischte Auswahl aus
zulässigen und privaten Kanälen reicht für die Auswahl nicht aus. Bei
Legacy-Tickets gilt zusätzlich der individuell vergebene
Channel-Authorization-Eintrag. Auch diese ältere Schnittstelle verlangt
einen öffentlichen Kanal.

Der Gateway-Bridge-WebSocket verwendet ein separates gemeinsames Secret.
Nachrichten werden in SQLite gespeichert und für berechtigte
HUD-Empfänger eingeplant. Auswahl, Wiederholung und Replay prüfen den
aktuellen Zugriff. Eine Aufhebung der Veröffentlichung entfernt die
Auswahl auf bestehenden Sitzungen und stoppt ausstehende Zustellungen
für diesen Kanal. Eine erneute Veröffentlichung hat eine neue Generation.
Nachrichten älterer Generationen werden nicht wieder abgespielt. Eine
Widerrufsmeldung der Bridge und der Autorisierungsabgleich nach deren
Wiederverbindung können die Veröffentlichung zurücknehmen.

## Implementierte Betriebsgrenzen

Diese Werte beschreiben die implementierte Ablehnung oder begrenzte
Verarbeitung. Sie sind keine Messung der maximalen Produktionskapazität.

| Bereich | Standard und Durchsetzung |
| --- | --- |
| Geräte registrieren | 5 Anfragen pro IP und 60 global je rollende 60 Sekunden |
| HUD-Tickets anfordern | 60 Anfragen pro IP, 600 global und 10 pro gültigem Gerät je rollende 60 Sekunden |
| HTTP-Drosselung | HTTP 429, `Retry-After: 60`. Die Gerätelimits sind feste Werte in `device-auth-http-server.ts`. Limiter-Tabellen halten höchstens 10.000 Schlüssel je Tabelle. |
| HUD-Verbindungen | 3 pro authentifizierter Geräteidentität, 100 Upgrades insgesamt inklusive Anmeldephase. Bei Gesamtüberlastung HTTP 503 mit `Retry-After: 5`, bei ausgeschöpftem Gerätelimit WebSocket 1008. |
| HUD-Sitzung | Standardmäßig 48 Stunden. Abgelaufene oder widerrufene Geräte werden bei Nachrichten und durch eine periodische Identitätsprüfung geprüft. |
| ACK und Replay | 50 laufende Zustellungen je HUD-Sitzung und bis zu 100 Einträge je Replay-Abfrage. Standardmäßig zehn Sekunden bis zur ACK-Frist und höchstens drei Sendeversuche je Nachricht und Sitzung. |
| HUD-Zustellzustand | Höchstens 1.000 Einträge pro Sitzung in den jeweiligen Tabellen für Tracking, Versuche und Retries. Zusätzlich bis zu 1.000 kürzlich behandelte ACK-IDs. Ausgeschöpfter Zustellzustand löst einen WebSocket-Close 1013 aus. |
| WebSocket-Größen | HUD-Eingang 4 KiB, HUD-Ausgangspuffer pro Sitzung 512 KiB einschließlich WebSocket-Overhead. Interner Bridge-Eingang am Gateway 64 KiB. EventSub-Eingang an der Bridge 1 MiB. HUD-Client-Eingang 256 KiB. |
| Verarbeitung auf dem Client | Bis zu 100 ausstehende HUD-Chatnachrichten. Ein voller Chatpuffer bricht die Sitzung ab. Die Diagnoseschlange hält bis zu 100 Logeinträge und verwirft bei Überlast den ältesten Eintrag. |
| Bridge-Zustellpuffer | Bis zu 500 ausstehende Nachrichten mit einer Zustellfrist von 60 Sekunden. Die Bridge sendet ausstehende Gateway-Zustellungen innerhalb der Frist bei Wiederverbindung erneut. |
| HTTP-Anfragegrößen | Geräte- und lokale Admin-JSON-Anfragen bis 4 KiB, Owner-JSON bis 2 KiB. Die Geräte-API begrenzt Request/Headers/Keepalive auf 10/5/5 Sekunden und gleichzeitige TCP-Verbindungen auf 100. |
| Kanal- und Filtergrenzen | Maximal 100 Kanal-IDs pro Auswahl. Der bestehende Filterlisten-Vertrag erlaubt 1.000 Einträge je Empfänger. Das Gateway begrenzt jetzt auch Speicherung und materialisierte Abfrage auf diese Vertragsgrenze. |
| SQLite-Aufbewahrung | Chat und zugehörige Zustellungen 24 Stunden, Deduplizierungs-IDs sieben Tage. Automatische Bereinigung beim Start und anschließend standardmäßig alle 60 Minuten. Die Chat-Retention löscht keine Gerätezeilen. |
| EventSub | Eine reguläre Sitzung je autorisiertem Twitch-Konto. Die Kontoverbindungsverwaltung startet maximal zwei Konten gleichzeitig. Beim Twitch-Handover kann die Ersatzverbindung parallel zur bisherigen leben. |

In Produktion setzt Caddy den Geräte-IP-Header aus der Gegenstelle der
Verbindung. Ein vom Client vorgegebener Header steuert den Zähler nicht.
Geräte hinter derselben öffentlichen IP teilen sich den IP-Zähler und
haben zusätzlich getrennte Zähler für gültige Geräte. Bei einem
gleichzeitigen Erststart von mehr als fünf Geräten können daher auch
legitime Registrierungen vorübergehend HTTP 429 erhalten. Die Limits sind
technische Fenster für den Betrieb.

Die Limits für HUD-Verbindungen, Replay, ACK-Fenster, Ausgabe und
Sitzungsdauer lassen sich über die vorhandenen Variablen
`GATEWAY_HUD_MAX_CONNECTIONS_PER_DEVICE`, `GATEWAY_HUD_MAX_CONNECTIONS`,
`GATEWAY_HUD_REPLAY_BATCH_SIZE`, `GATEWAY_HUD_MAX_INFLIGHT`,
`GATEWAY_HUD_MAX_BUFFERED_BYTES` und `GATEWAY_HUD_MAX_SESSION_HOURS`
konfigurieren. Das Gateway validiert die Werte beim Start.
`GATEWAY_CHAT_RETENTION_HOURS`, `GATEWAY_DEDUP_RETENTION_DAYS` und
`GATEWAY_RETENTION_INTERVAL_MINUTES` konfigurieren die Aufbewahrung.
ACK-Frist und Versuchsgrenze sind interne Optionen für den HUD-Server,
ohne eigene Produktionsvariablen.

Die Filtergrenze deckt den bestehenden Gateway-Protokollpfad ab. Sie
betrifft die lokalen Filter des Beta.3-Clients nicht. Ein bestehender
Datensatz oberhalb der Grenze bleibt erhalten. Seine Regeln bleiben
wirksam und können entfernt werden, bis die Liste wieder gesendet
werden kann. Eine zu große Antwort unterliegt weiterhin der
Ausgabepuffergrenze.

## Twitch-Betrieb und Grenzen der lokalen Abnahme

Der Beta.2.2-Token-Lifecycle validiert beim Start und regelmäßig im
Betrieb, erneuert Tokens je Autorisierung und speichert rotierte
Credentials verschlüsselt. EventSub-Keepalives, Twitch-Handover und
Neu-Subscription nach Verbindungsverlust werden pro Konto bearbeitet.
Der Socket-Reconnect hat höchstens sechs Versuche je Serie mit einem
Backoff von einer bis 30 Sekunden. Darüber hinaus kann der
Kontoverbindungsmanager bis zu drei Wiederanläufe planen.
Twitch-Antworten mit HTTP 429 können Wartezeiten verlängern.

Die Twitch-API berechnet Limits für User-Requests je Client-ID und User.
Die Bridge berücksichtigt `Retry-After` beziehungsweise `Ratelimit-Reset`
bei Wiederholungen. Twitch dokumentiert pro Client-ID und User-ID bis zu
drei EventSub-WebSockets mit aktiven Subscriptions, 300 Subscriptions
pro Verbindung und einen Gesamtkostenwert von zehn. Die zwei parallelen
Kontostarts in der Bridge sind davon unabhängig. [Twitch-API-Limits](https://dev.twitch.tv/docs/api/guide/#twitch-rate-limits) · [EventSub-Subscription-Limits](https://dev.twitch.tv/docs/eventsub/handling-websocket-events/#subscription-limits)

Die lokale Abnahme verwendet isoliertes SQLite, echte HTTP- und
WebSocket-Verbindungen und für Twitch lokale Protokoll-Testinstanzen.
Der Verbindungstest hielt lokal 100 authentifizierte HUD-Sitzungen
gleichzeitig nutzbar. Verbindung 101 erhielt HTTP 503, die vierte
Verbindung eines einzelnen Geräts WebSocket 1008. Freigewordene Plätze
ließen sich erneut nutzen. Der Puffergrenzentest löste die Ablehnung für
eine langsame TCP-Verbindung aus, während eine zweite Sitzung nutzbar
blieb. Die Prüfung der Sitzungsdauer beschleunigte den Timer gezielt.
Die produktive Maximalkapazität und der Langzeitbetrieb über reguläre
Twitch-Erneuerungen bleiben separat zu ermitteln.

[Betriebsdiagnose](OPERATIONS.md) · [Gateway-ACK-Lastfall](GATEWAY-ACK.md)
