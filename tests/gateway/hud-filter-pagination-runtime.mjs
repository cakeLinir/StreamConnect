import { HudFilterStore } from "../../apps/gateway/dist/filters/hud-filter-store.js";
import { DatabaseSync } from "node:sqlite";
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
let filters;
let server;

const clients = new Set();

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function openStores() {
    tickets = new HudTicketStore();
    messages = new MessageStore(databasePath);
    deliveries = new DeliveryStore(databasePath);
    filters = new HudFilterStore(databasePath);
    authorizations = new ChannelAuthorizationStore(databasePath);
    registry = new ChannelRegistryStore(databasePath);
}

function closeStores() {
    filters?.close();
    filters = null;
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
        filterStore: filters,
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
        const deadline = Date.now() + 15000;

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

function persist(eventId, generation, authorId = "viewer-001", targetChannel = channelId) {
    const chat = {
        twitchMessageId: eventId,
        channel: {
            id: targetChannel,
            login: targetChannel,
            displayName: targetChannel
        },
        author: {
            id: authorId,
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
        channelId: targetChannel,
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

    console.log("\n=== REPLAY PAGINATION TEST ===");

    const staleIds = [];
    const validIds = [];

    for (let i = 0; i < 150; i++) {
        const suffix = String(i).padStart(3, "0");

        const staleId = `pagination-stale-${suffix}`;
        const validId = `pagination-valid-${suffix}`;

        persist(staleId, generation1);
        persist(validId, generation2);

        staleIds.push(staleId);
        validIds.push(validId);
    }

    persist("pagination-null-generation", null);

    // Force identical timestamps to exercise the
    // secondary EventSub ID cursor.
    const fixtureDb = new DatabaseSync(databasePath);

    try {
        fixtureDb.exec(`
            UPDATE hud_message_deliveries
            SET created_at = '2026-01-01T00:00:00.000Z'
            WHERE eventsub_message_id LIKE 'pagination-%';
        `);
    } finally {
        fixtureDb.close();
    }

    const from = restarted.packets.length;

    const expectedIds = new Set(validIds);
    const receivedIds = new Set();
    const duplicateIds = [];

    let unexpected = null;

    function bulkAck(raw) {
        const packet = JSON.parse(raw.toString());

        if (packet.type !== "chat.message") {
            return;
        }

        const id = packet.payload.twitchMessageId;

        if (!expectedIds.has(id)) {
            unexpected = id;
            return;
        }

        if (receivedIds.has(id)) {
            duplicateIds.push(id);
        }

        receivedIds.add(id);

        restarted.send("chat.ack", {
            messageId: packet.messageId
        });
    }

    restarted.ws.on("message", bulkAck);

    try {
        server.deliverPending(recipientId);

        const deadline = Date.now() + 15000;

        while (receivedIds.size < 150) {
            if (unexpected) {
                throw new Error(
                    `Unexpected replay: ${unexpected}`
                );
            }

            if (Date.now() >= deadline) {
                throw new Error(
                    `Replay timeout: ${receivedIds.size}/150`
                );
            }

            await wait(10);
        }

        await synchronize(restarted);

        if (
            unexpected !== null ||
            duplicateIds.length !== 0 ||
            receivedIds.size !== 150
        ) {
            console.error(
                "REPLAY_ASSERTION_FAILURE:",
                JSON.stringify({
                    configuredAckTimeoutMs: ackTimeoutMs,
                    unexpected,
                    uniqueReceived: receivedIds.size,
                    duplicateFrames: duplicateIds.length,
                    distinctDuplicatedMessages:
                        new Set(duplicateIds).size,
                    gateway: server.getOperationalCounts(),
                    socketReadyState:
                        restarted.ws.readyState,
                    duplicateDeliveries:
                        [...new Set(duplicateIds)].map(id => ({
                            id,
                            delivery: deliveries.getDelivery(
                                recipientId,
                                id
                            )
                        }))
                })
            );
        }

        assert.equal(unexpected, null);
        assert.equal(duplicateIds.length, 0);
        assert.equal(receivedIds.size, 150);

        for (const id of validIds) {
            const delivery = deliveries.getDelivery(
                recipientId,
                id
            );

            assert.equal(delivery.status, "acknowledged");
            assert.equal(delivery.attemptCount, 1);
            assert.ok(delivery.acknowledgedAt);
        }

        for (const id of staleIds) {
            const delivery = deliveries.getDelivery(
                recipientId,
                id
            );

            assert.equal(delivery.status, "pending");
            assert.equal(delivery.attemptCount, 0);
            assert.equal(delivery.acknowledgedAt, null);
        }

        assert.equal(
            deliveries.getDelivery(
                recipientId,
                "pagination-null-generation"
            ).attemptCount,
            0
        );

        const frames = restarted.packets
            .slice(from)
            .filter(packet => packet.type === "chat.message");

        assert.equal(frames.length, 150);

        console.log("VALID_MESSAGES_DELIVERED: 150");
        console.log("VALID_MESSAGES_ACKNOWLEDGED: 150");
        console.log("STALE_MESSAGES_REPLAYED: 0");
        console.log("NULL_GENERATION_REPLAYED: 0");
        console.log("DUPLICATE_FRAMES: 0");
        console.log("IDENTICAL_TIMESTAMP_CURSOR: PASS");

        const acknowledgedReplayStart =
            restarted.packets.length;

        const duplicatesBeforeReplay =
            duplicateIds.length;

        const gatewayBeforeReplay =
            server.getOperationalCounts();

        server.deliverPending(recipientId);
        await new Promise(resolve => setImmediate(resolve));

        await synchronize(restarted);
        await wait(ackTimeoutMs);
        await synchronize(restarted);

        const acknowledgedReplayFrames =
            restarted.packets
                .slice(acknowledgedReplayStart)
                .filter(packet => packet.type === "chat.message");

        const gatewayAfterReplay =
            server.getOperationalCounts();

        assert.equal(unexpected, null);
        assert.equal(duplicateIds.length, duplicatesBeforeReplay);
        assert.equal(acknowledgedReplayFrames.length, 0);

        assert.equal(
            gatewayAfterReplay.chatFramesQueued,
            gatewayBeforeReplay.chatFramesQueued
        );

        for (const id of validIds) {
            const delivery = deliveries.getDelivery(
                recipientId,
                id
            );

            assert.equal(delivery.status, "acknowledged");
            assert.equal(delivery.attemptCount, 1);
        }

        console.log("ACKNOWLEDGED_REPLAY: 0");
    } finally {
        restarted.ws.off("message", bulkAck);
    }

    await stop();
    closeStores();

    openStores();
    await start();

    const paginationRestart = await connect();

    await select(paginationRestart);
    await synchronize(paginationRestart);

    server.deliverPending(recipientId);
    await new Promise(resolve => setImmediate(resolve));

    await synchronize(paginationRestart);

    assert.equal(
        paginationRestart.packets.filter(
            packet => packet.type === "chat.message"
        ).length,
        0
    );

    for (const id of validIds) {
        assert.equal(
            deliveries.getDelivery(recipientId, id).status,
            "acknowledged"
        );
    }

    console.log("ACK_PERSISTENCE_AFTER_RESTART: PASS");

    console.log("\n=== FILTER AND CHANNEL SECURITY ===");

    const filterClient = paginationRestart;
    const secondChannel = "channel-secondary";

    registry.register(
        secondChannel,
        secondChannel,
        secondChannel,
        secondChannel
    );

    registry.setPublic(
        secondChannel,
        secondChannel,
        true
    );

    authorizations.grant(
        recipientId,
        secondChannel
    );

    const secondGeneration =
        registry.get(secondChannel).publicationGeneration;

    assert.equal(
        filters.add(
            recipientId,
            "global",
            null,
            "blocked-global",
            "blockedglobal"
        ),
        true
    );

    assert.equal(
        filters.add(
            recipientId,
            "channel",
            channelId,
            "blocked-channel",
            "blockedchannel"
        ),
        true
    );

    const blockedIds = [];

    for (let i = 0; i < 150; i++) {
        const suffix = String(i).padStart(3, "0");

        const globalId = `filter-global-${suffix}`;
        const channelBlockedId = `filter-channel-${suffix}`;

        persist(
            globalId,
            generation2,
            "blocked-global"
        );

        persist(
            channelBlockedId,
            generation2,
            "blocked-channel"
        );

        blockedIds.push(globalId, channelBlockedId);
    }

    persist(
        "filter-valid-primary",
        generation2,
        "allowed-viewer"
    );

    persist(
        "filter-valid-secondary",
        secondGeneration,
        "blocked-channel",
        secondChannel
    );

    persist(
        "filter-global-secondary",
        secondGeneration,
        "blocked-global",
        secondChannel
    );

    blockedIds.push("filter-global-secondary");

    const filterDb = new DatabaseSync(databasePath);

    try {
        filterDb.exec(`
            UPDATE hud_message_deliveries
            SET created_at = '2026-01-02T00:00:00.000Z'
            WHERE eventsub_message_id LIKE 'filter-%';
        `);
    } finally {
        filterDb.close();
    }

    server.deliverPending(recipientId);

    const primary = await filterClient.expect(
        packet =>
            packet.type === "chat.message" &&
            packet.payload.twitchMessageId ===
                "filter-valid-primary",
        "valid message after 300 filtered deliveries"
    );

    filterClient.send("chat.ack", {
        messageId: primary.messageId
    });

    await synchronize(filterClient);

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            "filter-valid-primary"
        ).status,
        "acknowledged"
    );

    assert.equal(
        chatCount(filterClient, "filter-valid-secondary"),
        0
    );

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            "filter-valid-secondary"
        ).attemptCount,
        0
    );

    for (const id of blockedIds) {
        assert.equal(chatCount(filterClient, id), 0);

        assert.equal(
            deliveries.getDelivery(recipientId, id)
                .attemptCount,
            0
        );
    }

    console.log("GLOBAL_FILTER_150: PASS");
    console.log("CHANNEL_FILTER_150: PASS");
    console.log("VALID_AFTER_300_FILTERED: PASS");
    console.log("UNSELECTED_CHANNEL: PASS");

    const selectionStart = filterClient.packets.length;

    filterClient.send("channel.selection.set", {
        channelIds: [channelId, secondChannel]
    });

    await filterClient.expect(
        packet =>
            packet.type === "channel.selection.updated" &&
            packet.payload.channelIds.includes(secondChannel),
        "secondary channel selection",
        selectionStart
    );

    const secondary = await filterClient.expect(
        packet =>
            packet.type === "chat.message" &&
            packet.payload.twitchMessageId ===
                "filter-valid-secondary",
        "channel filter isolation"
    );

    filterClient.send("chat.ack", {
        messageId: secondary.messageId
    });

    await synchronize(filterClient);

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            "filter-valid-secondary"
        ).status,
        "acknowledged"
    );

    for (const id of blockedIds) {
        assert.equal(chatCount(filterClient, id), 0);

        const delivery =
            deliveries.getDelivery(recipientId, id);

        assert.equal(delivery.status, "pending");
        assert.equal(delivery.attemptCount, 0);
        assert.equal(delivery.acknowledgedAt, null);
    }

    server.deliverPending(recipientId);
    await new Promise(resolve => setImmediate(resolve));

    await synchronize(filterClient);

    console.log("CHANNEL_FILTER_ISOLATION: PASS");
    console.log("GLOBAL_FILTER_ALL_CHANNELS: PASS");
    console.log("BLOCKED_DELIVERIES_SENT: 0");
    console.log("FILTER_PAGINATION_RUNTIME_VERIFIED");

    console.log("REPLAY_AFTER_RESTART: 0");

    console.log(
        "REPLAY_PAGINATION_RUNTIME_VERIFIED"
    );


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