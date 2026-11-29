# Betreiberangaben vor der öffentlichen Freigabe

**Status OPEN.** Die vollständigen Entwürfe stehen im [Nutzungsentwurf](../../../EULA.md) und in den [Datenschutzinformationen](PRIVACY-DRAFT.md). Die Betreiberangaben und die ausdrückliche Freigabe stehen aus.

| Bereich | Noch zu ergänzen oder zu bestätigen |
| --- | --- |
| Anbieter und Verantwortlicher | Anbietername für die öffentliche Produktseite, gegebenenfalls Rechtsform und Vertretung, zustellfähige Anschrift, freigegebene Kontaktangaben für rechtliche und Datenschutzanfragen sowie, falls einschlägig, Datenschutzbeauftragte oder Vertretung. Der im Nutzungsentwurf benannte Rechteinhaber ersetzt die Betreiberangaben nicht. |
| Rechtsdokumente | Gültigkeitsbeginn der Nutzungsbedingungen, Datum und Version der Datenschutzinformationen, Betreiberfreigabe der endgültigen Fassungen und Ort der Veröffentlichung. |
| Bezugs- und Supportwege | Autorisierung der vorgesehenen Website, Bestätigung des offiziellen Discord-Kanals und seiner öffentlichen Adresse sowie Angaben zu tatsächlich verwendeten Support-Kontaktwegen und zu deren Datenverarbeitung. |
| Zwecke und Grundlagen | Rechtsgrundlagen je Verarbeitung, gegebenenfalls die verfolgten berechtigten Interessen, erforderliche und optionale Angaben samt Folgen einer Nichtbereitstellung. Für von Twitch erhaltene Chat- und Kontodaten die Datenquelle und Kategorien im endgültigen Text abbilden. |
| Beteiligte Stellen und Übermittlungen | Hosting, Proxy, Betrieb, Sicherungen und Support anhand der tatsächlich eingesetzten Anbieter, Zugriffsrollen, Empfänger, Speicherorte und gegebenenfalls Drittlandübermittlungen und Schutzmechanismen beschreiben. Die Verarbeitung durch Twitch gesondert einordnen. |
| Rechte und Ansprechpartner | Zuständige Datenschutzaufsicht, Kontaktweg und Ablauf für Betroffenenanfragen, Rechte und gegebenenfalls Widerrufsmöglichkeiten abhängig von der festgelegten Rechtsgrundlage. |
| Aufbewahrung und Löschung | Wirksame Gateway-Werte verifizieren und Löschpraxis für dauerhaft gespeicherte Anwendungsdatensätze, Betriebs- und Proxyprotokolle, Sicherungen sowie Supportfälle festhalten. |
| Distribution und Drittanbieter | Autorisierte Weitergabe des proprietären Clientpakets und die Hinweise zu referenzierten Spielkomponenten, Twitch und Distributionsbedingungen final prüfen. |

[Art. 13 und 14 Datenschutz-Grundverordnung](https://eur-lex.europa.eu/eli/reg/2016/679/oj/deu/pdf)

## Aufbewahrungswerte aus dem Programmstand

Gateway Beta.2 und Beta.4-RC.1 verwenden denselben Quellstand für die Aufbewahrungslogik. Die Standardwerte und Validierungsgrenzen beziehen sich auf den geprüften Programmstand. Die tatsächlichen Startwerte auf dem VPS bleiben offen. [Lesende Bestätigung aus dem Produktionskontext](PRODUCTION-DIAGNOSTICS.md#wirksame-gateway-aufbewahrung-prüfen)

| Datenbereich | Verhalten |
| --- | --- |
| Chat und zugehörige Zustellungen | Standardmäßig 24 Stunden ab Erfassung am Gateway. `GATEWAY_CHAT_RETENTION_HOURS` akzeptiert 1–168 Stunden. |
| EventSub-Deduplizierung | Standardmäßig 7 Tage ab Erstverarbeitung. `GATEWAY_DEDUP_RETENTION_DAYS` akzeptiert 1–365 Tage und muss mindestens der Chatfrist entsprechen. Eine Kennung wird erst entfernt, wenn die zugehörige Chatzeile fehlt. |
| Durchlauf der SQLite-Bereinigung | Beim Gateway-Start und danach standardmäßig alle 60 Minuten. `GATEWAY_RETENTION_INTERVAL_MINUTES` akzeptiert 1–1440 Minuten. Die Frist bestimmt das Löschalter, die Bereinigung den Zeitpunkt der Entfernung. |
| Geräte-API, Tickets und OAuth | IP-/Geräte-Limits haben ein rollendes 60-Sekunden-Fenster. Der Prozess prüft die Bereinigung im Minutentakt. HUD-Tickets gelten 60 Sekunden, die beiden OAuth-Zustände 10 Minuten. Die Creator-Sitzung gilt 12 Stunden. Abgelaufene Sitzungseinträge entfernt der Store bei einer neuen Sitzung oder beim Zugriff auf den abgelaufenen Eintrag. |
| Geräte, Kanalregister und ältere HUD-Daten | Geräte-Credentials gelten 365 Tage ab Ausstellung. Der Ablauf oder Widerruf ist keine Löschfrist für den Geräte-Datensatz. Für Geräte-Datensätze und Kanalregistrierungen gibt es keine zeitgesteuerte Löschung. Regeln und Kanalberechtigungen des älteren HUD-Schnittstellenpfads werden durch explizite Löschung oder Widerruf entfernt. Der Betreiber ergänzt die Aufbewahrungs- und Löschpraxis für darüber hinaus verbleibende Datensätze. |
| Verschlüsselte Chat-Autorisierung | Der aktive Bestand dient der laufenden Autorisierung und Erneuerung. Ein erfolgreicher Disconnect entfernt den betreffenden Datensatz aus dem aktiven Bestand. Der Betreiber bestätigt die Praxis für Vorgängerstufen und Sicherungen. |
| Lokale Daten, Protokolle und Sicherungen | Die Anwendung gibt keine einheitliche Löschfrist für lokale Einstellungen und Credentials, Supervisor-/Proxy-/Betriebsprotokolle und Backups vor. Das Betriebsteam muss die Speicherorte, Rotation, Zugriffsbeschränkungen und Löschfristen auf dem VPS und bei beteiligten Anbietern bestätigen. |
