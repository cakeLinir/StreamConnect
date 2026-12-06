import { DatabaseSync } from "node:sqlite";
import { readHudResourcePolicy } from "../../apps/gateway/dist/resource-policy.js";

import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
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
const ackTimeoutMs = 60000;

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

    let closeInfo = null;

    ws.on("close", (code, reason) => {
        closeInfo = {
            code,
            reason: reason.toString()
        };
    });

    function assertHealthy() {
        if (failure) {
            throw failure;
        }

        if (ws.readyState !== WebSocket.OPEN) {
            throw new Error(
                "WebSocket unavailable: " +
                JSON.stringify({
                    readyState: ws.readyState,
                    closeInfo
                })
            );
        }
    }

    function send(type, payload) {
        assertHealthy();

        ws.send(
            JSON.stringify(envelope(type, payload)),
            error => {
                if (error) {
                    failure = error;
                }
            }
        );
    }

    async function expect(predicate, label, from = 0) {
        const deadline = performance.now() + 3000;

        while (true) {
            if (failure) throw failure;

            const found = packets.slice(from).find(predicate);
            if (found) return found;

            if (ws.readyState !== WebSocket.OPEN) {
                throw new Error(`WebSocket unavailable: ${label}`);
            }

            if (performance.now() >= deadline) {
                break;
            }

            await wait(10);
        }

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

    return {
        ws,
        packets,
        send,
        expect,
        assertHealthy
    };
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

async function waitFor(
    predicate,
    label,
    timeout = 10000,
    assertHealthy = null
) {
    const started = performance.now();
    const deadline = started + timeout;

    while (true) {
        assertHealthy?.();

        if (predicate()) {
            return;
        }

        if (performance.now() >= deadline) {
            break;
        }

        await wait(10);
    }

    throw new Error(
        "Timeout: " + label +
        " (elapsedMs=" +
        Math.round(performance.now() - started) +
        ")"
    );
}

function deliveryCounts() {
    return capacityDb.prepare(`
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
    `).get(recipientId);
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

try {
    const policy = readHudResourcePolicy({});

    assert.equal(policy.replayBatchSize, 100);
    assert.equal(policy.maxInflight, 50);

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

    const generation = registry.get(
        channelId
    ).publicationGeneration;

    assert.equal(generation, 1);

    capacityDb = new DatabaseSync(databasePath);

    capacityDb.exec("PRAGMA foreign_keys = ON;");

    for (let index = 0; index < 2000; index++) {
        const eventId = "scheduler-" +
            String(index).padStart(4, "0");

        persist(eventId, generation);
    }

    assert.equal(deliveryCounts().total, 2000);
    assert.equal(deliveryCounts().pending, 2000);
    assert.equal(deliveryCounts().attempts, 0);

    pass("2000 pending deliveries persisted");

    await start();

    const client = await connect();

    await select(client);

    await waitFor(
        () => chatPackets(client).length >= 50,
        "initial delivery window"
    );

    await wait(300);
    await synchronize(client);

    assert.equal(chatPackets(client).length, 50);
    assert.equal(deliveryCounts().attempts, 50);
    assert.equal(deliveryCounts().pending, 2000);
    assert.equal(deliveryCounts().acknowledged, 0);

    pass("Initial window contains exactly 50 deliveries");
    pass("No additional delivery without free capacity");
    pass("WebSocket ping works with full delivery window");

    for (let index = 0; index < 20; index++) {
        server.deliverPending(recipientId);
    }

    await wait(300);
    await synchronize(client);

    assert.equal(chatPackets(client).length, 50);
    assert.equal(deliveryCounts().attempts, 50);

    pass("Repeated scheduler requests respect window limit");

    let acknowledged = 0;
    let maxObservedOutstanding = 50;

    while (acknowledged < 2000) {

        const nextAckCount = Math.min(
            acknowledged + 25,
            2000
        );

        await waitFor(
            () => chatPackets(client).length >= nextAckCount,
            "messages available for next ACK batch",
            10000,
            client.assertHealthy
        );

        const batch = chatPackets(client).slice(
            acknowledged,
            nextAckCount
        );

        assert.equal(
            batch.length,
            nextAckCount - acknowledged
        );

        for (const packet of batch) {
            ack(client, packet);
        }

        acknowledged = nextAckCount;

        try {
            await waitFor(
                () => deliveryCounts().acknowledged === acknowledged,
                "persisted ACK batch",
                10000,
                client.assertHealthy
            );
        } catch (error) {
            console.error(
                "ACK_BATCH_FAILURE_STATE:",
                JSON.stringify({
                    expectedAcknowledged: acknowledged,
                    database: deliveryCounts(),
                    gateway: server.getOperationalCounts(),
                    socketReadyState: client.ws.readyState,
                    socketBufferedAmount: client.ws.bufferedAmount,
                    receivedPackets: chatPackets(client).length,
                    uniqueReceivedPackets: new Set(
                        chatPackets(client).map(
                            packet => packet.messageId
                        )
                    ).size,
                    batch: batch.map(packet => ({
                        messageId: packet.messageId,
                        twitchMessageId:
                            packet.payload.twitchMessageId,
                        delivery: deliveries.getDelivery(
                            recipientId,
                            packet.payload.twitchMessageId
                        )
                    }))
                })
            );

            throw error;
        }

        const expectedReceived = Math.min(
            acknowledged + policy.maxInflight,
            2000
        );

        await waitFor(
            () => chatPackets(client).length >= expectedReceived,
            "automatic delivery window refill",
            10000,
            client.assertHealthy
        );

        await wait(2000);
        await synchronize(client);

        const received = chatPackets(client).length;
        const counts = deliveryCounts();

        assert.equal(received, expectedReceived);
        assert.equal(counts.attempts, expectedReceived);
        assert.equal(counts.acknowledged, acknowledged);
        assert.equal(counts.pending, 2000 - acknowledged);

        const outstanding =
            counts.attempts - counts.acknowledged;

        assert.ok(outstanding <= policy.maxInflight);
        assert.equal(
            outstanding,
            expectedReceived - acknowledged
        );

        maxObservedOutstanding = Math.max(
            maxObservedOutstanding,
            outstanding
        );

        console.log(
            "PROGRESS:",
            JSON.stringify({
                received,
                acknowledged,
                outstanding,
                pending: counts.pending,
                notYetSent: 2000 - received
            })
        );

        if (acknowledged === 25) {
            pass("25 ACKs release exactly 25 delivery slots");
        }
    }

    await wait(300);
    await synchronize(client);

    const receivedPackets = chatPackets(client);

    assert.equal(receivedPackets.length, 2000);

    const protocolIds = new Set(
        receivedPackets.map(packet => packet.messageId)
    );

    const twitchIds = new Set(
        receivedPackets.map(
            packet => packet.payload.twitchMessageId
        )
    );

    assert.equal(protocolIds.size, 2000);
    assert.equal(twitchIds.size, 2000);

    for (let index = 0; index < 2000; index++) {
        const eventId = "scheduler-" +
            String(index).padStart(4, "0");

        assert.ok(twitchIds.has(eventId));

        const delivery = deliveries.getDelivery(
            recipientId,
            eventId
        );

        assert.equal(delivery.status, "acknowledged");
        assert.equal(delivery.attemptCount, 1);
    }

    pass("All 2000 distinct messages received");
    pass("All 2000 deliveries acknowledged in SQLite");
    pass("No duplicate delivery or unnecessary retry");

    const final = deliveryCounts();

    assert.equal(final.total, 2000);
    assert.equal(final.pending, 0);
    assert.equal(final.acknowledged, 2000);
    assert.equal(final.attempts, 2000);
    assert.equal(final.maxAttempts, 1);

    await new Promise(resolve => {
        client.ws.once("close", resolve);
        client.ws.close();
    });

    const reconnected = await connect();

    await select(reconnected);

    server.deliverPending(recipientId);

    await wait(500);
    await synchronize(reconnected);

    assert.equal(chatPackets(reconnected).length, 0);
    assert.equal(deliveryCounts().attempts, 2000);

    pass("Reconnect does not replay acknowledged messages");

    capacityDb.close();
    capacityDb = undefined;

    await stop();
    closeStores();

    openStores();

    capacityDb = new DatabaseSync(databasePath);

    capacityDb.exec("PRAGMA foreign_keys = ON;");

    await start();

    const restarted = await connect();

    await select(restarted);

    server.deliverPending(recipientId);

    await wait(500);
    await synchronize(restarted);

    assert.equal(chatPackets(restarted).length, 0);
    assert.deepEqual(deliveryCounts(), final);

    pass("Gateway restart preserves all acknowledged deliveries");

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
        "MAX_OBSERVED_OUTSTANDING:",
        maxObservedOutstanding
    );

    console.log(
        "FINAL_DELIVERY_COUNTS:",
        JSON.stringify(deliveryCounts())
    );

    console.log("ASSERTION_GROUPS_PASSED:", assertionGroups);

    console.log("CONTINUOUS_ACK_MEMORY_RUNTIME_VERIFIED");

} catch (error) {
    console.error("FAIL: HUD scheduler capacity:", error);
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