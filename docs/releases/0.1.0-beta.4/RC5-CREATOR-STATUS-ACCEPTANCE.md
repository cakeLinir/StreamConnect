# RC.5 Creator Status Acceptance

Version: 0.1.0-beta.4-rc.5

## Backend acceptance

Gateway typecheck: PASS
Gateway build: PASS

HTTP integration:
- Existing scenarios: 18/18
- Creator status scenarios: 7/7
- Total: 25/25

The Creator status operation uses existing authenticated
device credentials.

Endpoint:
POST /api/v1/devices/pairing?operation=status

The status operation returns the device link state,
device name and exact pending-code validity.

No additional database schema migration is required.

## Client compatibility acceptance

The RC.5 client was compiled against the installed game
assemblies and locally installed.

Operator-confirmed game acceptance:

- PASS: F8 menu opens without errors.
- PASS: RC.5 version displayed.
- PASS: Existing device identity retained.
- PASS: Existing beta access confirmed.
- PASS: Unsupported Live Status handled correctly.
- PASS: Creator dashboard opens.
- PASS: Existing Creator pairing preserved.
- PASS: Twitch chat reception retained.
- PASS: Chat filters and HUD position retained.
- PASS: Menu close and reopen works.

Total: 10/10 compatibility checks.

Accepted client DLL SHA256:
F62DA7076C5EE53CA70506F00B2EF406679FE4B41647F9E5D607072C79A9B2FA

## Runtime changes

Only two compiled Gateway modules change:
- auth/device-auth-http-server.js
- auth/device-pairing-store.js

The remaining 32 manifest files remain byte-identical
to the previous dynamic beta backend candidate.

Dynamic admission decisions and the operator tool
are preserved.

## Remaining acceptance

- Production backend activation.
- Public HTTPS status route verification.
- Actual linked status in the game.
- Device rename synchronization.
- Automatic consumed-code invalidation.
- Unlink and subsequent re-pairing.
- Private RC.5 client packaging.

The three known MSB3277 assembly-reference warnings
remain unresolved.

RC.3 and RC.4 remain supported.
Public downloads remain disabled.
Twitch agreement clarification remains unresolved.

This is not authorization for unrestricted distribution.