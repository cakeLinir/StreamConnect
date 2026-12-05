# Löschkonzept und Wiederherstellung

Interne Betreiberunterlage für HKC StreamConnect. Die Fristen gelten für
den jeweils bezeichneten Datenbestand. Der Freigabestand steht in der
[Readiness-Matrix](RELEASE-READINESS.md).

## Löschregeln und Nachweise

| Daten | Regel | Stand und Zuständigkeit |
| --- | --- | --- |
| Chat und zugehörige Zustellungen | 24 Stunden ab Gateway-Eingang. | **Produktiv nachgewiesen** laut Betreiber. Das Gateway schließt abgelaufene Daten von der regulären Zustellung aus. Die physische Bereinigung erfolgt durch den geplanten Datenbanklauf. |
| EventSub-Deduplizierung | 7 Tage ab erster Verarbeitung und bis die zugehörige Chatzeile entfernt ist. | **Produktiv nachgewiesen** laut Betreiber. |
| Anwendungsbereinigung | Beim Gateway-Start und alle 60 Minuten. | **Produktiv nachgewiesen** laut Betreiber. 23 Durchläufe und 22 gemessene Intervalle mit 60 Minuten im Mittel. |
| Gateway- und Bridge-Logs | 14 Tage für abgeschlossene Betriebslogs. | **Implementiert und lokal geprüft** für abgeschlossene Logs. Produktive Aufgabe und Rotation sind organisatorisch umzusetzen. |
| Caddy-Zugriffsprotokolle | 7 Tage, sofern für StreamConnect aktiviert. | **Offen.** Site-Scope und tatsächlich aktive Logs zuerst lesend erfassen. Site-spezifische Umsetzung und Prüfung stehen aus. |
| Betriebssicherungen | 14 Tage ab nachvollziehbarem Abschluss. | **Implementiert und lokal geprüft** für freigegebene verwaltete Sicherungen. Gesamtinventar, laufende Erstellung eines verwendbaren Backups, Wiederherstellungsnachweis und Produktionseinführung sind organisatorisch umzusetzen. |
| Geräteidentitäten | 365 Tage seit letzter erfolgreicher Authentifizierung beziehungsweise erfasster aktiver Nutzung. | **Implementiert und lokal geprüft.** Die periodische Gateway-Bereinigung löscht Geräte und abhängige Geräte-Zustellungen, -Berechtigungen und -Filter atomar. Produktionseinführung steht aus. Die Credential-Laufzeit beträgt getrennt davon 365 Tage ab Ausstellung. |
| Kanalregistrierungen | Bis zur Löschung oder dem Wegfall des Verarbeitungszwecks. | **Implementiert und lokal geprüft** für Entfernung, Sperre, Datenbereinigung und Anforderung des Tokenwiderrufs. Dauerhafte Zweckänderungen oder Altfälle organisatorisch abgleichen. |
| OAuth-Tokenbestand | Bis zum Ende der Autorisierung. | **Implementiert und lokal geprüft** für den Widerrufspfad. Bridge erneuert Access-Tokens für weiterhin gültige Autorisierungen. Konkrete Widerrufsnachweise sowie Ausnahmen und betroffene Sicherungen kontrollieren. |
| Supportfälle | 90 Tage ab Abschluss des Einzelfalls. | **Organisatorisch umzusetzen** für tatsächlich genutzte IONOS- und Discord-Ablagen. Erforderliche gesetzliche Aufbewahrung oder begründete Ausnahmen fallbezogen behandeln. |

[Betreiberbefunde](OPERATOR-ACCEPTANCE-8.4.5.md) · [Windows-Wartungsbetrieb](RETENTION-OPERATIONS.md)

