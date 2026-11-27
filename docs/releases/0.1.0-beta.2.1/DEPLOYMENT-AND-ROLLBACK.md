# Beta.2.1 Deployment and rollback

Release: `0.1.0-beta.2.1`
Deployed application commit: `701f064f28206bd085e9e084514992632479f80f`
Deployment date: 2026-11-27
Status: Production deployment reported successful by the product owner.

## Compatibility

The hotfix separates EventSub sessions by Twitch account. It does not require
a Gateway database migration, token-file migration, Gateway protocol change,
client update, device re-registration, or Twitch application/OAuth change.
Keep the existing production database, encrypted token file, environment
configuration, and encryption key in place.

## Recorded deployment evidence

The reported maintenance interval was 23.3 seconds. The offline rollback
backup contains 16 files and was reported verified. The deployment package
SHA-256 recorded by the operator is:

`8B9F5392F84D00CFD08FF5DDDADDF905FEEB46FB93550B7EA5CCCA4357D30DB3`

The backup manifest SHA-256 recorded by the operator is:

`C71D619FB01CD8AEE3246333646A344068DE7EBA3CB63071F6A75EF1EB2DF3AC`

The backup is recorded at:

`C:\HKC\StreamConnect\backups\pre-beta2.1-offline-20261127-020341-504`

The saved pre-deployment application is recorded at:

`C:\HKC\StreamConnect\app.pre-beta2.1-20261127-020341-504`

These are deployment records supplied by the operator; the VPS and its files
were not accessed while preparing this documentation.

## Pre-deployment safeguards

For any future deployment of this release:

1. Verify the target commit and release package checksum.
2. Stop Gateway and Bridge before taking a file-level SQLite backup, or use a
   consistent SQLite backup method.
3. Back up the database, its applicable WAL/SHM files, encrypted Twitch token
   file, production environment files, Caddy configuration, and PM2
   configuration.
4. Verify the backup manifest and run `PRAGMA integrity_check` and
   `PRAGMA foreign_key_check` on the database copy.
5. Keep the existing `TWITCH_TOKEN_FILE` and
   `TWITCH_TOKEN_ENCRYPTION_KEY`; never substitute local test data.
6. Deploy the application, then start Gateway before Bridge and verify service
   health and chat delivery.

## Reported production checks

The product owner reports `PRAGMA integrity_check` as `ok`, zero foreign-key
violations, and successful service and production acceptance checks. See
[ACCEPTANCE-REPORT.md](ACCEPTANCE-REPORT.md) for the recorded results.

## Rollback prerequisites and procedure

Rollback requires the verified offline backup, the matching production token
file and its original encryption key, the saved pre-deployment application,
and the matching environment, Caddy, and PM2 configuration. Do not mix a
database with tokens or environment settings from a different backup point.

1. Stop Bridge and Gateway.
2. Restore the saved pre-deployment application and its matching PM2 setup.
3. Restore the database from the verified offline backup while services are
   stopped. Restore the encrypted token file and its original key together.
4. Restore the matching environment and Caddy configuration; validate Caddy
   before reloading it.
5. Start Gateway, then Bridge.
6. Verify database integrity, token readability, device authentication,
   EventSub connection status, and a real chat message.
7. Preserve the failed deployment files and logs for diagnosis; do not delete
   the only backup.

The recorded rollback application path is
`C:\HKC\StreamConnect\app.pre-beta2.1-20261127-020341-504`. The deployment
backup path and manifest hash above are the operator-provided rollback
references for this release.
