# Operational Privacy - Guarded Bridge Disconnect

## Execution

The existing EventSubSubscriptionManager disconnect
method now moves the exact active authorization into
durable encrypted quarantine before external cleanup.

Known subscriptions are deleted without refreshing
quarantined credentials.

The executor submits revocation requests for each
distinct known access token.

A successful execution atomically removes the
quarantined credentials and persists a limited receipt.

Any failed cleanup leaves the credentials quarantined.

No automatic external revocation retry is performed.

An existing pending quarantine requires a future
explicit recovery command. Absence of an active
grant does not establish successful revocation.

## Legacy records

A legacy record without authorizationId can enter
quarantine only through explicit snapshot-bound
migration.

A new authorization ID is assigned inside the same
encrypted persistence operation.

The record is never exposed as a newly activated
authorization during this migration.

## Encrypted storage

The existing AES-GCM envelope is unchanged.

Payload versions 1, 2 and 3 remain readable.

Version 4 additionally supports known subscription
references and completed known-access-token receipts.

A receipt contains the subject ID, authorization ID,
completion timestamp, number of distinct known
access tokens, known subscription deletion flag,
and the fixed scope known-access-tokens.

No access token or refresh token is included.

Do not downgrade or restore an older encrypted token
database while version 4 records exist.

## Scope of evidence

The receipt records successful completion of the
existing OAuth client's revocation requests for
the known access tokens.

It does not prove complete revocation of the external
application grant, every possible access token, or
every refresh token.

knownSubscriptionDeleted=false means that no
subscription reference was captured for deletion,
not that the absence of all subscriptions was proven.

The existing generic Gateway acknowledgment is not
yet extended with this evidence scope.

## Outstanding recovery requirements

A failure after a partial external cleanup preserves
all known credentials. Individual successful external
requests are not yet separately checkpointed.

An explicit recovery request must be bound to the
original quarantined authorization ID.

An in-flight EventSub registration may have an
unconfirmed remote cleanup result. The current receipt
does not independently certify such subscriptions.

A failure before durable quarantine persistence is
not itself a durable Bridge-side revocation block.

A missing active grant is now reported as unverified
rather than treated as a successful no-op disconnect.

Receipt retention, quarantine retention and backup
reconciliation remain outstanding.

## Acceptance

Actual compiled Bridge subscription manager,
coordinated token lifecycle and encrypted token
storage exercised through controlled HTTP fixtures.

No real Twitch account or production credential was
used. No production service was modified.

Production installation is not included.