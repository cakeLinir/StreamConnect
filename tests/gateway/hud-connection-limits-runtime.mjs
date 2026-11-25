import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";

import {
    GatewayToClientSchema
} from "../../packages/shared/dist/index.js";

import {
    DeviceStore
} from "../../apps/gateway/dist/auth/device-store.js";

import {
    HudTicketStore
} from "../../apps/gateway/dist/auth/hud-ticket-store.js";

import {
    startHudServer
} from "../../apps/gateway/dist/connections/hud-server.js";

import {
    readHudResourcePolicy
} from "../../apps/gateway/dist/resource-policy.js";

const temp = mkdtempSync(
    join(tmpdir(), "hkc-connection-limits-")
);

const devices = new DeviceStore(
    join(temp, "gateway.sqlite")
);

const tickets = new HudTicketStore();
const policy = readHudResourcePolicy({});

const sockets = new Set();
const readyClients = new Set();

let server;
let assertionGroups = 0;

function pass(message) {
    assertionGroups++;
    console.log(`PASS: ${message}`);
}

async function waitFor(predicate, label, timeout = 10000) {
    const deadline = Date.now() + timeout;

    while (Date.now() < deadline) {
        const result = predicate();

        if (result) return result;

        await sleep(10);
    }

    throw new Error(`Timeout: ${label}`);
}

function registerDevice() {
    const registration = devices.register();

    const identity = devices.authenticate(
        registration.deviceId,
        registration.credential
    );

    assert.ok(identity);
    assert.equal(identity.deviceId, registration.deviceId);
    assert.equal(devices.isActive(identity.deviceId), true);

    return registration;
}

function issueTicket(device) {
    const identity = devices.authenticate(
        device.deviceId,
        device.credential
    );

    assert.ok(identity);

    return tickets.issue({
        recipientId: identity.deviceId,
        streamerId: identity.deviceId,
        kind: "device"
    });
}

function createClient() {
    const ws = new WebSocket(
        `ws://127.0.0.1:${server.port}/hud`
    );

    sockets.add(ws);

    const packets = [];
    let closeInfo = null;
    let transportError = null;
    let protocolError = null;
    let httpRejection = null;
    let opened = false;

    ws.on("open", () => {
        opened = true;
    });

    ws.on("message", raw => {
        try {
            const parsed = GatewayToClientSchema.parse(
                JSON.parse(raw.toString())
            );

            packets.push(parsed);
        } catch (error) {
            protocolError = error;
        }
    });

    ws.on("error", error => {
        transportError = error;
    });

    ws.on("unexpected-response", (_request, response) => {
        httpRejection = {
            status: response.statusCode,
            retryAfter: response.headers["retry-after"]
        };

        response.resume();
        ws.terminate();
    });

    ws.on("close", (code, reason) => {
        closeInfo = {
            code,
            reason: reason.toString()
        };

        sockets.delete(ws);
        readyClients.delete(client);
    });

    function send(type, payload) {
        assert.equal(ws.readyState, WebSocket.OPEN);

        ws.send(JSON.stringify({
            protocolVersion: 1,
            messageId: randomUUID(),
            type,
            sentAt: new Date().toISOString(),
            payload
        }));
    }

    async function expect(type, predicate = () => true) {
        return waitFor(() => {
            if (protocolError) throw protocolError;

            const packet = packets.find(
                packet =>
                    packet.type === type &&
                    predicate(packet)
            );

            if (packet) return packet;

            if (closeInfo) {
                throw new Error(
                    `Closed before ${type}: ` +
                    JSON.stringify(closeInfo)
                );
            }

            return null;
        }, type);
    }

    const client = {
        ws,
        packets,
        send,
        expect,
        get opened() { return opened; },
        get closeInfo() { return closeInfo; },
        get transportError() { return transportError; },
        get httpRejection() { return httpRejection; }
    };

    return client;
}

async function openClient() {
    const client = createClient();

    await waitFor(() => {
        if (client.httpRejection) {
            throw new Error(
                JSON.stringify(client.httpRejection)
            );
        }

        if (client.transportError) {
            throw client.transportError;
        }

        return client.opened;
    }, "WebSocket open");

    return client;
}

async function authenticate(client, device) {
    client.send("auth.authenticate", {
        ticket: issueTicket(device)
    });

    const result = await client.expect("auth.result");

    assert.equal(result.payload.authenticated, true);

    client.send("client.hello", {
        clientVersion: "0.1.0",
        gameVersion: "3.4",
        modVersion: "0.1.0"
    });

    await client.expect("connection.ready");

    readyClients.add(client);

    return client;
}

async function connect(device) {
    return authenticate(await openClient(), device);
}

async function ping(client) {
    const nonce = randomUUID();

    client.send("connection.ping", { nonce });

    await client.expect(
        "connection.pong",
        packet => packet.payload.nonce === nonce
    );
}

async function closeClient(client) {
    if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.close(1000, "Connection limit test");
    }

    await waitFor(
        () => client.closeInfo,
        "WebSocket close"
    );
}

