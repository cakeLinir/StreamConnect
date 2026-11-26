# HKC StreamConnect - Bekannte Einschränkungen

Release: 0.1.0-beta.2

## Geräteablehnung nach Datenbankwechsel

Beim Wechsel auf eine neue lokale Datenbank kann ein bereits auf einem Gerät
vorhandenes Gerätecredential oder Ticket vom Gateway abgelehnt werden. Das
Gerät ist dann nicht automatisch mit der neuen Datenbank verbunden.

Die beobachtete Ursache ist eine Datenbankbindung: Gerätestand und Autorisierungen
des vorherigen Datenbestands sind in der neuen Datenbank nicht vorhanden.

Die Konsequenz wurde lokal kontrolliert behandelt: Das Gerät wurde erneut
registriert und die Geräteauthentifizierung danach erfolgreich abgeschlossen.
Dies ist keine neue Produktfunktion und kein Hinweis auf einen Fehler des
Twitch-OAuth-Flows. Vor einem produktiven Datenbankwechsel müssen Geräte,
Autorisierungen und Wiederregistrierungsbedarf geprüft werden.

## Lokale Abnahme

Die tatsächliche lokale Live-Twitch-Abnahme wurde am 26.11.2026 erfolgreich
abgeschlossen. Sie umfasst das reale Nachrichtenempfangen aus Twitch im
Hauptmenü und in einer Spielwelt, die Verteilung an einen zweiten Twitch-Nutzer
sowie Neustart-Persistenz.

Diese Abnahme ersetzt keine Produktivabnahme auf VPS und Domain.

## Produktion

Die produktive Domain, Caddy-Konfiguration, Twitch-Anwendungen, Datenbank,
Token-Datei und Verschlüsselungsschlüssel sind vor Auslieferung separat zu
prüfen. Kein produktives Deployment wurde durchgeführt.

## Kompatibilität

- Der Testumfang ist auf Windows, 7 Days to Die 3.4.0 (b10) und deaktiviertes
  Easy Anti-Cheat beschränkt.
- Kompatibilität mit anderen Spielversionen, Mod-Sets oder Betriebssystemen
  ist nicht hergestellt.

## Verfügbarkeit

Der Betrieb hängt von Twitch, Internetverbindung, gültiger OAuth-Authorisierung
und verfügbarer Gateway-/Bridge-Infrastruktur ab.
