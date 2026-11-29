import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";
import gatewayPackage from "../../apps/gateway/package.json" with { type: "json" };
import {
    BridgeToGatewaySchema
} from "@hkc/streamconnect-shared";

import {
    startBridgeServer
} from "../../apps/gateway/dist/connections/bridge-server.js";

import {
    DeliveryStore
} from "../../apps/gateway/dist/messaging/delivery-store.js";

import {
    RetentionService
} from "../../apps/gateway/dist/messaging/retention-service.js";

const runRoot = mkdtempSync(
    join(tmpdir(), "hkc-retention-")
);

const databasePath = join(
    runRoot,
    "bridge-retention.sqlite"
);

assert.equal(existsSync(databasePath), false);

process.env.NODE_ENV = "development";
process.env.GATEWAY_DATABASE_PATH = databasePath;
process.env.BRIDGE_GATEWAY_SECRET =
    randomBytes(32).toString("hex");

process.env.GATEWAY_CHAT_RETENTION_HOURS = "24";
process.env.GATEWAY_DEDUP_RETENTION_DAYS = "7";
process.env.GATEWAY_RETENTION_INTERVAL_MINUTES = "60";

const channelId = "retention-bridge-channel";
const recipientId = "retention-bridge-recipient";
const eventId = randomUUID();

let gateway;
let deliveries;
let retention;
let db;
let ws;
let port;

let handlerCalls = 0;
let checks = 0;

const packets = [];

function pass(label) {
    checks++;
    console.log(`PASS ${checks}: ${label}`);
}

async function allocatePort() {
    const server = createServer();

    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });

    const allocated = server.address().port;

    await new Promise((resolve, reject) => {
        server.close(error => {
            if (error) reject(error);
            else resolve();
        });
    });

    return allocated;
}

function count(table) {
    return db.prepare(
        `SELECT COUNT(*) AS count FROM ${table}`
    ).get().count;
}

function snapshot() {
    return {
        messages: count("incoming_chat_messages"),
        deliveries: count("hud_message_deliveries"),
        deduplication: count("eventsub_deduplication")
    };
}

function dedup() {
    return db.prepare(`
        SELECT first_seen_at AS firstSeenAt
        FROM eventsub_deduplication
        WHERE eventsub_message_id = ?
    `).get(eventId);
}

async function expect(predicate, from = 0) {
    const deadline = Date.now() + 5000;

    while (Date.now() < deadline) {
        const found = packets.slice(from).find(predicate);

        if (found) return found;

        if (ws.readyState === WebSocket.CLOSED) {
            throw new Error("Bridge WebSocket closed.");
        }

        await new Promise(resolve => setTimeout(resolve, 10));
    }

    throw new Error("Bridge response timeout.");
}

function envelope(type, payload) {
    return {
        protocolVersion: 1,
        messageId: randomUUID(),
        type,
        sentAt: new Date().toISOString(),
        payload
    };
}

async function sendChat(text) {
    const message = envelope("twitch.chat.message", {
        eventSubMessageId: eventId,
        message: {
            twitchMessageId: eventId,
            channel: {
                id: channelId,
                login: channelId,
                displayName: channelId
            },
            author: {
                id: "viewer-001",
                login: "testviewer",
                displayName: "TestViewer"
            },
            text,
            fragments: [{
                type: "text",
                text
            }],
            badges: [],
            color: null,
            sentAt: new Date().toISOString()
        }
    });

    const from = packets.length;

    const validated = BridgeToGatewaySchema.safeParse(message);

    if (!validated.success) {
        console.error(
            "CHAT_SCHEMA_ERRORS:",
            JSON.stringify(validated.error.issues, null, 2)
        );

        throw new Error("Invalid outgoing chat test packet.");
    }

    ws.send(JSON.stringify(validated.data));

    const ack = await expect(
        packet =>
            packet.type === "bridge.ack" &&
            packet.payload.acknowledgedMessageId ===
                message.messageId,
        from
    );

    assert.equal(ack.payload.accepted, true);
    assert.equal(ack.payload.reason, null);
    assert.equal(ack.payload.eventSubMessageId, eventId);

    return ack;
}

