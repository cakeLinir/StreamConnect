# HKC StreamConnect - Client Installation

Release: 0.1.0-beta.1

## Requirements

- 7 Days to Die 3.4.0 (b10), the tested game version.
- Windows, the tested client platform.
- Easy Anti-Cheat disabled.
- A working network connection.
- An operational StreamConnect backend.

The production backend must be confirmed operational
before public client distribution.

## Installation

1. Close 7 Days to Die completely.
2. Obtain the official client release archive.
3. Verify the archive SHA256 checksum.
4. Locate the Mods directory in the game installation.
5. Back up any existing HKC_StreamConnect mod directory.
6. Extract the client archive into the Mods directory.
7. Confirm the directory structure shown below.
8. Start the game with Easy Anti-Cheat disabled.

Expected directory structure:

    Mods/
      HKC_StreamConnect/
        HKC.StreamConnect.Client.dll
        ModInfo.xml

Do not create an additional nested HKC_StreamConnect
directory.

Do not replace a loaded DLL while the game is running.

## First use

The client uses device-based authentication.

A Twitch account is not required merely to receive
chat from a publicly available channel.

Open the StreamConnect in-game settings menu.

After connecting to the backend, select an available
Twitch channel and enable the HUD.

Channel availability depends on the backend registry
and its publication and access policies.

The intended production service is:

    https://streamconnect.hundekuchenlive.de

Its production availability is not yet confirmed.

## HUD controls

The HUD can be enabled or disabled independently
of the selected channels.

Channels can be selected or deselected in the
in-game settings.

Disabling the HUD does not necessarily disconnect
the client from the backend.

Previously displayed messages may remain in the
HUD history until removed by normal client behavior.

## Updating

Close the game before replacing the mod files.

Back up the existing mod and local configuration.

Replace the old mod directory with the new release
directory rather than merging unrelated files.

Do not delete saved device credentials unless
a reset is specifically required.

## Uninstallation

Close the game and remove the HKC_StreamConnect
directory from the Mods directory.

Removing the mod does not automatically remove
local configuration or backend device records.

## Troubleshooting

If the HUD does not receive messages:

- Confirm that Easy Anti-Cheat is disabled.
- Confirm the supported game version.
- Confirm that the mod directory is correctly installed.
- Check the gateway connection state.
- Confirm that the desired channel is selected.
- Confirm that HUD visibility is enabled.
- Confirm that the backend and channel are available.

Never publish device credentials or private
configuration files when requesting support.
