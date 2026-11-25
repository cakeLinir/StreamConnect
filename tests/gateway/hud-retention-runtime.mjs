import { DatabaseSync } from "node:sqlite";
import { RetentionService } from "../../apps/gateway/dist/messaging/retention-service.js";

process.env.GATEWAY_CHAT_RETENTION_HOURS = "24";
process.env.GATEWAY_DEDUP_RETENTION_DAYS = "7";
process.env.GATEWAY_RETENTION_INTERVAL_MINUTES = "60";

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

    function send(type, payload) {
        ws.send(JSON.stringify(envelope(type, payload)));
    }

    async function expect(predicate, label, from = 0) {
        const deadline = Date.now() + 3000;

        while (Date.now() < deadline) {
            if (failure) throw failure;

            const found = packets.slice(from).find(predicate);
            if (found) return found;

            if (ws.readyState === WebSocket.CLOSED) {
                throw new Error(`WebSocket closed: ${label}`);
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

try {
    openStores();

    registry.register(
        channelId,
        channelId,
        channelId,
        channelId
    );

    authorizations.grant(recipientId, channelId);

    assert.equal(registry.isPublic(channelId), false);

    persist("private-before", null);

    await start();

    const client = await connect();

    const privateSelectionStart = client.packets.length;

    client.send("channel.selection.set", {
        channelIds: [channelId]
    });

    await client.expect(
        packet =>
            packet.type === "error" &&
            packet.payload.code === "CHANNEL_NOT_AUTHORIZED",
        "private channel rejection",
        privateSelectionStart
    );

    server.deliverPending(recipientId);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(chatCount(client, "private-before"), 0);

    console.log("PASS: Privater Kanal nicht auswaehlbar.");

    registry.setPublic(channelId, channelId, true);

    const generation1 = registry.get(channelId).publicationGeneration;

    assert.equal(generation1, 1);

    await select(client);
    await synchronize(client);

    assert.equal(chatCount(client, "private-before"), 0);

    persist("public-ack", generation1);

    server.deliverPending(recipientId);

    const acknowledgedPacket = await client.expect(
        packet =>
            packet.type === "chat.message" &&
            packet.payload.twitchMessageId === "public-ack",
        "first public message"
    );

    client.send("chat.ack", {
        messageId: acknowledgedPacket.messageId
    });

    await synchronize(client);

    assert.equal(
        deliveries.getDelivery(recipientId, "public-ack").status,
        "acknowledged"
    );

    console.log("PASS: Oeffentliche Nachricht und ACK funktionieren.");

    persist("public-pending", generation1);

    server.deliverPending(recipientId);

    await client.expect(
        packet =>
            packet.type === "chat.message" &&
            packet.payload.twitchMessageId === "public-pending",
        "pending public message"
    );

    assert.equal(chatCount(client, "public-pending"), 1);

    registry.setPublic(channelId, channelId, false);

    assert.equal(registry.get(channelId).publicationGeneration, 2);

    server.refreshChannelPublication(channelId);

    await client.expect(
        packet =>
            packet.type === "channel.selection.updated" &&
            packet.payload.channelIds.length === 0,
        "selection removed after revocation"
    );

    const attemptsAtRevocation =
        deliveries.getDelivery(recipientId, "public-pending").attemptCount;

    await wait(ackTimeoutMs * 4);
    await synchronize(client);

    assert.equal(chatCount(client, "public-pending"), 1);

    assert.equal(
        deliveries.getDelivery(recipientId, "public-pending").attemptCount,
        attemptsAtRevocation
    );

    assert.equal(
        deliveries.getDelivery(recipientId, "public-pending").status,
        "pending"
    );

    console.log("PASS: Widerruf entfernt Auswahl und stoppt ACK-Retries.");

    persist("private-between", null);

    server.deliverPending(recipientId);
    await new Promise(resolve => setImmediate(resolve));

    registry.setPublic(channelId, channelId, true);

    const generation2 = registry.get(channelId).publicationGeneration;

    assert.equal(generation2, 3);

    await select(client);
    await synchronize(client);

    server.deliverPending(recipientId);
    await new Promise(resolve => setImmediate(resolve));

    await wait(ackTimeoutMs * 2);
    await synchronize(client);

    assert.equal(chatCount(client, "private-before"), 0);
    assert.equal(chatCount(client, "private-between"), 0);
    assert.equal(chatCount(client, "public-pending"), 1);

    assert.equal(
        deliveries.getDelivery(recipientId, "public-pending").attemptCount,
        attemptsAtRevocation
    );

    console.log("PASS: Wiederfreigabe spielt keine alten Nachrichten ab.");

    persist("public-new", generation2);

    server.deliverPending(recipientId);

    const newPacket = await client.expect(
        packet =>
            packet.type === "chat.message" &&
            packet.payload.twitchMessageId === "public-new",
        "new generation message"
    );

    client.send("chat.ack", {
        messageId: newPacket.messageId
    });

    await synchronize(client);

    assert.equal(
        deliveries.getDelivery(recipientId, "public-new").status,
        "acknowledged"
    );

    console.log("PASS: Neue Generation wird korrekt zugestellt.");

    await stop();
    closeStores();

    openStores();
    await start();

    const restarted = await connect();
    await select(restarted);
    await synchronize(restarted);

    server.deliverPending(recipientId);
    await new Promise(resolve => setImmediate(resolve));

    await wait(ackTimeoutMs * 3);
    await synchronize(restarted);

    assert.equal(chatCount(restarted, "private-before"), 0);
    assert.equal(chatCount(restarted, "private-between"), 0);
    assert.equal(chatCount(restarted, "public-pending"), 0);

    assert.equal(
        deliveries.getDelivery(recipientId, "public-pending").attemptCount,
        attemptsAtRevocation
    );

    assert.equal(
        registry.get(channelId).publicationGeneration,
        generation2
    );

    console.log("PASS: Gateway-Neustart verhindert Replay alter Nachrichten.");

    // ================================================
    // RETENTION WEBSOCKET RUNTIME TESTS
    // ================================================

    const retentionDb = new DatabaseSync(databasePath);
    const retention = new RetentionService(databasePath);

    const activeGeneration =
        registry.get(channelId).publicationGeneration;

    function expire(eventId) {
        const expiredAt = new Date(
            Date.now() - 25 * 60 * 60 * 1000
        ).toISOString();

        const result = retentionDb.prepare(`
            UPDATE incoming_chat_messages
            SET received_at = ?
            WHERE eventsub_message_id = ?
        `).run(expiredAt, eventId);

        assert.equal(Number(result.changes), 1);

        retentionDb.prepare(`
            UPDATE eventsub_deduplication
            SET first_seen_at = ?
            WHERE eventsub_message_id = ?
        `).run(expiredAt, eventId);

        assert.equal(
            messages.getMessage(eventId),
            null
        );
    }

    async function receiveRetentionMessage(eventId) {
        persist(eventId, activeGeneration);

        const from = restarted.packets.length;

        server.deliverPending(recipientId);

        return restarted.expect(
            packet =>
                packet.type === "chat.message" &&
                packet.payload.twitchMessageId === eventId,
            eventId,
            from
        );
    }

    async function acknowledgeRetentionMessage(packet) {
        restarted.send("chat.ack", {
            messageId: packet.messageId
        });

        await synchronize(restarted);

        assert.equal(
            restarted.ws.readyState,
            WebSocket.OPEN
        );
    }

    try {
        console.log("\n=== EXPIRED REPLAY ===");

        persist("retention-expired-replay", activeGeneration);
        expire("retention-expired-replay");

        server.deliverPending(recipientId);
    await new Promise(resolve => setImmediate(resolve));

        await synchronize(restarted);

        assert.equal(
            chatCount(restarted, "retention-expired-replay"),
            0
        );

        assert.equal(
            deliveries.getDelivery(
                recipientId,
                "retention-expired-replay"
            ).attemptCount,
            0
        );

        console.log("PASS: EXPIRED_REPLAY_BLOCKED");

        console.log("\n=== EXPIRED ACTIVE RETRY ===");

        const retryPacket = await receiveRetentionMessage(
            "retention-expired-retry"
        );

        expire("retention-expired-retry");

        const attemptsBeforeExpiry =
            deliveries.getDelivery(
                recipientId,
                "retention-expired-retry"
            ).attemptCount;

        await wait(ackTimeoutMs * 4);
        await synchronize(restarted);

        assert.equal(
            chatCount(restarted, "retention-expired-retry"),
            1
        );

        assert.equal(
            deliveries.getDelivery(
                recipientId,
                "retention-expired-retry"
            ).attemptCount,
            attemptsBeforeExpiry
        );

        console.log("PASS: EXPIRED_RETRY_STOPPED");

        await acknowledgeRetentionMessage(retryPacket);

        assert.equal(
            deliveries.getDelivery(
                recipientId,
                "retention-expired-retry"
            ).status,
            "pending"
        );

        console.log("PASS: EXPIRED_ACK_BEFORE_CLEANUP");

        console.log("\n=== IMMEDIATE EXPIRED ACK ===");

        const immediatePacket =
            await receiveRetentionMessage(
                "retention-immediate-ack"
            );

        expire("retention-immediate-ack");

        await acknowledgeRetentionMessage(immediatePacket);

        assert.equal(
            deliveries.getDelivery(
                recipientId,
                "retention-immediate-ack"
            ).status,
            "pending"
        );

        console.log("PASS: IMMEDIATE_EXPIRED_ACK_IGNORED");

        console.log("\n=== ACK AFTER PHYSICAL CLEANUP ===");

        const deletedPacket =
            await receiveRetentionMessage(
                "retention-deleted-ack"
            );

        expire("retention-deleted-ack");

        const result = retention.runOnce();

        console.log(
            "RETENTION_CLEANUP:",
            JSON.stringify(result)
        );

        assert.equal(result.deletedMessages, 4);
        assert.equal(result.deletedDeliveries, 4);
        assert.equal(result.deletedDeduplicationIds, 0);

        assert.equal(
            deliveries.getDelivery(
                recipientId,
                "retention-deleted-ack"
            ),
            null
        );

        await acknowledgeRetentionMessage(deletedPacket);

        console.log("PASS: LATE_ACK_AFTER_SQLITE_CLEANUP");

        await acknowledgeRetentionMessage(deletedPacket);
        await acknowledgeRetentionMessage(retryPacket);

        console.log("PASS: DUPLICATE_EXPIRED_ACK_IGNORED");

        console.log("\n=== FRESH DELIVERY AFTER EXPIRY ===");

        const freshPacket =
            await receiveRetentionMessage(
                "retention-fresh"
            );

        await acknowledgeRetentionMessage(freshPacket);

        assert.equal(
            deliveries.getDelivery(
                recipientId,
                "retention-fresh"
            ).status,
            "acknowledged"
        );

        console.log("PASS: FRESH_DELIVERY_AND_ACK");

        console.log("\n=== UNKNOWN ACK REJECTION ===");

        const closeResult = new Promise(
            (resolve, reject) => {
                const timer = setTimeout(
                    () => reject(
                        new Error("Unknown ACK close timeout")
                    ),
                    5000
                );

                restarted.ws.once(
                    "close",
                    (code, reason) => {
                        clearTimeout(timer);

                        resolve({
                            code,
                            reason: reason.toString()
                        });
                    }
                );
            }
        );

        restarted.send("chat.ack", {
            messageId: randomUUID()
        });

        const closed = await closeResult;

        assert.equal(closed.code, 1008);
        assert.equal(
            closed.reason,
            "Unknown delivery ACK"
        );

        console.log(
            "UNKNOWN_ACK_CLOSE:",
            JSON.stringify(closed)
        );

        console.log("PASS: UNKNOWN_ACK_REJECTED");

    } finally {
        retention.close();
        retentionDb.close();
    }

    console.log("\n=== RESTART AFTER RETENTION ===");

    await stop();
    closeStores();

    openStores();
    await start();

    const finalClient = await connect();

    await select(finalClient);
    await synchronize(finalClient);

    server.deliverPending(recipientId);
    await new Promise(resolve => setImmediate(resolve));

    await wait(ackTimeoutMs * 3);
    await synchronize(finalClient);

    for (const id of [
        "retention-expired-replay",
        "retention-expired-retry",
        "retention-immediate-ack",
        "retention-deleted-ack",
        "retention-fresh"
    ]) {
        assert.equal(
            chatCount(finalClient, id),
            0
        );
    }

    console.log("PASS: NO_EXPIRED_REPLAY_AFTER_RESTART");
    console.log("RETENTION_WEBSOCKET_RUNTIME_VERIFIED");


    console.log(
        "ALLE HUD-WEBSOCKET-REPLAY-SICHERHEITSTESTS BESTANDEN."
    );
} catch (error) {
    console.error("FAIL: HUD-WebSocket-Replay-Sicherheit:", error);
    process.exitCode = 1;
} finally {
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