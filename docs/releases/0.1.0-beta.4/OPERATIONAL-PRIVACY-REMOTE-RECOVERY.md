# Operational Privacy - Controlled Remote Recovery


> Historical development documentation.
> The current integrated operator procedure and acceptance status
> are documented in
> [RC6 Privacy Operator Acceptance](RC6-PRIVACY-OPERATOR-ACCEPTANCE.md).
> Superseded commands and historical limitations below must not
> be treated as the current production runbook.


## Internal recovery entrypoint

EventSubSubscriptionManager.resumeKnownAccessRevocation

Arguments:

- Twitch user ID
- Original authorization ID
- Exact confirmation: resume TWITCH_USER_ID AUTHORIZATION_ID

This is an internal Bridge method, not yet an exposed
operator command or authenticated Gateway route.

The future operator protocol must enforce authenticated
access, operation binding and explicit confirmation.

## Durable progress

The initial Disconnect and explicit recovery use the
same known-access-token cleanup executor.

Each successful known subscription deletion and each
successful known access-token revocation is persisted
before proceeding to the next external request.

Encrypted payload version 5 supports checkpoint
progress in quarantined authorization records.

Progress contains a subscription deletion flag and
the number of completed requests in the fixed unique
access-token sequence.

Credential values are not included in progress metadata.

The immutable quarantined credential order determines
which known access-token requests remain outstanding.

Versions 1 through 4 remain readable.

A quarantine from an older payload without checkpoints
starts with no confirmed individual steps.

Version 5 is required while checkpoint progress exists.
After completion the credential-free receipt can be
represented by the existing version 4 format.

## Execution guarantees

Previously persisted successful steps are skipped.

Recovery is restricted to the exact pending Twitch
subject and authorization ID.

An active conflicting grant causes recovery rejection.

Concurrent recovery and normal Disconnect are rejected.

No automatic recovery, token refresh or new OAuth
authorization is performed.

Final receipt persistence requires all known steps
to have successful checkpoints.

Quarantined credentials are removed atomically with
the completed known-access-token receipt.

## Limitations

An external response and the following encrypted
checkpoint write are not one atomic transaction.

If an external request succeeds but its response or
checkpoint is lost, its result remains uncertain.

Explicit recovery may repeat such an uncheckpointed
request. There is no exactly-once external guarantee.

A provider rejection during recovery does not prove
that a previously attempted request succeeded.

The evidence remains limited to known access tokens
and known subscription references. It does not prove
complete external application-grant revocation.

The confirmation argument is not an authentication
mechanism. The method is internal and must not be
directly exposed to an unauthenticated caller.

An operation-bound Gateway/Bridge evidence protocol,
actual interactive operator recovery, connected
Gateway/Bridge acceptance, retention and restore
handling remain outstanding.

Production installation is not included.

## Acceptance

Actual compiled subscription manager and encrypted
token storage exercised using controlled HTTP fixtures.

No real Twitch account or production credential was
used. No production service was modified.