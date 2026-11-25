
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
    join(tmpdir(), "hkc-hud-failure-")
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
    let failure = null;

    function rejectWaiters(error) {
        while (waiters.length) {
            waiters.shift().reject(error);
        }
    }

    ws.on("message", raw => {
        let message;

        try {
            message = JSON.parse(raw.toString());

            const result = GatewayToClientSchema.safeParse(
                message
            );

            assert.equal(
                result.success,
                true,
                result.success
                    ? undefined
                    : result.error.message
            );
        } catch (error) {
            failure = error;
            rejectWaiters(error);
            return;
        }

        const waiter = waiters.shift();

        if (waiter) {
            waiter.resolve(message);
        } else {
            queue.push(message);
        }
    });

    ws.on("close", (code, reason) => {
        closed = true;

        rejectWaiters(
            new Error(
                `WebSocket closed: ${code} ${reason.toString()}`
            )
        );
    });

    ws.on("error", error => {
        failure = error;
        rejectWaiters(error);
    });

    return {
        next(timeoutMs = 3000) {
            if (queue.length) {
                return Promise.resolve(queue.shift());
            }

            if (failure) {
                return Promise.reject(failure);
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

    return {
        ws,
        inbox,
        send
    };
}

async function select(client, channelIds) {
    client.send("channel.selection.set", {
        channelIds
    });

    const response = await client.inbox.next();

    assert.equal(
        response.type,
        "channel.selection.updated"
    );

    assert.deepEqual(
        response.payload.channelIds,
        channelIds
    );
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

        text: "HKC StreamConnect Failure Test",

        fragments: [
            {
                type: "text",
                text: "HKC StreamConnect Failure Test"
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
        payloadJson: JSON.stringify(
            makeChat(eventId, channelId)
        )
    });

    assert.equal(result.stored, true);

    assert.equal(
        deliveries.createDelivery(recipientId, eventId),
        true
    );
}

async function receiveChat(client, eventId) {
    const response = await client.inbox.next();

    assert.equal(response.type, "chat.message");

    assert.equal(
        response.payload.twitchMessageId,
        eventId
    );

    return response;
}

async function acknowledge(client, messageId) {
    client.send("chat.ack", {
        messageId
    });

    client.send("connection.ping", {
        nonce: "ack-sync"
    });

    const response = await client.inbox.next();

    assert.equal(
        response.type,
        "connection.pong"
    );

    assert.equal(
        response.payload.nonce,
        "ack-sync"
    );
}

let registry;

async function main() {
    const recipientId = "hud-failure";
    const channelId = "channel-failure";

    authorizations.grant(
        recipientId,
        channelId
    );

    registry = new ChannelRegistryStore(databasePath);
    registry.register("channel-failure", "channel-failure", "channel-failure", "channel-failure");
    registry.setPublic("channel-failure", "channel-failure", true);

    server = await startHudServer({
        ticketStore: tickets,
        authorizationStore: authorizations,
        channelRegistry: registry,
        messageStore: messages,
        deliveryStore: deliveries
    });

    const first = await connect(recipientId);

    console.log(
        "PASS - HUD-WebSocket authentifiziert."
    );

    await select(first, [channelId]);

    console.log(
        "PASS - HUD-Kanalauswahl bestätigt."
    );

    // TEST 1: Doppeltes ACK derselben Sitzung

    persistChat(
        "failure-event-001",
        channelId,
        recipientId
    );

    server.deliverPending(recipientId);

    const firstMessage = await receiveChat(
        first,
        "failure-event-001"
    );

    await acknowledge(
        first,
        firstMessage.messageId
    );

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            "failure-event-001"
        )?.status,
        "acknowledged"
    );

    await acknowledge(
        first,
        firstMessage.messageId
    );

    assert.equal(
        first.ws.readyState,
        WebSocket.OPEN
    );

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            "failure-event-001"
        )?.attemptCount,
        1
    );

    console.log(
        "PASS - Doppeltes ACK derselben Sitzung bleibt idempotent."
    );

    // TEST 2: Verbindungsabbruch ohne ACK

    persistChat(
        "failure-event-002",
        channelId,
        recipientId
    );

    server.deliverPending(recipientId);

    const unacknowledged = await receiveChat(
        first,
        "failure-event-002"
    );

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            "failure-event-002"
        )?.status,
        "pending"
    );

    const closed = new Promise(resolve => {
        first.ws.once("close", resolve);
    });

    first.ws.terminate();

    await closed;

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            "failure-event-002"
        )?.status,
        "pending"
    );

    console.log(
        "PASS - Verbindungsabbruch ohne ACK belässt Nachricht pending."
    );

    // TEST 3: Wiederverbindung

    const second = await connect(recipientId);

    await select(second, [channelId]);

    const retried = await receiveChat(
        second,
        "failure-event-002"
    );

    assert.equal(
        retried.messageId,
        unacknowledged.messageId
    );

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            "failure-event-002"
        )?.attemptCount,
        2
    );

    console.log(
        "PASS - Wiederverbindung verwendet stabile Nachrichten-ID."
    );

    await acknowledge(
        second,
        retried.messageId
    );

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            "failure-event-002"
        )?.status,
        "acknowledged"
    );

    console.log(
        "PASS - Wiederholte Zustellung bestätigt."
    );

    // TEST 4: Unbekanntes ACK

    const unknownClose = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
            reject(
                new Error(
                    "Unknown ACK was not rejected"
                )
            );
        }, 3000);

        second.ws.once("close", code => {
            clearTimeout(timeout);
            resolve(code);
        });
    });

    second.send("chat.ack", {
        messageId: randomUUID()
    });

    assert.equal(
        await unknownClose,
        1008
    );

    console.log(
        "PASS - Unbekanntes ACK mit Policy-Close abgelehnt."
    );

    console.log(
        "PASS - HUD-Fehlerfall-Integration bestanden."
    );
}

try {
    await main();
} catch (error) {
    console.error(
        "FAIL - HUD-Fehlerfall-Integration:",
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
