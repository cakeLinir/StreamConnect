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

const directory = mkdtempSync(join(tmpdir(), "hkc-hud-e2e-"));
const databasePath = join(directory, "gateway.sqlite");

const tickets = new HudTicketStore();
const messages = new MessageStore(databasePath);
const deliveries = new DeliveryStore(databasePath);
const authorizations = new ChannelAuthorizationStore(databasePath);

const clients = new Set();
let server;

function envelope(type, payload) {
    return {
        protocolVersion: 1,
        messageId: randomUUID(),
        type,
        sentAt: new Date().toISOString(),
        payload
    };
}

function createInbox(ws) {
    const queue = [];
    const waiters = [];

    let closed = false;

    ws.on("message", raw => {
        let message;

        try {
            message = JSON.parse(raw.toString());

            assert.equal(
                GatewayToClientSchema.safeParse(message).success,
                true,
                "Gateway sent invalid protocol message"
            );
        } catch (error) {
            while (waiters.length) {
                waiters.shift().reject(error);
            }
            return;
        }

        const waiter = waiters.shift();

        if (waiter) {
            waiter.resolve(message);
        } else {
            queue.push(message);
        }
    });

    ws.on("close", () => {
        closed = true;

        while (waiters.length) {
            waiters.shift().reject(
                new Error("WebSocket closed while awaiting message")
            );
        }
    });

    return {
        next(timeoutMs = 3000) {
            if (queue.length) {
                return Promise.resolve(queue.shift());
            }

            if (closed) {
                return Promise.reject(
                    new Error("WebSocket already closed")
                );
            }

            return new Promise((resolve, reject) => {
                const waiter = {
                    resolve: value => {
                        clearTimeout(timer);
                        resolve(value);
                    },
                    reject: error => {
                        clearTimeout(timer);
                        reject(error);
                    }
                };

                const timer = setTimeout(() => {
                    const index = waiters.indexOf(waiter);

                    if (index !== -1) {
                        waiters.splice(index, 1);
                    }

                    reject(new Error("WebSocket response timeout"));
                }, timeoutMs);

                waiters.push(waiter);
            });
        }
    };
}

async function connect(recipientId) {
    const ticket = tickets.issue({
        recipientId,
        streamerId: `streamer-${recipientId}`
    });

    const ws = new WebSocket(
        `ws://127.0.0.1:${server.port}/hud`
    );

    clients.add(ws);

    const inbox = createInbox(ws);

    await new Promise((resolve, reject) => {
        ws.once("open", resolve);
        ws.once("error", reject);
    });

    function send(type, payload) {
        ws.send(JSON.stringify(envelope(type, payload)));
    }

    send("auth.authenticate", { ticket });

    let response = await inbox.next();
    assert.equal(response.type, "auth.result");
    assert.equal(response.payload.authenticated, true);

    send("client.hello", {
        clientVersion: "0.1.0",
        gameVersion: "3.4",
        modVersion: "0.1.0"
    });

    response = await inbox.next();
    assert.equal(response.type, "connection.ready");

    return { ws, inbox, send };
}

function makeChat(eventId, channelId) {
    return {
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
        text: "HKC StreamConnect E2E",
        fragments: [
            {
                type: "text",
                text: "HKC StreamConnect E2E"
            }
        ],
        badges: [],
        color: null,
        sentAt: new Date().toISOString()
    };
}

function persistChat(eventId, channelId, recipientId) {
    const publication = registry.get(channelId);

    assert.equal(
        publication?.isPublic,
        true,
        "Test channel must be public before persistence"
    );

    assert.ok(
        Number.isSafeInteger(publication.publicationGeneration) &&
        publication.publicationGeneration >= 1,
        "Invalid publication generation"
    );

    const result = messages.store({
        channelId,
        publicationGeneration: publication.publicationGeneration,
        eventSubMessageId: eventId,
        protocolMessageId: randomUUID(),
        payloadJson: JSON.stringify(makeChat(eventId, channelId))
    });

    assert.equal(result.stored, true);

    assert.equal(
        deliveries.createDelivery(recipientId, eventId),
        true
    );
}

async function select(client, channelIds) {
    client.send("channel.selection.set", { channelIds });

    const response = await client.inbox.next();

    assert.equal(response.type, "channel.selection.updated");
    assert.deepEqual(response.payload.channelIds, channelIds);
}

async function receiveChat(client, eventId) {
    const response = await client.inbox.next();

    assert.equal(response.type, "chat.message");
    assert.equal(response.payload.twitchMessageId, eventId);

    return response;
}

async function acknowledge(client, messageId) {
    client.send("chat.ack", { messageId });

    // Synchronisierung über den vorhandenen Ping/Pong-Vertrag.
    client.send("connection.ping", {
        nonce: "ack-sync"
    });

    const response = await client.inbox.next();

    assert.equal(response.type, "connection.pong");
    assert.equal(response.payload.nonce, "ack-sync");
}

