# Betreiberbefunde zu Beta.4-RC.1 und zum produktiven Dienst

Quelle sind die in Phase 8.4.5 übermittelten Betreiberbefunde. Die
vorangegangene lokale Abnahme dokumentiert den Stand vor diesen Befunden.
RC.1 bleibt das unveränderte historische Prüfobjekt. Die nachfolgende
Bestätigung des Spielablaufs gilt für den damaligen Teststand. Die neue
Datenschutz- und Löschlogik benötigt einen eigenen lokalen Nachweis.
[Lokaler RC.1-Abnahmebericht](ACCEPTANCE-REPORT.md)

| Prüfbereich | Betreiberbefund |
| --- | --- |
| Manuelle Spielabnahme | **22/22 PASS** |
| Produktive Live-Twitch-Abnahme | **11/11 PASS** |
| Manuelle Neustart-Abnahme | **6/6 PASS** |
| Produktive Token-Erneuerungen | 17 über drei Konten |
| Erfolgreiche Twitch-Validierungen | 90 |
| EventSub-Verbindungen nach Neustart | 3/3 |
| Produktive Bereinigungsdurchläufe | 23 |
| Gemessene Bereinigungsintervalle | 22 |
| Durchschnittliches Bereinigungsintervall | 60 Minuten |
| Offline-Sicherung | 12 Dateien mit SHA-256 geprüft |
| Monitoring | Nach Neustart wieder aktiviert |

## Widerspruch im Chatnachweis nach Neustart

Der abschließende automatische Nachweis meldete **0 empfangene Nachrichten
und 0 Gateway-Bestätigungen**, während der Betreiber die manuelle
Neustart-Abnahme mit **6/6 PASS** bestätigt hat. Dieser Widerspruch bleibt
offen. Die EventSub-Verbindungen 3/3 belegen den Verbindungsaufbau.
Sie erklären die Abweichung zwischen dem manuellen Empfangsbefund und
der automatischen Auswertung nicht.

Für den Abgleich sind UTC-Testfenster je Konto, tatsächlich gelesene
Supervisor-Ausgabe und -Rotation, manuell beobachteter Empfang und die
Zähler vor und nach gezielten Testnachrichten zu erfassen. Die vorhandenen
Bridge-Zähler sind kontenübergreifend. Ein eventueller Mangel am
automatischen Nachweis ist getrennt vom Anwendungsverhalten zu bewerten.
[Bestehendes Diagnoseverfahren](PRODUCTION-DIAGNOSTICS.md)

## Aufbewahrung und ACK

Der Betreiber bestätigt produktiv **24 Stunden** für Chat und zugehörige
Zustellungen, **7 Tage** für Deduplizierung und **60 Minuten** für das
Bereinigungsintervall. Die 12 geprüften Dateien belegen die berichtete
Integritätsprüfung dieser Sicherung. Die regelmäßige Rotation und die
Wiederanlaufprüfung nach Datenrestaurierung haben eigene Nachweise.

Der Produkteigentümer akzeptiert den historischen sporadischen ACK-Timeout
als bekannte Beta-Einschränkung. Die Ursache bleibt offen. Bei einem
weiteren Vorfall sind ACK-Eingang, Persistenz, ausstehende Zustellungen,
Wiederverbindungs- und Logdaten im selben UTC-Fenster zu erfassen.
[Historischer ACK-Lastfall](ACK-LOAD-ACCEPTANCE.md)
