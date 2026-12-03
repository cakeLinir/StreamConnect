# Dynamic Beta Admission

Status: locally verified development candidate.

## Architecture

Beta admission is persisted in the existing Gateway SQLite
database through the DeviceStore.

Tables:
- hud_beta_state
- hud_beta_admissions

The static environment list is imported once.
Subsequent startups do not reimport the original seed.

Admission is checked during HTTP ticket issuance,
WebSocket authentication, channel access and active
session identity validation.

## Runtime inventory

Five TypeScript source modules were modified.

Two compiled JavaScript modules changed:
- auth/device-store.js
- index.js

Three type-only modifications compile to byte-identical
JavaScript modules.

The other runtime files remain unchanged.

## Operator commands

node scripts/beta-admission.mjs DATABASE list
node scripts/beta-admission.mjs DATABASE approve REFERENCE
node scripts/beta-admission.mjs DATABASE revoke REFERENCE

The operator tool requires an initialized database.

Only authorized operating-system administrators may access
the production database and execute these commands.
There is no public administration endpoint.

Approval does not create or replace device credentials.
Revocation removes beta access, not device registration.

Device references must resolve uniquely.

Existing connections are checked by the Gateway identity
validation loop. Already delivered chat cannot be retracted.

## Configuration

GATEWAY_BETA_MODE=true enables beta restrictions.

GATEWAY_BETA_ALLOWED_DEVICES supplies the initial seed,
not the authoritative list after initialization.

Disabling beta mode bypasses admission restrictions
without deleting persisted decisions.

## Local acceptance

- Static admission migration.
- Operator inventory.
- Dynamic approval without restart.
- Idempotent approval.
- Approved WebSocket client reaches READY.
- Existing READY session terminated after revocation.
- New tickets denied after revocation.
- Previously issued unused tickets rejected.
- Idempotent revocation.
- Access restored with unchanged credentials.
- Revoked seed not restored after restart.
- Dynamic approval persists after restart.
- Creator pairing remains independent.
- Public downloads remain blocked.
- Community mode preserved.
- Admission decisions survive mode changes.
- SQLite integrity and foreign keys verified.
- Final persisted admission state verified.

The staged Gateway and staged operator tool were exercised
with an isolated local database.

## Deployment and recovery

One controlled Gateway restart is required to deploy
the new runtime and initialize its schema.

Subsequent approval and revocation require no restart.

Before deployment, verify database integrity, a consistent
backup and production NTFS access controls.

Do not restore an outdated database or static admission
policy without reconciling current admission decisions.

Operational restore reconciliation remains required.

## Compatibility and release status

RC.3 and RC.4 remain supported.
Creator pairing remains optional.
Public channel selection remains unchanged.

Production deployment and external participant acceptance
remain pending.

Public downloads remain disabled.
Twitch agreement clarification remains unresolved.