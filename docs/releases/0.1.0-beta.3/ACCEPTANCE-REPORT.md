# HKC StreamConnect 0.1.0-beta.3 final acceptance report

**Internal release record. Not included in the client distribution package.**

## Tested artifact and manual acceptance

The product owner reports that release candidate package
`HKC-StreamConnect-0.1.0-beta.3-rc.1.zip` was installed and executed in the
actual game client. The ZIP and DLL checksums were confirmed, and no duplicate
client installation was found.

- ZIP SHA-256:
  `ED1B282C2B50540DC9ECDB15405AD55DBA82BFD9D55D4A4A7DB6B8B4243CE51E`
- DLL SHA-256:
  `EA432D27D4718CCE7FDF33A1C721519CB161DF8190B379655C5033A385D87A37`
- ModInfo SHA-256:
  `867523E567C699661E2FF1D9A09733316AF523C28C93FF6121FE89A0EBC99C69`
- Assembly identity:
  `HKC.StreamConnect.Client, Version=0.1.0.0, Culture=neutral, PublicKeyToken=null`
- The product owner reports all **11/11** settings files were backed up and
  verified before updating.
- Device credentials and the production backend were reported unchanged.
- Actual game session: **2026-11-27 05:09:31–05:10:55** (local time).
- The product owner gave an overall positive manual functional acceptance.
  No individual manual criteria are claimed as separately confirmed here.

The product owner reports no matches for the 11 checked exception categories
in the final game log. The individual categories were not supplied for this
record.

## Update persistence

The reported file comparison was verified against the read-only pre-update
backup and current local settings:

| File | Result |
| --- | --- |
| `config.json` | 5/5 properties unchanged; SHA-256 identical |
| `filters.json` | 8/8 properties unchanged; SHA-256 identical |
| `hud-settings.json` | 18/19 properties unchanged |
| **Total** | **31/32 properties unchanged** |

The personal filters survived the actual DLL exchange byte-for-byte. The only
changed HUD property was `HudVisible`: `false` before the update and `true`
afterward.

### HudVisible investigation

Both examined settings documents use `SettingsVersion: 1`; the general config
uses `ConfigVersion: 4`. The saved `HudVisible` property is present in both
documents and differs only in value.

`StreamConnectConfig.Load()` loads the valid HUD settings document and applies
its `HudVisible` value. The field initializer (`true`) is a default for a
missing value/document, not an override of a valid stored value. The load path
does not call `Save()` for this config unless a general/settings migration or
missing general config requires it.

The source contains explicit UI mutation paths: the settings-tab toggle and
the confirmed appearance-default action. `StreamConnectHud.ToggleVisibility()`
and `StreamConnectGatewayClient.SetHudVisible()` also assign the property,
but no in-repository call sites for those methods were found. The available
evidence does not show an initialization path changing a valid stored
`false` to `true`, nor does it establish a user interaction as the cause.
Therefore the `HudVisible` difference remains unexplained and is documented as
a limitation, not a proven software defect or confirmed user action.

## Automated and build verification

- Client logic and persistence suite: **7,170 assertions passed**.
- Backend `npm run test:release`: shared, bridge, and gateway builds and
  workspace type-check passed; **60/60 tests passed**, 0 failed, 0 not
  executed.
- Client Release build against the installed 7 Days to Die managed
  assemblies: **0 errors**, **3 MSB3277 warnings**.
- The final tested binary identities are recorded above. The final package
  must use those same tested `HKC.StreamConnect.Client.dll` and `ModInfo.xml`
  files without rebuilding.
- Final distribution archive:
  `HKC-StreamConnect-0.1.0-beta.3.zip`
  SHA-256:
  `5A83947FC46B9287A5C9FBD7DAC5CCB06EDB1A8A6C4CB1A4DC1729BCF9957B5C`.
- The package contains the exact RC.1 DLL and ModInfo hashes recorded above.
  The original RC.1 archive remains unchanged.

## Operational and release scope

The Beta.3 client uses the existing Gateway protocol and does not require a
production backend deployment. The owner reported the production backend and
device credentials unchanged during the client update.

The automated EventSub application health check remains `UNKNOWN`, although
actual multi-account operation was previously accepted. A complete hardware
acceptance of every preview resolution was not performed. The repository's
existing LICENSE remains authoritative; this report grants no distribution
rights.
