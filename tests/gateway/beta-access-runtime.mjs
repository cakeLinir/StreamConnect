import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";

import {
    readBetaAllowedDeviceIds
} from "../../apps/gateway/dist/auth/beta-access-policy.js";

import {
    DeviceStore
} from "../../apps/gateway/dist/auth/device-store.js";

import {
    DevicePairingStore
} from "../../apps/gateway/dist/auth/device-pairing-store.js";

import {
    HudTicketStore
} from "../../apps/gateway/dist/auth/hud-ticket-store.js";

import {
    ChannelAuthorizationStore
} from "../../apps/gateway/dist/auth/channel-authorization-store.js";

import {
    ChannelRegistryStore
} from "../../apps/gateway/dist/auth/channel-registry-store.js";

import {
    HudAccessPolicy
} from "../../apps/gateway/dist/auth/hud-access-policy.js";

import {
    startDeviceAuthHttpServer
} from "../../apps/gateway/dist/auth/device-auth-http-server.js";

import {
    startHudServer
} from "../../apps/gateway/dist/connections/hud-server.js";

const directory = mkdtempSync(
    join(tmpdir(), "hkc-beta-access-")
);

const databasePath = join(
    directory,
    "gateway.sqlite"
);

let devices;
let pairing;
let registry;
let authorizations;
let http;
let hud;

const sockets = new Set();

function betaConfig(value) {
    return {
        GATEWAY_BETA_MODE: "true",
        GATEWAY_BETA_ALLOWED_DEVICES: value
    };
}

function identity(device) {
    return {
        recipientId: device.deviceId,
        streamerId: device.deviceId,
        kind: "device"
    };
}

function credentials(device) {
    return {
        deviceId: device.deviceId,
        credential: device.credential
    };
}

function envelope(type, payload) {
    return {
        protocolVersion: 1,
        messageId: randomUUID(),
        sentAt: new Date().toISOString(),
        type,
        payload
    };
}

async function post(path, body, expected) {

    const response = await fetch(
        `http://127.0.0.1:${http.port}${path}`,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-HKC-Client-IP": "192.0.2.10"
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(5000)
        }
    );

    assert.equal(response.status, expected, path);

    return await response.json();
}

async function openSocket() {

    const ws = new WebSocket(
        `ws://127.0.0.1:${hud.port}/hud`,
        { handshakeTimeout: 5000 }
    );

    sockets.add(ws);

    await once(ws, "open", {
        signal: AbortSignal.timeout(6000)
    });

    return ws;
}

async function exchange(
    ws,
    type,
    payload,
    expectedType
) {

    const next = once(ws, "message", {
        signal: AbortSignal.timeout(5000)
    });

    ws.send(
        JSON.stringify(envelope(type, payload))
    );

    const [data] = await next;
    const response = JSON.parse(data.toString());

    assert.equal(response.type, expectedType);

    return response.payload;
}

async function expectRejectedSocket(ticket) {

    const ws = await openSocket();

    const closed = once(ws, "close", {
        signal: AbortSignal.timeout(5000)
    });

    ws.send(JSON.stringify(
        envelope("auth.authenticate", { ticket })
    ));

    const [code] = await closed;

    assert.equal(code, 1008);

    sockets.delete(ws);
}

