# Lokale Prüfung von 0.1.0-beta.4-rc.2

Paketquellstand `bc95acb51218a7c2083dd267849bdb5267e121ea` auf
`feature/community-edition`. RC.1 bleibt getrennt archiviert. RC.2
verwendet Gateway `0.1.0-beta.4-rc.2`, Bridge `0.1.0-beta.2.2`,
Shared `0.1.0-beta.2`, Client `0.1.0-beta.4` und Protokoll 1.

| Paket | SHA-256 |
| --- | --- |
| `public/HKC-StreamConnect-Client-0.1.0-beta.4-rc.2.zip` | `a9ca322b0e7dd1b021cc140cf24edc2cb407a38ba5890f06d67b24856d9e7685` |
| `operator/HKC-StreamConnect-Backend-0.1.0-beta.4-rc.2.zip` | `0f4a852feddd30db1515a46690ee0c486a141cb3a60e85d121333037641e9259` |
| `operator/maintenance/Invoke-RetentionCleanup.ps1` | `8844a2cc501ac45c1ef6be82527fbd4528622cd72e1d10edfb2d6318c4e38d0d` |

Die vollständige Prüfsummenliste und beide Manifeste liegen unter
`.release/0.1.0-beta.4-rc.2`. Die Mod-DLL und `ModInfo.xml` wurden
bytegleich aus RC.1 übernommen. Alle Prüfsummen aus beiden Kandidaten
wurden vor der lokalen Integration geprüft.

## Paketprüfung

- Die Gateway-Module aus dem Betreiber-ZIP liefen auf einer frischen,
  isolierten Installation der dokumentierten Backend-Basis
  `b0ab72efe2198657c15da7997b492d3f49236da5`. Jede eingesetzte Datei
  entsprach dem Deployment-Manifest.
- Die tatsächlich paketierte DLL bezog ein lokales HUD-Ticket und erzeugte
  in einem frischen Testprofil ein geschütztes Windows-DPAPI-Credential.
  Der authentifizierte HUD-Handshake blieb kompatibel. Der historische
  Spieltest bezog sich auf den bytegleichen Client am RC.1-Backend.
- Ein Opt-out entfernte gespeicherten Chat und die ausstehende Zustellung.
  Ein verspätetes ACK brach die Sitzung nicht ab. Nach Wiederverbindung
  erschien kein Replay. Ein späteres Ereignis desselben Autors wurde
  nicht gespeichert. Andere Autoren blieben zustellbar.
- Bei der Kanallöschung endeten HUD-Auswahl und EventSub-Verbindung.
  Die isolierte Twitch-Simulation bestätigte genau eine Abo-Löschung und
  einen Widerruf. Der betroffene Token verschwand aus dem verschlüsselten
  Testbestand. Die unabhängige Autorisierung blieb erhalten und lieferte
  weiterhin Chat mit persistiertem HUD-ACK. Der lokale Löschaufruf konnte
  wiederholt werden. Der öffentliche Owner-Port hatte keinen Admin-Pfad.
- SQLite meldete `integrity_check = ok` und keine Fremdschlüsselverletzungen.
  Der gesamte Lauf verwendete synthetische Daten und isolierte Loopback-Dienste.

Das unveränderte Bridge-Logging bezeichnet positive Gateway-Quittierungen
als Persistenz. Bei einem absichtlich verworfenen Ereignis bestätigt RC.2
damit die Verarbeitung durch das Gateway. SQLite und Gateway-Zustellzähler
sind für den Schreibnachweis maßgeblich.

## Gezielte Regression

Build und Typecheck waren erfolgreich. 27 fokussierte Gateway-/Bridge-Tests
bestanden. Darunter waren die 365-Tage-Grenze, aktive Geräte ohne
Credential-Verlängerung, Transaktionsrücknahme bei Fehlern, wiederholte
Bereinigung, alte Credentials und Bridge-Tokenrotation. 22 Portaltests
einschließlich des tatsächlichen RC.2-Client-Downloads bestanden.
Die Windows-Wartung bestand 17 isolierte Prüfungen einschließlich
aktiver Log-Handles, Alter, Fremdpfade, Sicherungsschutz und Fehlerfällen.

[Windows-Installationsblöcke](RETENTION-OPERATIONS.md) ·
[Betroffenenanfragen](DATA-SUBJECT-REQUESTS.md) ·
[Readiness-Matrix](RELEASE-READINESS.md)
