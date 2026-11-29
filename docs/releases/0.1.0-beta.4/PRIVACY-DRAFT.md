# Datenschutzinformationen für HKC StreamConnect Community Edition

**Entwurf für 0.1.0-beta.4 · Betreiberangaben und rechtliche Freigabe ausstehend**

## Website, Geräteanmeldung und Missbrauchsschutz

Bei der Verbindung mit Website, Download und Onlinedienst verarbeitet der Dienst die für die Netzwerkverbindung erforderliche IP-Adresse und Anfragedaten. Aussagen zur Protokollierung durch den vorgeschalteten Webserver und Hosting-Anbieter werden anhand des tatsächlichen Betriebs ergänzt.

Wenn beim ersten Spielstart noch keine lokal gespeicherten Zugangsdaten für den eingestellten Dienst vorhanden sind, registriert der Client sich automatisch. Das Gateway erzeugt eine zufällige Geräte-ID und ein zufälliges Geräte-Credential. In der SQLite-Datenbank speichert es die Geräte-ID, den SHA-256-Hash des Credentials sowie Zeitpunkte für Registrierung, letzte Credential-Prüfung, Ablauf und gegebenenfalls Widerruf. Für diesen Vorgang sind weder ein Name noch eine E-Mail-Adresse oder ein Twitch-Konto erforderlich.

Der Windows-Client schützt Geräte-Credentials lokal mit der Windows Data Protection API für den aktuellen Benutzer. Die Speicherung ist an die konfigurierten Dienstadressen gebunden. Allgemeine Einstellungen, HUD-Einstellungen und Filter bleiben daneben als separate Dateien im benutzerspezifischen Spiel-Datenpfad. Die HUD-Sitzung verwendet ein kurzlebiges Einmalticket, dessen Hash bis zur Einlösung beziehungsweise zum Ablauf im Arbeitsspeicher des Gateways liegt.

Zur Missbrauchsabwehr begrenzt die Geräte-Schnittstelle Registrierungen und Ticketanfragen anhand von IP-Adressen und bei Ticketanfragen zusätzlich anhand gültiger Geräteidentitäten. Ihr Programm hält die Schlüssel und Anfragezeitpunkte im Arbeitsspeicher in rollenden Zeitfenstern von 60 Sekunden. Abgelaufene Einträge entfernt die nächste Bereinigung, die im Normalbetrieb einmal pro Minute läuft. Mehrere Geräte hinter einer gemeinsamen öffentlichen IP-Adresse teilen sich deren IP-Kontingent.

## Twitch-Anmeldung und Chat-Berechtigung für Creator

Beim optionalen Creator-Login verarbeitet das Gateway einen Twitch-Autorisierungscode, tauscht ihn serverseitig gegen ein Access-Token und validiert damit die Kontozuordnung. Es übernimmt Twitch-Benutzer-ID und Login und speichert die Kanalzuordnung. Das Login-Token wird vom Gateway nach der Prüfung nicht als dauerhaftes Zugangsmittel gespeichert. Die Browser-Sitzung verwendet ein zeitlich begrenztes Sitzungscookie. Der serverseitige Sitzungsdatensatz enthält den Hash des Sitzungstokens, die Twitch-Identitätsdaten und die Ablaufzeit. Ein zusätzliches kurzlebiges Cookie bindet den Login-Vorgang an den Browser.

Die separate Twitch-Chat-Autorisierung räumt der Bridge die Berechtigung `user:read:chat` ein. Die Bridge speichert Access- und Refresh-Token, Twitch-ID und Login sowie Berechtigungs- und Zeitangaben verschlüsselt mit AES-256-GCM. Sie überprüft die Autorisierung und erneuert Tokens bei Bedarf. Beim erfolgreichen Trennen der Chat-Autorisierung wird der gespeicherte Autorisierungsdatensatz entfernt und die öffentliche Freigabe zurückgenommen. Die Abmeldung aus dem Dashboard beendet die Browser-Sitzung.

