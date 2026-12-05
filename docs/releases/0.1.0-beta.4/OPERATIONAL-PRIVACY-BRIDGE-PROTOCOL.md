# Operational Privacy - Authenticated Bridge Protocol


> Historical development documentation.
> The current integrated operator procedure and acceptance status
> are documented in
> [RC6 Privacy Operator Acceptance](RC6-PRIVACY-OPERATOR-ACCEPTANCE.md).
> Superseded commands and historical limitations below must not
> be treated as the current production runbook.


## Internal protocol

privacy.revocation.request
privacy.revocation.result

These messages extend the existing protocol version 1
on the authenticated internal Bridge WebSocket.

The game client protocol is unchanged.

Requests include an operation ID, Twitch subject ID,
authorization ID, mode and explicit confirmation.

Inspect is read-only.

Start requires an exact currently active authorization.

Resume requires an exact quarantined authorization.

Execution confirmation is not an independent
authentication mechanism.

## Evidence

unknown:
No matching authorization or receipt was found.

active:
An active authorization record exists locally.

quarantined:
A pending encrypted quarantine exists. Its known-token
and known-subscription progress is reported.

known-access-tokens:
A matching durable limited receipt exists.

Historical receipts require an explicit authorization ID.
Subject-only queries cannot select a historical receipt.

No access tokens, refresh tokens or upstream error
bodies are included in protocol responses.

## Transport

Responses are correlated with the outstanding request,
authenticated connection, operation ID, subject ID,
authorization ID and requested mode.

Expired execution requests and repeated execution
message IDs within the process are rejected.

Outstanding requests are bounded and time-limited.

Connection loss and shutdown reject pending requests.

No automatic destructive retry is performed.

## Acceptance

Development acceptance on 2026-12-04:

- Shared protocol build passed.
- Gateway typecheck and build passed.
- Bridge typecheck and build passed.
- Privacy integration: 25/25.
- Bridge regression: 34/34.
- Gateway privacy regression: 63/63.
- WebSocket regression: all three suites passed.

Actual compiled Gateway and Bridge WebSocket components
were connected through an authenticated loopback
connection.

The actual encrypted token store, subscription manager
and recovery executor were exercised.

Controlled external HTTP responses were used.

The initial WebSocket regression run failed because
ANSI color control characters interrupted the stored
message count assertion.

The regression test was corrected to normalize its
console input using Node.js stripVTControlCharacters.

The original assertion was retained.

All three actual WebSocket regression suites were
subsequently executed successfully.

The protocol implementation and compiled runtime were
not modified during this regression correction.

## Remaining operator integration

The internal operation ID is correlated on the wire,
but is not yet a durable Gateway journal binding to
the original authorization ID.

The operator integration must establish that binding
before external execution and preserve it across
Gateway restarts.

Old unbound journal operations must not automatically
select a newer active authorization.

The existing generic Gateway disconnect confirmation
has not yet been replaced by scoped evidence handling.

A limited known-access-token receipt must not be
treated as complete external application revocation.

Operator recovery preview, interactive confirmation,
durable Gateway evidence storage and live Twitch
acceptance remain outstanding.

Do not deploy this intermediate development revision.

Gateway and Bridge must be upgraded together before
the additional message types are used in production.