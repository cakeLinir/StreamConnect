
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
    join(tmpdir(), "hkc-hud-transport-")
);

const databasePath = join(directory, "gateway.sqlite");

const tickets = new HudTicketStore();
const messages = new MessageStore(databasePath);
const deliveries = new DeliveryStore(databasePath);
const authorizations = new ChannelAuthorizationStore(databasePath);
const registry = new ChannelRegistryStore(databasePath);

const clients = new Set();
const originalSend = WebSocket.prototype.send;

let server;
let injected = false;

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
        while (waiters.length > 0) {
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

    ws.on("close", () => {
        closed = true;

        rejectWaiters(
            new Error("WebSocket closed")
        );
    });

    ws.on("error", error => {
        failure = error;
        rejectWaiters(error);
    });

    return {
        next(timeoutMs = 3000) {
            if (queue.length > 0) {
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

async function select(client, channelId) {
    client.send("channel.selection.set", {
        channelIds: [channelId]
    });

    const response = await client.inbox.next();

    assert.equal(
        response.type,
        "channel.selection.updated"
    );

    assert.deepEqual(
        response.payload.channelIds,
        [channelId]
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

        text: "HKC transport failure test",

        fragments: [
            {
                type: "text",
                text: "HKC transport failure test"
            }
        ],

        badges: [],
        color: null,
        sentAt: new Date().toISOString()
    };

    const stored = messages.store({
        eventSubMessageId: eventId,
        protocolMessageId: randomUUID(),
        channelId,
        publicationGeneration: registry.get(channelId).publicationGeneration,
        payloadJson: JSON.stringify(chat)
    });

    assert.equal(stored.stored, true);

    assert.equal(
        deliveries.createDelivery(recipientId, eventId),
        true
    );
}

function injectOneSendFailure() {
    WebSocket.prototype.send = function (
        data,
        options,
        callback
    ) {
        let message;

        try {
            message = JSON.parse(data.toString());
        } catch {
            return originalSend.apply(this, arguments);
        }

        if (
            !injected &&
            message.type === "chat.message"
        ) {
            injected = true;

            const sendCallback =
                typeof options === "function"
                    ? options
                    : callback;

            assert.equal(
                typeof sendCallback,
                "function",
                "Chat delivery must use a send callback"
            );

            // Simuliert einen asynchronen Fehler.
            // Die Chatnachricht wird nicht übertragen.
            setImmediate(() => {
                sendCallback(
                    new Error("Injected transport failure")
                );
            });

            return;
        }

        return originalSend.apply(this, arguments);
    };
}

async function acknowledge(client, messageId) {
    client.send("chat.ack", {
        messageId
    });

    client.send("connection.ping", {
        nonce: "transport-ack-sync"
    });

    const response = await client.inbox.next();

    assert.equal(
        response.type,
        "connection.pong"
    );

    assert.equal(
        response.payload.nonce,
        "transport-ack-sync"
    );
}

async function main() {
    const recipientId = "hud-transport";
    const channelId = "channel-transport";
    const eventId = "transport-event-001";

    authorizations.grant(
        recipientId,
        channelId
    );

    registry.register(channelId, channelId, channelId, channelId);
    registry.setPublic(channelId, channelId, true);

    server = await startHudServer({
        ticketStore: tickets,
        authorizationStore: authorizations,
        channelRegistry: registry,
        messageStore: messages,
        deliveryStore: deliveries
    });

    const first = await connect(recipientId);

    await select(first, channelId);

    console.log(
        "PASS - HUD-Verbindung authentifiziert und bereit."
    );

    persistChat(
        eventId,
        channelId,
        recipientId
    );

    // Der Close-Listener wird vor dem Versand registriert.
    const disconnected = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
            reject(
                new Error(
                    "Transport failure did not close the connection"
                )
            );
        }, 3000);

        first.ws.once("close", code => {
            clearTimeout(timeout);
            resolve(code);
        });
    });

    injectOneSendFailure();

    server.deliverPending(recipientId);

    await disconnected;

    assert.equal(
        injected,
        true,
        "Transport failure was not injected"
    );

    console.log(
        "PASS - Asynchroner Sendefehler ausgelöst."
    );

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            eventId
        )?.status,
        "pending"
    );

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            eventId
        )?.attemptCount,
        1
    );

    console.log(
        "PASS - Fehlgeschlagene Zustellung bleibt pending."
    );

    // Ab hier wird die normale ws-Implementierung verwendet.
    WebSocket.prototype.send = originalSend;

    const second = await connect(recipientId);

    await select(second, channelId);

    const retried = await second.inbox.next();

    assert.equal(
        retried.type,
        "chat.message"
    );

    assert.equal(
        retried.payload.twitchMessageId,
        eventId
    );

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            eventId
        )?.attemptCount,
        2
    );

    console.log(
        "PASS - Nachricht nach Wiederverbindung erneut übertragen."
    );

    await acknowledge(
        second,
        retried.messageId
    );

    assert.equal(
        deliveries.getDelivery(
            recipientId,
            eventId
        )?.status,
        "acknowledged"
    );

    assert.equal(
        second.ws.readyState,
        WebSocket.OPEN
    );

    console.log(
        "PASS - Wiederholte Zustellung erfolgreich bestätigt."
    );

    console.log(
        "PASS - HUD-Transportfehler-Integration bestanden."
    );
}

try {
    await main();
} catch (error) {
    console.error(
        "FAIL - HUD-Transportfehler-Integration:",
        error
    );

    process.exitCode = 1;
} finally {
    WebSocket.prototype.send = originalSend;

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
