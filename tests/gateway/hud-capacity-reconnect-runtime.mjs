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

function eventId(index) {
    return `memory-exhaustion-${String(index).padStart(4, "0")}`;
}

try {
    const policy = readHudResourcePolicy({});

    assert.equal(policy.maxInflight, 50);
    assert.equal(policy.replayBatchSize, 100);

    pass("Approved resource policy loaded");

    openStores();

    registry.register(
        channelId,
        channelId,
        channelId,
        channelId
    );

    authorizations.grant(recipientId, channelId);

    registry.setPublic(
        channelId,
        channelId,
        true
    );

    const generation =
        registry.get(channelId).publicationGeneration;

    assert.equal(generation, 1);

    capacityDb = new DatabaseSync(databasePath);

    capacityDb.exec("PRAGMA foreign_keys = ON;");

    const initialCount = 1000;
    const totalCount = 1001;

    for (let index = 1; index <= initialCount; index++) {
        persist(eventId(index), generation);
    }

    assert.deepEqual(deliveryCounts(), {
        total: 1000,
        pending: 1000,
        acknowledged: 0,
        attempts: 0,
        maxAttempts: 0
    });

    pass("1000 pending deliveries persisted");

    await start();

    const client = await connect();

    let closeInfo = null;

    client.ws.once("close", (code, reason) => {
        closeInfo = {
            code,
            reason: reason.toString()
        };
    });

    await select(client);

    server.deliverPending(recipientId);

    await waitFor(
        () => chatPackets(client).length >= 50,
        "initial delivery window",
        15000
    );

    assert.equal(client.ws.readyState, WebSocket.OPEN);

    pass("Initial delivery window established");

    // Withhold every ACK until all 1000 deliveries
    // have exhausted their three session attempts.

    let lastReported = 0;

    await waitFor(
        () => {
            assert.equal(
                client.ws.readyState,
                WebSocket.OPEN,
                "Premature capacity disconnect"
            );

            const count = chatPackets(client).length;

            if (
                count - lastReported >= 250 ||
                count === 3000
            ) {
                lastReported = count;

                console.log(
                    "EXHAUSTION_PROGRESS:",
                    JSON.stringify({
                        packets: count,
                        ...deliveryCounts()
                    })
                );
            }

            return count >= 3000;
        },
        "1000 deliveries with three attempts",
        300000
    );

    // Allow final retry timers to expire.

    await wait(ackTimeoutMs * 2);

    await synchronize(client);

    const initialPackets = chatPackets(client);

    assert.equal(initialPackets.length, 3000);

    const packetCounts = new Map();
    const stableIds = new Map();

    for (const packet of initialPackets) {
        const id = packet.payload.twitchMessageId;

        packetCounts.set(
            id,
            (packetCounts.get(id) ?? 0) + 1
        );

        if (stableIds.has(id)) {
            assert.equal(
                packet.messageId,
                stableIds.get(id)
            );
        } else {
            stableIds.set(id, packet.messageId);
        }
    }

    assert.equal(packetCounts.size, initialCount);
    assert.equal(new Set(stableIds.values()).size, initialCount);

    for (let index = 1; index <= initialCount; index++) {
        const id = eventId(index);

        assert.equal(packetCounts.get(id), 3);

        const delivery = deliveries.getDelivery(
            recipientId,
            id
        );

        assert.equal(delivery.status, "pending");
        assert.equal(delivery.attemptCount, 3);
    }

    assert.deepEqual(deliveryCounts(), {
        total: 1000,
        pending: 1000,
        acknowledged: 0,
        attempts: 3000,
        maxAttempts: 3
    });

    assert.equal(closeInfo, null);
    assert.equal(client.ws.readyState, WebSocket.OPEN);

    pass("All 1000 deliveries exhausted exactly three attempts");
    pass("Stable protocol message IDs preserved");
    pass("Session remains connected at exactly 1000 entries");

    // Repeated replay requests must not reset
    // the exhausted retry allowance.

    for (let index = 0; index < 20; index++) {
        server.deliverPending(recipientId);
    }

    await wait(ackTimeoutMs * 2);
    await synchronize(client);

    assert.equal(chatPackets(client).length, 3000);
    assert.equal(deliveryCounts().attempts, 3000);
    assert.equal(closeInfo, null);

    pass("Repeated replay requests cannot bypass retry limit");

    // Add the first delivery exceeding the approved
    // per-session memory capacity.

    const overflowId = eventId(totalCount);

    persist(overflowId, generation);

    assert.equal(deliveryCounts().pending, totalCount);

    server.deliverPending(recipientId);

    await waitFor(
        () => closeInfo !== null,
        "controlled capacity disconnect",
        15000
    );

    assert.equal(closeInfo.code, 1013);

    assert.equal(
        closeInfo.reason,
        "Session delivery capacity reached"
    );

    assert.equal(chatCount(client, overflowId), 0);

    const overflowDelivery = deliveries.getDelivery(
        recipientId,
        overflowId
    );

    assert.equal(overflowDelivery.status, "pending");
    assert.equal(overflowDelivery.attemptCount, 0);

    assert.deepEqual(deliveryCounts(), {
        total: 1001,
        pending: 1001,
        acknowledged: 0,
        attempts: 3000,
        maxAttempts: 3
    });

    pass("Controlled capacity close 1013 received");
    pass("Overflow delivery not transmitted");
    pass("All 1001 deliveries remain pending in SQLite");

    console.log(
        "CAPACITY_CLOSE:",
        JSON.stringify(closeInfo)
    );

    // Reconnect with a new authenticated WebSocket.
    // No database or gateway restart is performed.

    const recovered = await connect();

    console.log("CAPACITY_RECONNECT_AUTHENTICATED");

    await synchronize(recovered);

    console.log("CAPACITY_RECONNECT_PING_PONG_VERIFIED");

    const listFrom = recovered.packets.length;

    recovered.send("channel.list.get", {});

    const list = await recovered.expect(
        packet => packet.type === "channel.list.updated",
        "capacity reconnect channel list",
        listFrom
    );

    console.log(
        "CAPACITY_RECONNECT_CHANNEL_LIST:",
        JSON.stringify(list.payload)
    );

    assert.ok(
        list.payload.channels.some(
            channel => channel.channelId === channelId
        ),
        "Expected channel missing after capacity close"
    );

    const recoveredIds = new Map();

    let packetCursor = recovered.packets.length;
    let lastRecoveryReport = 0;

    recovered.send("channel.selection.set", {
        channelIds: [channelId]
    });

    const selection = await recovered.expect(
        packet =>
            packet.type === "channel.selection.updated" ||
            packet.type === "error",
        "capacity reconnect selection response",
        packetCursor
    );

    console.log(
        "CAPACITY_RECONNECT_SELECTION_RESPONSE:",
        JSON.stringify(selection)
    );

    assert.equal(
        selection.type,
        "channel.selection.updated"
    );

    assert.deepEqual(
        selection.payload.channelIds,
        [channelId]
    );

    console.log("CAPACITY_RECONNECT_CHANNEL_SELECTED");

    server.deliverPending(recipientId);

    const recoveryDeadline = Date.now() + 300000;

    while (recoveredIds.size < totalCount) {
        assert.equal(
            recovered.ws.readyState,
            WebSocket.OPEN,
            "Recovery session closed unexpectedly"
        );

        if (Date.now() >= recoveryDeadline) {
            throw new Error("Recovery delivery deadline exceeded");
        }

        const packets = recovered.packets.slice(packetCursor);

        packetCursor = recovered.packets.length;

        for (const packet of packets) {
            if (packet.type !== "chat.message") {
                continue;
            }

            const id = packet.payload.twitchMessageId;

            assert.match(
                id,
                /^memory-exhaustion-\d{4}$/
            );

            const index = Number(id.slice(-4));

            assert.ok(index >= 1 && index <= totalCount);

            if (stableIds.has(id)) {
                assert.equal(
                    packet.messageId,
                    stableIds.get(id)
                );
            }

            if (recoveredIds.has(id)) {
                assert.equal(
                    packet.messageId,
                    recoveredIds.get(id)
                );
            }

            recoveredIds.set(id, packet.messageId);

            ack(recovered, packet);
        }

        if (
            recoveredIds.size - lastRecoveryReport >= 100 ||
            recoveredIds.size === totalCount
        ) {
            lastRecoveryReport = recoveredIds.size;

            console.log(
                "RECOVERY_PROGRESS:",
                JSON.stringify({
                    recovered: recoveredIds.size,
                    ...deliveryCounts()
                })
            );
        }

        await wait(5);
    }

    await waitFor(
        () => deliveryCounts().pending === 0,
        "all recovered deliveries acknowledged",
        30000
    );

    await synchronize(recovered);

    assert.equal(recoveredIds.size, totalCount);

    assert.equal(
        new Set(recoveredIds.values()).size,
        totalCount
    );

    for (let index = 1; index <= totalCount; index++) {
        const delivery = deliveries.getDelivery(
            recipientId,
            eventId(index)
        );

        assert.equal(delivery.status, "acknowledged");

        const previousAttempts =
            index <= initialCount ? 3 : 0;

        assert.ok(
            delivery.attemptCount >= previousAttempts + 1
        );

        assert.ok(
            delivery.attemptCount <= previousAttempts + 3
        );
    }

    const final = deliveryCounts();

    assert.equal(final.total, totalCount);
    assert.equal(final.pending, 0);
    assert.equal(final.acknowledged, totalCount);

    pass("New authenticated WebSocket session established");
    pass("All 1001 pending deliveries recovered");
    pass("Stable protocol message IDs preserved after reconnect");
    pass("All recovered deliveries acknowledged in SQLite");

    // Confirm that acknowledged deliveries cannot
    // be replayed again.

    const beforeReplay = chatPackets(recovered).length;

    server.deliverPending(recipientId);

    await wait(ackTimeoutMs * 2);
    await synchronize(recovered);

    assert.equal(
        chatPackets(recovered).length,
        beforeReplay
    );

    assert.deepEqual(deliveryCounts(), final);

    pass("Acknowledged deliveries are not replayed");

    const integrity = capacityDb.prepare(
        "PRAGMA integrity_check"
    ).get();

    assert.equal(integrity.integrity_check, "ok");

    assert.equal(
        capacityDb.prepare(
            "PRAGMA foreign_key_check"
        ).all().length,
        0
    );

    pass("SQLite integrity and foreign keys verified");

    console.log(
        "FINAL_EXHAUSTION_COUNTS:",
        JSON.stringify({
            initialDistinct: packetCounts.size,
            initialAttempts: initialPackets.length,
            overflowAttemptsBeforeReconnect:
                overflowDelivery.attemptCount,
            closeCode: closeInfo.code,
            recoveredDistinct: recoveredIds.size,
            acknowledged: final.acknowledged,
            pending: final.pending,
            totalAttempts: final.attempts,
            maxAttempts: final.maxAttempts
        })
    );

    console.log(
        "ASSERTION_GROUPS_PASSED:",
        assertionGroups
    );

    console.log("MEMORY_EXHAUSTION_RUNTIME_VERIFIED");
    console.log("CAPACITY_RECONNECT_RUNTIME_VERIFIED");

} catch (error) {
    console.error("FAIL: HUD memory exhaustion:", error);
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
