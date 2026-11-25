import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
    MessageStore
} from "../../apps/gateway/dist/messaging/message-store.js";

import {
    DeliveryStore
} from "../../apps/gateway/dist/messaging/delivery-store.js";

import {
    RetentionService,
    readRetentionPolicy
} from "../../apps/gateway/dist/messaging/retention-service.js";

process.env.GATEWAY_CHAT_RETENTION_HOURS = "24";
process.env.GATEWAY_DEDUP_RETENTION_DAYS = "7";
process.env.GATEWAY_RETENTION_INTERVAL_MINUTES = "60";

const runRoot = mkdtempSync(
    join(tmpdir(), "hkc-retention-")
);

const databasePath = join(
    runRoot,
    "retention-test.sqlite"
);

assert.equal(
    existsSync(databasePath),
    false,
    "Test database must not already exist"
);

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const now = new Date();
const iso = offset =>
    new Date(now.getTime() + offset).toISOString();

let checks = 0;
let db;
let messages;
let deliveries;
let retention;

function pass(label) {
    checks++;
    console.log(`PASS ${checks}: ${label}`);
}

function count(table) {
    return db.prepare(
        `SELECT COUNT(*) AS count FROM ${table}`
    ).get().count;
}

function dedup(id) {
    return db.prepare(`
        SELECT first_seen_at AS firstSeenAt
        FROM eventsub_deduplication
        WHERE eventsub_message_id = ?
    `).get(id);
}

function physicalMessage(id) {
    return db.prepare(`
        SELECT eventsub_message_id
        FROM incoming_chat_messages
        WHERE eventsub_message_id = ?
    `).get(id);
}

function input(id) {
    return {
        eventSubMessageId: id,
        protocolMessageId: randomUUID(),
        channelId: "retention-channel",
        publicationGeneration: 1,
        payloadJson: JSON.stringify({
            text: "SQLite retention fixture"
        })
    };
}

function seed(id, timestamp) {
    assert.deepEqual(
        messages.store(input(id)),
        { stored: true, duplicate: false }
    );

    db.prepare(`
        UPDATE incoming_chat_messages
        SET received_at = ?
        WHERE eventsub_message_id = ?
    `).run(timestamp, id);

    db.prepare(`
        UPDATE eventsub_deduplication
        SET first_seen_at = ?
        WHERE eventsub_message_id = ?
    `).run(timestamp, id);

    assert.equal(
        deliveries.createDelivery("recipient-a", id),
        true
    );
}

function snapshot() {
    return {
        messages: count("incoming_chat_messages"),
        deliveries: count("hud_message_deliveries"),
        deduplication: count("eventsub_deduplication")
    };
}

function closeStores() {
    retention?.close();
    retention = undefined;

    deliveries?.close();
    deliveries = undefined;

    messages?.close();
    messages = undefined;

    db?.close();
    db = undefined;
}

function openStores() {
    messages = new MessageStore(databasePath);
    deliveries = new DeliveryStore(databasePath);
    retention = new RetentionService(databasePath);

    db = new DatabaseSync(databasePath);

    db.exec(`
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 5000;
    `);
}

