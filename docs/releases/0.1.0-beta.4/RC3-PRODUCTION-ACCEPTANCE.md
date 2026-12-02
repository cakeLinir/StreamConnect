# HKC StreamConnect - RC.3 Production Acceptance

Acceptance date: 2026-12-02
Distribution: private beta
Public downloads: disabled
Commercial model: free Community Edition

## Runtime revisions

- Gateway source: e6bd9a86502b2bec055eda14e3a3d57ea4b2229e
- Gateway runtime version: 0.1.0-beta.4-rc.2
- Bridge: 0.1.0-beta.2.2
- Shared: 0.1.0-beta.2
- Protocol: 1
- Client candidate: 0.1.0-beta.4-rc.3

## Verified artifacts

Client archive SHA256:
08F0DA7410D741E0AD74C4E5A2287BC3B335C15CA82BD4248843E70A30479915

Original backend archive SHA256:
E220EC645297A5A5F6CC8FD392493F9E73B90F053530B4042F2D4D24CD10D6BB

Production activation index.js SHA256:
8DA2DAEF1B9DA9546CF17159F82DE04A7F0A138D18F18C14FEE8263B39003935

Consolidated operator archive SHA256:
A834A87F95611258A98EC2B1B1C488C9F1A7428C50A5C3B8394481E90749E1C3

## Production deployment

- Portal deployed and manually accepted: 6/6 checks.
- Full Gateway runtime deployed: 32 verified files.
- SQLite migration and integrity checks passed.
- Production device pairing enabled.
- HTTPS pairing route verified through Caddy.
- Unauthenticated owner requests rejected.
- Public archive and metadata routes returned HTTP 404.
- Monitoring restored after deployment.

## Client acceptance

Operator-confirmed production game acceptance: 11/11.

Includes installation, pairing, rename, browser refresh,
unlink, re-pair, chat reception and game restart.

## Live chat delivery evidence

Test date: 2026-12-02.

| Test | Occurrence | Attempts | Persisted ACK | Gateway-to-ACK |
| --- | --- | --- | --- | --- |
| 1 | 1 | 1 | yes | 50 ms |
| 1 | 2 | 1 | yes | 45 ms |
| 2 | 1 | 1 | yes | 43 ms |
| 3 | 1 | 1 | yes | 42 ms |

Three logical tests passed.
Four individual messages were acknowledged.
No retries were required.
Average Gateway-to-ACK latency: 45 ms.
Minimum: 42 ms.
Maximum: 50 ms.

The first test message was intentionally sent twice.
The first occurrence was affected by a client-side filter.

The ACK inspection used read-only production database access.
No artificial acknowledgements were generated.
Three distinct test messages were visually confirmed in the HUD.

This is a functional production sample, not a load test,
long-term reliability measurement or full Twitch-to-HUD
latency benchmark.

## Consolidated package

The operator archive combines the accepted original Gateway
runtime with the verified production pairing entry point.

The other 31 manifest files remain unchanged.

Production requires NODE_ENV=production, explicit pairing
activation, valid owner and device authentication configuration,
and the /api/v1/devices/pairing reverse-proxy route.

Configuration files, credentials, database contents, tokens
and private keys are not included.

## Remaining work

- Server-side private beta participant restriction.
- Linked device persistence across a production Gateway restart.
- Operational deletion, retention and restore procedures.
- Improve client pairing status after code consumption.
- Distinguish candidate versions in the client version display.
- Unresolved Twitch Developer Services Agreement clarification.

The public download remains disabled.

Technical acceptance does not constitute contractual approval
by Twitch or authorization for unrestricted public distribution.