async function start() {
    port = await allocatePort();

    process.env.GATEWAY_BRIDGE_PORT = String(port);

    gateway = await startBridgeServer();

    deliveries = new DeliveryStore(databasePath);
    retention = new RetentionService(databasePath);
    db = new DatabaseSync(databasePath);

    db.exec(`
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 5000;
    `);

    gateway.setPublicationResolver(id =>
        id === channelId ? 1 : null
    );

    // Observe the actual persisted-message callback.
    // Use the real DeliveryStore for the delivery row.
    gateway.setPersistedChatHandler((id, channel) => {
        assert.equal(channel, channelId);

        handlerCalls++;

        deliveries.createDelivery(
            recipientId,
            id
        );
    });

    packets.length = 0;

    ws = new WebSocket(
        `ws://127.0.0.1:${port}`,
        {
            headers: {
                Authorization:
                    `Bearer ${process.env.BRIDGE_GATEWAY_SECRET}`
            }
        }
    );

    ws.on("close", (code, reason) => {
        console.log(
            "BRIDGE_WS_CLOSE:",
            JSON.stringify({
                code,
                reason: reason.toString()
            })
        );
    });

    ws.on("message", raw => {
        packets.push(JSON.parse(raw.toString()));
    });

    ws.on("error", error => {
        console.error("Bridge transport error:", error.message);
    });

    await new Promise((resolve, reject) => {
        ws.once("open", resolve);
        ws.once("error", reject);
    });

    console.log("BRIDGE_CONNECTED_PORT:", port);

    const hello = envelope("bridge.hello", {
        bridgeVersion: "0.1.0-beta.2",
        nodeVersion: process.version
    });

    const validatedHello =
        BridgeToGatewaySchema.safeParse(hello);

    if (!validatedHello.success) {
        console.error(
            "HELLO_SCHEMA_ERRORS:",
            JSON.stringify(
                validatedHello.error.issues,
                null,
                2
            )
        );

        throw new Error("Invalid bridge handshake packet.");
    }

    ws.send(JSON.stringify(validatedHello.data));

    const ready = await expect(
        packet => packet.type === "bridge.ready"
    );

    assert.equal(
        ready.payload.gatewayVersion,
        gatewayPackage.version
    );

    console.log(
        "BRIDGE_HANDSHAKE_VERIFIED:",
        ready.payload.gatewayVersion
    );
}

async function stop() {
    ws?.terminate();
    ws = undefined;

    if (gateway) {
        await gateway.close();
        gateway = undefined;
    }

    retention?.close();
    retention = undefined;

    deliveries?.close();
    deliveries = undefined;

    db?.close();
    db = undefined;
}

