# Operational Privacy - Authoritative Server Preview

## Current operator commands

node scripts/privacy-operator.mjs ACTION TWITCH_USER_ID

node scripts/privacy-operator.mjs status OPERATION_ID

The executing operator CLI no longer accepts a database
path. The standalone privacy-preview.mjs inspection tool
retains its read-only database argument.

## Guarded HTTP interface

POST /admin/privacy/preview
POST /admin/privacy
POST /admin/privacy/status

All three require authenticated local operator access.

The preview provider is bound to the Gateway database.
The operator cannot select a different database for the
destructive workflow.

Preview IDs are server-issued, valid for five minutes,
bound to the selected action and subject, and usable
only once.

Pending previews are stored in memory, limited to 64,
and invalidated when the admin server restarts.

Creating a preview does not create a durable execution
intent. The intent is committed immediately before the
actual operation.

The separate privacy journal remains authoritative for
operation execution and restart persistence.

## Integration acceptance

The full guarded HTTP integration suite passed.
The existing privacy and pairing regression suites passed.

The three initially failing restart scenarios were
also exercised separately.

The initial failures reported ECONNRESET.

Test requests now explicitly close their HTTP
connections to prevent reuse across listener restarts.

No automatic request retry was introduced.
No deletion assertion was removed.
The Gateway execution implementation remained unchanged
during the transport correction.

## Limitations

The confirmation mechanism binds the action and subject,
not a frozen set of matching rows.

New messages may arrive after preview creation.

The operator remains responsible for identity verification.

The complete Gateway lifecycle, interactive operator CLI,
actual preview expiration timing, protected production
journal provisioning, remote authorization reconciliation
and backup restoration remain outstanding.

Production installation is not included in this phase.