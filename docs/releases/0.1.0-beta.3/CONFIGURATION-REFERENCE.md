# Beta.3 local configuration reference

The client stores settings under
`Application.persistentDataPath\HKC_StreamConnect`, outside the mod directory.
The exact Unity persistent-data root is chosen by the game installation.

## Files and versions

| File | Version | Contents |
| --- | --- | --- |
| `config.json` | `ConfigVersion: 4` | Gateway URL, device-auth base URL, channel selection, and general client configuration |
| `hud-settings.json` | `SettingsVersion: 1` | HUD position/size/visibility, font, opacity, message options, UI scale, and preview resolution |
| `filters.json` | `SettingsVersion: 1` | Command switches/prefixes, predefined bot filters, user blacklist, blocked terms, and matching mode |
| `credentials/` | Existing protected format | Existing device credential storage; not part of the new settings documents |

Tokens and device secrets are not serialized into the three JSON settings
documents. Do not copy the `credentials` directory into a release package or
share it.

## Backup and recovery

Successful file replacements use a temporary file in the same directory and
retain the previous valid version as `<file>.bak`. If the primary JSON is
corrupt and a valid backup exists, the backup is validated and restored; the
damaged original is retained as `<file>.corrupt.<id>`. If neither primary nor
backup validates, the client reports an error instead of silently replacing
settings with defaults.

Do not delete `.bak` or `.corrupt.*` files until the settings have been
verified and backed up.

## Config v3 migration

On the first Beta.3 load, each missing separate HUD/filter document is
migrated from the v3 `config.json`. A valid existing section file always takes
precedence over legacy values. Missing properties in a partial section file
receive that field's defined default; explicit `false` values and empty lists
are preserved. The general config is rewritten as v4 only after both settings
documents are saved and validated. Repeated starts do not re-import older
values over valid section files.

The migration does not remove local files. Back up the whole directory before
upgrading. A v3 client rollback requires restoring its pre-migration v3
`config.json`.

## Reset behavior

The appearance tab and filter tab provide separate reset actions. Each asks
for explicit confirmation. Appearance reset does not alter filters; filter
reset does not alter appearance, channel selection, Gateway settings, or
device credentials.
