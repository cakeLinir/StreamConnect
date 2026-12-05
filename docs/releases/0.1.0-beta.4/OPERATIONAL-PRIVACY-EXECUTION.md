# Operational Privacy Execution


> Historical development documentation.
> The current integrated operator procedure and acceptance status
> are documented in
> [RC6 Privacy Operator Acceptance](RC6-PRIVACY-OPERATOR-ACCEPTANCE.md).
> Superseded commands and historical limitations below must not
> be treated as the current production runbook.


Status: local development candidate.

## Guarded admin

Production local admin requires:

- GATEWAY_LOCAL_ADMIN_SECRET
- GATEWAY_PRIVACY_JOURNAL_PATH
- Existing privacy executor

The journal must be a separately provisioned SQLite file.
An existing gateway database is not a valid journal.

The operator must protect both the database and its
parent directory, including SQLite sidecar files.

Guarded mode allows only:

POST /admin/privacy
POST /admin/privacy/status

Legacy grant, revoke and ticket endpoints are disabled.

The existing bearer authentication and loopback binding
are retained.

## Operator commands

node scripts/privacy-operator.mjs DATABASE ACTION TWITCH_USER_ID

node scripts/privacy-operator.mjs status OPERATION_ID

The operator CLI requires an interactive terminal for
destructive operations, displays the read-only preview,
and requires exact action, subject and operation ID
confirmation.

The admin secret is supplied through the process
environment, not a command-line argument.

The client never retries an uncertain operation.

The server validates confirmation fields. It does not
independently prove that a particular preview was read
or that the subject identity was verified.

## Durable execution

A committed journal intent precedes each deletion.

A successful callback produces completed or
verification-required.

Exceptions produce uncertain, or leave started if
the final journal update cannot be written.

Duplicate operation IDs and unresolved matching
action/subject pairs block another execution.

## Limitations

The journal is not tamper-proof and must not be
treated as a complete external audit system.

Subject IDs remain personal data.

The actual Bridge/Twitch authorization revocation
workflow is not extended by this change.

The pending remote result is explicitly preserved.
A separate reconciliation procedure is still required.

There is no automatic replay of interrupted operations.

Production journal provisioning, ACL verification,
secret provisioning, deployment, full Gateway lifecycle
acceptance and operator CLI interactive acceptance
remain outstanding.

The journal is separate from gateway.sqlite, but
backup reconciliation and retention are not implemented.

Never overwrite or restore an older journal blindly.

Production port 3005 remains disabled in this phase.