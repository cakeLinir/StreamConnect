# HKC StreamConnect

## Version 0.1.0-beta.2

Status: Lokale und produktive Abnahme am 26.11.2026 abgeschlossen.
Der produktiv deployte Anwendungscode ist Commit
`a317bef403cb8d800a3743917190c09a98de9484`.

## Release-Inhalt

Beta.2 ergänzt die Creator-Selbstbedienung:

- Twitch-Owner-Login und automatische Kanalregistrierung.
- Selbstbedienung des Creator-Dashboards.
- Separater Chat-Authorisierungs-Flow mit `user:read:chat`.
- Serverseitig bestätigte Autorisierungs- und EventSub-Statusanzeige.
- Dynamische öffentliche oder private Kanalveröffentlichung.
- Automatische Wiederherstellung der Chat-Verbindung und Persistenz.
- Gerätebasierte HUD-Authentifizierung mit Kanalautorisierung.
- Persistente SQLite-Nachrichten-, Liefer- und Kanalstatusdaten.
- Verschlüsselte lokale Twitch-Token-Datei.

Die Client-Komponente unterstützt weiterhin die Einbindung von Twitch-Nachrichten
in den 7-Days-to-Die-HUD.

## Lokale Live-Twitch-Abnahme

Die tatsächliche lokale Abnahme wurde am 26.11.2026 als nutzerbestätigte
Abnahme abgeschlossen. Die Abnahme wurde mit 7 Days to Die 3.4.0 (b10)
durchgeführt; Easy Anti-Cheat war deaktiviert.

Bestätigte Ergebnisse:

- Creator-Selbstregistrierung: PASS.
- Twitch-Chat-Autorisierung: PASS.
- EventSub-Integration: PASS.
- Geräteauthentifizierung: PASS.
- Echter Twitch-Nachrichtenempfang im Hauptmenü: PASS.
- Dynamische Kanalveröffentlichung: PASS.
- Dynamische Privatschaltung: PASS.
- Keine neuen Nachrichten bei privatem Kanal: PASS.
- Nachrichtenempfang innerhalb einer Spielwelt: PASS.
- Nachrichten eines zweiten Twitch-Nutzers: PASS.
- Persistenz nach Gateway- und Bridge-Neustart: PASS.

Diese 11/11-Ergebnisse sind eine reale, nutzerbestätigte lokale Abnahme.

## Produktive Abnahme

Die produktive Abnahme am 26.11.2026 wurde mit 12/12 bestätigt. Nach dem
Deployment auf Basis des oben genannten Commits wurde die Geräteidentität
erfolgreich wiederhergestellt. Nachrichten eines zweiten Twitch-Nutzers wurden
erfolgreich empfangen.

Monitoring nach dem Deployment: 17 HEALTHY, 1 UNKNOWN, keine gemeldeten Fehler,
SQLite-Integrität OK und 0 Fremdschlüsselverletzungen. Der einzelne UNKNOWN-
Status ergibt sich aus der fehlenden automatisierten EventSub-Health-Schnittstelle.
Diese Deployment- und Monitoring-Ergebnisse sind nutzerbestätigt und wurden in
diesem Dokumentationsschritt nicht erneut auf der Produktivumgebung geprüft.

Der produktive Prozessmanager ist Windows Task Scheduler mit der Aufgabe
`HKC-StreamConnect` und `deploy/supervisor.ps1`.

## Kompatibilität

- Windows.
- 7 Days to Die 3.4.0 (b10).
- Easy Anti-Cheat muss deaktiviert sein.
- Node.js `>=24 <25`.
- npm `>=11`.
- SQLite-kompatible persistente Gateway-Datenbank.
- Twitch-Token-Dateiformat Version 1 mit AES-GCM und unverändertem Verschlüsselungsschlüssel.

## Dokumentation

- [Client-Installation](CLIENT-INSTALLATION.md)
- [Backend-Deployment](BACKEND-DEPLOYMENT.md)
- [Sicherheit und Datenschutz](SECURITY-AND-PRIVACY.md)
- [Bekannte Einschränkungen](KNOWN-LIMITATIONS.md)
