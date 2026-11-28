import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

import { DeviceStore } from "../../apps/gateway/dist/auth/device-store.js";
import { OwnerSessionStore } from "../../apps/gateway/dist/auth/owner-session-store.js";
import {
    BridgeToGatewaySchema,
    ClientToGatewaySchema,
    GatewayToBridgeSchema,
    GatewayToClientSchema
} from "../../packages/shared/dist/index.js";

const GATEWAY_ENTRY = fileURLToPath(new URL("../../apps/gateway/dist/index.js", import.meta.url));
const OWNER = "123456789";
const PRIVATE = "987654321";
const DEVICE_TTL_MS = 365 * 24 * 60 * 60 * 1000;

async function waitFor(find, label) {
    const deadline = Date.now() + 5000;
    do {
        const result = await find();
        if (result) return result;
        await sleep(10);
    } while (Date.now() < deadline);
    throw new Error(`Timeout: ${label}`);
}

async function reservePorts() {
    const listeners = Array.from({ length: 4 }, () => createServer());
    try {
        return await Promise.all(listeners.map(async listener => {
            listener.listen(0, "127.0.0.1");
            await once(listener, "listening");
            return listener.address().port;
        }));
    } finally {
        await Promise.all(listeners.map(listener => new Promise(resolve => listener.close(resolve))));
    }
}

function packet(type, payload) {
    return { protocolVersion: 1, messageId: randomUUID(), type, sentAt: new Date().toISOString(), payload };
}

async function openSocket(sockets, url, outgoing, incoming, options) {
    const ws = new WebSocket(url, { handshakeTimeout: 5000, ...options });
    sockets.add(ws);
    const messages = [];
    let unexpectedError;
    let closed;
    ws.on("error", error => { unexpectedError = error; });
    ws.on("close", (code, reason) => {
        closed = { code, reason: reason.toString() };
        sockets.delete(ws);
    });
    ws.on("message", raw => {
        try {
            messages.push(incoming.parse(JSON.parse(raw.toString())));
        } catch (error) {
            unexpectedError = error;
        }
    });
    await once(ws, "open");
    return {
        ws,
        messages,
        send(type, payload) {
            const message = outgoing.parse(packet(type, payload));
            ws.send(JSON.stringify(message));
            return message.messageId;
        },
        expect(type, predicate = () => true, from = 0) {
            return waitFor(() => {
                if (unexpectedError) throw unexpectedError;
                const message = messages.slice(from).find(item => item.type === type && predicate(item.payload));
                if (!message && closed) throw new Error(`Socket closed while awaiting ${type}: ${closed.code}`);
                return message;
            }, type);
        },
        waitClosed() {
            return waitFor(() => closed, "WebSocket close");
        }
    };
}

function post(url, body, headers = {}) {
    return fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Connection: "close", ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000)
    });
}

function chatPacket(eventId, channelId) {
    return {
        eventSubMessageId: eventId,
        message: {
            twitchMessageId: eventId,
            channel: { id: channelId, login: `channel_${channelId}`, displayName: "Fixture channel" },
            author: { id: "222", login: "fixture", displayName: "Fixture viewer" },
            text: "Isolated Community test message",
            fragments: [{ type: "text", text: "Isolated Community test message" }],
            badges: [],
            color: null,
            sentAt: new Date().toISOString()
        }
    };
}

