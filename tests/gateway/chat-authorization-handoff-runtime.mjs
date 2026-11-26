import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";

import {
    BridgeToGatewaySchema
} from "@hkc/streamconnect-shared";
import {
    startBridgeServer
} from "../../apps/gateway/dist/connections/bridge-server.js";

const directory = mkdtempSync(
    join(tmpdir(), "hkc-chat-auth-handoff-")
);

async function allocatePort() {
    const server = createServer();
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    const port = server.address().port;
    await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
    });
    return port;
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

const received = [];
const revokedIds = [];
const authorizationSnapshots = [];
let gateway;
let socket;

async function waitFor(predicate) {
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
        const found = received.find(predicate);
        if (found) return found;
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error("Timed out waiting for Gateway handoff message.");
}

try {
    const port = await allocatePort();
    process.env.GATEWAY_BRIDGE_PORT = String(port);
    process.env.BRIDGE_GATEWAY_SECRET =
        randomBytes(32).toString("hex");
    process.env.GATEWAY_DATABASE_PATH =
        join(directory, "gateway.sqlite");

    gateway = await startBridgeServer();
    gateway.setChatAuthorizationRevokedHandler(twitchUserId => {
        revokedIds.push(twitchUserId);
    });
    gateway.setChatAuthorizationSnapshotHandler(twitchUserIds => {
        authorizationSnapshots.push([...twitchUserIds]);
    });
    socket = new WebSocket(
        `ws://127.0.0.1:${port}`,
        {
            headers: {
                Authorization:
                    `Bearer ${process.env.BRIDGE_GATEWAY_SECRET}`
            }
        }
    );
    socket.on("message", raw => {
        received.push(JSON.parse(raw.toString()));
    });
    await new Promise((resolve, reject) => {
        socket.once("open", resolve);
        socket.once("error", reject);
    });

    socket.send(JSON.stringify(envelope("bridge.hello", {
        bridgeVersion: "test",
        nodeVersion: process.version
    })));
    await waitFor(message => message.type === "bridge.ready");

    socket.send(JSON.stringify(BridgeToGatewaySchema.parse(
        envelope("chat.authorization.snapshot", {
            twitchUserIds: ["123456789"]
        })
    )));
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(authorizationSnapshots, [["123456789"]]);

    const authorization = gateway.requestChatAuthorization("123456789");
    const request = await waitFor(
        message => message.type === "chat.authorization.request"
    );
    assert.equal(request.payload.twitchUserId, "123456789");

    const response = BridgeToGatewaySchema.parse(
        envelope("chat.authorization.result", {
            acknowledgedMessageId: request.messageId,
            accepted: true,
            authorizationUrl:
                "https://id.twitch.tv/oauth2/authorize?state=single-use",
            reason: null
        })
    );
    socket.send(JSON.stringify(response));
    assert.equal(
        await authorization,
        "https://id.twitch.tv/oauth2/authorize?state=single-use"
    );

    const statusRequest = gateway.getChatConnectionStatus("123456789");
    const statusMessage = await waitFor(
        message => message.type === "chat.connection.status.request"
    );
    assert.equal(statusMessage.payload.twitchUserId, "123456789");
    socket.send(JSON.stringify(BridgeToGatewaySchema.parse(
        envelope("chat.connection.status.result", {
            acknowledgedMessageId: statusMessage.messageId,
            accepted: true,
            authorized: true,
            eventSubConnected: false,
            reason: null
        })
    )));
    assert.deepEqual(await statusRequest, {
        authorized: true,
        eventSubConnected: false
    });

    const disconnectRequest =
        gateway.disconnectChatAuthorization("123456789");
    const disconnectMessage = await waitFor(
        message => message.type ===
            "chat.authorization.disconnect.request"
    );
    assert.equal(disconnectMessage.payload.twitchUserId, "123456789");
    socket.send(JSON.stringify(BridgeToGatewaySchema.parse(
        envelope("chat.authorization.disconnect.result", {
            acknowledgedMessageId: disconnectMessage.messageId,
            accepted: true,
            reason: null
        })
    )));
    await disconnectRequest;

    socket.send(JSON.stringify(BridgeToGatewaySchema.parse(
        envelope("chat.authorization.revoked", {
            twitchUserId: "123456789"
        })
    )));
    const revokedAck = await waitFor(
        message => message.type === "chat.authorization.revoked.ack"
    );
    assert.equal(revokedAck.payload.accepted, true);
    assert.deepEqual(revokedIds, ["123456789"]);

    socket.send(JSON.stringify(response));
    await assert.rejects(
        gateway.requestChatAuthorization("not-a-twitch-id"),
        /Verified Twitch user ID/
    );

    const disconnected = gateway.requestChatAuthorization("987654321");
    await waitFor(
        message => message.type === "chat.authorization.request" &&
            message.payload.twitchUserId === "987654321"
    );
    socket.terminate();
    await assert.rejects(disconnected, /Bridge disconnected/);

    console.log("PASS: verified identity is handed off over authenticated Bridge channel");
    console.log("PASS: authorization handoff is one-time and rejects invalid identities");
    console.log("PASS: Bridge disconnection rejects pending authorization");
} finally {
    socket?.terminate();
    if (gateway) await gateway.close();
    rmSync(directory, { recursive: true, force: true });
}
