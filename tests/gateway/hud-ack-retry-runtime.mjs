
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

const directory = mkdtempSync(
    join(tmpdir(), "hkc-hud-retry-")
);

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

            const result =
                GatewayToClientSchema.safeParse(message);

            assert.equal(
                result.success,
                true,
                result.success
                    ? undefined
                    : result.error.message
            );
        } catch (error) {
            while (waiters.length > 0) {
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

        while (waiters.length > 0) {
            waiters.shift().reject(
                new Error("WebSocket closed")
            );
        }
    });

    return {
        next(timeoutMs = 3000) {
            if (queue.length > 0) {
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

                    reject(
                        new Error("WebSocket response timeout")
                    );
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
        ws.send(
            JSON.stringify(envelope(type, payload))
        );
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

async function select(client, channelId) {
    client.send("channel.selection.set", {
        channelIds: [channelId]
    });

    const response = await client.inbox.next();

    assert.equal(
        response.type,
        "channel.selection.updated"
    );
}

function persistChat(eventId, channelId, recipientId) {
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

        text: "HKC retry integration test",

        fragments: [
            {
                type: "text",
                text: "HKC retry integration test"
            }
        ],

        badges: [],
        color: null,
        sentAt: new Date().toISOString()
    };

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
        payloadJson: JSON.stringify(chat)
    });

    assert.equal(result.stored, true);

    assert.equal(
        deliveries.createDelivery(recipientId, eventId),
        true
    );
}

async function acknowledge(client, messageId) {
    client.send("chat.ack", { messageId });

    client.send("connection.ping", {
        nonce: "retry-sync"
    });

    const response = await client.inbox.next();

    assert.equal(
        response.type,
        "connection.pong"
    );

    assert.equal(
        response.payload.nonce,
        "retry-sync"
    );
}

async function wait(ms) {
    await new Promise(resolve => {
        setTimeout(resolve, ms);
    });
}

let registry;

async function main() {
    const recipientId = "hud-retry";
    const channelId = "channel-retry";

    authorizations.grant(
        recipientId,
        channelId
    );

    registry = new ChannelRegistryStore(databasePath);
    registry.register("channel-retry", "channel-retry", "channel-retry", "channel-retry");
    registry.setPublic("channel-retry", "channel-retry", true);

    server = await startHudServer({
        ticketStore: tickets,
        authorizationStore: authorizations,
        channelRegistry: registry,
        messageStore: messages,
        deliveryStore: deliveries,
        ackTimeoutMs: 100,
        maxSessionAttempts: 3
    });

    const client = await connect(recipientId);

    await select(client, channelId);

    console.log(
        "PASS - HUD-Sitzung für ACK-Retry bereit."
    );

    const firstEvent = "retry-event-001";

    persistChat(
        firstEvent,
        channelId,
        recipientId
    );

    server.deliverPending(recipientId);

    const first = await client.inbox.next();

    assert.equal(first.type, "chat.message");

    const second = await client.inbox.next();

    assert.equal(second.type, "chat.message");

    assert.equal(
        second.messageId,
        first.messageId
    );

    const third = await client.inbox.next();

    assert.equal(third.type, "chat.message");

    assert.equal(
        third.messageId,
        first.messageId
    );

    console.log(
        "PASS - Drei Zustellversuche verwenden dieselbe Nachrichten-ID."
    );

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            firstEvent
        )?.attemptCount,
        3
    );

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            firstEvent
        )?.status,
        "pending"
    );

    console.log(
        "PASS - Drei Versuche sind in SQLite persistiert."
    );

    await acknowledge(
        client,
        third.messageId
    );

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            firstEvent
        )?.status,
        "acknowledged"
    );

    console.log(
        "PASS - ACK nach drittem Versuch akzeptiert."
    );

    const secondEvent = "retry-event-002";

    persistChat(
        secondEvent,
        channelId,
        recipientId
    );

    server.deliverPending(recipientId);

    const immediate = await client.inbox.next();

    assert.equal(immediate.type, "chat.message");

    assert.equal(
        immediate.payload.twitchMessageId,
        secondEvent
    );

    await acknowledge(
        client,
        immediate.messageId
    );

    await wait(350);

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            secondEvent
        )?.attemptCount,
        1
    );

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            secondEvent
        )?.status,
        "acknowledged"
    );

    console.log(
        "PASS - Rechtzeitiges ACK verhindert weitere Zustellversuche."
    );

    assert.equal(
        client.ws.readyState,
        WebSocket.OPEN
    );

    console.log(
        "PASS - HUD-Verbindung bleibt aktiv."
    );

    const counts = server.getOperationalCounts();
    assert.equal(counts.authenticatedOpen, 1);
    assert.equal(counts.readyOpen, 1);
    assert.equal(counts.chatFramesQueued, 4);
    assert.equal(counts.acknowledgementsPersisted, 2);
    assert.ok(counts.ackTimeouts >= 2);
    assert.equal(counts.rejectedAcks, 0);

    console.log(
        "PASS - Automatische ACK-Wiederholung bestanden."
    );
}

try {
    await main();
} catch (error) {
    console.error(
        "FAIL - HUD-ACK-Retry:",
        error
    );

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