try {
    assert.deepEqual(
        readRetentionPolicy(),
        {
            chatRetentionHours: 24,
            dedupRetentionDays: 7,
            intervalMinutes: 60
        }
    );

    pass("RETENTION_POLICY_24H_7D_60MIN");

    assert.throws(() => readRetentionPolicy({
        GATEWAY_CHAT_RETENTION_HOURS: "0"
    }));

    assert.throws(() => readRetentionPolicy({
        GATEWAY_CHAT_RETENTION_HOURS: "48",
        GATEWAY_DEDUP_RETENTION_DAYS: "1"
    }));

    pass("INVALID_POLICY_REJECTED");

    // Create the original pre-retention schema.
    db = new DatabaseSync(databasePath);

    db.exec(`
        CREATE TABLE incoming_chat_messages (
            eventsub_message_id TEXT PRIMARY KEY,
            protocol_message_id TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            received_at TEXT NOT NULL,
            delivery_status TEXT NOT NULL DEFAULT 'pending'
                CHECK (
                    delivery_status IN ('pending', 'delivered')
                ),
            channel_id TEXT,
            publication_generation INTEGER
                CHECK (publication_generation >= 1)
        );

        CREATE TABLE retention_unrelated_fixture (
            id TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        INSERT INTO retention_unrelated_fixture
        VALUES ('untouched', 'preserve');
    `);

    db.prepare(`
        INSERT INTO incoming_chat_messages (
            eventsub_message_id,
            protocol_message_id,
            payload_json,
            received_at,
            channel_id,
            publication_generation
        ) VALUES (?, ?, ?, ?, ?, ?)
    `).run(
        "legacy-message",
        randomUUID(),
        '{"text":"legacy fixture"}',
        iso(-2 * DAY),
        "retention-channel",
        1
    );

    db.close();
    db = undefined;

    openStores();

    assert.equal(
        dedup("legacy-message").firstSeenAt,
        iso(-2 * DAY)
    );

    pass("LEGACY_EVENTSUB_MIGRATION");

    const additionalStore = new MessageStore(databasePath);

    try {
        assert.equal(
            count("eventsub_deduplication"),
            1
        );
    } finally {
        additionalStore.close();
    }

    pass("MIGRATION_IDEMPOTENT");

    assert.deepEqual(
        messages.store(input("legacy-message")),
        { stored: false, duplicate: true }
    );

    pass("MIGRATED_DUPLICATE_REJECTED");

    seed("fresh", iso(-23 * HOUR));
    seed("chat-boundary", iso(-DAY));
    seed("chat-expired", iso(-2 * DAY));
    seed("ack-expired", iso(-3 * DAY));
    seed("dedup-boundary", iso(-7 * DAY));
    seed("dedup-expired", iso(-8 * DAY));
    seed("dedup-retained", iso(-7 * DAY + 60_000));

    deliveries.createDelivery(
        "recipient-b",
        "chat-expired"
    );

    deliveries.recordAttempt(
        "recipient-a",
        "ack-expired"
    );

    assert.equal(
        deliveries.acknowledge(
            "recipient-a",
            "ack-expired"
        ),
        true
    );

    assert.equal(
        deliveries.getDelivery(
            "recipient-a",
            "ack-expired"
        ).status,
        "acknowledged"
    );

    pass("PENDING_AND_ACKNOWLEDGED_FIXTURES");

    assert.ok(messages.getMessage("fresh"));
    assert.equal(
        messages.getMessage("chat-expired"),
        null
    );

    assert.ok(physicalMessage("chat-expired"));

    pass("LOGICAL_EXPIRY_BEFORE_PHYSICAL_CLEANUP");

    const pendingIds = messages.readPending(1000)
        .map(row => row.eventSubMessageId);

    assert.deepEqual(pendingIds, ["fresh"]);

    pass("EXPIRED_MESSAGES_EXCLUDED_FROM_QUEUE");

    assert.deepEqual(
        messages.store(input("chat-expired")),
        { stored: false, duplicate: true }
    );

    pass("DUPLICATE_BEFORE_CLEANUP_REJECTED");

    // Force a real SQLite transaction failure.
    const beforeFailure = snapshot();

    db.exec(`
        CREATE TRIGGER retention_forced_failure
        BEFORE DELETE ON incoming_chat_messages
        BEGIN
            SELECT RAISE(
                ABORT,
                'RETENTION_ROLLBACK_TEST'
            );
        END;
    `);

    assert.throws(
        () => retention.runOnce(now),
        /RETENTION_ROLLBACK_TEST/
    );

    assert.deepEqual(
        snapshot(),
        beforeFailure
    );

    assert.ok(
        deliveries.getDelivery(
            "recipient-a",
            "chat-expired"
        )
    );

    db.exec(`
        DROP TRIGGER retention_forced_failure;
    `);

    pass("FAILED_CLEANUP_TRANSACTION_ROLLED_BACK");

    const result = retention.runOnce(now);

    console.log(
        "CLEANUP_RESULT:",
        JSON.stringify(result)
    );

    assert.equal(result.deletedMessages, 7);
    assert.equal(result.deletedDeliveries, 7);
    assert.equal(result.deletedDeduplicationIds, 2);

    pass("EXACT_CLEANUP_COUNTS");

    assert.equal(
        physicalMessage("chat-boundary"),
        undefined
    );

    assert.equal(
        physicalMessage("chat-expired"),
        undefined
    );

    assert.ok(physicalMessage("fresh"));

    pass("CHAT_24H_BOUNDARY_VERIFIED");

    assert.equal(
        deliveries.getDelivery(
            "recipient-a",
            "chat-expired"
        ),
        null
    );

    assert.equal(
        deliveries.getDelivery(
            "recipient-b",
            "chat-expired"
        ),
        null
    );

    assert.equal(
        deliveries.getDelivery(
            "recipient-a",
            "ack-expired"
        ),
        null
    );

    assert.ok(
        deliveries.getDelivery(
            "recipient-a",
            "fresh"
        )
    );

    pass("PENDING_AND_ACKNOWLEDGED_DELIVERIES_REMOVED");

    assert.equal(
        dedup("dedup-boundary"),
        undefined
    );

    assert.equal(
        dedup("dedup-expired"),
        undefined
    );

    assert.ok(dedup("dedup-retained"));
    assert.ok(dedup("chat-expired"));
    assert.ok(dedup("legacy-message"));

    pass("DEDUPLICATION_7D_BOUNDARY_VERIFIED");

    assert.deepEqual(
        messages.store(input("chat-expired")),
        { stored: false, duplicate: true }
    );

    assert.equal(
        physicalMessage("chat-expired"),
        undefined
    );

    pass("DEDUP_ONLY_EVENT_NOT_RECREATED");

    const secondCleanup = retention.runOnce(now);

    assert.equal(secondCleanup.deletedMessages, 0);
    assert.equal(secondCleanup.deletedDeliveries, 0);
    assert.equal(secondCleanup.deletedDeduplicationIds, 0);

    pass("CLEANUP_IDEMPOTENT");

    assert.equal(
        db.prepare(`
            SELECT value
            FROM retention_unrelated_fixture
            WHERE id = 'untouched'
        `).get().value,
        "preserve"
    );

    pass("UNRELATED_TABLE_UNCHANGED");

    const persistedState = snapshot();

    closeStores();
    openStores();

    assert.deepEqual(
        snapshot(),
        persistedState
    );

    assert.deepEqual(
        messages.store(input("chat-expired")),
        { stored: false, duplicate: true }
    );

    pass("DEDUPLICATION_PERSISTS_AFTER_REOPEN");

    assert.deepEqual(
        messages.store(input("dedup-expired")),
        { stored: true, duplicate: false }
    );

    assert.ok(
        messages.getMessage("dedup-expired")
    );

    pass("EVENT_ACCEPTED_AFTER_DEDUP_RETENTION");

    // Verify atomicity of message + deduplication storage.
    db.exec(`
        CREATE TRIGGER retention_store_failure
        BEFORE INSERT ON incoming_chat_messages
        WHEN NEW.eventsub_message_id = 'store-rollback'
        BEGIN
            SELECT RAISE(
                ABORT,
                'STORE_ROLLBACK_TEST'
            );
        END;
    `);

    assert.throws(
        () => messages.store(input("store-rollback")),
        /STORE_ROLLBACK_TEST/
    );

    assert.equal(
        dedup("store-rollback"),
        undefined
    );

    assert.equal(
        physicalMessage("store-rollback"),
        undefined
    );

    db.exec(`
        DROP TRIGGER retention_store_failure;
    `);

    assert.deepEqual(
        messages.store(input("store-rollback")),
        { stored: true, duplicate: false }
    );

    pass("MESSAGE_AND_DEDUP_STORAGE_ATOMIC");

    const integrity = db.prepare(
        "PRAGMA integrity_check"
    ).all();

    assert.equal(
        integrity.length,
        1
    );

    assert.equal(
        Object.values(integrity[0])[0],
        "ok"
    );

    pass("SQLITE_INTEGRITY_OK");

    assert.equal(
        db.prepare("PRAGMA foreign_key_check").all().length,
        0
    );

    pass("NO_FOREIGN_KEY_VIOLATIONS");

    console.log(
        "FINAL_DATABASE_STATE:",
        JSON.stringify(snapshot())
    );

    console.log(`ASSERTION_GROUPS_PASSED: ${checks}`);
    console.log("RETENTION_SQLITE_RUNTIME_VERIFIED");

} finally {
    closeStores();
    rmSync(runRoot, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 200
    });
}