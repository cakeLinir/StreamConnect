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
| 8.2 | Community-Zugriff und Betriebssicherheit | Zugang für die Community vorbereiten, Geräteschutz und Kanalberechtigungen prüfen sowie Betriebsmonitoring und Wiederherstellung bewerten. |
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

Der aus Beta.2.2 übernommene Gateway-Lastfall
`tests/gateway/hud-memory-continuous-ack-runtime.mjs` ist offen. Der
dokumentierte Lauf brach mit `Timeout: persisted ACK batch` ab. Weitere
ACK-Tests decken andere Szenarien ab. Für den Release Candidate steht eine
vollständige Abnahme dieses Lastfalls aus.

Der Produkteigentümer muss die Nutzungsbedingungen vor der Veröffentlichung
freigeben. [Entwurf der Nutzungsbedingungen](../EULA.md)

## Vorbereitung für Phase 8.2

- Den lokal geprüften Phase-8.1-Commit als Basis verwenden und den Startauftrag
  des Produkteigentümers abwarten.
- Für die Prüfung des Community-Zugriffs eine isolierte Testumgebung mit
  vorhandenen Geräte-Credentials, zwei getrennten Twitch-Testkonten sowie
  einem privaten und einem öffentlichen Testkanal vorsehen.
- Die vorhandenen Nachweise zu Twitch-Refreshs und den offenen Gateway-ACK-Fall
  als Ausgangslage für die Betriebsprüfung erfassen.

## Vorgemerkte Folgereleases

- Beta.5 umfasst Geräteportal, webbasierte Filterverwaltung und umfangreiche
  Administration.
- Beta.6 umfasst Installer und automatisches Update-System.

Die frühere kommerzielle Roadmap ist im historischen Entwicklungsbranch
`feature/device-and-license-management` am Commit
`4e8e386ddc1d084b20b906df39ee210eeaff18c4` unter
`docs/architecture/licensing/IMPLEMENTATION-ROADMAP.md` erhalten.
