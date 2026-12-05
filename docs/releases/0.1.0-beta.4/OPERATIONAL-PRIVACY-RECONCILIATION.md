# Operational Privacy - Transaction Receipts


> Historical development documentation.
> The current integrated operator procedure and acceptance status
> are documented in
> [RC6 Privacy Operator Acceptance](RC6-PRIVACY-OPERATOR-ACCEPTANCE.md).
> Superseded commands and historical limitations below must not
> be treated as the current production runbook.


## Accepted baseline

Source: 889628edf0838ee8386f9bb5c7e0c8ace3edbfcf

The previous full Gateway lifecycle was accepted on
2026-12-03, including the interactive CLI and real
five-minute preview expiration.

## Transaction receipts

Guarded executions pass the server-issued operation ID
to MessageStore.applyPrivacyAction.

The privacy_execution_receipts table is initialized
inside the first guarded deletion transaction.

Its receipt insertion participates in the same SQLite
transaction as the privacy marker and local deletion.

Receipt insertion failure causes the complete local
privacy transaction to roll back.

Legacy internal privacy operations without an operation
ID remain compatible.

## Reconciliation

POST /admin/privacy/reconcile

node scripts/privacy-operator.mjs reconcile OPERATION_ID

The operator must explicitly confirm reconciliation.

Only started or uncertain operations with matching
local receipts can be resolved.

In-flight operations are rejected.

No deletion callback is invoked during reconciliation.

The original unresolved state and reconciliation time
are recorded in the separate journal.

A channel removal receipt proves only the local
database transaction. The remote authorization remains
verification-required.

Missing or mismatched receipts leave the operation
unresolved. No automatic replay is performed.

## Limitations

This design assumes one authoritative running Gateway
and its current database and journal.

The in-flight operation guard is process-local.

The receipt is not a cryptographic proof against
administrator modification or unauthorized restoration.

Older operations executed before receipt support cannot
be resolved automatically by this mechanism.

The journal and receipt records contain subject IDs.
Their retention and protected backup handling remain
outstanding.

The receipt does not prove successful external
revocation, physical removal from all backups or
removal from already delivered client copies.

The actual Bridge/Twitch verification workflow remains
a separate development phase.

Production installation is not included.