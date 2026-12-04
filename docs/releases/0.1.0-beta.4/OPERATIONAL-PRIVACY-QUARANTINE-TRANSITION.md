# Operational Privacy - Coordinated Quarantine Transition

## Purpose

Coordinate local token maintenance and OAuth completion
before moving a specific authorization into durable
encrypted revocation quarantine.

## Transition contract

TwitchTokenLifecycle.quarantineForRevocation requires
a Twitch user ID and the original authorization ID.

The transition reserves the subject before awaiting
any asynchronous operation.

New token acquisition and maintenance are blocked
for that subject during the transition.

An already running maintenance operation may finish.
Its returned token is not released to its caller
while the transition is active.

Known staged credentials are captured before and
after maintenance settlement.

The current persisted authorization is checked again
before atomic quarantine persistence.

OAuth completion and quarantine transition are
mutually exclusive for a subject.

A running OAuth exchange causes quarantine transition
to fail without executing a remote revocation.

## Storage

Existing encrypted payload versions 1 and 2 remain
readable.

Payload version 3 stores related credential records
when additional known credentials must be retained.

All related records must belong to the same streamer,
Twitch subject and authorization ID.

Credentials remain encrypted and unavailable through
the ordinary active token read methods.

No downgrade to an older token store is permitted
while a version 3 payload exists.

## Acceptance

Actual token lifecycle and encrypted token storage
were exercised with concurrent asynchronous operations.

External Twitch responses were provided by controlled
test fixtures. No production credentials were used.

## Limitations

This transition protects known credentials available
in the current process or persisted token store.

It cannot prove that Twitch did not issue another
token following an ambiguous network failure.

The transition reservation is process-local and is
not itself a durable quarantine intent.

A failure before successful quarantine persistence
does not establish a durable local revocation block.

An already returned token cannot be recalled.

The low-level token store quarantine method remains
available internally. Future disconnect integration
must use the coordinated lifecycle transition.

Existing EventSub registration settlement, disconnect
integration, legacy authorization identity migration,
durable external revocation evidence and quarantine
finalization remain outstanding.

Production installation is not included.