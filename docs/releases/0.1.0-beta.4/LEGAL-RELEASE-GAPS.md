# Rechtliche und organisatorische Freigabepunkte

**Status OPEN.** Hundekuchenlive hat Anbieter, Kontakte, Infrastruktur,
Bezugswege und Löschregeln benannt. Die Rechtsentwürfe und die
Einzelfallbewertung der Verarbeitung warten auf Freigabe.
[Nutzungsentwurf](../../../EULA.md) · [Datenschutzentwurf](PRIVACY-DRAFT.md)

## Bestätigte Betreiberangaben

| Bereich | Betreiberangabe |
| --- | --- |
| Betreiber und Rechteinhaber | Justin Barth, Geschäftsbezeichnung Hundekuchenlive. Die angegebene Impressumsseite war öffentlich erreichbar und nennt Justin Barth. |
| Kontakt | Support business@hundekuchenlive.de, Datenschutz privacy@hundekuchenlive.de, rechtliche Anfragen legal@hundekuchenlive.de, Systemnachrichten no-reply@hundekuchenlive.de. |
| Hosting | Hetzner Online GmbH, Standort Nürnberg. AVV laut Betreiber abgeschlossen. Hetzner-eigene Backups und Snapshots laut Betreiber deaktiviert. |
| E-Mail und Support | IONOS-E-Mail-Hosting. Hundekuchenlive-Discord und Supportadresse für Anfragen. |
| Autorisierte Vertriebskanäle | Eigene StreamConnect-Website und durch Hundekuchenlive autorisierte Discord-Dateianhänge für freigegebene Pakete. Drittanbieter-Modportale sind ausgeschlossen. |

