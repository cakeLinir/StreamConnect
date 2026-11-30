# Verzeichnis der Datenverarbeitungen

Interne Betreiberunterlage für Hundekuchenlive. Betreiber und Rechteinhaber
ist Justin Barth. Sitz und ladungsfähige Anschrift sind anhand des für
StreamConnect geltenden Impressums zu bestätigen. Datenschutzkontakt
ist privacy@hundekuchenlive.de. Der Betrieb prüft diese Unterlage vor der
rechtlichen Freigabe anhand der tatsächlichen Verarbeitung. Die
Rechtsgrundlagen sind Prüfpositionen. [Impressum](https://hundekuchenlive.de/impressum/) · [DSGVO, Art. 5, 6, 28, 30 und 32](https://eur-lex.europa.eu/eli/reg/2016/679/oj/deu/pdf)

| Verarbeitung und Betroffene | Daten, Quelle und Zweck | Speicherung und Empfänger | Prüfposition zur Rechtsgrundlage |
| --- | --- | --- | --- |
| Website, Download, Spielverbindung | IP-Adresse und Verbindungs- bzw. Anfragedaten von Besuchern und Nutzern. Auslieferung, Erreichbarkeit und Schutz des Dienstes. | Windows-VPS bei Hetzner in Nürnberg. Caddy-Zugriffslogs je aktivem Site-Scope prüfen. | Art. 6 Abs. 1 lit. b bei erforderlicher Dienstbereitstellung im Nutzungsverhältnis. Lit. f für Sicherheit und technische Stabilität nach Abwägung. |
| Gerätezulassung und Missbrauchsschutz | Zufällige Geräte-ID, Credential-Hash, Ausgabe-, Ablauf-, Nutzungs- und Widerrufszeitpunkte. IP-Adresse und Anfragezeitpunkte für Drosselung. | Gateway-SQLite und flüchtige Limiter. HUD-Ticket-Hash flüchtig. Windows-DPAPI schützt das Credential lokal für den aktuellen Benutzer. | Lit. b für die erforderliche Geräteauthentifizierung. Lit. f für die verhältnismäßige Missbrauchsabwehr und Bereinigung inaktiver Geräte. |
| Creator-Anmeldung und Kanalregister | Twitch-Code für den Login, validierte Twitch-ID und Login, Anzeigename, Owner-Zuordnung, Veröffentlichungsstatus und Zeitangaben. Sitzungstoken-Hash und OAuth-State. | Gateway-SQLite, flüchtiger OAuth-State und technische Cookies. Kommunikation mit Twitch. Authentifizierte Geräte erhalten freigegebene Kanal-ID und Namen. | Lit. b für die vom Creator gewählte Leistung, sofern die erforderliche Vertragsbeziehung besteht. Die technische Twitch-Berechtigung bestimmt den Zugriff. |
| Separate Twitch-Chat-Autorisierung | Twitch-ID, Login, Access- und Refresh-Token, Scopes und Zeitangaben für EventSub und Erneuerung. | Bridge; verschlüsselte Token-Datei (AES-256-GCM) mit getrennt verwaltetem Schlüssel. Twitch für Tokenprüfung, Erneuerung und Widerruf. | Lit. b für die angeforderte Funktion prüfen. Vertragliche Twitch-Bedingungen und danach verbleibende Daten gesondert bewerten. |
| Twitch-Chat und HUD | Bei Twitch bezogene Nachrichten, Channel- und Autoren-IDs, Login und Anzeigename, Zeitstempel, Fragmente und Erwähnungen, Abzeichen und Farben, Empfangs- und Zustellungskennungen, Status und Zeitpunkte. Dazu kurzlebige Puffer, Deduplizierungskennungen, Replay und ältere Ausschlussregeln. | Bridge, Gateway-SQLite und berechtigte HUDs. Unterrichtung auch für Zuschauer prüfen, deren Daten aus Twitch stammen. | Lit. f für minimalen, erwartbaren Betrieb eines freiwillig freigegebenen Kanal-HUDs prüfen. Einschließlich Interessenabwägung für Chatteilnehmer und erwähnte Personen, Minimierung, Nachweis der Twitch-Erlaubnis und Art. 14. |
| Betriebsdiagnose und Sicherung | Status-, Zeit- und Fehlerkennzahlen, bei einzelnen Meldungen Twitch- oder EventSub-Kennung. Gesicherte betriebsnotwendige Daten und Konfiguration für Wiederherstellung. | Zugriffsgeschützte Betreiberprotokolle und Sicherungen. Hetzner-eigene Backups und Snapshots laut Betreiber deaktiviert. Zugriff, Speichermedien und Unterauftragnehmer abgleichen. | Lit. f für Fehlersuche, Rechenschaft und Wiederherstellung prüfen. Inhalte, Zugriff und Fristen auf das Erforderliche begrenzen. |
| Support und Systemkommunikation | Kontaktadresse oder Discord-Identität, Fallinhalt, Nachrichtendaten, freiwillige Anhänge und Abschlusszeit. Systemnachrichten vom Betreiber über das dafür vorgesehene Postfach. | IONOS für E-Mail, Discord für dort geführten Support. Personenbezogene Anhänge in zugriffsgeschützter Fallablage, wenn erforderlich. | Lit. b für vertragsbezogene Anfragen, andernfalls lit. f für Support prüfen. Bei konkreten gesetzlichen Pflichten lit. c und jeweilige Vorschrift dokumentieren. |
| Datenschutzanfragen und Sperren | Fall-ID, Zeitpunkte, Art der Rechteanfrage, erforderliche Verifikation und Entscheidung. Persistente Sperre für Opt-out anhand minimaler Twitch-ID und Zweck. Eine befristete Wiederherstellungssperre im unabhängigen Fallregister schützt die Umsetzung über das Backup-Fenster. | Beschränkter Betreiberzugriff. Persistente Markierung in Gateway-SQLite, getrennte Fallverwaltung für Kommunikation und Restore-Kontrolle. | Lit. c i. V. m. einschlägigen DSGVO-Pflichten und lit. f für tatsächlich notwendige ergänzende Ausführung und Missbrauchsschutz prüfen. |

## Empfänger, Speicherorte und organisatorische Nachweise

- **Hetzner Online GmbH:** Server in Nürnberg. AVV laut Betreiber abgeschlossen. Aktuellen Geltungsbereich und Unterauftragnehmer anhand der Betreiberunterlagen abgleichen. [Hetzner-Datenschutzinformationen](https://docs.hetzner.com/de/general/company-and-policy/data-protection-at-hetzner/)
- **IONOS:** tatsächlicher E-Mail-Host. Vertragspartner, gebuchtes Mailprodukt, Auftragsverarbeitung, relevante Speicherorte, Sicherungs- und Papierkorbregeln bestätigen. IONOS beschreibt eine AVV-Regelung in seinen Vertragsunterlagen. Der konkrete Vertrag wurde für diese Unterlage nicht eingesehen. [IONOS-Informationen zum AVV](https://www.ionos.de/hilfe/index.php?id=3212)
- **Discord:** verwendete Support- und Distributionsplattform. Betreiber verarbeitet dort eingehende Supportfälle. Discord beschreibt eigene Zwecke und mögliche internationale Übermittlungen. Produkt-, Rollen-, Transfer- und Löschbedingungen für die tatsächlich verwendeten Serverfunktionen abgleichen. [Discord-Datenschutzinformationen](https://discord.com/privacy)
- **Twitch:** Quelle für Creator-Identität, Chatdaten und Autorisierung, Empfänger der OAuth-/EventSub-Kommunikation. Rollen, Zugriffe, Drittlandbedingungen und die Erlaubnis für die konkrete HUD-Weitergabe prüfen. [Entwicklervereinbarung](https://legal.twitch.com/legal/developer-agreement) · [Twitch-Datenschutzinformationen](https://legal.twitch.com/legal/privacy-notice)
- **Impressum4u:** Vertragsumfang für StreamConnect offen. Rolle und Datenverarbeitung erst nach Sichtung des tatsächlichen Vertrags ergänzen.

Für Drittlandübermittlungen die tatsächlich beteiligten Empfänger, Zugriffspfade
und jeweils einschlägige Grundlage oder Garantien nach Kapitel V dokumentieren.
Der Standort des VPS beschreibt den VPS. Discord, Twitch und der Mailbetrieb
sind anhand ihrer tatsächlichen Abläufe gesondert einzutragen.

Zugriff nach Zuständigkeit begrenzen. Für technische Betriebsaufgaben
Supervisor, verschlüsselte Tokenablage, lokale Betreiberverwaltung und
zugangsbeschränkte Sicherungsablage verwenden. Logs für die Fehlersuche
zweckgebunden halten. Änderungs- und Prüfstand im Betreiberbestand pflegen.
[Aufbewahrung und Wiederherstellung](DELETION-AND-RESTORE.md) · [Datenschutzanfragen](DATA-SUBJECT-REQUESTS.md)
