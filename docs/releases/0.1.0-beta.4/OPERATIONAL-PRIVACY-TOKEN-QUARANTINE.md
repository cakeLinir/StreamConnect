# Operational Privacy - Encrypted Token Quarantine

## Purpose

Provide a durable distinction between active Twitch
authorizations and credentials retained solely for
pending external revocation.

## Storage

The existing encrypted file envelope remains version 1
and continues to use AES-256-GCM.

The encrypted payload supports:

Version 1:
Active token records only.

Version 2:
Active records and a separate pendingRevocations array.

A quarantine operation moves the exact matching grant
from active storage to pending storage in a single
encrypted file replacement through the existing
serialized write queue.

The previous token store rejects version 2 payloads.
Do not downgrade or restore an older token file
while quarantined authorizations exist.

Normal active token writes preserve pending records.

## Access restrictions

Normal get and list methods expose active records only.

The token lifecycle rejects stale authorization
objects for quarantined Twitch subjects.

Normal maintenance excludes quarantined records.

New OAuth authorization and completion of an existing
OAuth state are rejected while the subject is quarantined.

The token store independently prevents replacement
or relinking of a quarantined subject or streamer ID.

Pending metadata contains no credentials.

Internal readQuarantinedGrant requires the matching
Twitch user ID and authorization ID.

## Current acceptance scope

Real encrypted storage, actual token store,
actual token lifecycle, actual OAuth service and
actual EventSub subscription manager were exercised
using isolated synthetic credentials.

External OAuth responses are supplied by test fixtures.
No actual Twitch token was revoked.

## Outstanding integration

The existing disconnect execution has not yet been
switched to the quarantine mechanism.

An in-flight refresh can obtain rotated credentials
before quarantine. These credentials must be settled
or captured safely before the disconnect executor
moves the grant into quarantine.

An OAuth exchange already in flight can also issue
external credentials before the storage guard rejects
the resulting local write.

These races require explicit coordination before
production integration.

Legacy records without authorizationId require a
controlled identity migration.

No purge or successful remote finalization mechanism
has been introduced yet.

Quarantined credentials require a defined retention
and escalation procedure.

Production installation is not included.