# HKC StreamConnect unter Windows installieren

**Lokaler Release Candidate 0.1.0-beta.4-rc.2 für Client 0.1.0-beta.4.** Die öffentliche Freigabe steht aus. Für eine vorhandene Beta.3-Installation gilt die [Update-Anleitung](CLIENT-UPDATE.md).

## Voraussetzungen

- Windows und **7 Days to Die 3.4.0 (b10)**.
- Spielstart mit deaktiviertem Easy Anti-Cheat (EAC).
- Internetverbindung und ein erreichbarer, autorisierter StreamConnect-Dienst.

## ZIP installieren

1. Beende das Spiel. Verwende ein durch den Betreiber autorisiertes Client-Paket. Für diesen Kandidaten lautet der Paketname **HKC-StreamConnect-Client-0.1.0-beta.4-rc.2.zip**.
2. Vergleiche die SHA-256-Prüfsumme des ZIPs mit der Angabe der autorisierten Bezugsquelle. In PowerShell zeigt dir `Get-FileHash -Algorithm SHA256 .\HKC-StreamConnect-Client-0.1.0-beta.4-rc.2.zip` die Prüfsumme an.
3. Entpacke das ZIP. Öffne dein Spielverzeichnis. In Steam findest du es über **Eigenschaften → Installierte Dateien → Durchsuchen** oder im Spiel-Launcher unter **Tools**. [Spielverzeichnis im Launcher öffnen](https://support.7daystodie.com/hc/en-us/articles/48742752648212-Mod-Use)
4. Erstelle bei Bedarf den Ordner `Mods` im Spielverzeichnis. Kopiere aus dem ZIP den Ordner `HKC_StreamConnect` hinein. Danach liegen die Dateien an diesen Stellen.

   ~~~text
   <Spielverzeichnis>\Mods\HKC_StreamConnect\HKC.StreamConnect.Client.dll
   <Spielverzeichnis>\Mods\HKC_StreamConnect\ModInfo.xml
   ~~~

5. Öffne den Spiel-Launcher und deaktiviere **Easy Anti-Cheat** für diesen Spielstart. Starte das Spiel. Server, die EAC voraussetzen, sind für diese Sitzung ungeeignet. [Hinweise des Spieleherstellers zu EAC](https://support.7daystodie.com/hc/en-us/articles/48501759882004-EAC-Troubleshooting)

## Erster Start und Kanalauswahl

Der Client registriert das Gerät automatisch, wenn für den konfigurierten Dienst noch keine lokal gespeicherten Geräte-Zugangsdaten vorliegen. Die Geräteregistrierung ist kostenlos und erfordert kein Twitch-Konto und keine E-Mail-Verifizierung.

Drücke **F8**. Unter **Verbindung** siehst du den Gateway-Status, die Geräteauthentifizierung und die Client-Version **0.1.0-beta.4**. Sobald die Verbindung authentifiziert ist, kannst du im Tab **Kanaele** einen oder mehrere öffentlich freigegebene Twitch-Kanäle auswählen. Neue Nachrichten der ausgewählten Kanäle erscheinen im HUD.

## Eigenen Kanal verbinden

Öffne unter **Verbindung** das **Creator-Dashboard**, melde dich mit Twitch an und erteile separat die Chat-Berechtigung. Dein Kanal wird als privat registriert. Prüfe den Status von Chat-Autorisierung und EventSub im Dashboard. Schalte die öffentliche Freigabe ein, wenn der Kanal für registrierte StreamConnect-Geräte auswählbar sein soll.

## Anzeige und Filter einstellen

- **Darstellung** steuert Sichtbarkeit, Position, Größe, Schrift, Deckkraft und Anzeigedauer. Die Vorschau zeigt die Anordnung für die ausgewählte Vorschauauflösung.
- **Filter** blendet auf deinem Gerät nach Wunsch Befehle, bekannte Bot-Konten sowie Nachrichten mit bestimmten Nutzernamen, Wörtern oder Phrasen aus.
- Die Einstellungen liegen im benutzerspezifischen Spiel-Datenpfad unter `HKC_StreamConnect`. Die [Update-Anleitung](CLIENT-UPDATE.md) beschreibt, welche Dateien du sichern kannst.

## Hilfe bei Fehlern

- Fehlt das F8-Menü, prüfe Spielversion, EAC und die beiden Dateipfade. Der Mod-Ordner soll nur einmal installiert sein. Wenn F8 bei geöffnetem Menü nicht reagiert, verlasse zuerst das aktive Textfeld.
- Fehlt Chat, prüfe den Status im Tab **Verbindung**, die Kanalauswahl, die HUD-Sichtbarkeit und die Filter. Creator prüfen zusätzlich die öffentliche Freigabe und den EventSub-Status im Dashboard.
- Erscheint **Abgelehnt** in der Geräteauthentifizierung, behalte die Geräte-Dateien und wende dich an den Support. Bei einer vorübergehenden Drosselung mehrerer Geräte hinter derselben IP warte mindestens eine Minute vor einem neuen Versuch.
- Gib bei einer Support-Anfrage die Spielversion, Client-Version und die angezeigte Fehlermeldung an. Teile nur bereinigte Logauszüge. Halte Geräte-Dateien, persönliche Konfiguration, Chat-Inhalte und Twitch-Zugangsdaten vertraulich.

Für freigegebene Pakete sind die StreamConnect-Website und ausdrücklich autorisierte Discord-Dateianhänge die Bezugsquellen. Support erreichst du über business@hundekuchenlive.de oder im Hundekuchenlive-Discord. Datenschutzanfragen gehen an privacy@hundekuchenlive.de. [StreamConnect-Website](https://streamconnect.hundekuchenlive.de) · [Discord](https://discord.hundekuchenlive.de)