try {
    authorizations.grant("hud-a", "channel-a");
    authorizations.grant("hud-b", "channel-b");

    var registry = new ChannelRegistryStore(databasePath);
    registry.register("channel-a", "channel-a", "channel-a", "channel-a");
    registry.setPublic("channel-a", "channel-a", true);
    registry.register("channel-b", "channel-b", "channel-b", "channel-b");
    registry.setPublic("channel-b", "channel-b", true);
    registry.register("channel-multi", "channel-multi", "channel-multi", "channel-multi");
    registry.setPublic("channel-multi", "channel-multi", true);

    server = await startHudServer({
        ticketStore: tickets,
        authorizationStore: authorizations,
        channelRegistry: registry,
        messageStore: messages,
        deliveryStore: deliveries
    });

    const a = await connect("hud-a");

    console.log("PASS - HUD-WebSocket authentifiziert.");

    persistChat("event-e2e-001", "channel-a", "hud-a");

    await select(a, ["channel-a"]);

    const first = await receiveChat(a, "event-e2e-001");

    assert.equal(
        deliveries.getDelivery("hud-a", "event-e2e-001")
            ?.attemptCount,
        1
    );

    console.log("PASS - Persistierte Chatnachricht empfangen.");

    await acknowledge(a, first.messageId);

    assert.equal(
        deliveries.getDelivery("hud-a", "event-e2e-001")
            ?.status,
        "acknowledged"
    );

    console.log("PASS - WebSocket-ACK in SQLite bestätigt.");

    persistChat("event-e2e-002", "channel-a", "hud-a");

    server.deliverPending("hud-a");

    const unacknowledged = await receiveChat(
        a,
        "event-e2e-002"
    );

    assert.equal(
        deliveries.getDelivery("hud-a", "event-e2e-002")
            ?.status,
        "pending"
    );

    console.log("PASS - Ohne ACK bleibt Zustellung offen.");

    const closed = new Promise(resolve => {
        a.ws.once("close", resolve);
    });

    a.ws.close();
    await closed;

    const reconnected = await connect("hud-a");

    await select(reconnected, ["channel-a"]);

    const retried = await receiveChat(
        reconnected,
        "event-e2e-002"
    );

    assert.equal(
        retried.messageId,
        unacknowledged.messageId
    );

    assert.equal(
        deliveries.getDelivery("hud-a", "event-e2e-002")
            ?.attemptCount,
        2
    );

    console.log("PASS - Wiederverbindung verwendet stabile Nachrichten-ID.");

    await acknowledge(reconnected, retried.messageId);

    assert.equal(
        deliveries.getDelivery("hud-a", "event-e2e-002")
            ?.status,
        "acknowledged"
    );

    console.log("PASS - Wiederholte Zustellung bestätigt.");

    persistChat("event-e2e-003", "channel-a", "hud-a");

    authorizations.revoke("hud-a", "channel-a");

    server.deliverPending("hud-a");
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(
        deliveries.getDelivery("hud-a", "event-e2e-003")
            ?.attemptCount,
        0
    );

    console.log("PASS - Berechtigungsentzug verhindert Versand.");

    const b = await connect("hud-b");

    await select(b, ["channel-b"]);

    b.send("chat.ack", {
        messageId: unacknowledged.messageId
    });

    const foreignClose = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
            reject(new Error("Foreign ACK was not rejected"));
        }, 3000);

        b.ws.once("close", code => {
            clearTimeout(timeout);
            resolve(code);
        });
    });

    assert.equal(await foreignClose, 1008);

    console.log("PASS - Fremdes ACK mit Policy-Close abgelehnt.");

    assert.equal(
        deliveries.getDelivery("hud-a", "event-e2e-003")
            ?.status,
        "pending"
    );

    console.log("PASS - Fremder Client verändert Zustellung nicht.");

    // Zwei gleichzeitige HUD-Sitzungen desselben Empfängers.
    authorizations.grant("hud-multi", "channel-multi");

    const multiA = await connect("hud-multi");
    const multiB = await connect("hud-multi");

    await select(multiA, ["channel-multi"]);
    await select(multiB, ["channel-multi"]);

    persistChat(
        "event-e2e-multi-001",
        "channel-multi",
        "hud-multi"
    );

    server.deliverPending("hud-multi");

    const multiMessageA = await receiveChat(
        multiA,
        "event-e2e-multi-001"
    );

    const multiMessageB = await receiveChat(
        multiB,
        "event-e2e-multi-001"
    );

    assert.equal(
        multiMessageA.messageId,
        multiMessageB.messageId
    );

    console.log(
        "PASS - Zwei Sitzungen erhalten dieselbe stabile Nachrichten-ID."
    );

    await acknowledge(
        multiA,
        multiMessageA.messageId
    );

    assert.equal(
        deliveries.getDelivery(
            "hud-multi",
            "event-e2e-multi-001"
        )?.status,
        "acknowledged"
    );

    console.log(
        "PASS - Erste Sitzung bestätigt die Zustellung."
    );

    await acknowledge(
        multiB,
        multiMessageB.messageId
    );

    assert.equal(
        deliveries.getDelivery(
            "hud-multi",
            "event-e2e-multi-001"
        )?.status,
        "acknowledged"
    );

    assert.equal(
        multiB.ws.readyState,
        WebSocket.OPEN
    );

    console.log(
        "PASS - Zweites ACK wird ohne Verbindungsabbruch akzeptiert."
    );

    assert.equal(
        deliveries.getDelivery(
            "hud-multi",
            "event-e2e-multi-001"
        )?.attemptCount,
        2
    );

    console.log(
        "PASS - Beide Zustellversuche sind persistiert."
    );

    console.log(
        "PASS - HUD-WebSocket-End-to-End-Integration bestanden."
    );
} catch (error) {
    console.error("FAIL - HUD-WebSocket-E2E:", error);
    process.exitCode = 1;
} finally {
    for (const ws of clients) {
        ws.terminate();
    }

    if (server) {
        await server.close();
    }

    deliveries.close();
    messages.close();
    registry.close();
    authorizations.close();

    rmSync(directory, {
        recursive: true,
        force: true
    });
}
