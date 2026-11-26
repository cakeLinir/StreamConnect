# HKC StreamConnect - Client-Installation

Release: 0.1.0-beta.2

## Voraussetzungen

- Windows.
- 7 Days to Die 3.4.0 (b10).
- Easy Anti-Cheat deaktiviert.
- Zugriff auf einen freigegebenen HKC StreamConnect Gateway.
- Erfolgreich registrierter und autorisierter Twitch-Kanal.

## Installation

Installiere ausschließlich den für Beta.2 freigegebenen Client-Artefakt-Satz.
Der Mod besteht aus dem Client-Modul und `ModInfo.xml`.

Nach der Installation wird der Client beim Start des Spiels mit dem konfigurierten
Gateway verbunden und führt die Geräteauthentifizierung aus.

## Creator-Aktivierung

1. Öffne die öffentliche Owner-Portal-Adresse.
2. Melde dich mit dem Twitch-Konto des Creators an.
3. Autorisiere die Bridge-Chatberechtigung im Dashboard.
4. Prüfe, dass Kanalregistrierung, Chat-Autorisierung und EventSub als bestätigt angezeigt werden.
5. Aktiviere die öffentliche Kanalveröffentlichung nur, wenn sie gewünscht ist.

Die Kanalveröffentlichung ist standardmäßig privat.

## Erste Geräteprüfung

Registriere das Gerät über den vorgesehenen Device-Flow. Nach erfolgreicher
Registrierung muss der Kanal für das Gerät zugänglich sein und Nachrichten dürfen
nur entsprechend Autorisierung und Veröffentlichungsstatus zugestellt werden.

Nach Wechsel auf eine neue, leere lokale Datenbank kann ein bereits konfiguriertes
Gerät abgelehnt werden. In diesem Fall ist eine kontrollierte Neuregistrierung
erforderlich; siehe [Known-Limitations](KNOWN-LIMITATIONS.md).

## Abnahmehinweis

Die lokale Live-Abnahme am 26.11.2026 bestätigte die Nachrichtenanzeige im
Hauptmenü und innerhalb einer Spielwelt sowie das Verhalten eines zweiten
Twitch-Nutzers.