Für die Anmeldung, Autorisierungsprüfung und den Chatbezug kommuniziert der Dienst mit Twitch. Twitch verarbeitet Daten im Rahmen seiner eigenen Dienste. [Twitch-Datenschutzinformationen](https://legal.twitch.com/en/legal/privacy-notice/)

## Kanalsichtbarkeit und Chat

Ein registrierter Twitch-Kanal ist anfangs privat. Creator können ihn bei bestätigter Chat-Autorisierung im Dashboard öffentlich freigeben. Danach können authentifizierte Geräte die Kanal-ID und den Kanalnamen in der Kanalliste sehen und den Chat für die HUD-Anzeige auswählen. Der Creator kann die Freigabe zurücknehmen. Der Dienst beendet die laufende Auswahl und weitere Zustellungen des betroffenen Kanals. Die Kanalregistrierung bleibt gespeichert.

Die Bridge erhält Chat-Ereignisse autorisierter Kanäle von Twitch. Das Gateway kann Chat-Ereignisse auch für einen autorisierten, noch privaten Kanal speichern. Die öffentliche Freigabe bestimmt, ob die Chatdaten an die berechtigten Geräte weitergegeben werden. Chat-Ereignisse können Text, Kanal- und Nutzer-IDs, Login- und Anzeigenamen, Zeitstempel, Nachrichtenteile wie Erwähnungen und Emotes sowie Abzeichen und Chatfarbe enthalten. Empfangs- und Nachrichtenkennungen dienen dem Erkennen von Dubletten. Für Zustellung, Wiederholung und Empfangsbestätigung speichert das Gateway je Zustellung Empfänger- und Nachrichtenkennung, Status, Zeitpunkte und Anzahl der Zustellversuche. Persönliche HUD-Filter werden auf dem Gerät angewandt. Für den älteren HUD-Schnittstellenpfad hält SQLite außerdem individuelle Kanalberechtigungen sowie nutzerbezogene Ausschlussregeln je Empfänger vor.

## Aufbewahrung

Die Fristen beschreiben die Anwendungseinstellungen des Kandidaten. Der Betreiber bestätigt die tatsächlich wirksamen Aufbewahrungswerte und die Fristen für Betriebsprotokolle und Sicherungen vor der Freigabe.

| Daten | Implementierte Gültigkeit und Löschung |
| --- | --- |
| Chatdaten und zugehörige HUD-Zustellungen | Standardmäßig 24 Stunden ab Eingang am Gateway. Die Bereinigung läuft beim Start und im Betrieb standardmäßig stündlich. |
| Kennungen zur Dublettenprüfung | Standardmäßig sieben Tage ab erster Verarbeitung. Die Bereinigung nutzt dasselbe Intervall. |
| Einmal-HUD-Ticket | Standardmäßig 60 Sekunden nutzbar. Der Hash wird bei Verwendung oder durch die Bereinigung entfernt. |
| OAuth-Vorgang | Der Einmalzustand für den Twitch-Login und die separate Chat-Autorisierung ist standardmäßig zehn Minuten gültig. |
| Creator-Sitzung | Cookie und Sitzung sind standardmäßig zwölf Stunden gültig. Die Abmeldung löscht den Datensatz. Abgelaufene SQLite-Einträge werden bei einer neuen Sitzung oder beim Zugriff auf die abgelaufene Sitzung entfernt. |
| Geräteidentität und Credential-Hash | Das Credential läuft standardmäßig nach 365 Tagen ab Ausstellung ab. Die Chatbereinigung löscht die Gerätezeilen nicht. Für diese Zeilen besteht in der Anwendung keine automatische Löschfrist. |
| Kanalregistrierung und Veröffentlichungsstatus | Die Registrierung bleibt über den Sitzungsablauf und nach Rücknahme der Veröffentlichung erhalten. Es besteht keine automatische Aufbewahrungsfrist. |
| Kanalberechtigungen und Ausschlussregeln des älteren HUD-Pfads | Die Anwendung entfernt Einträge bei Widerruf oder Löschung der jeweiligen Regel. Eine zeitgesteuerte Löschfrist ist offen. |
| Verschlüsselter Chat-Tokenbestand | Der Dienst hält die Datensätze für die laufende Autorisierung einschließlich Token-Erneuerung vor. Der Ablauf des einzelnen Access-Tokens ist keine Löschfrist für den gesamten Autorisierungsdatensatz. Eine bestätigte Trennung entfernt den Datensatz aus dem aktiven Bestand. |
| Spielseitige Einstellungen, lokale Geräte-Credentials, Betriebsprotokolle und Sicherungen | Die Anwendung hat dafür keine einheitliche automatische Löschfrist. Betriebs- und Sicherungsfristen [vom Betreiber ergänzen]. |

## Betriebsdiagnosen

Die internen Gateway-Kennzahlen erfassen unter anderem aktive Geräte und HUD-Verbindungen, Chat-Zustellungen und Bestätigungen sowie Drosselungsereignisse. Die aggregierten Gateway-Snapshots enthalten keine Geräte- und Nachrichtenkennungen. Andere Gateway-Protokollmeldungen können EventSub-Nachrichtenkennungen enthalten. Bridge-Protokolle können Twitch-Konto-Kennungen, Autorisierungsstatus, Zeitpunkte, HTTP-Status und Informationen zu Erneuerung und Verbindungswiederaufbau enthalten. Der Spielclient schreibt technische Statusmeldungen in das lokale Spiellog. Die Produktseite stellt keine Betriebsdiagnose bereit.

## Vor der Freigabe zu ergänzen

- Verantwortlicher, Postanschrift und Datenschutzkontakt [Betreiberangaben ergänzen].
- Tatsächliche Hosting-, Proxy-, Support- und Sicherungsprozesse einschließlich Zugriff, Empfänger, Speicherorten und Löschfristen [Betreiberangaben ergänzen].
- Rechtsgrundlage je Zweck, darunter Geräteauthentifizierung, Missbrauchsschutz, Creator-Anmeldung, Chatverarbeitung und Betrieb [rechtlich prüfen und ergänzen].
- Angaben zu möglichen Übermittlungen, Datenschutzrechten und zuständiger Aufsichtsbehörde [rechtlich prüfen und ergänzen]. [Datenschutz-Grundverordnung, Art. 13 und 14](https://eur-lex.europa.eu/eli/reg/2016/679/oj/deu/pdf)

[Nutzungsbedingungen im Entwurf](../../../EULA.md)
