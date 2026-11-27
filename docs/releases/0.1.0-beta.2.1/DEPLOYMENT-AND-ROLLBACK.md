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
configuration, and encryption key in place. No production environment
variables or Twitch redirect URIs were added or changed by this hotfix.

## Production process architecture

HKC StreamConnect runs on the production Windows host under the Windows
Supervisor and the scheduled task `HKC-StreamConnect`. Gateway and Bridge are
managed by that Supervisor. The separate scheduled tasks
`HKC-StreamConnect-HealthMonitor` and `HKC-StreamConnect-DatabaseHealth`
perform monitoring. Caddy is the reverse proxy.

PM2 does not manage HKC StreamConnect; it is used for a separate Discord bot.
Do not use PM2 commands or an unrelated PM2 ecosystem file to start, stop, or
roll back Gateway or Bridge.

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
2. Use the Windows Supervisor/task to stop Gateway and Bridge cleanly, or use
   a consistent SQLite online-backup method. Include applicable WAL/SHM state.
3. Back up the database, encrypted Twitch token file, its encryption key,
   production environment files, active Caddy configuration, Supervisor
   configuration, and the definitions for all three StreamConnect scheduled
   tasks. Protect credential and key backups.
4. Verify the backup manifest and run `PRAGMA integrity_check` and
   `PRAGMA foreign_key_check` on the database copy.
5. Keep the existing `TWITCH_TOKEN_FILE` and
   `TWITCH_TOKEN_ENCRYPTION_KEY`; never substitute local test data.
6. Deploy the application without changing the database, token store, or
   Twitch OAuth configuration. Start the `HKC-StreamConnect` task and verify
   Supervisor-managed Gateway and Bridge health and chat delivery.

## Reported production checks

The product owner reports `PRAGMA integrity_check` as `ok`, zero foreign-key
violations, and successful service and production acceptance checks. See
[ACCEPTANCE-REPORT.md](ACCEPTANCE-REPORT.md) for the recorded results.

## Rollback prerequisites and procedure

Rollback requires the verified offline backup, saved pre-deployment
application, and matching Supervisor/task and environment configuration.
Database and Twitch token files are mutable production state and must not be
blindly rolled back as a pair with old application code.

1. Stop the `HKC-StreamConnect` task through the supported Windows
   Supervisor/task procedure and verify Gateway and Bridge have stopped.
2. For a code-only rollback where the current schema remains compatible,
   restore the prior application and matching Supervisor configuration while
   retaining the current production database and token store.
3. Restore a database snapshot only when required and after assessing which
   accepted messages or state would be lost. Use a consistent database
   snapshot and verify its integrity before starting services.
4. Do not overwrite a current Twitch token store with an older backup
   automatically. Token refreshes or reauthorizations may have occurred since
   that backup. Preserve the current token store first; if token recovery is
   necessary, reconcile the current authorization state and use a matching
   token store and encryption key deliberately.
5. Restore only the matching environment and Caddy configuration that are
   necessary; validate Caddy before reloading it. Keep Twitch OAuth redirect
   URIs unchanged unless a separately approved OAuth change requires otherwise.
6. Start the `HKC-StreamConnect` task and verify the Supervisor starts Gateway
   and Bridge. Confirm database integrity, token readability, device
   authentication, EventSub status, and real chat delivery.
7. Preserve failed deployment files, logs, current database, and current token
   backup for diagnosis. Do not delete the only verified backup.

The recorded rollback application path is
`C:\HKC\StreamConnect\app.pre-beta2.1-20261127-020341-504`. The deployment
backup path and manifest hash above are the operator-provided rollback
references for this release.