try {
    assert.deepEqual(
        { ...policy },
        {
            replayBatchSize: 100,
            maxInflight: 50,
            maxConnectionsPerDevice: 3,
            maxConnections: 100,
            maxBufferedBytes: 524288,
            maxSessionHours: 48
        }
    );

    pass("Approved resource policy loaded");

    server = await startHudServer({
        port: 0,
        resourcePolicy: policy,
        deviceStore: devices,
        ticketStore: tickets
    });

    const primary = registerDevice();

    const first = await connect(primary);
    const second = await connect(primary);
    const third = await connect(primary);

    assert.equal(readyClients.size, 3);

    await Promise.all([
        ping(first),
        ping(second),
        ping(third)
    ]);

    pass("Three authenticated sessions admitted for one device");

    const fourth = await openClient();

    fourth.send("auth.authenticate", {
        ticket: issueTicket(primary)
    });

    const rejectedDevice = await waitFor(
        () => fourth.closeInfo,
        "Per-device rejection"
    );

    assert.deepEqual(rejectedDevice, {
        code: 1008,
        reason: "Device connection limit reached"
    });

    assert.equal(
        fourth.packets.some(
            packet => packet.type === "auth.result"
        ),
        false
    );

    pass("Fourth session rejected with close 1008");

    await Promise.all([
        ping(first),
        ping(second),
        ping(third)
    ]);

    assert.equal(readyClients.size, 3);

    pass("Existing device sessions remain usable");

    const secondary = registerDevice();
    const independent = await connect(secondary);

    await ping(independent);

    pass("Independent device unaffected by device limit");

    await closeClient(second);

    // Allow the server-side close handler to finish.
    await sleep(100);

    const replacement = await connect(primary);

    await ping(replacement);

    assert.equal(readyClients.size, 4);

    pass("Released per-device slot can be reused");

    // Four existing authenticated sessions.
    // Add 96 sessions belonging to independent devices.
    for (let i = 0; i < 96; i++) {
        await connect(registerDevice());

        if ((i + 1) % 10 === 0) {
            console.log(
                "CONNECTION_PROGRESS:",
                JSON.stringify({
                    authenticated: readyClients.size
                })
            );
        }
    }

    assert.equal(readyClients.size, 100);

    await Promise.all(
        [...readyClients].map(ping)
    );

    pass("All 100 authenticated sessions remain usable");

    const overflow = createClient();

    const rejectedGlobal = await waitFor(
        () => overflow.httpRejection,
        "Global connection rejection"
    );

    assert.deepEqual(rejectedGlobal, {
        status: 503,
        retryAfter: "5"
    });

    assert.equal(overflow.opened, false);

    pass("Connection 101 rejected before upgrade with HTTP 503");

    await waitFor(
        () => overflow.closeInfo,
        "Rejected transport cleanup"
    );

    assert.equal(readyClients.size, 100);

    await Promise.all(
        [...readyClients].map(ping)
    );

    pass("Global rejection does not displace existing sessions");

    await closeClient(independent);
    await sleep(100);

    assert.equal(readyClients.size, 99);

    const globalReplacement = await connect(
        registerDevice()
    );

    await ping(globalReplacement);

    assert.equal(readyClients.size, 100);

    pass("Released global slot can be reused");

    // Verify that the limit still applies after reuse.
    const overflowAgain = createClient();

    const secondRejection = await waitFor(
        () => overflowAgain.httpRejection,
        "Repeated global rejection"
    );

    assert.deepEqual(secondRejection, {
        status: 503,
        retryAfter: "5"
    });

    assert.equal(overflowAgain.opened, false);

    await waitFor(
        () => overflowAgain.closeInfo,
        "Repeated rejected transport cleanup"
    );

    pass("Global limit remains enforced after slot reuse");

    console.log(
        "FINAL_CONNECTION_COUNTS:",
        JSON.stringify({
            perDeviceAccepted: 3,
            perDeviceRejectedCode: rejectedDevice.code,
            globalAccepted: readyClients.size,
            globalRejectedStatus: rejectedGlobal.status,
            retryAfter: rejectedGlobal.retryAfter,
            perDeviceSlotReused: true,
            globalSlotReused: true
        })
    );

    await Promise.all(
        [...readyClients].map(closeClient)
    );

    assert.equal(readyClients.size, 0);

    await sleep(100);

    const fresh = await connect(primary);
    await ping(fresh);
    await closeClient(fresh);

    assert.equal(readyClients.size, 0);

    pass("All sessions closed and capacity remains reusable");

    assert.equal(assertionGroups, 12);

    console.log(
        "ASSERTION_GROUPS_PASSED:",
        assertionGroups
    );

    console.log("DEVICE_CONNECTION_LIMIT_RUNTIME_VERIFIED");
    console.log("GLOBAL_CONNECTION_LIMIT_RUNTIME_VERIFIED");

} catch (error) {
    console.error("FAIL: HUD connection limits:", error);
    process.exitCode = 1;

} finally {
    for (const ws of sockets) {
        ws.terminate();
    }

    if (server) {
        await server.close();
    }

    devices.close();

    rmSync(temp, {
        recursive: true,
        force: true
    });
}