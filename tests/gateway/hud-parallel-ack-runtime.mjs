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


function packetsFor(client, eventId) {
    return chatPackets(client).filter(
        packet => packet.payload.twitchMessageId === eventId
    );
}

async function receiveChat(client, eventId) {
    await waitFor(
        () => packetsFor(client, eventId).length > 0,
        `chat delivery: ${eventId}`,
        30000
    );

    return packetsFor(client, eventId)[0];
}

async function waitForAcknowledgement(eventId) {
    await waitFor(
        () => deliveries.getDelivery(
            recipientId,
            eventId
        )?.status === "acknowledged",
        `SQLite ACK: ${eventId}`,
        30000
    );
}

async function closeClient(client) {
    if (client.ws.readyState === WebSocket.CLOSED) {
        return;
    }

    const closed = new Promise(resolve => {
        client.ws.once("close", resolve);
    });

    client.ws.close(1000, "Parallel ACK test");

    await closed;
}

try {
    const policy = readHudResourcePolicy({});

    assert.equal(policy.maxInflight, 50);
    assert.equal(policy.maxConnectionsPerDevice, 3);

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

    await start();

    const sessionA = await connect();
    const sessionB = await connect();

    await select(sessionA);
    await select(sessionB);

    await synchronize(sessionA);
    await synchronize(sessionB);

    assert.equal(sessionA.ws.readyState, WebSocket.OPEN);
    assert.equal(sessionB.ws.readyState, WebSocket.OPEN);

    pass("Two parallel authenticated HUD sessions established");

    // Test 1: ACK from session B before session A's
    // retry timer expires.

    const activeId = "parallel-active-ack";

    persist(activeId, generation);
    server.deliverPending(recipientId);

    const activeA = await receiveChat(sessionA, activeId);
    const activeB = await receiveChat(sessionB, activeId);

    assert.equal(activeA.messageId, activeB.messageId);

    pass("Parallel sessions receive identical message IDs");

    ack(sessionB, activeB);

    await waitForAcknowledgement(activeId);

    pass("Session B acknowledgement persisted in SQLite");

    await wait(ackTimeoutMs * 2);

    await synchronize(sessionA);
    await synchronize(sessionB);

    assert.equal(packetsFor(sessionA, activeId).length, 1);
    assert.equal(packetsFor(sessionB, activeId).length, 1);

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            activeId
        ).attemptCount,
        2
    );

    pass("Parallel acknowledgement suppresses further retries");

    // Late ACK from the other session must remain valid.

    ack(sessionA, activeA);

    await synchronize(sessionA);

    assert.equal(sessionA.ws.readyState, WebSocket.OPEN);

    pass("Late acknowledgement accepted after retry cleanup");

    // Test 2: Both sessions exhaust their individual
    // retry allowance before either sends an ACK.

    const exhaustedId = "parallel-exhausted-ack";

    persist(exhaustedId, generation);
    server.deliverPending(recipientId);

    const exhaustedA = await receiveChat(
        sessionA,
        exhaustedId
    );

    const exhaustedB = await receiveChat(
        sessionB,
        exhaustedId
    );

    assert.equal(
        exhaustedA.messageId,
        exhaustedB.messageId
    );

    await waitFor(
        () =>
            packetsFor(sessionA, exhaustedId).length >= 3 &&
            packetsFor(sessionB, exhaustedId).length >= 3,
        "parallel retry exhaustion",
        30000
    );

    await wait(ackTimeoutMs * 2);

    await synchronize(sessionA);
    await synchronize(sessionB);

    assert.equal(
        packetsFor(sessionA, exhaustedId).length,
        3
    );

    assert.equal(
        packetsFor(sessionB, exhaustedId).length,
        3
    );

    const exhaustedDelivery = deliveries.getDelivery(
        recipientId,
        exhaustedId
    );

    assert.equal(exhaustedDelivery.status, "pending");
    assert.equal(exhaustedDelivery.attemptCount, 6);

    pass("Both sessions independently exhaust three attempts");

    ack(sessionB, exhaustedB);

    await waitForAcknowledgement(exhaustedId);

    pass("Acknowledgement accepted after retry exhaustion");

    // The actual gateway terminal cleanup runs every
    // 60 seconds. Wait for the real interval, not a mock.

    console.log("TERMINAL_CLEANUP_WAIT_MS: 65000");

    const cleanupDeadline = Date.now() + 65000;

    while (Date.now() < cleanupDeadline) {
        await wait(5000);

        await synchronize(sessionA);
        await synchronize(sessionB);

        assert.equal(
            sessionA.ws.readyState,
            WebSocket.OPEN
        );

        assert.equal(
            sessionB.ws.readyState,
            WebSocket.OPEN
        );
    }

    assert.equal(
        packetsFor(sessionA, exhaustedId).length,
        3
    );

    assert.equal(
        packetsFor(sessionB, exhaustedId).length,
        3
    );

    ack(sessionA, exhaustedA);

    await synchronize(sessionA);

    assert.equal(sessionA.ws.readyState, WebSocket.OPEN);

    pass("Late ACK remains accepted after cleanup interval");

    // Test 3: Both sessions must continue to process
    // new messages without reconnecting.

    const freshId = "parallel-fresh-after-cleanup";

    persist(freshId, generation);
    server.deliverPending(recipientId);

    const freshA = await receiveChat(sessionA, freshId);
    const freshB = await receiveChat(sessionB, freshId);

    assert.equal(freshA.messageId, freshB.messageId);

    ack(sessionA, freshA);
    ack(sessionB, freshB);

    await waitForAcknowledgement(freshId);

    await synchronize(sessionA);
    await synchronize(sessionB);

    assert.equal(sessionA.ws.readyState, WebSocket.OPEN);
    assert.equal(sessionB.ws.readyState, WebSocket.OPEN);

    pass("Both original sessions remain usable");

    await wait(ackTimeoutMs * 2);

    server.deliverPending(recipientId);

    await wait(ackTimeoutMs * 2);

    await synchronize(sessionA);
    await synchronize(sessionB);

    assert.equal(packetsFor(sessionA, activeId).length, 1);
    assert.equal(packetsFor(sessionB, activeId).length, 1);

    assert.equal(packetsFor(sessionA, exhaustedId).length, 3);
    assert.equal(packetsFor(sessionB, exhaustedId).length, 3);

    assert.equal(packetsFor(sessionA, freshId).length, 1);
    assert.equal(packetsFor(sessionB, freshId).length, 1);

    assert.deepEqual(deliveryCounts(), {
        total: 3,
        pending: 0,
        acknowledged: 3,
        attempts: 10,
        maxAttempts: 6
    });

    pass("No acknowledged messages replayed");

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
        "FINAL_PARALLEL_ACK_COUNTS:",
        JSON.stringify(deliveryCounts())
    );

    await closeClient(sessionA);
    await closeClient(sessionB);

    console.log(
        "ASSERTION_GROUPS_PASSED:",
        assertionGroups
    );

    console.log("PARALLEL_ACK_RUNTIME_VERIFIED");

} catch (error) {
    console.error("FAIL: HUD parallel ACK:", error);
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
