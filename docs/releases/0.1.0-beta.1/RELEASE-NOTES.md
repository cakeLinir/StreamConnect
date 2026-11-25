# HKC StreamConnect

## Version 0.1.0-beta.1

Status: Locally validated beta release candidate.
Production deployment and final security review are pending.

HKC StreamConnect integrates Twitch chat into the
7 Days to Die client HUD.

## Compatibility

- Tested game version: 7 Days to Die 3.4.0 (b10).
- Easy Anti-Cheat must be disabled.
- Client validation was performed on Windows.
- Backend packaging was validated with Node.js 24.15.0
  and npm 12.0.2.

## Features

- Twitch chat integration using EventSub.
- In-game chat HUD.
- In-game HUD visibility controls.
- Twitch channel selection.
- Public and private channel publication controls.
- Device-based HUD authentication.
- Short-lived HUD authentication tickets.
- Encrypted backend Twitch token storage.
- Persistent SQLite message and delivery storage.
- Delivery acknowledgements and bounded retries.
- Pending-message replay with pagination.
- EventSub message deduplication.
- Configurable data retention.
- WebSocket connection and resource limits.
- Automatic HUD reconnection.

## Validation

The local release preparation completed:

- 58 automated regression tests.
- 49 corrected SQLite acceptance assertions.
- Real Twitch chat delivery to the running game.
- Channel deselection and restoration.
- HUD visibility controls.
- Automatic reconnection observed during local testing.
- Isolated backend dependency installation.
- Backend and client archive integrity verification.

These results do not constitute production acceptance.

## Release artifacts

| Artifact | Bytes |
|---|---:|
| HKC-StreamConnect-Backend-0.1.0-beta.1.zip | 156765 |
| HKC-StreamConnect-Client-0.1.0-beta.1.zip | 21258 |

### Backend SHA256

B8D2B6BF2436171CBB0D07A6E5EA03F308DE0DF6A63C39E1EB566B0D7B1AFF50

### Client SHA256

FAC20585BC2DEED287C22F757E566EB3AC697B11AF3C7B9B37573563E634B9B6

## Documentation

- [Client installation](CLIENT-INSTALLATION.md)
- [Backend deployment](BACKEND-DEPLOYMENT.md)
- [Security and privacy](SECURITY-AND-PRIVACY.md)
- [Known limitations](KNOWN-LIMITATIONS.md)
