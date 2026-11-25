# HKC StreamConnect - Security and Privacy

Release: 0.1.0-beta.1

This document describes implemented technical
controls and operational requirements.

It is not a completed legal privacy notice,
independent security audit or compliance certificate.

## Authentication

- Device-based HUD authentication.
- Random device credentials.
- Device credential hashes stored by the Gateway.
- Short-lived, single-use HUD tickets.
- Authenticated Bridge-to-Gateway communication.
- Twitch OAuth for account authorization.
- Owner session and publication controls.

Device credentials and Twitch tokens must not
be shared publicly.

## Transport security

Production public access is intended to use
HTTPS and secure WebSockets through Caddy.

Internal service interfaces must remain protected.

The trusted proxy boundary and client IP forwarding
must be verified during production deployment.

## Data processing

The service processes Twitch chat messages and
associated message and author metadata.

It also stores device records, delivery state,
channel registry information and relevant
authentication records.

Twitch access and refresh tokens are stored
in the encrypted backend token store.

## Default retention

| Data | Default retention |
|---|---|
| Stored chat messages | 24 hours |
| Associated delivery records | With parent message |
| EventSub deduplication IDs | 7 days |
| Retention cleanup interval | 60 minutes |

Cleanup runs during Gateway startup and periodically
during operation.

Expired chat messages are excluded from eligible
message retrieval and replay.

These retention rules do not automatically delete
all device, channel, authorization, owner session,
filter or authentication records.

Database backups, WAL files, external logs and
other copies require separate retention handling.

Logical database deletion is not a guarantee of
immediate physical erasure from every storage medium.

## Default HUD resource controls

| Control | Default |
|---|---:|
| Replay batch size | 100 |
| Active deliveries per HUD session | 50 |
| Connections per device | 3 |
| Total HUD connections | 100 |
| WebSocket output buffer limit | 524288 bytes |
| Maximum HUD session lifetime | 48 hours |
| ACK timeout | 10 seconds |
| Maximum attempts per session | 3 |
| Session delivery structure limit | 1000 |

The session structure limit may trigger a controlled
reconnection so eligible pending deliveries can
continue in a new session.

The limits are operational safeguards and are not
a measured maximum system capacity guarantee.

## Operator responsibilities

- Restrict access to configuration and persistent data.
- Protect encryption keys and authentication secrets.
- Review dependency security advisories.
- Maintain appropriate backup retention.
- Establish an incident response procedure.
- Review applicable data protection obligations.
- Publish a suitable privacy notice before public use.

## Security review status

Final artifact and dependency security review:
PENDING.

Production infrastructure verification:
PENDING.

Public release authorization:
PENDING.