try {

    devices = new DeviceStore(databasePath);
    pairing = new DevicePairingStore(
        databasePath,
        devices
    );

    registry = new ChannelRegistryStore(databasePath);

    authorizations =
        new ChannelAuthorizationStore(databasePath);

    const tickets = new HudTicketStore();

    const approved = devices.register();

    const allowed = readBetaAllowedDeviceIds(
        betaConfig(approved.deviceId)
    );

    assert.ok(allowed.has(approved.deviceId));

    assert.equal(
        readBetaAllowedDeviceIds({}),
        undefined
    );

    assert.equal(
        readBetaAllowedDeviceIds(
            { GATEWAY_BETA_MODE: "false" }
        ),
        undefined
    );

    assert.equal(
        readBetaAllowedDeviceIds(
            betaConfig("")
        ).size,
        0
    );

    assert.throws(() =>
        readBetaAllowedDeviceIds(
            { GATEWAY_BETA_MODE: "true" }
        )
    );

    assert.throws(() =>
        readBetaAllowedDeviceIds(
            { GATEWAY_BETA_MODE: "yes" }
        )
    );

    assert.throws(() =>
        readBetaAllowedDeviceIds(
            betaConfig("invalid-device")
        )
    );

    assert.throws(() =>
        readBetaAllowedDeviceIds(
            betaConfig(
                `${approved.deviceId},${approved.deviceId}`
            )
        )
    );

    assert.throws(() =>
        readBetaAllowedDeviceIds({
            GATEWAY_BETA_ALLOWED_DEVICES:
                approved.deviceId
        })
    );

    console.log("PASS: Explicit beta configuration.");

    for (const id of ["1001", "1002", "1003"]) {
        registry.register(
            id,
            `test_${id}`,
            `Test ${id}`,
            id
        );
    }

    registry.setPublic("1001", "1001", true);
    registry.setPublic("1002", "1002", true);

    http = await startDeviceAuthHttpServer({
        port: 0,
        deviceStore: devices,
        ticketStore: tickets,
        devicePairing: pairing,
        betaAllowedDeviceIds: allowed
    });

    hud = await startHudServer({
        port: 0,
        deviceStore: devices,
        ticketStore: tickets,
        authorizationStore: authorizations,
        channelRegistry: registry,
        betaAllowedDeviceIds: allowed
    });

    const pending = await post(
        "/api/v1/devices/register",
        {},
        201
    );

    console.log("PASS: Unapproved device can register.");

    const denied = await post(
        "/api/v1/hud/ticket",
        credentials(pending),
        403
    );

    assert.equal(
        denied.error,
        "BETA_ACCESS_DENIED"
    );

    assert.equal(
        devices.isActive(pending.deviceId),
        true
    );

    console.log("PASS: Valid but unapproved device denied.");
    console.log("PASS: Device credential remains valid.");

    await post(
        "/api/v1/devices/pairing",
        credentials(pending),
        201
    );

    console.log("PASS: Optional creator pairing remains available.");

    const issued = await post(
        "/api/v1/hud/ticket",
        credentials(approved),
        200
    );

    assert.equal(typeof issued.ticket, "string");

    const ws = await openSocket();

    const authenticated = await exchange(
        ws,
        "auth.authenticate",
        { ticket: issued.ticket },
        "auth.result"
    );

    assert.equal(
        authenticated.authenticated,
        true
    );

    await exchange(
        ws,
        "client.hello",
        {
            clientVersion: "0.1.0",
            gameVersion: "3.4",
            modVersion: "0.1.0"
        },
        "connection.ready"
    );

    console.log("PASS: Approved anonymous device reached READY.");

    const channels = await exchange(
        ws,
        "channel.list.get",
        {},
        "channel.list.updated"
    );

    assert.deepEqual(
        channels.channels.map(
            channel => channel.channelId
        ).sort(),
        ["1001", "1002"]
    );

    const selection = await exchange(
        ws,
        "channel.selection.set",
        {
            channelIds: ["1001", "1002"]
        },
        "channel.selection.updated"
    );

    assert.deepEqual(
        selection.channelIds,
        ["1001", "1002"]
    );

    console.log("PASS: Multiple published channels selectable.");
    console.log("PASS: Private channel not exposed.");

    // Deliberately issue a local synthetic ticket outside
    // the HTTP gate to test the independent WebSocket gate.

    await expectRejectedSocket(
        tickets.issue(identity(pending))
    );

    console.log("PASS: Direct unapproved ticket rejected.");

    await expectRejectedSocket(
        tickets.issue({
            recipientId: "legacy-recipient",
            streamerId: "legacy-streamer"
        })
    );

    console.log("PASS: Legacy ticket bypass rejected.");

    assert.equal(
        devices.revoke(approved.deviceId),
        true
    );

    await post(
        "/api/v1/hud/ticket",
        credentials(approved),
        401
    );

    console.log("PASS: Approval does not override credential revocation.");

    const normalPolicy = new HudAccessPolicy(
        devices,
        authorizations,
        registry
    );

    assert.equal(
        normalPolicy.canAccessChannel(
            identity(pending),
            "1001"
        ),
        true
    );

    assert.equal(
        normalPolicy.canAccessChannel(
            identity(pending),
            "1003"
        ),
        false
    );

    console.log("PASS: Standard Community mode preserved.");

    console.log("\nBETA_ACCESS_RUNTIME_VERIFIED");

} finally {

    for (const ws of sockets) {
        ws.terminate();
    }

    if (hud) await hud.close();
    if (http) await http.close();

    pairing?.close();
    authorizations?.close();
    registry?.close();
    devices?.close();

    rmSync(directory, {
        recursive: true,
        force: true
    });
}