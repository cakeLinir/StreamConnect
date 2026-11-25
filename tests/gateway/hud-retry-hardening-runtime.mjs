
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
    join(tmpdir(), "hkc-retry-hardening-")
);

const databasePath = join(directory, "gateway.sqlite");

const tickets = new HudTicketStore();
const messages = new MessageStore(databasePath);
const deliveries = new DeliveryStore(databasePath);
const authorizations = new ChannelAuthorizationStore(databasePath);

const clients = new Set();
let server;

const ACK_TIMEOUT = 150;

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

    function rejectAll(error) {
        while (waiters.length) {
            waiters.shift().reject(error);
        }
    }

    ws.on("message", raw => {
        let packet;

        try {
            packet = JSON.parse(raw.toString());

            const parsed =
                GatewayToClientSchema.safeParse(packet);

            assert.equal(
                parsed.success,
                true,
                parsed.success
                    ? undefined
                    : parsed.error.message
            );
        } catch (error) {
            failure = error;
            rejectAll(error);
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
        rejectAll(new Error("WebSocket closed"));
    });

    ws.on("error", error => {
        failure = error;
        rejectAll(error);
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
                        new Error("Gateway response timeout")
                    );
                }, timeoutMs);

                waiters.push(waiter);
            });
        },

        queuedCount() {
            return queue.length;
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

function persist(eventId, channelId, recipientId) {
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
        text: "HKC retry hardening test",
        fragments: [
            {
                type: "text",
                text: "HKC retry hardening test"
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

async function receiveChat(client, eventId) {
    const packet = await client.inbox.next();

    assert.equal(packet.type, "chat.message");
    assert.equal(packet.payload.twitchMessageId, eventId);

    return packet;
}

async function acknowledge(client, messageId) {
    client.send("chat.ack", { messageId });

    client.send("connection.ping", {
        nonce: "hardening-sync"
    });

    const response = await client.inbox.next();

    assert.equal(response.type, "connection.pong");
    assert.equal(
        response.payload.nonce,
        "hardening-sync"
    );
}

function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

let registry;

async function main() {
    authorizations.grant("hud-limit", "channel-limit");
    authorizations.grant("hud-revoke", "channel-revoke");
    authorizations.grant("hud-multi", "channel-multi");

    registry = new ChannelRegistryStore(databasePath);
    registry.register("channel-limit", "channel-limit", "channel-limit", "channel-limit");
    registry.setPublic("channel-limit", "channel-limit", true);
    registry.register("channel-multi", "channel-multi", "channel-multi", "channel-multi");
    registry.setPublic("channel-multi", "channel-multi", true);
    registry.register("channel-revoke", "channel-revoke", "channel-revoke", "channel-revoke");
    registry.setPublic("channel-revoke", "channel-revoke", true);

    server = await startHudServer({
        ticketStore: tickets,
        authorizationStore: authorizations,
        channelRegistry: registry,
        messageStore: messages,
        deliveryStore: deliveries,
        ackTimeoutMs: ACK_TIMEOUT,
        maxSessionAttempts: 3
    });

    // 1. Sitzungslimit nach dem letzten ACK-Fenster
    const limited = await connect("hud-limit");
    await select(limited, ["channel-limit"]);

    persist(
        "event-limit-001",
        "channel-limit",
        "hud-limit"
    );

    server.deliverPending("hud-limit");

    const first = await receiveChat(
        limited,
        "event-limit-001"
    );

    const second = await receiveChat(
        limited,
        "event-limit-001"
    );

    const third = await receiveChat(
        limited,
        "event-limit-001"
    );

    assert.equal(first.messageId, second.messageId);
    assert.equal(second.messageId, third.messageId);

    // Letztes ACK-Zeitfenster verstreichen lassen.
    await wait(ACK_TIMEOUT * 2);

    assert.equal(
        deliveries.getDelivery(
            "hud-limit",
            "event-limit-001"
        )?.attemptCount,
        3
    );

    server.deliverPending("hud-limit");
    await new Promise(resolve => setImmediate(resolve));

    await wait(ACK_TIMEOUT * 2);

    assert.equal(
        deliveries.getDelivery(
            "hud-limit",
            "event-limit-001"
        )?.attemptCount,
        3
    );

    assert.equal(limited.inbox.queuedCount(), 0);

    console.log(
        "PASS - Sitzungslimit bleibt nach ACK-Timeout wirksam."
    );

    // 2. Verspätetes ACK nach ausgeschöpftem Limit
    await acknowledge(limited, third.messageId);

    assert.equal(
        deliveries.getDelivery(
            "hud-limit",
            "event-limit-001"
        )?.status,
        "acknowledged"
    );

    assert.equal(
        limited.ws.readyState,
        WebSocket.OPEN
    );

    console.log(
        "PASS - Verspätetes ACK nach Sitzungslimit akzeptiert."
    );

    // 3. Berechtigungsentzug vor Wiederholung
    const revoked = await connect("hud-revoke");
    await select(revoked, ["channel-revoke"]);

    persist(
        "event-revoke-001",
        "channel-revoke",
        "hud-revoke"
    );

    server.deliverPending("hud-revoke");

    await receiveChat(revoked, "event-revoke-001");

    authorizations.revoke(
        "hud-revoke",
        "channel-revoke"
    );

    await wait(ACK_TIMEOUT * 3);

    assert.equal(
        deliveries.getDelivery(
            "hud-revoke",
            "event-revoke-001"
        )?.attemptCount,
        1
    );

    assert.equal(
        deliveries.getDelivery(
            "hud-revoke",
            "event-revoke-001"
        )?.status,
        "pending"
    );

    assert.equal(
        revoked.inbox.queuedCount(),
        0
    );

    console.log(
        "PASS - Berechtigungsentzug stoppt weitere Retries."
    );

    // 4. Zwei parallele Sitzungen
    const multiA = await connect("hud-multi");
    const multiB = await connect("hud-multi");

    await select(multiA, ["channel-multi"]);
    await select(multiB, ["channel-multi"]);

    persist(
        "event-multi-001",
        "channel-multi",
        "hud-multi"
    );

    server.deliverPending("hud-multi");

    const packetA = await receiveChat(
        multiA,
        "event-multi-001"
    );

    const packetB = await receiveChat(
        multiB,
        "event-multi-001"
    );

    assert.equal(
        packetA.messageId,
        packetB.messageId
    );

    await acknowledge(multiA, packetA.messageId);

    assert.equal(
        deliveries.getDelivery(
            "hud-multi",
            "event-multi-001"
        )?.status,
        "acknowledged"
    );

    // Sitzung B darf dieselbe bestätigte Nachricht
    // nicht erneut übertragen.
    await wait(ACK_TIMEOUT * 3);

    assert.equal(
        deliveries.getDelivery(
            "hud-multi",
            "event-multi-001"
        )?.attemptCount,
        2
    );

    assert.equal(multiB.inbox.queuedCount(), 0);

    // Ein ACK von B für dieselbe bereits bestätigte
    // Zustellung muss weiterhin akzeptiert werden.
    await acknowledge(multiB, packetB.messageId);

    assert.equal(
        multiB.ws.readyState,
        WebSocket.OPEN
    );

    console.log(
        "PASS - Parallele HUD-Sitzungen bleiben ACK-konsistent."
    );

    console.log(
        "PASS - HUD-Retry-Härtung vollständig bestanden."
    );
}

try {
    await main();
} catch (error) {
    console.error(
        "FAIL - HUD-Retry-Härtung:",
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
