# Beta.2.1 known limitations

## Application-level health monitoring

The `eventsub-application-health` monitoring check reports `UNKNOWN`. An
automated application-level health probe suitable for this service is not yet
available. Other reported infrastructure checks were 17 `HEALTHY`; both
monitoring jobs completed with exit code 0, and the database monitor reported
`HEALTHY`.

The `UNKNOWN` result is a monitoring limitation, not evidence that the
multi-account acceptance failed. The product owner reports successful
production multi-account acceptance and simultaneous messages for the observed
accounts. Do not infer maximum production capacity or broader availability
from those observations.

## Historical HTTP 400 response

Production logs from before the hotfix recorded HTTP 400 indicators but did
not retain Twitch's response body. The previous shared-session implementation
conflicted with Twitch's per-user-token EventSub WebSocket subscription rule;
the exact historical response text is therefore not verified.

## Scope of verification

Automated regression coverage and the reported production acceptance apply to
the tested release and observed accounts. Twitch availability, network
connectivity, valid account authorization, and service availability remain
external dependencies.
