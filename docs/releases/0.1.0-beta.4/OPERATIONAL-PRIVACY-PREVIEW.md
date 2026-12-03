# Operational Privacy Preview

Status: locally verified development candidate.

## Commands

node scripts/privacy-preview.mjs DATABASE erase-author TWITCH_USER_ID
node scripts/privacy-preview.mjs DATABASE opt-out-author TWITCH_USER_ID
node scripts/privacy-preview.mjs DATABASE remove-channel TWITCH_USER_ID

The operator must verify the subject's identity separately.

The CLI only opens an existing SQLite database
using readOnly=true and PRAGMA query_only=ON.

All counts are obtained from one read transaction.

## Scope

The preview predicts the local effects of the
existing MessageStore.applyPrivacyAction implementation.

It does not execute the selected privacy action.

It returns counts, existing privacy markers and
explicit scope information.

Missing optional tables are represented by null.

Malformed JSON payloads are reported separately
and are not silently attributed to a subject.

No message content, device credential, credential
hash, owner session token or OAuth token is returned.

A preview is a snapshot, not an execution guarantee.
New messages may arrive before a later deletion.

## Action semantics

erase-author:
Existing author-related messages and structured
mentions are selected. A temporary cutoff is recorded
by the actual deletion operation.

opt-out-author:
The same existing message scope is selected.
The actual operation establishes persistent suppression.

remove-channel:
Channel messages and associated channel registration,
owner sessions, channel authorizations, channel filters
and Creator device links are selected.

The existing channel removal operation does not
revoke device credentials or beta admission.

Remote Twitch authorization revocation requires
separate verification.

## Limitations

This is not a complete personal data inventory
or data subject access export.

Logs, backups, support communications, Bridge token
storage and already delivered client copies are
outside the preview scope.

Author IDs in other filter records are not fully
covered by the existing author deletion operation.

Unstructured plain-text references are not reliably
attributed by the existing structured identity filter.

The preview does not expose pause-channel as an
operator action because the current Bridge snapshot
mechanism may automatically resume paused channels.

## Acceptance

Tests execute actual MessageStore privacy operations
on newly created isolated SQLite databases.

The preview is compared against actual changes
to messages, deliveries, deduplication records,
channel registrations, owner sessions, authorizations,
filters and Creator links.

Existing device credentials and beta admissions
must remain unchanged.

The actual operator CLI is also exercised.

## Production

No Gateway changes or database migrations are required.

Production installation is not included in this phase.

The existing local admin listener remains disabled.

Destructive operator workflows, durable audit records,
remote revocation handling and safe backup restoration
remain separate outstanding work packages.