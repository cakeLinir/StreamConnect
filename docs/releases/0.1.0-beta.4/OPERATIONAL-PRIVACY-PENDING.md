# Operational Privacy - Pending Operations

## Commands

node scripts/privacy-pending.mjs JOURNAL all
node scripts/privacy-pending.mjs JOURNAL local
node scripts/privacy-pending.mjs JOURNAL remote

An optional fourth command component specifies the
zero-based result offset:

node scripts/privacy-pending.mjs JOURNAL all 100

Each invocation returns at most 100 operation records.

The tool opens an existing journal in read-only mode
and obtains all counts and rows from one read transaction.

## Filters

all:
Started, uncertain and verification-required operations.

local:
Started and uncertain operations.

remote:
Operations whose local completion is recorded but
external authorization verification remains outstanding.

Completed operations are included only in aggregate
state counts, not in the pending operation list.

## Limitations

This inventory does not verify transaction receipts,
live in-flight execution or Twitch authorization state.

It cannot determine whether a started operation is
currently running or was interrupted.

Each invocation represents a separate snapshot.
Offset pagination is not stable if concurrent writes
change the result set between invocations.

It never executes deletion, reconciliation or
remote revocation.

Subject IDs remain personal data. Output is intended
for authorized local operators only.

## Acceptance

Verified against the actual isolated reconciliation
lifecycle journal created on 2026-12-04.

The completed operation was excluded and both unresolved
operations were classified correctly.

No existing journal file content was changed.

Production installation is not included.