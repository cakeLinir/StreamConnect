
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
    join(tmpdir(), "hkc-session-limit-")
);

const databasePath = join(directory, "gateway.sqlite");

const tickets = new HudTicketStore();
const messages = new MessageStore(databasePath);
const deliveries = new DeliveryStore(databasePath);
const authorizations = new ChannelAuthorizationStore(databasePath);
const registry = new ChannelRegistryStore(databasePath);

const clients = new Set();
const recipientId = "session-limit-recipient";
const channelId = "session-limit-channel";
const eventId = "session-limit-event-001";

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

function inboxFor(ws) {
    const queue = [];
    const waiters = [];

    let closed = false;

    ws.on("message", raw => {
        let packet;

        try {
            packet = JSON.parse(raw.toString());

            const parsed =
                GatewayToClientSchema.safeParse(packet);

            if (!parsed.success) {
                throw parsed.error;
            }
        } catch (error) {
            while (waiters.length) {
                waiters.shift().reject(error);
            }
            return;
        }

        const waiter = waiters.shift();

        if (waiter) {
            waiter.resolve(packet);
        } else {
            queue.push(packet);
        }
    });

    ws.on("close", () => {
        closed = true;

        while (waiters.length) {
            waiters.shift().reject(
                new Error("WebSocket closed")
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
                    new Error("WebSocket closed")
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

                    if (index >= 0) {
                        waiters.splice(index, 1);
                    }

                    reject(new Error("Response timeout"));
                }, timeoutMs);

                waiters.push(waiter);
            });
        },

        queuedCount() {
            return queue.length;
        }
    };
}

async function connect() {
    const ticket = tickets.issue({
        recipientId,
        streamerId: `streamer-${recipientId}`
    });

    const ws = new WebSocket(
        `ws://127.0.0.1:${server.port}/hud`
    );

    clients.add(ws);

    const inbox = inboxFor(ws);

    await new Promise((resolve, reject) => {
        ws.once("open", resolve);
        ws.once("error", reject);
    });

    const send = (type, payload) => {
        ws.send(JSON.stringify(envelope(type, payload)));
    };

    send("auth.authenticate", { ticket });

    assert.equal(
        (await inbox.next()).type,
        "auth.result"
    );

    send("client.hello", {
        clientVersion: "0.1.0",
        gameVersion: "3.4",
        modVersion: "0.1.0"
    });

    assert.equal(
        (await inbox.next()).type,
        "connection.ready"
    );

    return { ws, inbox, send };
}

async function select(client, channelIds) {
    client.send("channel.selection.set", {
        channelIds
    });

    const packet = await client.inbox.next();

    assert.equal(
        packet.type,
        "channel.selection.updated"
    );

    assert.deepEqual(
        packet.payload.channelIds,
        channelIds
    );
}

function persistChat() {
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
        text: "HKC session limit test",
        fragments: [
            {
                type: "text",
                text: "HKC session limit test"
            }
        ],
        badges: [],
        color: null,
        sentAt: new Date().toISOString()
    };

    assert.equal(
        messages.store({
            eventSubMessageId: eventId,
            protocolMessageId: randomUUID(),
            channelId,
            publicationGeneration: registry.get(channelId).publicationGeneration,
            payloadJson: JSON.stringify(chat)
        }).stored,
        true
    );

    assert.equal(
        deliveries.createDelivery(recipientId, eventId),
        true
    );
}

async function receiveChat(client) {
    const packet = await client.inbox.next();

    assert.equal(packet.type, "chat.message");
    assert.equal(packet.payload.twitchMessageId, eventId);

    return packet;
}

function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function attemptCount() {
    return deliveries.getDelivery(
        recipientId,
        eventId
    )?.attemptCount;
}

async function main() {
    authorizations.grant(recipientId, channelId);
    registry.register(channelId, channelId, channelId, channelId);
    registry.setPublic(channelId, channelId, true);

    server = await startHudServer({
        ticketStore: tickets,
        authorizationStore: authorizations,
        channelRegistry: registry,
        messageStore: messages,
        deliveryStore: deliveries,
        ackTimeoutMs: 300,
        maxSessionAttempts: 3
    });

    const firstSession = await connect();

    await select(firstSession, [channelId]);

    persistChat();

    server.deliverPending(recipientId);

    const first = await receiveChat(firstSession);

    assert.equal(attemptCount(), 1);

    // Abwahl vor dem automatischen Retry.
    await select(firstSession, []);

    // Wiederwahl: Versuch 2, nicht neuer Versuch 1.
    await select(firstSession, [channelId]);

    const second = await receiveChat(firstSession);

    assert.equal(
        second.messageId,
        first.messageId
    );

    assert.equal(attemptCount(), 2);

    console.log(
        "PASS - Kanalwechsel erhält die bisherige Versuchszahl."
    );

    // Erneuter Kanalwechsel.
    await select(firstSession, []);
    await select(firstSession, [channelId]);

    const third = await receiveChat(firstSession);

    assert.equal(
        third.messageId,
        first.messageId
    );

    assert.equal(attemptCount(), 3);

    console.log(
        "PASS - Dritter Versuch bleibt innerhalb des Sitzungslimits."
    );

    // Noch ein Kanalwechsel darf keinen vierten Versuch erzeugen.
    await select(firstSession, []);
    await select(firstSession, [channelId]);

    server.deliverPending(recipientId);
    await new Promise(resolve => setImmediate(resolve));

    await wait(700);

    assert.equal(attemptCount(), 3);
    assert.equal(firstSession.inbox.queuedCount(), 0);

    console.log(
        "PASS - Kanalwechsel kann das Sitzungslimit nicht umgehen."
    );

    // Die Nachricht ist weiterhin offen.
    assert.equal(
        deliveries.getDelivery(
            recipientId,
            eventId
        )?.status,
        "pending"
    );

    // Verbindung schließen und eine neue Sitzung öffnen.
    firstSession.ws.terminate();

    await new Promise(resolve => {
        firstSession.ws.once("close", resolve);
    });

    const secondSession = await connect();

    await select(secondSession, [channelId]);

    const redelivered = await receiveChat(secondSession);

    assert.equal(
        redelivered.messageId,
        first.messageId
    );

    assert.equal(attemptCount(), 4);

    console.log(
        "PASS - Neue Sitzung besitzt ein neues Versuchskontingent."
    );

    // Neue Sitzung bestätigt dieselbe persistente Zustellung.
    secondSession.send("chat.ack", {
        messageId: redelivered.messageId
    });

    secondSession.send("connection.ping", {
        nonce: "session-limit-sync"
    });

    const response = await secondSession.inbox.next();

    assert.equal(response.type, "connection.pong");

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            eventId
        )?.status,
        "acknowledged"
    );

    assert.equal(
        secondSession.ws.readyState,
        WebSocket.OPEN
    );

    console.log(
        "PASS - Wiederverbundene Sitzung bestätigt die Zustellung."
    );

    console.log(
        "PASS - Sitzungsweite Retry-Begrenzung bestanden."
    );
}

try {
    await main();
} catch (error) {
    console.error(
        "FAIL - Sitzungsweite Retry-Begrenzung:",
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
    authorizations.close();
    registry.close();

    rmSync(directory, {
        recursive: true,
        force: true
    });
}
