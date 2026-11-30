# Datenschutzinformationen für HKC StreamConnect Community Edition

**Entwurf für 0.1.0-beta.4 · Rechtliche und öffentliche Freigabe ausstehend**

## Verantwortlicher und Kontakt

Verantwortlich ist Justin Barth unter der Geschäftsbezeichnung
Hundekuchenlive. Die Postanschrift steht im Impressum.
Datenschutzanfragen richten Sie an **privacy@hundekuchenlive.de**.
Support erreichen Sie über **business@hundekuchenlive.de** oder über
den Hundekuchenlive-Discord. [Impressum](https://hundekuchenlive.de/impressum/) · [Discord](https://discord.hundekuchenlive.de)

## Website, Geräteanmeldung und Missbrauchsschutz

Bei der Verbindung mit Website, Download und Onlinedienst verarbeitet der
Dienst die erforderliche IP-Adresse sowie Verbindungs- und Anfragedaten.
Das ermöglicht die Auslieferung und hilft, den Dienst gegen Störungen und
Missbrauch zu schützen. Ob für die StreamConnect-Website spezielle
Proxy-Zugriffslogs aktiv sind, wird noch bestätigt.

Wenn beim ersten Spielstart für den eingestellten Dienst keine gespeicherten
Geräte-Zugangsdaten vorliegen, registriert der Client sich automatisch.
Das Gateway erzeugt eine zufällige Geräte-ID und ein zufälliges Credential.
SQLite speichert Geräte-ID, SHA-256-Hash des Credentials sowie Zeitpunkte
für Registrierung, erfolgreiche Nutzung, Ablauf und gegebenenfalls Widerruf.
Für den Chatempfang im HUD sind das registrierte Gerät und eine
authentifizierte Verbindung erforderlich. Die Geräteregistrierung verlangt
weder einen Namen noch eine E-Mail-Adresse oder ein Twitch-Konto.

Die Windows Data Protection API schützt das Credential auf dem Gerät für den
aktuellen Benutzer. Es ist an die konfigurierten Dienstadressen gebunden.
Allgemeine Einstellungen, HUD-Einstellungen und Filter sind separate Dateien
im benutzerspezifischen Spiel-Datenpfad. Die HUD-Sitzung verwendet ein
kurzlebiges Einmalticket. Das Gateway hält dessen Hash bis zur Verwendung
oder zum Ablauf und zur nächsten Bereinigung im Arbeitsspeicher.

Zum Missbrauchsschutz begrenzt die Geräte-Schnittstelle Registrierungen und
Ticketanfragen nach IP-Adressen und gültigen Geräteidentitäten. Sie hält
dafür Schlüssel und Anfragezeitpunkte im Arbeitsspeicher. Die Zeitfenster
betragen 60 Sekunden. Das Programm prüft die Bereinigung einmal pro Minute.
Geräte hinter einer gemeinsamen öffentlichen IP-Adresse teilen deren
IP-Kontingent.

## Creator-Anmeldung, Chat-Autorisierung und Kanalsichtbarkeit

Die Funktionen für Creator sind optional. Beim Login verarbeitet das Gateway
einen Twitch-Autorisierungscode, tauscht ihn serverseitig gegen ein
Access-Token und validiert die Kontozuordnung. Das Gateway übernimmt
Twitch-Benutzer-ID und Login. Es erstellt eine Kanalzuordnung sowie einen
Browser-Sitzungsdatensatz mit Sitzungstoken-Hash, Identität und Ablauf.
Ein zusätzliches temporäres Cookie bindet den Login-Vorgang an den Browser.
Die Sitzungsdaten ermöglichen das Creator-Dashboard. Die Abmeldung beendet
die Sitzung.

Für Twitch-Chat erteilt der Creator separat die Berechtigung
`user:read:chat`. Die Bridge verarbeitet Twitch-ID, Login, Access- und
Refresh-Token, Scopes und Zeitangaben. Sie speichert diese Daten verschlüsselt
mit AES-256-GCM, prüft die Autorisierung und erneuert die Tokens während
einer weiter gültigen Freigabe. Eine bestätigte Trennung entfernt den
gespeicherten Autorisierungsdatensatz. Der Ablauf des einzelnen Access-
Tokens beendet eine weiterhin gültige Autorisierung nicht.

Ein neuer Kanal wird privat registriert. Creator können ihn bei bestätigter
Chat-Autorisierung im Dashboard öffentlich freigeben. Berechtigte Geräte
können dann die Kanal-ID und den Namen in der Kanalliste sehen und den Chat
für das HUD auswählen. Ein Creator kann die Veröffentlichung zurücknehmen.
Der Dienst beendet daraufhin die laufende Auswahl und weitere Zustellungen.
Für die vollständige Entfernung eines Kanals oder seiner Daten stehen die
Datenschutzkontaktwege zur Verfügung.

## Daten aus Twitch-Chat und Opt-out

Die Bridge erhält Chat-Ereignisse autorisierter Kanäle von Twitch. Dazu
können Text, Kanal- und Nutzer-IDs, Login- und Anzeigenamen, Zeitstempel,
Fragmente wie Erwähnungen oder Emotes sowie Abzeichen und Chatfarbe gehören.
Das Gateway kann auch Ereignisse autorisierter privater Kanäle speichern.
Die öffentliche Freigabe steuert den Zugang zur HUD-Anzeige. Das Gateway
verwendet Empfangs- und Nachrichtenkennungen zur Deduplizierung. Für
Zustellung und Wiederholung erfasst es Empfänger- und Nachrichtenkennung,
Status, Zeitpunkte und Versuchsanzahl. Persönliche HUD-Filter laufen auf dem
Gerät. Am älteren Gateway-Pfad kann der Dienst individuelle
Kanalberechtigungen und nutzerbezogene Ausschlussregeln speichern.

Eine Löschung oder ein Ausschluss von weiterer StreamConnect-Verarbeitung
kann über den Datenschutzkontakt angefragt werden. Vor Löschung oder
Sperre prüft der Betreiber Identität und Berechtigung. Für den
dauerhaften Opt-out sieht der lokal vorbereitete Gateway-Stand eine
minimale Sperrinformation mit numerischer Twitch-ID und Zweck vor.
Sie wird für die Durchsetzung der Sperre benötigt, solange diese gilt.
Das Verfahren erstreckt sich im kontrollierten Dienst auf Zuordnung,
Speicherung, Weiterleitung und Wiederholung von StreamConnect-Chat.
Die produktive Einführung dieser Lösch- und Sperrfunktionen steht aus.
Für Maßnahmen im originären Twitch-Chat gelten die Plattformwege.
[Twitch-Datenschutzinformationen](https://legal.twitch.com/legal/privacy-notice)

## Hosting, Empfänger und Support

- Die Anwendung läuft auf einem Server bei **Hetzner Online GmbH**
  in Nürnberg, Deutschland. Laut Betreiber besteht ein
  Auftragsverarbeitungsvertrag. Hetzner-eigene Backups und Snapshots sind
  laut Betreiber deaktiviert. Eigene Betriebssicherungen werden
  separat verwaltet. [Datenschutz bei Hetzner](https://docs.hetzner.com/de/general/company-and-policy/data-protection-at-hetzner/)
- **Twitch** liefert Konto- und Chatdaten und verarbeitet die
  Authentifizierungs-, Autorisierungs- und EventSub-Vorgänge im Rahmen seiner
  Dienste. Bei freigegebenen Kanälen ist das empfangende HUD der Zielort
  der Chatweitergabe. [Twitch-Datenschutzinformationen](https://legal.twitch.com/legal/privacy-notice)
- **IONOS** hostet die E-Mail-Postfächer. Bei E-Mail-Anfragen verarbeitet der
  Betreiber Kontaktadresse, Kommunikationsinhalt, Zeitangaben und
  freiwillige Anhänge zur fallbezogenen Bearbeitung. Systemnachrichten
  können über no-reply@hundekuchenlive.de versendet werden.
  [IONOS-Informationen zur Auftragsverarbeitung](https://www.ionos.de/hilfe/index.php?id=3212)
- **Discord** wird als Support- und Distributionsplattform verwendet.
  Für Discord-Support werden dort eingegangene Profil- und
  Kommunikationsdaten sowie übermittelte Anhänge verwendet.
  Discord erläutert eigene Verarbeitung und internationale Übermittlungen
  in seiner Datenschutzerklärung. [Discord-Datenschutzinformationen](https://discord.com/privacy)

Die produkt- und vertragsbezogenen Rollen und Garantien für etwaige
Drittlandübermittlungen werden vor Freigabe geprüft und im endgültigen
Text ergänzt. Der Standort des StreamConnect-VPS bestimmt den
Gateway- und Bridge-Standort.

## Aufbewahrung

| Daten | Frist und Stand |
| --- | --- |
| Chat und dazugehörige Zustellungen | 24 Stunden ab Eingang. Die Entfernung aus der Datenbank erfolgt im nächsten erfolgreichen Bereinigungslauf. Dieser ist produktiv für den Start und im Betrieb alle 60 Minuten vorgesehen und vom Betreiber belegt. |
| Deduplizierungskennungen | 7 Tage ab erster Erfassung. Ebenfalls produktiv bestätigt. |
| HUD-Ticket, OAuth-State und Creator-Sitzung | Gültig für 60 Sekunden, 10 Minuten beziehungsweise 12 Stunden. Die Abmeldung löscht den Sitzungsdatensatz. Der Gateway-Store räumt abgelaufene Sitzungen bei einer weiteren Sitzungserstellung oder beim Zugriff auf den abgelaufenen Eintrag auf. |
| Geräteidentität und Credential-Hash | Die Gültigkeit des Credentials beträgt 365 Tage ab Ausstellung. Verbindlich vorgesehene Löschung der Geräteidentität nach 365 Tagen tatsächlicher Inaktivität. Produktive Einführung steht aus. |
| Kanalregistrierung | Bis zur Löschung oder zum Wegfall des Verarbeitungszwecks. Kontrollierte Entfernung lokal vorbereitet, Produktionseinführung und Umgang mit Altfällen offen. |
| Verschlüsselte OAuth-Tokens | Bis zum Ende der Autorisierung. Nach einer bestätigten Trennung wird der aktive Datensatz entfernt. |
| Betriebsdiagnosen | Für Gateway- und Bridge-Betriebslogs sind 14 Tage vorgesehen. Für StreamConnect-Caddy-Zugriffslogs gelten 7 Tage, sofern die Logs aktiviert sind. Produktive Umsetzung beziehungsweise Verifikation steht aus. |
| Betriebssicherungen | Vorgesehene Frist von 14 Tagen ab Abschluss. Betroffene Inhalte werden für Wiederherstellungszwecke beschränkt. Eine Wiederherstellung soll aktuelle Lösch- und Sperranfragen vor Reaktivierung berücksichtigen. Produktive Umsetzung steht aus. |
| Supportfälle | Vorgesehene Frist von 90 Tagen ab Abschluss des jeweiligen Falls. Gesetzliche Aufbewahrungspflichten und begründete Ausnahmen sind fallbezogen zu prüfen. Produktive Umsetzung steht aus. |

Im Betrieb fallen interne technische Statusmeldungen an. Einzelne Meldungen
können Twitch-Konto- oder EventSub-Nachrichtenkennungen enthalten.
Aggregierte Gateway-Statusmeldungen verwenden Zählwerte. Der Spielclient
schreibt technische Meldungen und Einstellungen lokal auf dem Gerät.

## Rechtsgrundlagen im Entwurf

Für die angeforderte Dienstbereitstellung einschließlich
Geräteauthentifizierung und optionale Creator-Funktionen kommt
Art. 6 Abs. 1 lit. b DSGVO in Betracht, soweit die Verarbeitung für das
jeweilige Nutzungsverhältnis erforderlich ist. Für Betriebssicherheit,
Missbrauchsschutz, Diagnose sowie die für den freigegebenen Kanal-HUD
erforderliche Verarbeitung von Twitch-Chat ist Art. 6 Abs. 1 lit. f
DSGVO als Prüfposition vorgesehen. Die Interessenabwägung und Information
der vom Twitch-Chat betroffenen Personen stehen aus. Die im Twitch-Dialog
erteilte technische Berechtigung begrenzt den Zugriff.

Für die fallbezogene Bearbeitung von Supportanfragen kommen je nach
Anlass Art. 6 Abs. 1 lit. b oder lit. f in Betracht. Für die Bearbeitung
erforderlicher Datenschutzanfragen und andere konkret einschlägige
gesetzliche Pflichten kommt Art. 6 Abs. 1 lit. c in Betracht. Die jeweils
anzuwendende Grundlage wird vor Freigabe je Zweck festgelegt.
[DSGVO, insbesondere Art. 5, 6, 12–14 und Kapitel V](https://eur-lex.europa.eu/eli/reg/2016/679/oj/deu/pdf)

## Rechte und Beschwerde

Nach den gesetzlichen Voraussetzungen können Sie Auskunft, Berichtigung,
Löschung, Einschränkung und Datenübertragbarkeit verlangen sowie der
Verarbeitung widersprechen. Eine erteilte datenschutzrechtliche
Einwilligung können Sie mit Wirkung für die Zukunft widerrufen.
Eine Twitch-Chat-Autorisierung kann außerdem getrennt beendet werden.
Anfragen gehen an **privacy@hundekuchenlive.de**.

Sie können sich bei einer Datenschutzaufsichtsbehörde beschweren,
insbesondere am Ort Ihres gewöhnlichen Aufenthalts, Ihres Arbeitsplatzes
oder des mutmaßlichen Verstoßes. Die für den Anbieter zuständige
Aufsichtsbehörde wird anhand seiner tatsächlichen Niederlassung bestätigt.
[DSGVO, Art. 15–22 und 77](https://eur-lex.europa.eu/eli/reg/2016/679/oj/deu/pdf)

[Nutzungsbedingungen im Entwurf](../../../EULA.md)
