# Roadmap der HKC StreamConnect Community Edition

Die Entwicklung zielt auf das kostenlose Community-Gesamtrelease
`0.1.0-beta.4`. Die Integration führt den finalen Beta.3-Client und den bereits
produktiven Beta.2.2-Bridge-Hotfix zusammen. Gateway-Geräteauthentifizierung,
HUD-Tickets, Kanalberechtigungen und beide Twitch-OAuth-Flows bleiben Teil des
Betriebs.

## Vorgesehene Versionen

| Komponente | Version | Grundlage |
| --- | --- | --- |
| 7 Days to Die Client | `0.1.0-beta.3` | Finaler Client mit HUD-Einstellungen und lokalen Filtern |
| Gateway | `0.1.0-beta.2` | Vorhandene Geräteauthentifizierung, Creator-Portal und Chat-Zustellung |
| Bridge | `0.1.0-beta.2.2` | Produktiver Twitch-Token-Lifecycle und getrennte EventSub-Sitzungen |
| Shared Contracts | `0.1.0-beta.2` | Bestehender Protokollvertrag v1 |
| Gesamtrelease | `0.1.0-beta.4` | Zielversion der Community Edition |

## Beta.4

| Phase | Ziel | Inhalt |
| --- | --- | --- |
| 8.1 | Community-Integration | Beta.3-Client und Beta.2.2-Bridge integrieren, aktuelle Produktdokumentation auf kostenlose Nutzung umstellen und die gemeinsame Basis lokal prüfen. |
| 8.2 | Community-Zugriff und Betriebssicherheit | Authentifizierten kostenlosen Zugriff, Geräteschutz und Kanalrechte lokal geprüft. Kapazitätsgrenzen und Betriebsdiagnose dokumentiert. |
| 8.3 | Distribution und Produktdokumentation | Autorisierte Bezugswege sowie die Installations- und Updatehinweise für die Distribution vorbereiten. |
| 8.4 | Release Candidate und Abnahme | Den vorgesehenen Release Candidate paketieren und die offenen Abnahmefälle für Langzeitbetrieb sowie Gateway-ACK unter Last klären. |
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

## Vorbereitung für Phase 8.3

- Den lokal geprüften Phase-8.2-Commit als Basis verwenden und den Startauftrag
  des Produkteigentümers abwarten.
- Paketumfang, autorisierte Bezugswege sowie Versionskennzeichnung und
  Prüfsummen der Community-Artefakte festlegen. Die Komponentenmetadaten
  dieser Entwicklungsphase entsprechen der Phase-8.1-Basis.
- Installations- und Rückrollhinweise für bestehende Geräte und den
  Nutzungsentwurf für die Freigabe vorbereiten. Den ACK-Lastfall und die
  produktive Langzeitbeobachtung in die Abnahme des Release Candidates
  übernehmen.

## Vorgemerkte Folgereleases

- Beta.5 umfasst Geräteportal, webbasierte Filterverwaltung und umfangreiche
  Administration.
- Beta.6 umfasst Installer und automatisches Update-System.

Die frühere kommerzielle Roadmap ist im historischen Entwicklungsbranch
`feature/device-and-license-management` am Commit
`4e8e386ddc1d084b20b906df39ee210eeaff18c4` unter
`docs/architecture/licensing/IMPLEMENTATION-ROADMAP.md` erhalten.
