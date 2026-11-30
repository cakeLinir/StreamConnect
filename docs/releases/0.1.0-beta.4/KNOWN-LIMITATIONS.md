# Bekannte Einschränkungen in 0.1.0-beta.4-rc.2

- Der Windows-Client ist für **7 Days to Die 3.4.0 (b10)** mit deaktiviertem Easy Anti-Cheat vorgesehen. Der Betreiber hat die manuelle Abnahme mit dem RC.1-Spielclient bestätigt. RC.2 verwendet dieselbe Client-DLL und hat zusätzliche Gateway-Prüfpunkte.
- Chatempfang setzt eine funktionierende Internet- und Dienstverbindung, ein gültig registriertes Gerät und einen für dieses Gerät zugänglichen Twitch-Kanal voraus. Leere Kanallisten sind möglich, wenn kein Kanal öffentlich freigegeben oder verfügbar ist.
- Bei mehreren gleichzeitigen Anmeldungen über dieselbe öffentliche IP kann der Dienst die Registrierung vorübergehend drosseln. Geräte-Credentials sind standardmäßig 365 Tage ab Ausstellung gültig. Abgelaufene oder widerrufene Credentials erfordern Klärung mit dem Support. Die automatische Wiederherstellung derselben Geräteidentität ist offen.
- Eine deaktivierte Chat-Autorisierung oder eine unterbrochene Twitch-Verbindung kann den Empfang vorübergehend unterbrechen. Creator sehen den verfügbaren Autorisierungs- und Verbindungsstatus im Dashboard.
- Ein Dauerlasttest der HUD-Empfangsbestätigungen hat in bisherigen Läufen zeitweise seine Testfrist überschritten. Der Betreiber akzeptiert den historischen sporadischen ACK-Timeout als Beta-Einschränkung und überwacht den Betrieb weiter. Die Ursache bleibt offen.
- Bei der Beta.3-Abnahme wurde in einem Vorher-Nachher-Vergleich eine ungeklärte Änderung der HUD-Sichtbarkeit festgestellt. Prüfe die Sichtbarkeit nach dem Update im Tab **Darstellung**.
- Beta.4 wird manuell per ZIP aktualisiert. [Update-Anleitung](CLIENT-UPDATE.md)
