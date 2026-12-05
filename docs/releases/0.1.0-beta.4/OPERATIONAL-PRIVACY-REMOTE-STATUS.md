# Operational Privacy - Remote Status Inspection


> Historical development documentation.
> The current integrated operator procedure and acceptance status
> are documented in
> [RC6 Privacy Operator Acceptance](RC6-PRIVACY-OPERATOR-ACCEPTANCE.md).
> Superseded commands and historical limitations below must not
> be treated as the current production runbook.


## Operator command

node scripts/privacy-operator.mjs remote-status OPERATION_ID

## Scope

Authenticated local read-only inspection of a pending
remove-channel operation with a matching transaction
receipt and a current local removal marker.

The Gateway obtains the existing Bridge connection
status through its real internal Bridge connection.

An unavailable Bridge produces null authorization
and EventSub status values.

A connected Bridge reports local authorization and
EventSub connection state only.

No token, credential, revocation request or journal
completion is performed by this inspection.

External revocation verification remains false.

The command returns exit code 2 because the external
privacy operation still requires verification.

## Acceptance

Actual isolated Gateway lifecycle and operator CLI
with no connected Bridge.

Authentication, operation scope, receipt verification,
unknown Bridge status and absence of data modifications
were verified.

Connected Bridge acceptance and successful Twitch
revocation acceptance are still outstanding.

## Existing revocation limitations

The current Bridge disconnect flow can invoke local
token lifecycle revocation after external cleanup
errors.

An absent token record can also produce a successful
disconnect response.

Therefore neither an absent local token nor a generic
disconnect acknowledgment is sufficient evidence of
complete external authorization revocation.

The destructive retry path must not be activated
before the Bridge token lifecycle and retry safety
have been reviewed and hardened.

Production installation is not included.