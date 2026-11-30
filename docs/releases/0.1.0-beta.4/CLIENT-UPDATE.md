# HKC StreamConnect von Beta.3 auf Beta.4 aktualisieren

Diese Anleitung gilt für den Wechsel vom Client **0.1.0-beta.3** auf **0.1.0-beta.4**. Das Kandidaten-ZIP ist **0.1.0-beta.4-rc.2** gekennzeichnet. Die öffentliche Freigabe steht aus. Wer den paketierten Beta.4-Client aus RC.1 verwendet, kann dessen identische DLL für RC.2 weiterverwenden.

## Sicherung und Update

1. Beende 7 Days to Die. Sichere den bisherigen Ordner `<Spielverzeichnis>\Mods\HKC_StreamConnect` an einem Ort außerhalb der Spiel-Mod-Verzeichnisse.
2. Sichere optional den Benutzerdatenordner `HKC_StreamConnect` in `Application.persistentDataPath` des Spiels. Das ist der benutzerspezifische Datenpfad, den das Spiel beim Start verwendet. Darin liegen `config.json` (Dienstadressen und Kanalauswahl), `hud-settings.json` (HUD-Darstellung), `filters.json` (persönliche Filter), vorhandene `.bak`-Dateien sowie `credentials`. Behandle die Sicherung vertraulich. Die Geräte-Zugangsdaten sind an den Windows-Benutzer und die konfigurierten Dienstadressen gebunden.
3. Prüfe und entpacke das autorisierte Beta.4-ZIP wie in der [Installationsanleitung](CLIENT-INSTALLATION.md) beschrieben. Ersetze im bestehenden Mod-Ordner ausschließlich `HKC.StreamConnect.Client.dll` und `ModInfo.xml` durch die beiden neuen Dateien aus `HKC_StreamConnect`.
4. Starte das Spiel unter demselben Windows-Konto und mit deaktiviertem EAC. Prüfe über **F8 → Verbindung** die Client-Version **0.1.0-beta.4** und den Gerätestatus. Prüfe anschließend deine Kanalauswahl, Sichtbarkeit und Einstellungen des HUDs sowie die Filter.

Die Geräte-Dateien, persönlichen Einstellungen und konfigurierten Dienstadressen bleiben am bestehenden Speicherort. Der Client nutzt weiterhin Konfigurationsversion 4 und Version 1 der separaten HUD- und Filterdateien. Ein bestehendes gültiges Geräte-Credential wird wiederverwendet. Eine bestehende Creator-Autorisierung kann weiter genutzt werden.

## Zurück auf Beta.3

Beende das Spiel und ersetze DLL und `ModInfo.xml` durch die beiden zusammengehörigen Dateien aus deiner Beta.3-Sicherung. Starte wieder mit deaktiviertem EAC und prüfe unter **F8 → Verbindung** die Version **0.1.0-beta.3** und den Gerätestatus. Beta.3 und Beta.4 verwenden dasselbe Einstellungsformat. Bewahre daher die aktuellen Einstellungen und Geräte-Dateien auch beim Rückwechsel am bestehenden Ort. Eine gesicherte Einstellungsdatei kannst du gezielt wiederherstellen, wenn du ihre Werte zurücksetzen möchtest.
