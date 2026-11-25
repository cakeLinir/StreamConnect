import { DatabaseSync } from "node:sqlite";
import { readHudResourcePolicy } from "../../apps/gateway/dist/resource-policy.js";

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";

import { HudTicketStore } from "../../apps/gateway/dist/auth/hud-ticket-store.js";
import { ChannelAuthorizationStore } from "../../apps/gateway/dist/auth/channel-authorization-store.js";
import { ChannelRegistryStore } from "../../apps/gateway/dist/auth/channel-registry-store.js";
import { MessageStore } from "../../apps/gateway/dist/messaging/message-store.js";
import { DeliveryStore } from "../../apps/gateway/dist/messaging/delivery-store.js";
import { startHudServer } from "../../apps/gateway/dist/connections/hud-server.js";
import { GatewayToClientSchema } from "../../packages/shared/dist/index.js";

const directory = mkdtempSync(join(tmpdir(), "hkc-ws-replay-"));
const databasePath = join(directory, "gateway.sqlite");

const recipientId = "hud-security";
const channelId = "channel-security";
const ackTimeoutMs = 1000;

let tickets;
let authorizations;
let registry;
let messages;
let deliveries;
let server;

const clients = new Set();

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function openStores() {
    tickets = new HudTicketStore();
    messages = new MessageStore(databasePath);
    deliveries = new DeliveryStore(databasePath);
    authorizations = new ChannelAuthorizationStore(databasePath);
    registry = new ChannelRegistryStore(databasePath);
}

function closeStores() {
    deliveries?.close();
    messages?.close();
    registry?.close();
    authorizations?.close();

    deliveries = null;
    messages = null;
    registry = null;
    authorizations = null;
}

