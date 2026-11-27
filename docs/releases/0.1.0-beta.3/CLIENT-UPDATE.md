# HKC StreamConnect client update and rollback

## Before updating

1. Close 7 Days to Die.
2. Back up the existing `<game>\Mods\HKC_StreamConnect` folder.
3. Back up the local `HKC_StreamConnect` settings directory, including
   `config.json`, `hud-settings.json`, `filters.json`, and any `.bak` files.
   Keep device credentials protected and separate from the mod package.

## Update

Replace the client DLL and `ModInfo.xml` in the mod folder with the files from
the Beta.3 package. Do not delete or replace the local settings or credential
directories. The update does not require a Gateway, database, or Twitch
authorization change.

Beta.3 stores general settings in config v4 and HUD/filter settings in
separate version 1 files. During an upgrade from config v3, existing valid
separate files take precedence; missing files are migrated from the legacy
configuration. See [CONFIGURATION-REFERENCE.md](CONFIGURATION-REFERENCE.md).

## Rollback

1. Close the game.
2. Restore the backed-up mod folder.
3. If the previous client expects config v3, restore the pre-update
   `config.json` from the settings backup. Keep the existing device credential
   directory; do not overwrite it unless the device owner has deliberately
   selected a matching credential backup.
4. Start the game and confirm the previous client operates with its expected
   settings.

Do not mix an old client with only a config v4 file. Keep the backup and
Beta.3 `.bak` or `.corrupt.*` files until the update has been accepted.

The existing [LICENSE](../../../LICENSE) governs use of this software; these
update instructions add no license terms.