test("Free device access and channel privacy through the Community Gateway", { timeout: 30_000 }, async t => {
    const directory = await mkdtemp(join(tmpdir(), "streamconnect-community-access-"));
    const databasePath = join(directory, "gateway.sqlite");
    const sockets = new Set();
    let gateway;
    let gatewayClosed;
    let database;
    t.after(async () => {
        database?.close();
        for (const socket of sockets) socket.terminate();
        let exit;
        if (gateway && gateway.exitCode === null && gateway.signalCode === null) {
            gateway.stdin.write("shutdown\n");
            const forced = setTimeout(() => gateway.kill("SIGKILL"), 5000).unref();
            exit = await gatewayClosed;
            clearTimeout(forced);
        }
        await rm(directory, { recursive: true, force: true });
        if (exit) assert.deepEqual(exit, [0, null], "Isolated Gateway shutdown failed");
    });

    // The Beta.3 DeviceStore and the Community DeviceStore have the same format.
    const predecessor = new DeviceStore(databasePath, undefined, () => Date.now() - 86_400_000);
    const existing = predecessor.register();
    predecessor.close();
    const oldStore = new DeviceStore(databasePath, undefined, () => Date.now() - DEVICE_TTL_MS - 1000);
    const expired = oldStore.register();
    oldStore.close();
    const sessions = new OwnerSessionStore(undefined, undefined, databasePath);
    const ownerSession = sessions.issue({ twitchUserId: OWNER, login: "fixture_owner", displayName: "Fixture owner" });
    sessions.close();

    const [bridgePort, hudPort, devicePort, ownerPort] = await reservePorts();
    const deviceBase = `http://127.0.0.1:${devicePort}`;
    const ownerBase = `http://127.0.0.1:${ownerPort}`;
    const sharedSecret = randomBytes(32).toString("hex");
    const isolatedEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
        !/^(BRIDGE_|GATEWAY_|TWITCH_|STREAMCONNECT_|NODE_ENV$|NODE_OPTIONS$)/i.test(name)
    ));
    gateway = spawn(process.execPath, [GATEWAY_ENTRY], {
        cwd: directory,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        env: {
            ...isolatedEnv,
            NODE_ENV: "test",
            GATEWAY_TEST_SHUTDOWN_STDIN: "true",
            GATEWAY_DATABASE_PATH: databasePath,
            BRIDGE_GATEWAY_SECRET: sharedSecret,
            GATEWAY_BRIDGE_PORT: String(bridgePort),
            GATEWAY_HUD_PORT: String(hudPort),
            GATEWAY_DEVICE_AUTH_PORT: String(devicePort),
            GATEWAY_OWNER_PORT: String(ownerPort),
            GATEWAY_OWNER_PUBLIC_ORIGIN: ownerBase,
            GATEWAY_OWNER_REDIRECT_URI: `${ownerBase}/auth/twitch/callback`,
            GATEWAY_OWNER_TWITCH_CLIENT_ID: "isolated-client",
            GATEWAY_OWNER_TWITCH_CLIENT_SECRET: "isolated-client-secret"
        }
    });
    gatewayClosed = once(gateway, "close");
    gateway.stderr.resume();
    gateway.stdout.resume();
    await waitFor(async () => {
        if (gateway.exitCode !== null) throw new Error("Isolated Gateway exited during startup.");
        try {
            const response = await fetch(`${deviceBase}/api/v1/devices/register`, {
                headers: { Connection: "close" },
                signal: AbortSignal.timeout(500)
            });
            await response.arrayBuffer();
            return response.status === 405;
        } catch {
            return false;
        }
    }, "Gateway HTTP listeners");

    database = new DatabaseSync(databasePath, { readOnly: true });
    const getDevice = database.prepare("SELECT credential_hash, created_at, expires_at FROM hud_devices WHERE device_id = ?");
    const delivery = database.prepare("SELECT delivery_status FROM hud_message_deliveries WHERE recipient_id = ? AND eventsub_message_id = ?");

    const register = await post(`${deviceBase}/api/v1/devices/register`, {});
    assert.equal(register.status, 201);
    assert.equal(register.headers.get("cache-control"), "no-store");
    const device = await register.json();
    assert.match(device.deviceId, /^device:[a-f0-9-]{36}$/);
    assert.match(device.credential, /^[A-Za-z0-9_-]{43}$/);
    const stored = getDevice.get(device.deviceId);
    assert.equal(stored.credential_hash, createHash("sha256").update(device.credential).digest("hex"));
    assert.equal(stored.expires_at - stored.created_at, DEVICE_TTL_MS);
    assert.equal(device.expiresAt, stored.expires_at);

    async function issueTicket({ deviceId, credential }, status = 200) {
        const response = await post(`${deviceBase}/api/v1/hud/ticket`, { deviceId, credential });
        assert.equal(response.status, status);
        const body = await response.json();
        if (status !== 200) {
            assert.deepEqual(body, { error: "DEVICE_AUTH_INVALID" });
            return;
        }
        assert.match(body.ticket, /^[A-Za-z0-9_-]{43}$/);
        return body.ticket;
    }

    async function connectHud(ticket, expectedRejection = false) {
        const hud = await openSocket(sockets, `ws://127.0.0.1:${hudPort}/hud`, ClientToGatewaySchema, GatewayToClientSchema);
        hud.send("auth.authenticate", { ticket });
        if (expectedRejection) {
            assert.deepEqual(await hud.waitClosed(), { code: 1008, reason: "Authentication failed" });
            assert.equal(hud.messages.length, 0);
            return;
        }
        assert.equal((await hud.expect("auth.result")).payload.authenticated, true);
        hud.send("client.hello", { clientVersion: "0.1.0-beta.3", gameVersion: "3.4", modVersion: "0.1.0-beta.3" });
        await hud.expect("connection.ready");
        return hud;
    }

    await issueTicket({ deviceId: device.deviceId, credential: existing.credential }, 401);
    await issueTicket(expired, 401);
    const newTicket = await issueTicket(device);
    const originalHud = await connectHud(newTicket);
    await connectHud(newTicket, true);
    await connectHud(randomBytes(32).toString("base64url"), true);
    const existingHud = await connectHud(await issueTicket(existing));
    assert.equal(getDevice.get(existing.deviceId).expires_at, existing.expiresAt);
    t.diagnostic("New device registered with an empty request and used an authenticated HUD; old-format credential, failures and one-time ticket checked.");

    // The isolated peer represents Bridge protocol traffic. No Twitch calls are made.
    const bridge = await openSocket(
        sockets, `ws://127.0.0.1:${bridgePort}`, BridgeToGatewaySchema, GatewayToBridgeSchema,
        { headers: { Authorization: `Bearer ${sharedSecret}` } }
    );
    const ownerHeaders = { Cookie: `hkc_owner=${ownerSession}`, Origin: ownerBase, "X-HKC-Owner-Action": "1" };
    let ownerAuthorized = true;
    bridge.ws.on("message", raw => {
        const request = JSON.parse(raw.toString());
        if (request.type !== "chat.connection.status.request") return;
        bridge.send("chat.connection.status.result", {
            acknowledgedMessageId: request.messageId,
            accepted: true,
            authorized: ownerAuthorized && request.payload.twitchUserId === OWNER,
            eventSubConnected: ownerAuthorized && request.payload.twitchUserId === OWNER,
            reason: null
        });
    });
    bridge.send("bridge.hello", { bridgeVersion: "0.1.0-beta.2.2", nodeVersion: process.version });
    await bridge.expect("bridge.ready");

    for (const channelId of [OWNER, PRIVATE]) {
        const id = bridge.send("channel.register", {
            channelId, channelLogin: `channel_${channelId}`, displayName: `Fixture ${channelId}`, ownerTwitchId: channelId
        });
        assert.equal((await bridge.expect("channel.register.result", result => result.acknowledgedMessageId === id)).payload.accepted, true);
    }

    async function publish(isPublic, status = 200) {
        const response = await post(`${ownerBase}/api/owner/channel/publication`, { isPublic }, ownerHeaders);
        assert.equal(response.status, status);
        const body = await response.json();
        if (status === 200) assert.equal(body.channel.isPublic, isPublic);
    }

    async function list(hud) {
        const from = hud.messages.length;
        hud.send("channel.list.get", {});
        const result = await hud.expect("channel.list.updated", undefined, from);
        return result.payload.channels.map(channel => channel.channelId);
    }

    async function select(hud, channelIds) {
        const from = hud.messages.length;
        hud.send("channel.selection.set", { channelIds });
        assert.deepEqual((await hud.expect("channel.selection.updated", undefined, from)).payload.channelIds, channelIds);
    }

    async function inject(eventId, channelId = OWNER) {
        const id = bridge.send("twitch.chat.message", chatPacket(eventId, channelId));
        assert.equal((await bridge.expect("bridge.ack", ack => ack.acknowledgedMessageId === id)).payload.accepted, true);
    }

    function receive(hud, eventId) {
        return hud.expect("chat.message", payload => payload.twitchMessageId === eventId);
    }

    async function synchronize(hud) {
        const nonce = randomUUID();
        hud.send("connection.ping", { nonce });
        await hud.expect("connection.pong", payload => payload.nonce === nonce);
    }

    assert.deepEqual(await list(originalHud), []);
    await publish(true);
    assert.deepEqual(await list(originalHud), [OWNER]);
    assert.deepEqual(await list(existingHud), [OWNER]);
    for (const ids of [[PRIVATE], [OWNER, PRIVATE]]) {
        const hud = await connectHud(await issueTicket(device));
        hud.send("channel.selection.set", { channelIds: ids });
        assert.deepEqual(await hud.waitClosed(), { code: 1008, reason: "Channel not authorized" });
        assert.equal(hud.messages.some(message => message.type === "channel.selection.updated"), false);
    }
    await select(originalHud, [OWNER]);
    await inject("private-before-reconnect", PRIVATE);
    await inject("public-before-reconnect");
    await receive(originalHud, "public-before-reconnect");
    assert.equal(delivery.get(device.deviceId, "public-before-reconnect").delivery_status, "pending");
    assert.equal(delivery.get(device.deviceId, "private-before-reconnect"), undefined);
    originalHud.ws.terminate();
    await originalHud.waitClosed();

    const reconnected = await connectHud(await issueTicket(device));
    await select(reconnected, [OWNER]);
    const replayed = await receive(reconnected, "public-before-reconnect");
    reconnected.send("chat.ack", { messageId: replayed.messageId });
    await synchronize(reconnected);
    assert.equal(delivery.get(device.deviceId, "public-before-reconnect").delivery_status, "acknowledged");
    t.diagnostic("Public delivery and acknowledged replay after reconnect verified; a hidden channel ID was rejected in single and mixed selection.");

    await inject("before-unpublish");
    await receive(reconnected, "before-unpublish");
    assert.equal(delivery.get(device.deviceId, "before-unpublish").delivery_status, "pending");
    const sinceUnpublish = reconnected.messages.length;
    await publish(false);
    await reconnected.expect("channel.selection.updated", result => result.channelIds.length === 0, sinceUnpublish);
    assert.deepEqual(await list(reconnected), []);
    existingHud.send("channel.selection.set", { channelIds: [OWNER] });
    assert.deepEqual(await existingHud.waitClosed(), { code: 1008, reason: "Channel not authorized" });
    await inject("while-private");
    assert.equal(delivery.get(device.deviceId, "while-private"), undefined);
    reconnected.ws.terminate();
    await reconnected.waitClosed();

    const afterUnpublish = await connectHud(await issueTicket(device));
    assert.deepEqual(await list(afterUnpublish), []);
    await publish(true);
    await select(afterUnpublish, [OWNER]);
    await inject("after-republish");
    const republished = await receive(afterUnpublish, "after-republish");
    afterUnpublish.send("chat.ack", { messageId: republished.messageId });
    await synchronize(afterUnpublish);
    assert.deepEqual(afterUnpublish.messages.filter(message => message.type === "chat.message")
        .map(message => message.payload.twitchMessageId), ["after-republish"]);

    ownerAuthorized = false;
    const sinceRevoke = afterUnpublish.messages.length;
    bridge.send("chat.authorization.revoked", { twitchUserId: OWNER });
    assert.equal((await bridge.expect("chat.authorization.revoked.ack")).payload.accepted, true);
    await afterUnpublish.expect("channel.selection.updated", result => result.channelIds.length === 0, sinceRevoke);
    assert.deepEqual(await list(afterUnpublish), []);
    await inject("after-revocation");
    await synchronize(afterUnpublish);
    assert.equal(delivery.get(device.deviceId, "after-revocation"), undefined);
    assert.equal(afterUnpublish.messages.slice(sinceRevoke).some(message => message.type === "chat.message"), false);
    await publish(true, 409);
    t.diagnostic("Owner unpublication, generation-limited replay, and Bridge revocation correctly remove HUD channel access.");
});
