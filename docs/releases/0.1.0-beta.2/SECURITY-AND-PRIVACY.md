# HKC StreamConnect - Sicherheit und Datenschutz

Release: 0.1.0-beta.2

## Credentials und Secrets

Produktive Werte dürfen nicht in Git, Release-Artefakte, Dokumentation oder
Protokolle kopiert werden.

Getrennt zu verwalten sind:

- `BRIDGE_GATEWAY_SECRET`
- `GATEWAY_OWNER_TWITCH_CLIENT_SECRET`
- `TWITCH_CLIENT_SECRET`
- `TWITCH_TOKEN_ENCRYPTION_KEY`
- Owner-Session-Cookies
- Verschlüsselte Twitch-Token-Datei
- Lokale SQLite-Datenbanken

Der Verschlüsselungsschlüssel muss als separater 64-Zeichen-HEX-Wert verwaltet
und beim Upgrade unverändert erhalten werden. Das Geheimnis darf nicht aus der
verschlüsselten Token-Datei abgeleitet werden.

## Token-Datei

Die Bridge speichert Twitch-Tokens in der über `TWITCH_TOKEN_FILE` konfigurierten
Datei. Das Dateiformat bleibt bei Version 1. AES-GCM schützt die Datei mit dem
über `TWITCH_TOKEN_ENCRYPTION_KEY` bereitgestellten Schlüssel.

Bei Rotation oder Migration des Verschlüsselungsschlüssels ist die bestehende
Token-Datei vorher zu sichern und kann ohne den ursprünglichen Schlüssel nicht
entschlüsselt werden.

## Datenbank

SQLite läuft mit WAL und synchroner Übernahme. Produktionsdatenbanken und
lokale Abnahmedatenbanken müssen getrennte Pfade und separate Inhalte haben.
Insbesondere dürfen lokale Testdatenbanken nicht in ein Produktionsbackup oder
ein Git-Artefakt gelangen.

## Öffentliche Schnittstellen

Caddy darf Bridge-OAuth, Owner-/Dashboard-Routen und die festgelegten
Device-/HUD-Routen veröffentlichen. Gateway-Bridge-WebSocket, Bridge-OAuth-
Listener und lokale Verwaltungsfunktionen bleiben intern gebunden.

Owner- und Bridge-Callback-Routen dürfen keine Fremdwerte enthalten. Das
Bridge-OAuth-Portal bindet den lokalen Listener auf Loopback.

## Datenschutz

Die Lösung verarbeitet Twitch-Identitäten, Kanalzuordnungen, Chat-Nachrichten,
Geräteidentifikatoren und technische Delivery-Daten. Lokale und produktive
Datenbestände sind getrennt zu halten. Protokolle dürfen keine Tokens,
Client-Secrets oder vollständige Credential-Dateien enthalten.
