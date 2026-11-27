# Beta.2.1 production acceptance report

Release commit: `701f064f28206bd085e9e084514992632479f80f`
Reported production deployment: 2026-11-27
Acceptance evidence: product-owner report; no production systems were accessed
to prepare this document.

## EventSub regression and production acceptance

The product owner reports:

- Multi-account production acceptance: **9/9 PASS**.
- Final production checklist: **23/23 PASS**.
- Existing Twitch authorizations recovered automatically.
- Simultaneous message receipt confirmed for `hundekuchenlive` and
  `odingametv`; another production creator, `am8nehd`, was also observed.
- EventSub session-conflict indicators since deployment: **0**.
- HTTP 400 indicators since deployment: **0**.
- Subscription-error indicators since deployment: **0**.
- Non-empty Backend error-log lines since deployment: **0**.
- Database monitoring: **HEALTHY**.
- Infrastructure monitoring: **17 HEALTHY, 1 UNKNOWN**.
- Both monitoring tasks completed with exit code 0.

The 9/9 and 23/23 totals are reported acceptance results; this report does not
invent or reconstruct individual checklist items that were not supplied.

## Database and rollback checks

The product owner reports:

- Offline rollback backup: 16 files, verified.
- SQLite integrity check: `ok`.
- Foreign-key violations: 0.
- Reported maintenance interval: 23.3 seconds.

The deployment package and manifest hashes, backup location, and rollback
application location are recorded in
[DEPLOYMENT-AND-ROLLBACK.md](DEPLOYMENT-AND-ROLLBACK.md).

## Interpretation limits

The production results establish successful operation for the observed
accounts and acceptance window. They do not establish maximum account
capacity or a universal availability guarantee. In particular,
`eventsub-application-health` remains `UNKNOWN` because no suitable automated
application-level health check is available.
