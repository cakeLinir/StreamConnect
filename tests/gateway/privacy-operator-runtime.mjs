import assert from "node:assert/strict";
import test from "node:test";

import {
    mkdtempSync,
    rmSync,
    writeFileSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import {
    previewPrivacyAction
} from "../../scripts/privacy-preview.mjs";

import {
    startLocalAdminServer
} from "../../apps/gateway/dist/admin/local-admin-server.js";

import {
    MessageStore
} from "../../apps/gateway/dist/messaging/message-store.js";

import {
    HudTicketStore
} from "../../apps/gateway/dist/auth/hud-ticket-store.js";

import {
    ChannelAuthorizationStore
} from "../../apps/gateway/dist/auth/channel-authorization-store.js";

const SECRET = "local-test-secret-only-".repeat(4);
const SUBJECT = "10001";
const OTHER = "10002";

async function freePort() {

    const probe = createServer();

    await new Promise((resolve, reject) => {

        probe.once("error", reject);

        probe.listen(
            0,
            "127.0.0.1",
            resolve
        );
    });

    const port = probe.address().port;

    await new Promise((resolve, reject) => {

        probe.close(error =>
            error ? reject(error) : resolve()
        );
    });

    return port;
}

async function withFixture(run) {

    const directory = mkdtempSync(
        join(tmpdir(), "hkc-privacy-execution-")
    );

    const database = join(
        directory,
        "gateway.sqlite"
    );

    const journal = join(
        directory,
        "privacy-journal.sqlite"
    );

    writeFileSync(
        journal,
        "",
        { flag: "wx" }
    );

    let messages;
    let authorizations;
    let db;
    let admin;

    let callbacks = 0;
    let failAfterApply = false;

    const previousEnv =
        process.env.NODE_ENV;

    try {

        process.env.NODE_ENV = "production";

        messages = new MessageStore(database);

        authorizations =
            new ChannelAuthorizationStore(database);

        db = new DatabaseSync(database);

        const tickets = new HudTicketStore();

        const now = new Date().toISOString();

        for (const [id, author, channel] of [

            ["subject", SUBJECT, OTHER],
            ["unrelated", OTHER, OTHER]

        ]) {

            db.prepare(`
                INSERT INTO incoming_chat_messages (
                    eventsub_message_id,
                    protocol_message_id,
                    payload_json,
                    received_at,
                    delivery_status,
                    channel_id
                )
                VALUES (?, ?, ?, ?, 'pending', ?)
            `).run(
                id,
                "protocol-" + id,
                JSON.stringify({
                    author: { id: author },
                    channel: { id: channel },
                    text: "ISOLATED_TEST_CHAT",
                    sentAt: now
                }),
                now,
                channel
            );
        }

        const options = {

            tickets,

            authorizations,

            secret: SECRET,

            port: await freePort(),

            privacyJournalPath: journal,

            privacyReceipt(operationId) {
                return messages.readPrivacyReceipt(
                    operationId
                );
            },

            privacyPreview(action, subject) {

                return previewPrivacyAction(
                    database,
                    action,
                    subject
                );
            },

            async applyPrivacyAction(
                action,
                subject,
                operationId
            ) {

                callbacks++;

                // Verify durable intent exists before
                // executing the actual deletion.
                const audit = new DatabaseSync(
                    journal,
                    { readOnly: true }
                );

                try {

                    assert.ok(
                        audit.prepare(`
                            SELECT 1
                            FROM privacy_operations
                            WHERE action = ?
                              AND twitch_user_id = ?
                              AND state = 'started'
                        `).get(
                            action,
                            subject
                        )
                    );

                } finally {

                    audit.close();
                }

                const deletedMessages =
                    messages.applyPrivacyAction(
                        action,
                        subject,
                        operationId
                    );

                if (failAfterApply) {
                    throw new Error(
                        "Intentional failure after real commit."
                    );
                }

                return action === "remove-channel"

                    ? {
                        deletedMessages,
                        remote:
                            "verification-required"
                    }

                    : {
                        deletedMessages
                    };
            }
        };

        async function start() {

            admin =
                await startLocalAdminServer(
                    options
                );
        }

        await start();

        async function post(
            path,
            body,
            secret = SECRET
        ) {

            try {

                // These integration tests intentionally
                // restart the HTTP listener on the same port.
                // Do not reuse sockets across requests.

                const response = await fetch(
                    `http://127.0.0.1:${admin.port}${path}`,
                    {
                        method: "POST",

                        headers: {
                            "Authorization":
                                "Bearer " + secret,

                            "Content-Type":
                                "application/json",

                            "Connection":
                                "close"
                        },

                        body: JSON.stringify(body),

                        signal:
                            AbortSignal.timeout(10000)
                    }
                );

                return {
                    status: response.status,
                    body: await response.json()
                };

            } catch (error) {

                // Report the failing route without exposing
                // request bodies, secrets or credentials.
                const code =
                    error?.cause?.code ??
                    error?.code ??
                    "UNKNOWN";

                throw new Error(
                    `Privacy HTTP transport failed: POST ${path}; port=${admin.port}; code=${code}`,
                    { cause: error }
                );
            }
        }

        async function restart() {

            await admin.close();

            admin = undefined;

            await start();
        }

        async function operation(
            action = "erase-author",
            subject = SUBJECT
        ) {

            const issued = await post(
                "/admin/privacy/preview",
                {
                    action,
                    twitchUserId: subject
                }
            );

            assert.equal(issued.status, 200);

            const operationId =
                issued.body.operationId;

            assert.match(
                operationId,
                /^[0-9a-f-]{36}$/
            );

            assert.ok(
                issued.body.expiresAt > Date.now()
            );

            assert.equal(
                issued.body.preview.action,
                action
            );

            assert.equal(
                issued.body.preview.twitchUserId,
                subject
            );

            return {

                action,

                twitchUserId: subject,

                operationId,

                confirmation:
                    `${action} ${subject} ${operationId}`
            };
        }

        function messageCount() {

            return db.prepare(`
                SELECT COUNT(*) AS total
                FROM incoming_chat_messages
            `).get().total;
        }

        await run({

            post,

            operation,

            restart,

            options,

            journal,

            database,

            messageCount,

            callbacks: () => callbacks,

            setFailure() {
                failAfterApply = true;
            }
        });

    } finally {

        if (admin) {
            await admin.close();
        }

        db?.close();
        authorizations?.close();
        messages?.close();

        if (previousEnv === undefined) {
            delete process.env.NODE_ENV;
        } else {
            process.env.NODE_ENV = previousEnv;
        }

        rmSync(directory, {
            recursive: true,
            force: true
        });
    }
}

test(
    "Production privacy admin rejects unauthorized and unconfirmed requests",
    async () => {

        await withFixture(async context => {

            const operation =
                await context.operation();

            const unauthorized =
                await context.post(
                    "/admin/privacy",
                    operation,
                    "invalid-secret"
                );

            assert.equal(
                unauthorized.status,
                401
            );

            const unconfirmed =
                await context.post(
                    "/admin/privacy",
                    {
                        action: operation.action,
                        twitchUserId:
                            operation.twitchUserId
                    }
                );

            assert.equal(
                unconfirmed.status,
                400
            );

            const wrongConfirmation =
                await context.post(
                    "/admin/privacy",
                    {
                        ...operation,
                        confirmation: "wrong"
                    }
                );

            assert.equal(
                wrongConfirmation.status,
                400
            );

            assert.equal(
                context.callbacks(),
                0
            );

            assert.equal(
                context.messageCount(),
                2
            );
        });
    }
);

test(
    "Guarded privacy admin disables legacy ticket, grant and revoke routes",
    async () => {

        await withFixture(async context => {

            for (const path of [
                "/admin/ticket",
                "/admin/grant",
                "/admin/revoke"
            ]) {

                const response =
                    await context.post(
                        path,
                        {
                            recipientId: "test",
                            streamerId: SUBJECT,
                            channelId: SUBJECT
                        }
                    );

                assert.equal(
                    response.status,
                    404
                );
            }

            assert.equal(
                context.callbacks(),
                0
            );
        });
    }
);

test(
    "Confirmed HTTP operation executes real deletion and survives admin restart",
    async () => {

        await withFixture(async context => {

            const operation =
                await context.operation();

            const result =
                await context.post(
                    "/admin/privacy",
                    operation
                );

            assert.equal(
                result.status,
                200
            );

            assert.equal(
                result.body.state,
                "completed"
            );

            assert.equal(
                result.body.deletedMessages,
                1
            );

            assert.equal(
                context.messageCount(),
                1
            );

            assert.equal(
                context.callbacks(),
                1
            );

            await context.restart();

            const stored =
                await context.post(
                    "/admin/privacy/status",
                    {
                        operationId:
                            operation.operationId
                    }
                );

            assert.equal(
                stored.status,
                200
            );

            assert.equal(
                stored.body.state,
                "completed"
            );

            assert.equal(
                stored.body.deletedMessages,
                1
            );

            const duplicate =
                await context.post(
                    "/admin/privacy",
                    operation
                );

            assert.equal(
                duplicate.status,
                409
            );

            assert.equal(
                context.callbacks(),
                1
            );

            assert.equal(
                context.messageCount(),
                1
            );
        });
    }
);

test(
    "Channel removal reports unresolved remote authorization",
    async () => {

        await withFixture(async context => {

            const operation =
                await context.operation(
                    "remove-channel",
                    OTHER
                );

            const result =
                await context.post(
                    "/admin/privacy",
                    operation
                );

            assert.equal(
                result.status,
                202
            );

            assert.equal(
                result.body.state,
                "verification-required"
            );

            assert.equal(
                result.body.deletedMessages,
                2
            );

            assert.equal(
                context.messageCount(),
                0
            );

            await context.restart();

            const stored =
                await context.post(
                    "/admin/privacy/status",
                    {
                        operationId:
                            operation.operationId
                    }
                );

            assert.equal(
                stored.body.state,
                "verification-required"
            );

            const another =
                await context.post(
                    "/admin/privacy",
                    await context.operation(
                        "remove-channel",
                        OTHER
                    )
                );

            assert.equal(
                another.status,
                409
            );

            assert.equal(
                context.callbacks(),
                1
            );
        });
    }
);

test(
    "Failure after actual database commit remains uncertain and blocks blind retry",
    async () => {

        await withFixture(async context => {

            context.setFailure();

            const operation =
                await context.operation();

            const result =
                await context.post(
                    "/admin/privacy",
                    operation
                );

            assert.equal(
                result.status,
                500
            );

            assert.equal(
                result.body.state,
                "uncertain"
            );

            // Deletion actually happened even though
            // the HTTP result could not confirm completion.
            assert.equal(
                context.messageCount(),
                1
            );

            await context.restart();

            const stored =
                await context.post(
                    "/admin/privacy/status",
                    {
                        operationId:
                            operation.operationId
                    }
                );

            assert.equal(
                stored.body.state,
                "uncertain"
            );

            const another =
                await context.post(
                    "/admin/privacy",
                    await context.operation()
                );

            assert.equal(
                another.status,
                409
            );

            assert.equal(
                context.callbacks(),
                1
            );
        });
    }
);

test(
    "Production admin refuses missing journal or gateway database as journal",
    async () => {

        await withFixture(async context => {

            const port = await freePort();

            await assert.rejects(() =>
                startLocalAdminServer({
                    ...context.options,
                    port,
                    privacyJournalPath: undefined
                })
            );

            await assert.rejects(() =>
                startLocalAdminServer({
                    ...context.options,
                    port,
                    privacyJournalPath:
                        context.journal + ".missing"
                })
            );

            await assert.rejects(() =>
                startLocalAdminServer({
                    ...context.options,
                    port,
                    privacyJournalPath:
                        context.database
                })
            );

            assert.equal(
                context.callbacks(),
                0
            );

            assert.equal(
                context.messageCount(),
                2
            );
        });
    }
);

test(
    "A persisted started intent blocks execution after process interruption",
    async () => {

        await withFixture(async context => {

            const operation =
                await context.operation();

            const audit = new DatabaseSync(
                context.journal
            );

            try {

                audit.prepare(`
                    INSERT INTO privacy_operations (
                        operation_id,
                        action,
                        twitch_user_id,
                        state,
                        started_at
                    )
                    VALUES (?, ?, ?, 'started', ?)
                `).run(
                    operation.operationId,
                    operation.action,
                    operation.twitchUserId,
                    new Date().toISOString()
                );

            } finally {

                audit.close();
            }

            await context.restart();

            const status =
                await context.post(
                    "/admin/privacy/status",
                    {
                        operationId:
                            operation.operationId
                    }
                );

            assert.equal(
                status.body.state,
                "started"
            );

            const result =
                await context.post(
                    "/admin/privacy",
                    await context.operation()
                );

            assert.equal(
                result.status,
                409
            );

            assert.equal(
                context.callbacks(),
                0
            );

            assert.equal(
                context.messageCount(),
                2
            );
        });
    }
);

test(
    "Authoritative preview reports actual database counts without mutation",
    async () => {

        await withFixture(async context => {

            const denied = await context.post(
                "/admin/privacy/preview",
                {
                    action: "erase-author",
                    twitchUserId: SUBJECT
                },
                "invalid-secret"
            );

            assert.equal(denied.status, 401);

            const invalid = await context.post(
                "/admin/privacy/preview",
                {
                    action: "erase-author",
                    twitchUserId: SUBJECT,
                    database: "another.sqlite"
                }
            );

            assert.equal(invalid.status, 400);

            const preview = await context.post(
                "/admin/privacy/preview",
                {
                    action: "erase-author",
                    twitchUserId: SUBJECT
                }
            );

            assert.equal(preview.status, 200);

            assert.equal(
                preview.body.preview.affected.messages,
                1
            );

            assert.equal(
                preview.body.preview.mode,
                "READ_ONLY_PREVIEW"
            );

            assert.equal(
                preview.body.preview.scope.credentialsIncluded,
                false
            );

            assert.equal(
                context.messageCount(),
                2
            );

            assert.equal(
                context.callbacks(),
                0
            );

            const audit = new DatabaseSync(
                context.journal,
                { readOnly: true }
            );

            try {

                assert.equal(
                    audit.prepare(`
                        SELECT COUNT(*) AS total
                        FROM privacy_operations
                    `).get().total,
                    0
                );

            } finally {

                audit.close();
            }
        });
    }
);

test(
    "Syntactically confirmed request without server-issued preview is rejected",
    async () => {

        await withFixture(async context => {

            const operationId = randomUUID();

            const result = await context.post(
                "/admin/privacy",
                {
                    action: "erase-author",
                    twitchUserId: SUBJECT,
                    operationId,
                    confirmation:
                        `erase-author ${SUBJECT} ${operationId}`
                }
            );

            assert.equal(result.status, 409);

            assert.equal(
                result.body.error,
                "PREVIEW_REQUIRED_OR_EXPIRED"
            );

            assert.equal(context.callbacks(), 0);

            assert.equal(
                context.messageCount(),
                2
            );
        });
    }
);

test(
    "A valid preview cannot authorize another subject or action",
    async () => {

        await withFixture(async context => {

            const operation =
                await context.operation();

            const foreignSubject =
                await context.post(
                    "/admin/privacy",
                    {
                        ...operation,
                        twitchUserId: OTHER,
                        confirmation:
                            `${operation.action} ${OTHER} ${operation.operationId}`
                    }
                );

            assert.equal(
                foreignSubject.status,
                409
            );

            const foreignAction =
                await context.post(
                    "/admin/privacy",
                    {
                        ...operation,
                        action: "opt-out-author",
                        confirmation:
                            `opt-out-author ${SUBJECT} ${operation.operationId}`
                    }
                );

            assert.equal(
                foreignAction.status,
                409
            );

            assert.equal(context.callbacks(), 0);

            assert.equal(
                context.messageCount(),
                2
            );

            const accepted = await context.post(
                "/admin/privacy",
                operation
            );

            assert.equal(accepted.status, 200);

            assert.equal(context.callbacks(), 1);

            assert.equal(
                context.messageCount(),
                1
            );
        });
    }
);

test(
    "A pending preview becomes invalid after actual admin restart",
    async () => {

        await withFixture(async context => {

            const operation =
                await context.operation();

            await context.restart();

            const rejected = await context.post(
                "/admin/privacy",
                operation
            );

            assert.equal(rejected.status, 409);

            assert.equal(
                rejected.body.error,
                "PREVIEW_REQUIRED_OR_EXPIRED"
            );

            assert.equal(context.callbacks(), 0);

            assert.equal(
                context.messageCount(),
                2
            );

            const fresh =
                await context.operation();

            const accepted = await context.post(
                "/admin/privacy",
                fresh
            );

            assert.equal(accepted.status, 200);

            assert.equal(context.callbacks(), 1);

            assert.equal(
                context.messageCount(),
                1
            );
        });
    }
);

test(
    "Concurrent execution requests cannot consume the same preview twice",
    async () => {

        await withFixture(async context => {

            const operation =
                await context.operation();

            const responses = await Promise.all([
                context.post(
                    "/admin/privacy",
                    operation
                ),
                context.post(
                    "/admin/privacy",
                    operation
                )
            ]);

            assert.deepEqual(
                responses.map(r => r.status)
                    .sort((a, b) => a - b),
                [200, 409]
            );

            assert.equal(context.callbacks(), 1);

            assert.equal(
                context.messageCount(),
                1
            );
        });
    }
);

test(
    "Guarded admin cannot start without an authoritative preview provider",
    async () => {

        await withFixture(async context => {

            await assert.rejects(() =>
                startLocalAdminServer({
                    ...context.options,
                    port: context.options.port,
                    privacyPreview: undefined
                }),
                /requires a privacy journal, preview and executor/
            );

            assert.equal(
                context.callbacks(),
                0
            );
        });
    }
);

function reconcileRequest(context, operation) {

    return context.post(
        "/admin/privacy/reconcile",
        {
            operationId: operation.operationId,
            confirmation:
                `reconcile ${operation.operationId}`
        }
    );
}

function readActualReceipt(context, operationId) {

    return context.options.privacyReceipt(
        operationId
    );
}

function seedInterruptedIntent(context, operation) {

    const audit = new DatabaseSync(
        context.journal
    );

    try {

        audit.prepare(`
            INSERT INTO privacy_operations (
                operation_id,
                action,
                twitch_user_id,
                state,
                started_at
            )
            VALUES (?, ?, ?, 'started', ?)
        `).run(
            operation.operationId,
            operation.action,
            operation.twitchUserId,
            new Date().toISOString()
        );

    } finally {

        audit.close();
    }
}

test(
    "Committed erasure is reconciled after restart without executing again",
    async () => {

        await withFixture(async context => {

            context.setFailure();

            const operation =
                await context.operation();

            const failed = await context.post(
                "/admin/privacy",
                operation
            );

            assert.equal(failed.status, 500);
            assert.equal(failed.body.state, "uncertain");

            const receipt = readActualReceipt(
                context,
                operation.operationId
            );

            assert.equal(
                receipt.deletedMessages,
                1
            );

            assert.equal(
                receipt.twitchUserId,
                SUBJECT
            );

            assert.equal(context.messageCount(), 1);
            assert.equal(context.callbacks(), 1);

            await context.restart();

            const resolved = await reconcileRequest(
                context,
                operation
            );

            assert.equal(resolved.status, 200);
            assert.equal(resolved.body.state, "completed");
            assert.equal(resolved.body.deletedMessages, 1);

            assert.equal(
                resolved.body.reconciledFrom,
                "uncertain"
            );

            assert.equal(context.callbacks(), 1);
            assert.equal(context.messageCount(), 1);

            await context.restart();

            const status = await context.post(
                "/admin/privacy/status",
                {
                    operationId:
                        operation.operationId
                }
            );

            assert.equal(status.status, 200);
            assert.equal(status.body.state, "completed");

            assert.equal(
                status.body.reconciledFrom,
                "uncertain"
            );

            assert.ok(status.body.reconciledAt);

            const repeated = await reconcileRequest(
                context,
                operation
            );

            assert.equal(repeated.status, 409);
            assert.equal(context.callbacks(), 1);
        });
    }
);

test(
    "Creator removal receipt never falsely confirms remote authorization revocation",
    async () => {

        await withFixture(async context => {

            context.setFailure();

            const operation =
                await context.operation(
                    "remove-channel",
                    OTHER
                );

            const failed = await context.post(
                "/admin/privacy",
                operation
            );

            assert.equal(failed.status, 500);
            assert.equal(context.messageCount(), 0);

            await context.restart();

            const resolved = await reconcileRequest(
                context,
                operation
            );

            assert.equal(resolved.status, 202);

            assert.equal(
                resolved.body.state,
                "verification-required"
            );

            assert.equal(
                resolved.body.remote,
                "verification-required"
            );

            assert.equal(
                resolved.body.deletedMessages,
                2
            );

            assert.equal(context.callbacks(), 1);
        });
    }
);

test(
    "Interrupted intent without receipt cannot be declared completed",
    async () => {

        await withFixture(async context => {

            const operation =
                await context.operation();

            seedInterruptedIntent(
                context,
                operation
            );

            await context.restart();

            const result = await reconcileRequest(
                context,
                operation
            );

            assert.equal(result.status, 409);

            assert.equal(
                result.body.error,
                "NO_TRANSACTION_RECEIPT"
            );

            assert.equal(
                result.body.state,
                "started"
            );

            assert.equal(context.callbacks(), 0);
            assert.equal(context.messageCount(), 2);

            const duplicate = await context.post(
                "/admin/privacy",
                await context.operation()
            );

            assert.equal(duplicate.status, 409);
            assert.equal(context.callbacks(), 0);
        });
    }
);

test(
    "Receipt for a different subject is rejected without changing journal",
    async () => {

        await withFixture(async context => {

            context.setFailure();

            const operation =
                await context.operation();

            await context.post(
                "/admin/privacy",
                operation
            );

            // Deliberate corruption of isolated test evidence.
            const db = new DatabaseSync(
                context.database
            );

            try {

                db.prepare(`
                    UPDATE privacy_execution_receipts
                    SET twitch_user_id = ?
                    WHERE operation_id = ?
                `).run(
                    OTHER,
                    operation.operationId
                );

            } finally {

                db.close();
            }

            const result = await reconcileRequest(
                context,
                operation
            );

            assert.equal(result.status, 409);

            assert.equal(
                result.body.error,
                "TRANSACTION_RECEIPT_MISMATCH"
            );

            const status = await context.post(
                "/admin/privacy/status",
                {
                    operationId:
                        operation.operationId
                }
            );

            assert.equal(
                status.body.state,
                "uncertain"
            );

            assert.equal(context.callbacks(), 1);
        });
    }
);

test(
    "Reconciliation cannot finalize an operation still executing",
    async () => {

        await withFixture(async context => {

            const original =
                context.options.applyPrivacyAction;

            let release;
            let entered;

            const gate = new Promise(resolve => {
                release = resolve;
            });

            const executionEntered =
                new Promise(resolve => {
                    entered = resolve;
                });

            context.options.applyPrivacyAction =
                async (...args) => {

                    const result =
                        await original(...args);

                    entered();

                    await gate;

                    return result;
                };

            await context.restart();

            const operation =
                await context.operation();

            const executing = context.post(
                "/admin/privacy",
                operation
            );

            try {

                await Promise.race([
                    executionEntered,
                    executing.then(() => {
                        throw new Error(
                            "Operation exited before reconciliation gate."
                        );
                    })
                ]);

                assert.ok(
                    readActualReceipt(
                        context,
                        operation.operationId
                    )
                );

                const premature =
                    await reconcileRequest(
                        context,
                        operation
                    );

                assert.equal(premature.status, 409);

                assert.equal(
                    premature.body.error,
                    "OPERATION_IN_PROGRESS"
                );

                assert.equal(context.callbacks(), 1);

            } finally {

                release();

                const completed =
                    await executing;

                assert.equal(completed.status, 200);
            }
        });
    }
);

test(
    "Reconciliation requires authentication and explicit confirmation",
    async () => {

        await withFixture(async context => {

            const operation =
                await context.operation();

            seedInterruptedIntent(
                context,
                operation
            );

            const body = {
                operationId:
                    operation.operationId,

                confirmation:
                    `reconcile ${operation.operationId}`
            };

            const denied = await context.post(
                "/admin/privacy/reconcile",
                body,
                "invalid-secret"
            );

            assert.equal(denied.status, 401);

            const invalid = await context.post(
                "/admin/privacy/reconcile",
                {
                    ...body,
                    confirmation: "wrong"
                }
            );

            assert.equal(invalid.status, 400);

            assert.equal(context.callbacks(), 0);
            assert.equal(context.messageCount(), 2);
        });
    }
);

test(
    "Receipt insertion failure rolls back actual deletion and privacy marker",
    async () => {

        await withFixture(async context => {

            const first =
                await context.operation();

            const completed = await context.post(
                "/admin/privacy",
                first
            );

            assert.equal(completed.status, 200);
            assert.equal(context.messageCount(), 1);

            const db = new DatabaseSync(
                context.database
            );

            try {

                db.exec(`
                    CREATE TRIGGER
                        test_reject_privacy_receipt
                    BEFORE INSERT
                    ON privacy_execution_receipts
                    BEGIN
                        SELECT RAISE(
                            ABORT,
                            'Intentional test receipt failure'
                        );
                    END;
                `);

            } finally {

                db.close();
            }

            const operation =
                await context.operation(
                    "erase-author",
                    OTHER
                );

            const failed = await context.post(
                "/admin/privacy",
                operation
            );

            assert.equal(failed.status, 500);

            assert.equal(
                failed.body.state,
                "uncertain"
            );

            assert.equal(context.messageCount(), 1);

            assert.equal(
                readActualReceipt(
                    context,
                    operation.operationId
                ),
                undefined
            );

            const reader = new DatabaseSync(
                context.database,
                { readOnly: true }
            );

            try {

                const marker = reader.prepare(`
                    SELECT 1
                    FROM privacy_subjects
                    WHERE mode = 'erase-author'
                      AND twitch_user_id = ?
                `).get(OTHER);

                assert.equal(marker, undefined);

                assert.deepEqual(
                    reader.prepare(
                        "PRAGMA integrity_check"
                    ).all().map(row =>
                        row.integrity_check
                    ),
                    ["ok"]
                );

            } finally {

                reader.close();
            }

            const unresolved =
                await reconcileRequest(
                    context,
                    operation
                );

            assert.equal(unresolved.status, 409);

            assert.equal(
                unresolved.body.error,
                "NO_TRANSACTION_RECEIPT"
            );

            assert.equal(context.messageCount(), 1);
        });
    }
);