Die drei bestätigten technischen Fristen sind unterschiedliche Größen.
Zwischen Erreichen des Löschalters und dem nächsten erfolgreichen
Bereinigungslauf können Zeilen physisch vorliegen. In die rechtliche
Bewertung der Twitch-Auflagen gehören auch zeitliche Obergrenzen für
Cache, Wartungsfehler, Weitergabe und Sicherungskopien.
[Twitch Developer Services Agreement, VI und Schedule 1 C/D.2](https://legal.twitch.com/legal/developer-agreement)

Die Gerätezeile erhält den ersten Nutzungszeitpunkt bei Ausstellung. Eine
erfolgreiche Authentifizierung aktualisiert ihn sofort. Gültige HUD-Aktivität
wird gebündelt und spätestens vor der Bereinigung bzw. beim regulären Stopp
übernommen. Bei einem abrupten Prozessende kann die letzte noch nicht
persistierte Aktivität fehlen. Credential-Ablauf und Widerruf bleiben
eigenständige Zustände. Die Aufbewahrungsregel verlängert keine Credentials.

## Löschanfragen und Sperren

Die Betreiberverwaltung verarbeitet nur vorher geprüfte Anfragen.
`erase-author` bereinigt gespeicherte, strukturiert zuordenbare Chatdaten
und zugehörige Zustell- und Deduplizierungsdaten. Ein zeitlich begrenzter
Zeitpunktfilter schützt vor Wiederholung alter Ereignisse innerhalb der
Deduplizierungsfrist. `opt-out-author` führt die Löschung durch und hält
eine zweckgebundene Sperre für die weitere Verarbeitung vor.
`remove-channel` zieht die Freigabe zurück, beendet HUD-Auswahlen und
entfernt die kanalbezogenen Datensätze einschließlich der dazugehörigen
Registrierung und schützt gegen erneute Registrierung durch alte
Meldungen. Die lokale Entfernung löst im neuen Privacy-Verfahren
keinen automatischen externen Widerruf aus. Eine gesonderte
authentifizierte Recovery verarbeitet ausschließlich die dauerhaft
gebundene ursprüngliche Autorisierung.

Ein eingeschränkter Remote Receipt belegt nur die bestätigten
bekannten Access Tokens und gegebenenfalls das bekannte Abonnement.
Die vollständige externe Autorisierungsaufhebung bleibt
verification-required.

Ein dauerhafter Opt-out benötigt die numerische Twitch-ID und den
Sperrzweck. Diese Informationen bleiben getrennt vom gelöschten Chatbestand
und dienen nur der Durchsetzung der Sperre. Die Betreiberstelle prüft
weiterhin die Erforderlichkeit und bearbeitet eine verifizierte Bitte um
Aufhebung separat. Die Anwendung stellt dafür keinen öffentlichen
Eingriff bereit. Bereits auf HUDs angezeigte Nachrichten können außerhalb
des kontrollierten Gateway-Bestands liegen. Freitextbezüge, Protokolle,
Supportkopien, Infrastrukturanbieter und Sicherungen entsprechend dem
konkreten Antrag gesondert prüfen.
[Verfahren für Betroffenenanfragen](DATA-SUBJECT-REQUESTS.md)

## Fallbezogene Behandlung einer Sicherung

1. Nach Bereinigung des aktiven Bestands im geschützten Betriebsinventar
   feststellen, welche Sicherung noch betroffene Daten enthalten kann.
   Je Sicherung Kennung, Abschluss-UTC und Ablauf-UTC erfassen.
2. Sicherungen bis zur anwendbaren Löschung für die Wiederherstellung
   zweckgebunden, getrennt und zugriffsbeschränkt halten. Betroffene Daten
   für Support, Auswertung und normale Verarbeitung sperren. Den
   Regelablauf nach 14 Tagen überwachen. Besteht eine kürzere wirksame
   Löschpflicht oder kann eine betroffene Sicherung sicher ersetzt werden,
   die konkrete Entscheidung unverzüglich dokumentieren und ausführen.
3. Im **vom Anwendungsbackup getrennten** Wiederherstellungsregister eine
   minimale Liste führen. Fall-ID, verifizierte erforderliche
   Betroffenenkennung, Lösch-/Sperraktion und deren Zeitpunkt, betroffene
   Sicherungsreichweite, Bestätigung und Löschtermin genügen. Zugriffe
   beschränken. Ausweise, Nachrichteninhalte, Tokens und Credentials
   gehören nicht in dieses Register. Änderungen bis zum Ablauf aller
   betroffenen Kopien nachverfolgbar halten. Danach den Wiederherstellungs-
   eintrag löschen, soweit er keinem belegten weiteren Zweck dient.
   Eine aktive Opt-out-Sperre bleibt für ihre eigene Laufzeit getrennt
   erforderlich.
4. Den Betroffenen die erledigte Maßnahme, den Status noch isolierter
   Sicherungskopien und die tatsächliche bzw. vorgesehene Entfernung im
   Einzelfall transparent mitteilen. Backup-Ablauf und frühere,
   separat gelöschte Kopien im Fall bestätigen. Die vereinbarte Frist
   ist kein pauschaler Aufschub für Löschungen im laufenden Bestand.

Eine Sicherung wird erst als verwendbar geführt, nachdem Umfang,
Integrität und Wiederherstellbarkeit bestätigt sind. Kürzer aufbewahrte
Twitch-Daten vor der Übernahme in Betriebssicherungen rechtlich bewerten
und ihren Umfang soweit möglich begrenzen. Vor Ablauf einer benötigten
Wiederherstellungssicherung eine aktuelle, verwendbare Sicherung
bereitstellen. Fehler in der Sicherungskette unverzüglich eskalieren.
Eine alte Kopie erhält durch einen automatischen Ablauf keine verlängerte
Frist.

## Wiederherstellung mit Schutz vor Wiederaktivierung

1. Freigegebenes Wartungsfenster und geprüften Snapshot wählen. Vom
   Supervisor unbeabsichtigte Neustarts verhindern. Den derzeitigen
   Zustand, insbesondere den **aktuellen verschlüsselten Twitch-
   Tokenbestand und passenden Schlüssel**, unter bestehender
   Zugriffskontrolle schützen. Anwendungsdateien und Daten getrennt behandeln.
2. Die betroffene SQLite-Sicherung in einer geschützten, isolierten
   Staging-Umgebung öffnen. Kein öffentliches Routing und keine
   produktive Twitch-Verbindung für die Datenprüfung freigeben. Konsistenz
   und erforderlichen WAL-Zustand abgleichen. `PRAGMA integrity_check`
   und `PRAGMA foreign_key_check` gegen die Staging-Datenbank prüfen.
3. Das aktuelle unabhängige Wiederherstellungsregister und die noch
   geltenden Sperren gegen den historischen Snapshot abgleichen.
   Alle einschlägigen bestätigten Lösch-, Widerspruchs- und Sperraktionen
   auf den wiederhergestellten Datenstand anwenden. Zurückgesetzte
   Gerätewiderrufe und inzwischen gelöschte verifizierte Geräte,
   Kanalfreigaben, Sitzungen und Zustelldaten ebenfalls abgleichen.
   Nach Wiederherstellung eine reguläre Altersbereinigung nach den
   wirksamen Fristen durchführen. Bei fehlendem Register, nicht
   nachvollziehbaren Widerrufen oder unvollständiger Bereinigung bleibt
   der wiederhergestellte Bestand gesperrt.
4. Lokal prüfen, dass gelöschte Zeilen und offene Zustellungen fehlen,
   gesperrte Konten und Kanäle weder neu eingetragen noch ausgeliefert
   werden und Replay sie auslässt. Die alleinige Staging-Bereinigung kann
   einen Remote-Widerruf bei Twitch ausstehend lassen. Diesen
   Bereitstellungszustand getrennt protokollieren und anhand des aktuellen
   Autorisierungsbestands unter Betreiberkontrolle klären.
5. Den aktuellen produktiven Tokenbestand beibehalten. Ältere Token-
   Sicherungen können bereits ungültige oder inzwischen bewusst
   widerrufene Autorisierungen enthalten. Sind aktuelle Tokens
   unbrauchbar, ist eine gezielte Wiederautorisierung der betroffenen
   Konten ein gesonderter Vorgang. Andere gültige Konten erhalten.
6. Erst nach der Gegenprüfung den bereinigten Bestand im bestätigten
   Supervisor-Ablauf aktivieren. Vor Freigabe UTC-Zeitpunkt,
   verwendeten Snapshot, angewandte Maßnahmen, Prüfergebnisse und
   freigegebenen Zustand dokumentieren. Restkopien der Staging-
   Wiederherstellung kontrolliert auslaufen lassen oder löschen.
   [Deployment und Rollback](DEPLOYMENT-AND-ROLLBACK.md)


## Erweiterung des Privacy Journals

Der neue Entwicklungsstand ergänzt das dedizierte Journal
um privacy_remote_bindings.

Anwendungsrollback und Datenwiederherstellung sind getrennt
zu behandeln. Ältere Gateway-Builds können das erweiterte
Journal ablehnen.

Aktuelle Journal-Operationen, Autorisierungsbindungen,
Ausführungsabsichten und eingeschränkte Receipts dürfen nicht
durch unkontrolliertes Wiederherstellen eines älteren Journals
verloren gehen.

Die aktuelle verschlüsselte Bridge-Quarantäne, der Tokenbestand
und der zugehörige Schlüssel sind besonders zu schützen.

Bei nicht nachgewiesener Schema-Kompatibilität bleibt der
betroffene Dienst gestoppt. Eine Wiederherstellung älterer
Credentials oder gelöschter Daten ist kein regulärer
Anwendungsrollback.

Die integrierte Betriebsanleitung befindet sich unter
[RC6 Privacy Operator Acceptance](RC6-PRIVACY-OPERATOR-ACCEPTANCE.md).