async function start() {
    server = await startHudServer({
        resourcePolicy: readHudResourcePolicy({}),
        ticketStore: tickets,
        authorizationStore: authorizations,
        channelRegistry: registry,
        messageStore: messages,
        deliveryStore: deliveries,
        ackTimeoutMs,
        maxSessionAttempts: 3
    });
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

async function connect() {
    const ticket = tickets.issue({
        recipientId,
        streamerId: "streamer-security"
    });

    const ws = new WebSocket(
        `ws://127.0.0.1:${server.port}/hud`
    );

    clients.add(ws);

    ws.on("close", (code, reason) => {
        console.log("WEBSOCKET_CLOSE:", JSON.stringify({
            code,
            reason: reason.toString()
        }));
    });

    const packets = [];
    let failure = null;

    ws.on("message", raw => {
        try {
            const packet = JSON.parse(raw.toString());
            const parsed = GatewayToClientSchema.safeParse(packet);

            assert.equal(
                parsed.success,
                true,
                parsed.success ? undefined : parsed.error.message
            );

            packets.push(packet);
        } catch (error) {
            failure = error;
        }
    });

    ws.on("error", error => {
        failure = error;
    });

    function send(type, payload) {
        ws.send(JSON.stringify(envelope(type, payload)));
    }

    async function expect(predicate, label, from = 0) {
        const deadline = Date.now() + 30000;

        while (Date.now() < deadline) {
            if (failure) throw failure;

            const found = packets.slice(from).find(predicate);
            if (found) return found;

            if (ws.readyState === WebSocket.CLOSED) {
                throw new Error(`WebSocket closed: ${label}`);
            }

            await wait(10);
        }

        console.error("PROTOCOL_TIMEOUT_DIAGNOSTIC:", JSON.stringify({
            label,
            from,
            readyState: ws.readyState,
            packetCount: packets.length,
            recentPackets: packets.slice(from)
                .filter(packet => packet.type !== "chat.message")
                .slice(-20)
                .map(packet => ({
                    type: packet.type,
                    payload: packet.payload
                }))
        }));

        throw new Error(`Timeout: ${label}`);
    }

    await new Promise((resolve, reject) => {
        ws.once("open", resolve);
        ws.once("error", reject);
    });

    send("auth.authenticate", { ticket });

    const auth = await expect(
        packet => packet.type === "auth.result",
        "auth.result"
    );

    assert.equal(auth.payload.authenticated, true);

    send("client.hello", {
        clientVersion: "0.1.0",
        gameVersion: "3.4",
        modVersion: "0.1.0"
    });

    await expect(
        packet => packet.type === "connection.ready",
        "connection.ready"
    );

    return { ws, packets, send, expect };
}

async function select(client) {
    const from = client.packets.length;

    client.send("channel.selection.set", {
        channelIds: [channelId]
    });

    const response = await client.expect(
        packet =>
            packet.type === "channel.selection.updated" &&
            packet.payload.channelIds.includes(channelId),
        "channel.selection.updated",
        from
    );

    assert.deepEqual(response.payload.channelIds, [channelId]);
}

async function synchronize(client) {
    const nonce = randomUUID();
    const from = client.packets.length;

    client.send("connection.ping", { nonce });

    await client.expect(
        packet =>
            packet.type === "connection.pong" &&
            packet.payload.nonce === nonce,
        "connection.pong",
        from
    );
}

function chatCount(client, eventId) {
    return client.packets.filter(
        packet =>
            packet.type === "chat.message" &&
            packet.payload.twitchMessageId === eventId
    ).length;
}

function persist(eventId, generation) {
    const chat = {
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
        text: "HKC publication replay security test",
        fragments: [{
            type: "text",
            text: "HKC publication replay security test"
        }],
        badges: [],
        color: null,
        sentAt: new Date().toISOString()
    };

    const result = messages.store({
        eventSubMessageId: eventId,
        protocolMessageId: randomUUID(),
        channelId,
        publicationGeneration: generation,
        payloadJson: JSON.stringify(chat)
    });

    assert.equal(result.stored, true);
    assert.equal(deliveries.createDelivery(recipientId, eventId), true);
}

async function stop() {
    for (const ws of clients) {
        ws.terminate();
    }

    clients.clear();

    if (server) {
        await server.close();
        server = null;
    }
}



let capacityDb;
let assertionGroups = 0;

function pass(label) {
    assertionGroups++;
    console.log("PASS:", label);
}

async function waitFor(predicate, label, timeout = 10000) {
    const deadline = Date.now() + timeout;

    while (Date.now() < deadline) {
        if (predicate()) {
            return;
        }

        await wait(10);
    }

    throw new Error("Timeout: " + label);
}

function deliveryCounts() {
    return { ...capacityDb.prepare(`
        SELECT
            COUNT(*) AS total,
            COALESCE(SUM(
                CASE WHEN delivery_status = 'pending'
                THEN 1 ELSE 0 END
            ), 0) AS pending,
            COALESCE(SUM(
                CASE WHEN delivery_status = 'acknowledged'
                THEN 1 ELSE 0 END
            ), 0) AS acknowledged,
            COALESCE(SUM(attempt_count), 0) AS attempts,
            COALESCE(MAX(attempt_count), 0) AS maxAttempts
        FROM hud_message_deliveries
        WHERE recipient_id = ?
    `).get(recipientId) };
}

function chatPackets(client) {
    return client.packets.filter(
        packet => packet.type === "chat.message"
    );
}

function ack(client, packet) {
    client.send("chat.ack", {
        messageId: packet.messageId
    });
}



const capacity = 1000;
const parallelAckCount = 500;

function eventId(prefix, index) {
    return `${prefix}-${String(index).padStart(4, "0")}`;
}

function batchPackets(client, prefix) {
    return chatPackets(client).filter(
        packet => packet.payload.twitchMessageId.startsWith(
            `${prefix}-`
        )
    );
}

async function exhaustBatch(client, prefix, expected) {
    let lastReport = 0;

    await waitFor(
        () => {
            assert.equal(
                client.ws.readyState,
                WebSocket.OPEN,
                "Session closed during batch exhaustion"
            );

            const count = batchPackets(client, prefix).length;

            if (
                count - lastReport >= 250 ||
                count === expected * 3
            ) {
                if (count !== lastReport) {
                    lastReport = count;

                    console.log(
                        "BATCH_EXHAUSTION_PROGRESS:",
                        JSON.stringify({
                            prefix,
                            packets: count,
                            expected: expected * 3
                        })
                    );
                }
            }

            return count >= expected * 3;
        },
        `${prefix} retry exhaustion`,
        300000
    );

    await wait(ackTimeoutMs * 2);
    await synchronize(client);

    const packets = batchPackets(client, prefix);

    assert.equal(packets.length, expected * 3);

    const counts = new Map();
    const ids = new Map();

    for (const packet of packets) {
        const id = packet.payload.twitchMessageId;

        counts.set(id, (counts.get(id) ?? 0) + 1);

        if (ids.has(id)) {
            assert.equal(packet.messageId, ids.get(id));
        }

        ids.set(id, packet.messageId);
    }

    assert.equal(counts.size, expected);

    for (let index = 1; index <= expected; index++) {
        const id = eventId(prefix, index);

        assert.equal(counts.get(id), 3);

        const delivery = deliveries.getDelivery(
            recipientId,
            id
        );

        assert.equal(delivery.status, "pending");
        assert.equal(delivery.attemptCount, 3);
    }

    return ids;
}

async function clearSelection(client) {
    const from = client.packets.length;

    client.send("channel.selection.set", {
        channelIds: []
    });

    const response = await client.expect(
        packet => packet.type === "channel.selection.updated",
        "empty channel selection",
        from
    );

    assert.deepEqual(response.payload.channelIds, []);
}

async function closeClient(client) {
    if (client.ws.readyState === WebSocket.CLOSED) {
        return;
    }

    const closed = new Promise(resolve => {
        client.ws.once("close", resolve);
    });

    client.ws.close(1000, "Terminal capacity test");

    await closed;
}

try {
    const policy = readHudResourcePolicy({});

    assert.equal(policy.maxInflight, 50);
    assert.equal(policy.replayBatchSize, 100);

    openStores();

    registry.register(
        channelId,
        channelId,
        channelId,
        channelId
    );

    authorizations.grant(recipientId, channelId);
    registry.setPublic(channelId, channelId, true);

    const generation =
        registry.get(channelId).publicationGeneration;

    capacityDb = new DatabaseSync(databasePath);
    capacityDb.exec("PRAGMA foreign_keys = ON;");

    for (let index = 1; index <= capacity; index++) {
        persist(eventId("initial", index), generation);
    }

    assert.deepEqual(deliveryCounts(), {
        total: 1000,
        pending: 1000,
        acknowledged: 0,
        attempts: 0,
        maxAttempts: 0
    });

    await start();

    const sessionA = await connect();

    let sessionAClose = null;

    sessionA.ws.on("close", (code, reason) => {
        sessionAClose = {
            code,
            reason: reason.toString()
        };
    });

    await select(sessionA);
    server.deliverPending(recipientId);

    const initialIds = await exhaustBatch(
        sessionA,
        "initial",
        capacity
    );

    assert.equal(sessionAClose, null);

    assert.deepEqual(deliveryCounts(), {
        total: 1000,
        pending: 1000,
        acknowledged: 0,
        attempts: 3000,
        maxAttempts: 3
    });

    pass("Original session exhausted all 1000 entries");

    // Temporarily make the second half ineligible for
    // replay by backdating its received_at value.
    // This affects only the isolated test database.

    const expiredAt = new Date(
        Date.now() - 25 * 60 * 60 * 1000
    ).toISOString();

    const expireMessage = capacityDb.prepare(`
        UPDATE incoming_chat_messages
        SET received_at = ?
        WHERE eventsub_message_id = ?
    `);

    capacityDb.exec("BEGIN IMMEDIATE");

    try {
        for (
            let index = parallelAckCount + 1;
            index <= capacity;
            index++
        ) {
            const result = expireMessage.run(
                expiredAt,
                eventId("initial", index)
            );

            assert.equal(result.changes, 1);
        }

        capacityDb.exec("COMMIT");
    } catch (error) {
        capacityDb.exec("ROLLBACK");
        throw error;
    }

    for (
        let index = parallelAckCount + 1;
        index <= capacity;
        index++
    ) {
        assert.equal(
            messages.getMessage(eventId("initial", index)),
            null
        );
    }

    pass("500 messages excluded by actual retention cutoff");

    const sessionB = await connect();

    await select(sessionB);

    const acknowledgedIds = new Set();

    let cursor = 0;

    const ackDeadline = Date.now() + 300000;

    while (acknowledgedIds.size < parallelAckCount) {
        assert.equal(sessionB.ws.readyState, WebSocket.OPEN);

        if (Date.now() >= ackDeadline) {
            throw new Error("Parallel ACK deadline exceeded");
        }

        const packets = sessionB.packets.slice(cursor);
        cursor = sessionB.packets.length;

        for (const packet of packets) {
            if (packet.type === "error") {
                throw new Error(JSON.stringify(packet.payload));
            }

            if (packet.type !== "chat.message") {
                continue;
            }

            const id = packet.payload.twitchMessageId;

            assert.match(id, /^initial-\d{4}$/);

            const index = Number(id.slice(-4));

            assert.ok(index >= 1 && index <= parallelAckCount);

            assert.equal(packet.messageId, initialIds.get(id));

            acknowledgedIds.add(id);

            ack(sessionB, packet);
        }

        await wait(5);
    }

    await waitFor(
        () => deliveryCounts().acknowledged === parallelAckCount,
        "parallel acknowledgement completion",
        30000
    );

    await synchronize(sessionB);

    assert.equal(acknowledgedIds.size, 500);

    assert.deepEqual(deliveryCounts(), {
        total: 1000,
        pending: 500,
        acknowledged: 500,
        attempts: 3500,
        maxAttempts: 4
    });

    pass("500 deliveries acknowledged by parallel session");

    assert.equal(sessionAClose, null);

    await closeClient(sessionB);

    await clearSelection(sessionA);
    await synchronize(sessionA);

    assert.equal(sessionA.ws.readyState, WebSocket.OPEN);

    pass("Original session retained after channel deselection");

    // Wait for the real terminal-attempt cleanup.
    // No fake timers or gateway instrumentation.

    console.log("TERMINAL_CLEANUP_WAIT_MS: 65000");

    const cleanupDeadline = Date.now() + 65000;

    while (Date.now() < cleanupDeadline) {
        await wait(5000);
        await synchronize(sessionA);

        assert.equal(sessionA.ws.readyState, WebSocket.OPEN);
        assert.equal(sessionAClose, null);
    }

    pass("Real terminal cleanup interval elapsed");

    // All 1000 new deliveries must fit into the
    // original WebSocket session.

    for (let index = 1; index <= capacity; index++) {
        persist(eventId("reused", index), generation);
    }

    await select(sessionA);
    server.deliverPending(recipientId);

    const reusedIds = await exhaustBatch(
        sessionA,
        "reused",
        capacity
    );

    assert.equal(reusedIds.size, 1000);
    assert.equal(sessionAClose, null);

    assert.equal(
        new Set([
            ...initialIds.values(),
            ...reusedIds.values()
        ]).size,
        2000
    );

    pass("All 1000 capacity entries reused in original session");

    assert.equal(
        batchPackets(sessionA, "initial").length,
        3000
    );

    assert.equal(
        batchPackets(sessionA, "reused").length,
        3000
    );

    pass("No expired or acknowledged deliveries replayed");

    assert.deepEqual(deliveryCounts(), {
        total: 2000,
        pending: 1500,
        acknowledged: 500,
        attempts: 6500,
        maxAttempts: 4
    });

    pass("SQLite delivery state matches combined test");

    // The original capacity limit must still apply.

    const overflowId = "terminal-reuse-overflow";

    persist(overflowId, generation);

    server.deliverPending(recipientId);

    await waitFor(
        () => sessionAClose !== null,
        "capacity close after full reuse",
        30000
    );

    assert.equal(sessionAClose.code, 1013);

    assert.equal(
        sessionAClose.reason,
        "Session delivery capacity reached"
    );

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            overflowId
        ).attemptCount,
        0
    );

    assert.equal(chatCount(sessionA, overflowId), 0);

    pass("Capacity limit remains enforced after full reuse");

    assert.deepEqual(deliveryCounts(), {
        total: 2001,
        pending: 1501,
        acknowledged: 500,
        attempts: 6500,
        maxAttempts: 4
    });

    assert.equal(
        capacityDb.prepare(
            "PRAGMA integrity_check"
        ).get().integrity_check,
        "ok"
    );

    assert.equal(
        capacityDb.prepare(
            "PRAGMA foreign_key_check"
        ).all().length,
        0
    );

    pass("SQLite integrity and foreign keys verified");

    console.log(
        "FINAL_TERMINAL_REUSE_COUNTS:",
        JSON.stringify({
            initialDistinct: initialIds.size,
            parallelAcknowledged: acknowledgedIds.size,
            expiredMessages: 500,
            reusedDistinct: reusedIds.size,
            overflowAttempts: 0,
            closeCode: sessionAClose.code,
            ...deliveryCounts()
        })
    );

    console.log(
        "ASSERTION_GROUPS_PASSED:",
        assertionGroups
    );

    console.log("TERMINAL_CAPACITY_REUSE_RUNTIME_VERIFIED");

} catch (error) {
    console.error("FAIL: HUD terminal capacity reuse:", error);
    process.exitCode = 1;
} finally {
    capacityDb?.close();
    try {
        await stop();
        closeStores();
    } finally {
        rmSync(directory, {
            recursive: true,
            force: true
        });
    }
}
