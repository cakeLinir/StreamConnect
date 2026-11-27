# HKC StreamConnect client installation

## Requirements

- Windows.
- 7 Days to Die 3.4.0 (b10).
- Easy Anti-Cheat disabled.
- An authorized StreamConnect Gateway and an already registered device.

## Install

1. Close the game.
2. Extract `HKC-StreamConnect-0.1.0-beta.3.zip`.
3. Back up the existing `<game>\Mods\HKC_StreamConnect` folder, if present.
4. Copy the package's `HKC_StreamConnect` folder into
   `<game>\Mods\HKC_StreamConnect`. It must contain
   `HKC.StreamConnect.Client.dll` and `ModInfo.xml`.
5. Leave local settings and device credentials outside the mod folder. Do not
   copy them into the package or replace them during installation.
6. Start the game with Easy Anti-Cheat disabled. Open the StreamConnect menu
   with F8 and confirm the client version is `0.1.0-beta.3`.

The installer does not change the Gateway, game resolution, local settings, or
device credentials. The existing [LICENSE](../../../LICENSE) and component
notices apply; this guide grants no additional rights.
