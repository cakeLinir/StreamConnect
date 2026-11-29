# Roadmap der HKC StreamConnect Community Edition

Die Entwicklung zielt auf das kostenlose Community-Gesamtrelease
`0.1.0-beta.4`. Die Integration führt den finalen Beta.3-Client und den bereits
produktiven Beta.2.2-Bridge-Hotfix zusammen. Gateway-Geräteauthentifizierung,
HUD-Tickets, Kanalberechtigungen und beide Twitch-OAuth-Flows bleiben Teil des
Betriebs.

## Versionen des Release Candidates

| Komponente | Version | Grundlage |
| --- | --- | --- |
| 7 Days to Die Client | `0.1.0-beta.4` | Beta.3-HUD plus begrenzte Diagnosewarteschlange und neue Versionskennung |
| Gateway | `0.1.0-beta.4` | Community-Zugriff, Kapazitäts- und Zustellschutz sowie Produktseite |
| Bridge | `0.1.0-beta.2.2` | Produktiver Twitch-Token-Lifecycle und getrennte EventSub-Sitzungen |
| Shared Contracts | `0.1.0-beta.2` | Bestehender Protokollvertrag v1 |
| Protokoll | `1` | Bestehendes Nachrichtenformat |
| Gesamtrelease | `0.1.0-beta.4` | Zielversion der Community Edition |
| Release Candidate | `0.1.0-beta.4-rc.1` | Lokale Paketierung |

## Beta.4

| Phase | Ziel | Inhalt |
| --- | --- | --- |
| 8.1 | Community-Integration | Beta.3-Client und Beta.2.2-Bridge integrieren, aktuelle Produktdokumentation auf kostenlose Nutzung umstellen und die gemeinsame Basis lokal prüfen. |
| 8.2 | Community-Zugriff und Betriebssicherheit | Authentifizierten kostenlosen Zugriff, Geräteschutz und Kanalrechte lokal geprüft. Kapazitätsgrenzen und Betriebsdiagnose dokumentiert. |
| 8.3 | Distribution und Produktdokumentation | Produktseite, lokale RC-Pakete und Prüfsummen sowie Installations-, Update- und Betreiberunterlagen vorbereiten. |
| 8.4 | Integrierte Release-Abnahme | Den paketierten Release Candidate prüfen und die offenen Abnahmefälle für Langzeitbetrieb sowie Gateway-ACK unter Last klären. |
| 8.5 | Beta.4 Community-Release | Nach dokumentierter Abnahme und Freigabe durch den Produkteigentümer die Community-Version bereitstellen. |

## Abnahmestand

Laut produktivem Funktionstest sind EventSub-Verbindung, Empfang im eigenen
Twitch-Chat und im zweiten Twitch-Chat im HUD bestätigt. Eine erneute
Twitch-Autorisierung war dabei nicht erforderlich. Im übermittelten Bericht
sind zwei produktiv protokollierte Token-Erneuerungen für die Bridge
`0.1.0-beta.2.2` festgehalten. Die vollständige Langzeitabnahme steht noch aus.
Das Verfahren zur Langzeitabnahme steht in den
[Beta.2.2-Betriebshinweisen](./releases/0.1.0-beta.2.2/DEPLOYMENT-AND-ROLLBACK.md).

Der Gateway-ACK-Lastfall aus Beta.2.2 wird für die Release-Abnahme separat
geführt. Einzelne Läufe endeten mit `Timeout: persisted ACK batch`.
Die [ACK-Untersuchung](community/GATEWAY-ACK.md) dokumentiert die lokalen
Vergleichsläufe und die verbleibende Unsicherheit.

Der Produkteigentümer muss die Nutzungsbedingungen vor der Veröffentlichung
freigeben. [Entwurf der Nutzungsbedingungen](../EULA.md)

Die [Release-Übergabe](./releases/0.1.0-beta.4/RELEASE-READINESS.md)
beschreibt die Pakete, die Freigabepunkte und die Voraussetzungen für Phase 8.4.

## Vorgemerkte Folgereleases

- Beta.5 umfasst Geräteportal, webbasierte Filterverwaltung und umfangreiche
  Administration.
- Beta.6 umfasst Installer und automatisches Update-System.

Die frühere kommerzielle Roadmap ist im historischen Entwicklungsbranch
`feature/device-and-license-management` am Commit
`4e8e386ddc1d084b20b906df39ee210eeaff18c4` unter
`docs/architecture/licensing/IMPLEMENTATION-ROADMAP.md` erhalten.
