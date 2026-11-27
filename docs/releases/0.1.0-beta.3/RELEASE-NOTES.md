# HKC StreamConnect 0.1.0-beta.3

Beta.3 is the Windows client release for 7 Days to Die 3.4.0 (b10). Easy
Anti-Cheat must be disabled.

The client adds responsive HUD configuration, preview sizing, precision
controls, local message filters, and persistent settings. Channel selection,
device authentication, Twitch connection, and the existing Gateway protocol
remain compatible. The client works with the production backend
`0.1.0-beta.2.1`; this client release does not require a backend update.

## Client features

- Configure HUD position, size, visibility, font, opacity, message display,
  and UI scale.
- Preview automatic, preset, or custom dimensions without changing the
  game's actual resolution or HUD screen bounds.
- Configure local command, bot, user, and word filters.
- Save general, HUD, and filter settings separately outside the mod folder.
  Config v3 settings migrate to config v4 and settings version 1.
- Restore appearance or filter defaults independently after confirmation.

## Installation

See [CLIENT-INSTALLATION.md](CLIENT-INSTALLATION.md). Back up the existing mod
and local settings before updating; see [CLIENT-UPDATE.md](CLIENT-UPDATE.md).

## Compatibility and notices

See [CONFIGURATION-REFERENCE.md](CONFIGURATION-REFERENCE.md) for the local
settings schema and recovery behavior. See [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md)
for the remaining validation caveats.

The existing [LICENSE](../../../LICENSE) and component notices govern use of this
software. This release adds no license grant or terms.