[Impressum](https://hundekuchenlive.de/impressum/) · [StreamConnect-Website](https://streamconnect.hundekuchenlive.de) · [Discord](https://discord.hundekuchenlive.de)

## Prüfung vor der öffentlichen Freigabe

| Bereich | Offener Nachweis |
| --- | --- |
| Impressum4u und Anschrift | Das veröffentlichte Impressum nennt Impressum4u. Vertragsumfang für StreamConnect, die wirksam nutzbare Postanschrift und gegebenenfalls die Rolle des Anbieters bestätigen. |
| Datenschutzaufsicht | Geschäftsniederlassung des Verantwortlichen bestätigen. Für eine nichtöffentliche Stelle in Bayern ist das Bayerische Landesamt für Datenschutzaufsicht die Prüfposition. Der Serverstandort Nürnberg und eine Zustelladresse genügen für die Zuordnung nicht. Bei einer anderen Niederlassung die dort einschlägige Zuständigkeit prüfen. |
| Auftragsverarbeitung und Empfänger | Hetzner-Vertragsumfang und Unterauftragnehmer mit dem Betreiberbeleg abgleichen. Genaues IONOS-Produkt, Vertrag, AVV-Umfang und Speicher-/Löschverhalten prüfen. IONOS beschreibt die AVV-Einbindung allgemein. Die Angaben erlauben noch keine Bestätigung des konkreten Vertrags. |
| Twitch und Discord | Rollen, tatsächlich beteiligte Empfänger, Zugriffspfade, Länder und gegebenenfalls Garantien für Drittlandübermittlungen dokumentieren. Discord veröffentlicht eigene Angaben zu seinen Übermittlungen. Am 30.11.2026 gilt die Fassung vom 29.09.2025. Die auf der Hauptseite angekündigte Neufassung gilt ab 15.12.2026. Vor Veröffentlichung die dann wirksame Fassung prüfen. |
| Rechtsgrundlagen und Transparenz | Je Zweck Art. 6 DSGVO und bei lit. f eine nachvollziehbare Interessenabwägung abschließen. Die Information auch für Twitch-Chatteilnehmer ohne StreamConnect-Konto nach Art. 14 prüfen. Technische OAuth-Freigabe und rechtliche Grundlage getrennt beurteilen. |
| Betroffenenrechte und Betrieb | Zuständigkeit und sichere, fallbezogene Ablage aktivieren. Verifikation, Löschung, Auskunft, Sperrung, Empfängermitteilung und Restore-Kontrollen organisatorisch erproben. Den tatsächlichen Umfang von Proxy-Logs, Supportablagen, Sicherungen und deren Löschung bestätigen. |
| Textfreigabe und Distribution | Gültigkeitsbeginn und veröffentlichte Fassungen festlegen. Rechte und Bedingungen für Client, Spielreferenzen und Verwendung des Twitch-Chats in den HUDs festhalten. Ausdrückliche rechtliche Freigabe und getrennte Release-Entscheidung stehen aus. |

[DSGVO, Art. 5, 6, 12–14, 19, 28, Kapitel V und Art. 77](https://eur-lex.europa.eu/eli/reg/2016/679/oj/deu/pdf) · [BayLDA-Zuständigkeit](https://www.lda.bayern.de/de/aufgaben.html) · [IONOS-AVV](https://www.ionos.de/hilfe/index.php?id=3212) · [Hetzner-Datenschutzinformationen](https://docs.hetzner.com/de/general/company-and-policy/data-protection-at-hetzner/) · [Discord-Fassung seit 29.09.2025](https://discord.com/terms/privacy-policy-september-2025) · [Discord-Fassung ab 15.12.2026](https://discord.com/privacy)

## Twitch-Vorgaben für diesen Dienst

Die offizielle Entwicklervereinbarung wurde am 30. November 2026 geprüft.
Teil VI und Schedule 1 C betreffen Zweckbindung, zulässige Offenlegung,
Speicherung und Löschung von Twitch-Daten, unter anderem nach Widerruf,
Berechtigungsreduktion oder Anfrage. Schedule 1 D.2 verlangt für Chat
eine Bearbeitung von Aufbewahrungs-Opt-outs und Löschanfragen sowie eine
Möglichkeit, die Chatkommunikation im Dienst zu unterbinden. Das HUD empfängt
Twitch-Chat. Die betriebliche Sperre betrifft daher den StreamConnect-
Empfangspfad, die Speicherung und Weiterleitung. [Twitch Developer Services Agreement](https://legal.twitch.com/legal/developer-agreement)

**Offen vor der Freigabe:** Die Cache-Regel von Schedule 1 C nennt
24 Stunden und knüpft diese Alternative an Bedingungen einschließlich
des Ausschlusses weiterer Weitergabe. Der Versand an HUDs, die
Speicherung autorisierter privater Kanäle, die knapp über 24 Stunden
hinaus mögliche physische Verfügbarkeit bis zum nächsten Bereinigungslauf,
die sieben Tage gespeicherten Deduplizierungskennungen und etwaige
Twitch-Daten in Betriebssicherungen benötigen eine konkrete Prüfung.
Die Produktivmessung 24 Stunden / 7 Tage / 60 Minuten belegt die
technische Konfiguration. Sie belegt keine Zustimmung zu diesem
Verwendungs- oder Distributionsmodell. Bei ausstehender Erlaubnis oder
anderen Bedingungen Umfang und Laufzeiten vor Freigabe anpassen.
[Twitch Developer Services Agreement, VI und Schedule 1 C/D.2](https://legal.twitch.com/legal/developer-agreement)

### Vertragsanfrage bei Twitch Support

| Feld | Stand |
| --- | --- |
| Fallnummer | `10714963` |
| Betreff | Developer Services Agreement Clarification – HKC StreamConnect |
| Automatische Eingangsbestätigung | Empfangen am 30.11.2026 um 06:05 Uhr MEZ |
| Status | `AWAITING_TWITCH_RESPONSE` |

Die Anfrage betrifft die Weitergabe von Twitch-Chat an externe HUD-Nutzer,
die temporäre Speicherung, Replay, Deduplizierung, Betriebssicherungen
und gegebenenfalls erforderliche zusätzliche Genehmigungen.

Die automatische Eingangsbestätigung belegt den Eingang der Anfrage.
Eine inhaltliche Antwort, eine Genehmigung und eine rechtliche Freigabe
stehen aus. Eine interne Weiterleitung an Developer Relations oder Legal
ist bislang unbestätigt. Phase 8.5 bleibt gesperrt.

Die vollständigen Datenflüsse und Prüfpositionen sind im internen
[Verzeichnis der Datenverarbeitungen](PROCESSING-INVENTORY.md)
beschrieben. Regeln, technische Nachweise und Betriebsschritte stehen
im [Löschkonzept](DELETION-AND-RESTORE.md) und im
[Verfahren für Betroffenenanfragen](DATA-SUBJECT-REQUESTS.md).
