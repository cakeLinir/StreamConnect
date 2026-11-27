# HKC StreamConnect Bridge Hotfix

## Version 0.1.0-beta.2.1

Status: Deployed to production and accepted on 2026-11-27. The annotated
`v0.1.0-beta.2.1` tag identifies the deployed application commit; this release
documentation is committed separately.

## Confirmed architecture cause

At beta.2, the Bridge created one `EventSubClient` and one WebSocket session for
all stored Twitch accounts. After the session welcome, the shared
`EventSubSubscriptionManager` submitted a separate subscription for every
streamer, each with that account's user access token but the same
`transport.session_id`. This is a confirmed architecture violation for
multi-user WebSocket subscriptions.

Twitch documents HTTP 400 when a WebSocket session already has subscriptions
created by a different user. Production logs recorded HTTP 400 responses, but
did not retain Twitch's response message. Therefore, the observed production
error cannot be claimed as an exact match to Twitch's documented message.

## Hotfix behavior

- Each authorized Twitch user receives an independent EventSub WebSocket
  client, welcome/session ID, subscription registration, keepalive, reconnect,
  token refresh, and revocation path.
- The subscription request uses the access token belonging to the account and
  that account's EventSub session ID.
- Existing encrypted token-file format and OAuth application configuration are
  unchanged. Existing tokens are loaded and used on Bridge startup.
- Twitch reconnect handover updates only the affected account's session
  registration. Normal reconnect creates a new subscription for that account.
- Chat notifications are accepted only for the active subscription attached
  to the owning account and are checked against the event's broadcaster ID
  before forwarding.
- The existing Gateway status protocol remains unchanged. It reports chat
  authorization and EventSub connection per Twitch user; internally the Bridge
  tracks connecting, connected, reconnecting, subscription-failed,
  authorized-but-not-connected, and revoked states.
- Reconnect attempts are bounded; delay increases exponentially and is capped.
  A connection is marked unavailable after retries are exhausted. A new
  authorization attempt may start it again.
- Twitch's WebSocket limits apply per user token, meaning the
  `Client-ID`/`User-ID` tuple: at most three WebSocket connections with enabled
  subscriptions per tuple, up to 300 enabled subscriptions per connection,
  and `max_total_cost` 10 across that tuple's subscriptions. Reconnecting with
  Twitch's supplied reconnect URL does not add to that connection count. These
  are not global limits across different authorized Twitch users. The Bridge
  keeps one regular connection per authorized Twitch user, so all authorized
  accounts can remain connected.
- As a separate operational safeguard, at most two account startup workflows
  run concurrently. A workflow checks token lifetime and refreshes and
  validates a near-expiry token before opening a WebSocket, then creates the
  subscription immediately after Welcome. This is not a cap on active sessions
  or authorized users. Failed starts release startup capacity so they do not
  hold up other accounts.
- Twitch requires a WebSocket subscription within ten seconds of Welcome.
  Tokens are preflighted before connecting, and the subscription request
  timeout is shorter than that deadline. HTTP 429 responses use Twitch's
  `Retry-After` or `Ratelimit-Reset` value when present, combined with bounded
  exponential reconnect backoff. Retries are limited to six attempts per
  connection cycle.
- Subscription failures log Twitch user ID, internal streamer ID, HTTP status,
  sanitized response message, subscription type, and failure category. Tokens,
  OAuth codes, client secrets, and OAuth URLs are not logged.

## Compatibility and migration

No database migration, token-file migration, Gateway protocol change, client
change, device-authentication change, or Twitch application change is required.
Beta.2 and Beta.3 clients continue to use the existing Gateway protocol.
Channel publication state is independent of temporary EventSub connectivity
and is not changed by this hotfix.

## Validation and live acceptance

Automated bridge regression tests cover independent account sessions,
account-bound subscriptions and message routing, four- and ten-account
capacity, bounded startup concurrency, reconnect handover, duplicate
connection prevention, token restoration and refresh, per-account revocation
and disconnect, 429 backoff, and failure isolation. These tests do not replace
a real Twitch acceptance.

The product owner reports that production deployment completed on 2026-11-27.
The controlled production multi-account acceptance passed 9/9 checks, and the
final production checklist passed 23/23 checks. The production monitoring
summary reports zero non-empty Bridge error-log lines since deployment, zero
HTTP-400 indicators, zero EventSub-session-conflict indicators, and zero
subscription-error indicators. The database monitor reported `HEALTHY`.
Infrastructure monitoring reported 17 `HEALTHY` and one `UNKNOWN`; see
[known limitations](KNOWN-LIMITATIONS.md).

Production evidence and the recorded deployment procedure are in
[acceptance report](ACCEPTANCE-REPORT.md) and
[deployment and rollback](DEPLOYMENT-AND-ROLLBACK.md). These are operator-
reported results; this documentation commit does not alter the deployed code.

The precise HTTP 400 response body from the pre-hotfix incidents was not
retained. The shared-session architecture violation is confirmed by the
implementation and Twitch's documented per-user-token subscription rule, but
the historical response cannot be claimed as an exact match to Twitch's
documented message.

## Official Twitch references

- [Create EventSub Subscription](https://dev.twitch.tv/docs/api/reference/eventsub/#create-eventsub-subscription)
- [Handling WebSocket Events — Subscription limits](https://dev.twitch.tv/docs/eventsub/handling-websocket-events/#subscription-limits)
- [Managing Subscriptions](https://dev.twitch.tv/docs/eventsub/manage-subscriptions/)
