# HKC StreamConnect - Known Limitations

Release: 0.1.0-beta.1

## Beta status

This is a beta release candidate.

Local functional acceptance has been completed.
Production acceptance remains outstanding.

## Compatibility

The client was tested with 7 Days to Die
3.4.0 (b10) on Windows.

Compatibility with other game versions, operating
systems and third-party mods is not established.

Easy Anti-Cheat must be disabled.

## Performance

The configured connection limits are not a guarantee
of supported concurrent production workload.

A full production-scale load test and absolute
maximum memory measurement have not been completed.

The 48-hour session expiry callback was tested
using an accelerated timer.

A continuous real-time 48-hour soak test has
not been completed.

## Reconnection

Automatic reconnection was observed during local
in-game testing.

Automatic C# client recovery specifically after
the server's session-capacity close code 1013
has not been separately established.

## Message delivery

Delivery acknowledgements confirm the implemented
Gateway-to-HUD acknowledgement mechanism.

They do not guarantee that a human has read a
message.

Message replay is subject to channel selection,
authorization, publication generation, retention
and delivery state.

Messages received while a channel was deselected
were not subsequently displayed in the completed
local channel-selection acceptance test.

## Availability

The service depends on Twitch, network connectivity,
valid OAuth authorization and backend availability.

The production domain and public deployment must
be verified before distribution.

## Security

A final dependency vulnerability review and
artifact content review remain pending.

The implementation must not be described as
independently audited or guaranteed secure.

## Release packaging

The backend archive does not contain node_modules,
PM2 or Caddy.

The client archive contains only the mod DLL
and ModInfo.xml.

The release archives do not intentionally contain
local credentials or persistent runtime databases.

Final content verification remains outstanding.
