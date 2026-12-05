# HKC StreamConnect - RC6 Privacy Operator Acceptance

Date: 2026-12-05

Status: technically accepted local development revision.

RC.6 is the proposed next release candidate.
Package creation, deployment and public distribution
are not approved by this document.

## Technical acceptance

- Shared build: PASS.
- Bridge build: PASS.
- Gateway build: PASS.
- Workspace-wide typecheck: PASS.
- Actual Gateway and authenticated Bridge lifecycle: PASS.
- Interactive remote operator: PASS.
- Dedicated journal security regression: 11/11.
- Existing automatic release suite: 73/73 test files.
- Selected test files remaining: 0.
- Failed test files: 0.
- Release suite exit code: 0.
- Manual HUD live test: not executed in this suite.
- Full external Twitch application revocation: not verified.

The actual Gateway runtime, internal Bridge WebSocket,
encrypted Bridge token storage and SQLite journals were
exercised with isolated external HTTP fixtures.

No real external Twitch revocation is established by
the fixture acceptance.

## Operator prerequisites

Verify the data-subject request, the identity and scope,
the intended action and the required authorization.

The Gateway local admin interface must be enabled,
authenticated and bound to loopback.

Required configuration:

- GATEWAY_LOCAL_ADMIN_SECRET
- GATEWAY_PRIVACY_JOURNAL_PATH

The existing journal must be explicitly provisioned
and protected together with its parent directory
and SQLite sidecar files.

The admin secret must be supplied through the protected
process environment, never committed to the repository
or placed in command-line arguments.

The operator CLI uses local port 3005.

Do not expose the admin routes through Caddy.

## Operator commands

Run these commands from the correct application directory
in an authorized interactive terminal.

Replace placeholders with independently verified identifiers.

Local operations:

    node scripts/privacy-operator.mjs erase-author TWITCH_USER_ID

    node scripts/privacy-operator.mjs opt-out-author TWITCH_USER_ID

    node scripts/privacy-operator.mjs remove-channel TWITCH_USER_ID

Read the preview and verify its scope before entering the
exact confirmation.

Inspect an existing operation:

    node scripts/privacy-operator.mjs status OPERATION_ID

Inspect local Bridge authorization and connection state:

    node scripts/privacy-operator.mjs remote-status OPERATION_ID

Explicitly reconcile an uncertain local transaction:

    node scripts/privacy-operator.mjs reconcile OPERATION_ID

Controlled remote recovery:

    node scripts/privacy-operator.mjs remote-recover OPERATION_ID

Never use remote-recover as a substitute for identity
verification or local transaction reconciliation.

## Remote recovery procedure

1. Confirm the local operation and transaction receipt.
2. Confirm the original durable authorization binding.
3. Obtain an authenticated remote recovery preview.
4. Verify the operation, Twitch subject, authorization,
   recovery mode and expiration.
5. Enter the complete confirmation exactly as displayed.
6. Record the limited result in the protected case record.
7. Keep unresolved external verification explicitly open.

The preview expires after five minutes, is single-use
and does not survive a Gateway restart.

Recovery modes:

- start: process the bound original active authorization.
- resume: continue its quarantined known-token cleanup.
- record: persist the matching existing limited receipt
  without another destructive external request.

An unbound historical operation cannot retrospectively
select a newer active authorization.

External execution intent is persisted before dispatch.
No automatic destructive retry is performed.

## Result interpretation

A limited receipt records evidence concerning known
access tokens and the known subscription reference.

The operation remains verification-required.

externalRevocationVerified remains false.

PRIVACY_KNOWN_ACCESS_RECEIPT_RECORDED means that the
limited receipt was successfully persisted.

LIMITED_REMOTE_RECEIPT_ALREADY_RECORDED means that a
limited receipt was already present.

The remote recovery CLI returns exit code 2 for a
limited receipt or an unresolved external outcome.

Cancellation before execution can return exit code 0.
Exit code 0 alone does not establish a successful
privacy action.

Inspect the actual structured response and operation
state before recording any outcome.

## Uncertain external outcomes

An external response and its durable checkpoint are not
one atomic transaction.

If an external operation succeeded but its checkpoint
was lost, the previous outcome remains uncertain.

An explicitly reviewed recovery may repeat an
uncheckpointed request.

Do not claim exactly-once external execution.

A provider rejection is not proof of previous success.

Never automatically restore quarantined credentials,
refresh them or select a different authorization.

## Deployment and rollback restrictions

Deploy matching Gateway, Bridge and Shared artifacts.

Package versions alone are insufficient to establish
runtime identity. Verify manifests and SHA-256 hashes.

Preserve the currently accepted client unless a separate
client change is explicitly approved.

The dedicated Privacy Journal includes:

- privacy_operations
- privacy_remote_bindings

An older Gateway can reject the expanded journal schema.

A code rollback therefore requires an independently
verified schema-compatible runtime.

Do not delete the binding table or restore an older
journal merely to make an older application start.

Preserve current Gateway and journal state, encrypted
Bridge token storage, quarantine checkpoints, encryption
keys and the independent deletion/restore register.

If a safe rollback cannot be established, keep the
affected service unavailable until recovery is validated.

## Outstanding operational requirements

- Version and package identity.
- Manifest-based deployment preparation.
- Current production runtime and configuration inventory.
- Consistent protected backups and verified restore plan.
- Production functional acceptance.
- Journal and receipt retention policy.
- Support and operational deletion procedures.
- Twitch Developer Services Agreement clarification.
- Legal and public distribution approval.

The historical RC.1 through RC.5 artifacts and acceptance
records remain unchanged.

No public download activation is authorized.

## Accepted source and evidence identity

Baseline commit: 28f5186c188653346f76d97a428a06354bbe61a8

Technical acceptance evidence SHA256:
9C5218154CDB83A460D12CE4CDE94924F2939BA7BEF314913CAACECB29F0D811

Full release suite evidence SHA256:
085F42F554260F4D962B625CA266DBE10791775DBB48B8D7491DE87B5B4DEC3B

Automatic test runtime in seconds:
832.851

Accepted source hashes:
- apps/gateway/src/admin/local-admin-server.ts: CF2B0A89301A99B7A6991780337C786C280DE36182DE7D6BFB22675EE02580D2
- apps/gateway/src/admin/privacy-journal.ts: A1DAACA8311DA08CDF962F2EF43F54A9BFA2D2CF17E4DAD5187B77FCE7BDF522
- apps/gateway/src/index.ts: 1C41C83D078F1BFC636BFF9307B749D281DFE08ECDDEF3865E1B5D97CF1FA6D5
- scripts/privacy-operator.mjs: 1EBF35AF4837DA1DCF05934BC1FE8F7979408DB07F2ECFDC6C2C021CF259A704
