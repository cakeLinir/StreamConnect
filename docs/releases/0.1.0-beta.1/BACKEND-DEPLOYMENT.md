# HKC StreamConnect - Backend Deployment

Release: 0.1.0-beta.1

Status: Deployment preparation only.
The production deployment has not yet been accepted.

## Validated toolchain

- Windows.
- Node.js 24.15.0.
- npm 12.0.2.

External deployment prerequisites:

- PM2.
- Caddy.
- A configured Twitch application.
- A public domain with working HTTPS.
- Persistent storage and restricted file permissions.

PM2 and Caddy are not included in the release archive.

## Architecture

Twitch EventSub -> Bridge -> Gateway -> HUD client

The Bridge receives Twitch chat events and forwards
validated messages to the Gateway.

The Gateway handles device authentication, channel
access, message persistence and HUD delivery.

Caddy exposes the approved public HTTP and WebSocket
routes.

## Intended Windows deployment layout

    C:\HKC\StreamConnect\
      app\
      config\
      data\
      logs\

Extract the backend archive into the app directory.

Keep production credentials and persistent data
outside the application directory.

## Dependency installation

From the extracted application root, run:

    npm.cmd ci --omit=dev --ignore-scripts --no-audit --no-fund

The archive contains compiled JavaScript.

No TypeScript compilation is required.

The locally verified production dependency tree
contains ws, zod and the internal workspace links.

The optional ws native extensions were not installed.

The installation requires npm registry access or
a sufficiently populated npm cache.

## Deployment templates

The release archive includes:

- deploy/ecosystem.config.cjs
- deploy/gateway.env.example
- deploy/bridge.env.example
- deploy/Caddyfile.streamconnect

Review these templates before deploying.

Create separate production configuration files
from the environment templates.

Do not copy development credentials into production.

Use the production Twitch application.

Configure matching Bridge and Gateway authentication
secrets and a persistent token encryption key.

Protect configuration files using appropriate
Windows filesystem permissions.

## Intended service ports

| Service | Port |
|---|---:|
| Gateway Bridge interface | 3002 |
| Bridge OAuth callback | 3003 |
| Gateway HUD interface | 3004 |
| Gateway device authentication | 3006 |
| Gateway owner interface | 3007 |
| Public HTTPS | 443 |

Internal services must not be exposed directly
to the public internet.

Confirm listener bindings and firewall rules
during deployment.

## Intended public routes

- /hud
- /api/v1/devices/register
- /api/v1/hud/ticket
- /auth/*
- /api/owner/*

The Bridge-facing interface and local Bridge OAuth
callback must remain internal.

Review the existing Caddy configuration before
integrating the supplied route template.

Do not overwrite an existing Caddy configuration
without reviewing other hosted services.

## OAuth initialization

The intended production owner callback is:

    https://streamconnect.hundekuchenlive.de/auth/twitch/callback

The internal Bridge OAuth callback is:

    http://localhost:3003/auth/twitch/callback

Initial Bridge OAuth setup requires an appropriate
bootstrap streamer configuration when no saved
streamer tokens exist.

Do not expose setup URLs or authorization secrets.

Preserve the token encryption key across restarts
and upgrades.

## Startup and acceptance

Start the Gateway before the Bridge.

Use the supplied PM2 configuration only after
validating paths and production environment files.

Confirm internal listeners, public HTTPS, OAuth,
device authentication and the Bridge handshake.

Complete a real Twitch-to-game delivery test.

Verify SQLite integrity and delivery acknowledgements.

Production deployment is not accepted until these
checks have passed on the intended infrastructure.

## Backup and rollback

Back up the persistent database, encrypted token
store and required configuration before upgrades.

Use a consistent SQLite backup procedure.

Do not assume that copying a live database file
alone captures all committed WAL data.

Preserve the token encryption key separately and
securely.

Stop affected services before restoring an offline
database backup.

Do not overwrite production data without a verified
rollback plan.