try {
    await start();

    await sendChat("Original retention message");

    assert.deepEqual(snapshot(), {
        messages: 1,
        deliveries: 1,
        deduplication: 1
    });

    assert.equal(handlerCalls, 1);

    const original = gateway.messageStore.getMessage(eventId);

    assert.ok(original);

    const originalDedupTimestamp = dedup().firstSeenAt;

    pass("NEW_EVENT_PERSISTED_AND_ACKNOWLEDGED");

    await sendChat("Duplicate payload must not overwrite");

    assert.deepEqual(snapshot(), {
        messages: 1,
        deliveries: 1,
        deduplication: 1
    });

    assert.equal(handlerCalls, 2);

    assert.equal(
        gateway.messageStore.getMessage(eventId).payloadJson,
        original.payloadJson
    );

    assert.equal(
        dedup().firstSeenAt,
        originalDedupTimestamp
    );

    pass("ACTIVE_DUPLICATE_IDEMPOTENT");

    const expiredAt = new Date(
        Date.now() - 25 * 60 * 60 * 1000
    ).toISOString();

    db.prepare(`
        UPDATE incoming_chat_messages
        SET received_at = ?
        WHERE eventsub_message_id = ?
    `).run(expiredAt, eventId);

    db.prepare(`
        UPDATE eventsub_deduplication
        SET first_seen_at = ?
        WHERE eventsub_message_id = ?
    `).run(expiredAt, eventId);

    assert.equal(
        gateway.messageStore.getMessage(eventId),
        null
    );

    await sendChat("Expired duplicate before cleanup");

    assert.equal(handlerCalls, 2);

    assert.deepEqual(snapshot(), {
        messages: 1,
        deliveries: 1,
        deduplication: 1
    });

    pass("EXPIRED_DUPLICATE_NO_FANOUT");

    const cleanup = retention.runOnce();

    assert.equal(cleanup.deletedMessages, 1);
    assert.equal(cleanup.deletedDeliveries, 1);
    assert.equal(cleanup.deletedDeduplicationIds, 0);

    assert.deepEqual(snapshot(), {
        messages: 0,
        deliveries: 0,
        deduplication: 1
    });

    console.log(
        "RETENTION_CLEANUP:",
        JSON.stringify(cleanup)
    );

    pass("CHAT_AND_DELIVERY_REMOVED_DEDUP_RETAINED");

    await sendChat("Deleted duplicate must not return");

    assert.equal(handlerCalls, 2);

    assert.deepEqual(snapshot(), {
        messages: 0,
        deliveries: 0,
        deduplication: 1
    });

    assert.equal(
        dedup().firstSeenAt,
        expiredAt
    );

    pass("DEDUP_ONLY_EVENT_ACK_WITHOUT_RECREATION");

    await stop();
    await start();

    await sendChat("Duplicate after gateway restart");

    assert.equal(handlerCalls, 2);

    assert.deepEqual(snapshot(), {
        messages: 0,
        deliveries: 0,
        deduplication: 1
    });

    pass("DEDUP_ONLY_EVENT_SURVIVES_RESTART");

    const dedupExpiredAt = new Date(
        Date.now() - 8 * 24 * 60 * 60 * 1000
    ).toISOString();

    db.prepare(`
        UPDATE eventsub_deduplication
        SET first_seen_at = ?
        WHERE eventsub_message_id = ?
    `).run(dedupExpiredAt, eventId);

    const dedupCleanup = retention.runOnce();

    assert.equal(dedupCleanup.deletedMessages, 0);
    assert.equal(dedupCleanup.deletedDeliveries, 0);
    assert.equal(dedupCleanup.deletedDeduplicationIds, 1);

    assert.deepEqual(snapshot(), {
        messages: 0,
        deliveries: 0,
        deduplication: 0
    });

    pass("DEDUPLICATION_EXPIRES_AFTER_7_DAYS");

    await sendChat("Event accepted after dedup expiry");

    assert.equal(handlerCalls, 3);

    assert.deepEqual(snapshot(), {
        messages: 1,
        deliveries: 1,
        deduplication: 1
    });

    assert.ok(
        gateway.messageStore.getMessage(eventId)
    );

    pass("EVENT_ACCEPTED_AFTER_DEDUP_EXPIRY");

    const integrity = db.prepare(
        "PRAGMA integrity_check"
    ).get();

    assert.equal(
        Object.values(integrity)[0],
        "ok"
    );

    assert.equal(
        db.prepare("PRAGMA foreign_key_check").all().length,
        0
    );

    pass("SQLITE_INTEGRITY_AND_FOREIGN_KEYS_OK");

    console.log("HANDLER_CALLS:", handlerCalls);
    console.log("FINAL_DATABASE_STATE:", JSON.stringify(snapshot()));
    console.log("ASSERTION_GROUPS_PASSED:", checks);
    console.log("RETENTION_BRIDGE_RUNTIME_VERIFIED");

} finally {
    await stop();
    rmSync(runRoot, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 200
    });
}
