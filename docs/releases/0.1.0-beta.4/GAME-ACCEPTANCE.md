# Abnahme in 7 Days to Die 3.4 (b10)

**Status OPEN.** Die Spielinstallation und die Unity-Einstellungen des laufend
genutzten Windows-Profils wurden bei der automatisierten Abnahme nicht
geändert. Eine Kopie der Programmdateien hätte weiterhin denselben
benutzerspezifischen Unity-Pfad verwendet. `-UserDataFolder` isoliert
Spielstände und das dafür konfigurierte Mod-Verzeichnis. StreamConnect
speichert Einstellungen und Windows-geschützte Geräte-Credentials separat in
`Application.persistentDataPath/HKC_StreamConnect`. [Unity-Datenpfad](https://docs.unity.com/en-us/engine/6000.0/script-reference/unityengine/application/persistentdatapath) · [Spiel-Datenpfad](https://support.7daystodie.com/hc/en-us/articles/48520694260628-Locating-or-moving-your-save-file)

## PowerShell-Ablauf für den Produkteigentümer

Den [lokalen RC-Testdienst](LOCAL-INTEGRATION-ACCEPTANCE.md) zuerst starten.
Die Tests verwenden HTTP/WebSocket auf Loopback und synthetische EventSub-Konten.
Für die Zählung der Geräte während der drei Spielstarts keine weiteren
Clients registrieren und den Testdienst zwischen den Starts laufen lassen.
Beende Spiel und Launcher. Starte das Skript aus dem Community-Worktree in
PowerShell 7.3 oder neuer unter demselben Windows-Konto, das die Mod ausführt.
Für den geplanten Dateiaustausch ist Schreibzugriff auf den Spielordner
erforderlich. Der Lauf startet das Spiel mit deaktiviertem EAC und separatem
Spieldatenpfad. Falls der Start Steam erfordert, Steam vor dem Lauf öffnen.

```powershell
$beta3 = 'C:\Users\hunde\Documents\GitHub\StreamConnect\.release\HKC-StreamConnect-0.1.0-beta.3.zip'
$gameCheck = './docs/releases/0.1.0-beta.4/Invoke-ManualGameAcceptance.ps1'

# Vorprüfung auf beiden unveränderten ZIPs, ohne Spielstart oder Dateiaustausch.
& $gameCheck -Beta3Zip $beta3

# Bewusst erst nach Bereitschaft des lokalen Testdiensts ausführen.
& $gameCheck -Beta3Zip $beta3 -Execute
```

Das Skript verschiebt das vorhandene `Mods`-Verzeichnis und den
StreamConnect-Datenordner vorübergehend in gleichrangige Sicherungen.
Für den Test werden ausschließlich die verifizierten DLL- und ModInfo-Dateien
eingesetzt. Die neu angelegten Spielstände liegen im Arbeitsordner des Tests.
Das Testprofil wechselt zwischen dem Neuinstallations- und dem Update-Fall.
Das Spiel nach jedem Abschnitt regulär beenden.

Das Skript setzt die beiden Originalordner nach dem Lauf zurück. Der Export
der vorhandenen HKCU-Spielpräferenzen stellt deren bisherige Werte beim Import
wieder her. Neu angelegte Registry-Werte werden dabei nicht entfernt.
Bei einem Abbruch das Spiel vollständig schließen und das vom Skript
angezeigte Journal verwenden. Testdateien bleiben zur Auswertung erhalten.
Die Datei `device-counts.json` enthält die Bestandszahlen des lokalen
Gateways zu Beginn und nach den drei Spielstarts.

```powershell
$journal = Read-Host 'Zuvor ausgegebener vollständiger Pfad zu restore.json'
& $gameCheck -RestoreJournal $journal
```

## Im gestarteten Spiel prüfen

| Lauf | Abnahme und Beleg |
| --- | --- |
| `01-rc1-neu` | Spielanzeige `V 3.4 (b10)`, EAC aus, Mod erkannt. Das Spiellog zeigt erfolgreiche Initialisierung und keine Lade- oder Initialisierungsfehler. In F8 → Verbindung erscheint Client `0.1.0-beta.4`. Im frischen Testprofil entsteht genau eine geschützte Credential-Datei, das Gateway registriert ein Gerät, stellt ein Ticket aus und führt die Sitzung bis `connection.ready`. |
| `01-rc1-neu` | In F8 den öffentlichen Testkanal wählen. Ein synthetisches Ereignis im Testdienst senden und den sichtbaren HUD-Text sowie das persistierte ACK im Testdienst zuordnen. Privaten Kanal und dessen Nachrichten ausschließen. Die Darstellung ändern und Bot-, Befehls- und Wortfilter je an- und ausschalten. HUD-Anzeige, Menünavigation und erneuten Start prüfen. |
| `02-beta3-vor-update` | In F8 Version `0.1.0-beta.3` und Verbindung bestätigen. Das repräsentative Profil hat ein unsichtbares HUD, Position 19/27, Größe 47/33, Schriftgröße 19, Deckkraft 44 und ausgewählten Kanal 810041. Filter und angezeigte Werte dokumentieren. Das Gerät erzeugt sein eigenes Test-Credential. |
| `03-rc1-nach-update` | Ausschließlich die Mod-Dateien wurden ausgetauscht. Client `0.1.0-beta.4`, Ticket und Gateway-Verbindung prüfen. Keine Bedienelemente verändern, bis die Werte miteinander verglichen wurden. Gateway-URLs, Kanalwahl, HUD-Sichtbarkeit, Position, Größe, Schrift, Deckkraft und Filter prüfen. Der Gerätebestand in der isolierten Datenbank darf zwischen diesem und dem vorigen Start nicht steigen. |
| Wiedereinsetzen | Das Skript stellt die ursprünglichen Ordner wieder her. Die Snapshots `02-beta3-vor-update` und `03-rc1-nach-update` enthalten die tatsächlichen drei JSON-Dateien und deren Hashes. Sie enthalten den Hash der verschlüsselten Credential-Datei. Bei Abweichungen das betroffene JSON-Feld, die vorgenommene Benutzeraktion und das zugehörige Log-Zeitfenster dokumentieren. |

Für Testnachrichten und Status siehe [lokale Chatintegration](LOCAL-INTEGRATION-ACCEPTANCE.md).
Die Creator-Verknüpfung im Client für diesen lokalen Durchlauf geschlossen
lassen. Sie verweist auf den öffentlichen Dienst. Die Laborskripte liefern
die simulierten Chat-Ereignisse.
Zur Abnahme genügen Zeitfenster, beobachtete Statuswechsel, Datei-Hashes und
bereinigte Fehlerzeilen. Private Spiellogs, Geräte-Credentials und Token
gehören außerhalb des Abnahmeberichts.
