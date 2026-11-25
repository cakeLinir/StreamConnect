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



const originalWarn = console.warn;
const originalSetTimeout = globalThis.setTimeout;

const bufferEvents = [];
const lifetimeTimers = [];

let acceleratedLifetime = false;

const lifetimeMs =
    policy.maxSessionHours * 60 * 60 * 1000;

const acceleratedLifetimeMs = 8000;

console.warn = (...args) => {
    originalWarn(...args);

    if (
        args[0] ===
        "[Gateway] HUD output buffer limit exceeded:"
    ) {
        bufferEvents.push(JSON.parse(args[1]));
    }
};

async function startRuntime() {
    return startHudServer({
        port: 0,
        resourcePolicy: policy,
        deviceStore: devices,
        ticketStore: tickets
    });
}

try {
    assert.equal(policy.maxBufferedBytes, 524288);
    assert.equal(policy.maxSessionHours, 48);
    assert.equal(lifetimeMs, 172800000);

    pass("Approved resource policy remains unchanged");

    // -------------------------------------------------
    // F.3: Real transport backpressure
    // -------------------------------------------------

    server = await startRuntime();

    const slowDevice = registerDevice();
    const controlDevice = registerDevice();

    const slow = await connect(slowDevice);
    const control = await connect(controlDevice);

    await ping(slow);
    await ping(control);

    pass("Slow and independent control sessions authenticated");

    // Pause the actual TCP receive stream.
    // Do not modify bufferedAmount or replace ws.send.
    const slowSocket = slow.ws._socket;

    assert.ok(slowSocket);
    assert.equal(typeof slowSocket.pause, "function");

    slowSocket.pause();

    assert.equal(slowSocket.isPaused(), true);

    pass("Actual TCP receive stream paused");

    const nonce = randomUUID();

    const pingFrame = JSON.stringify({
        protocolVersion: 1,
        messageId: randomUUID(),
        type: "connection.ping",
        sentAt: new Date().toISOString(),
        payload: { nonce }
    });

    let submitted = 0;
    const maximumFrames = 250000;
    const batchSize = 250;

    const startedAt = Date.now();

    while (
        bufferEvents.length === 0 &&
        submitted < maximumFrames &&
        Date.now() - startedAt < 90000
    ) {
        if (slow.ws.readyState !== WebSocket.OPEN) {
            break;
        }

        // Bound the test client's own outgoing queue.
        if (slow.ws.bufferedAmount > 262144) {
            await sleep(10);
            continue;
        }

        for (
            let i = 0;
            i < batchSize &&
            submitted < maximumFrames;
            i++
        ) {
            if (
                slow.ws.readyState !== WebSocket.OPEN ||
                slow.ws.bufferedAmount > 262144
            ) {
                break;
            }

            slow.ws.send(pingFrame);
            submitted++;
        }

        await sleep(5);

        if (
            submitted > 0 &&
            submitted % 10000 === 0
        ) {
            console.log(
                "BACKPRESSURE_PROGRESS:",
                JSON.stringify({
                    submitted,
                    clientBufferedBytes:
                        slow.ws.bufferedAmount,
                    serverBufferEvents:
                        bufferEvents.length
                })
            );
        }
    }

    console.log(
        "BACKPRESSURE_SUBMITTED_FRAMES:",
        submitted
    );

    assert.ok(
        bufferEvents.length > 0,
        "Actual server output buffer limit was not reached"
    );

    const bufferEvent = bufferEvents[0];

    assert.equal(bufferEvent.limitBytes, 524288);

    assert.ok(bufferEvent.bufferedBytes > 0);

    assert.ok(
        bufferEvent.projectedBytes >
        bufferEvent.limitBytes
    );

    assert.equal(
        bufferEvent.projectedBytes,
        bufferEvent.bufferedBytes +
        bufferEvent.messageBytes + 10
    );

    pass("Actual server output buffer limit triggered");

    slowSocket.resume();

    const slowClose = await waitFor(
        () => slow.closeInfo,
        "Backpressure transport termination",
        30000
    );

    assert.equal(slowClose.code, 1006);

    pass("Slow WebSocket transport terminated");

    await ping(control);

    assert.equal(
        control.ws.readyState,
        WebSocket.OPEN
    );

    pass("Independent control session remains usable");

    const replacement = await connect(slowDevice);

    await ping(replacement);

    pass("Device can reconnect after backpressure termination");

    console.log(
        "FINAL_BACKPRESSURE_COUNTS:",
        JSON.stringify({
            submittedFrames: submitted,
            bufferedBytes: bufferEvent.bufferedBytes,
            messageBytes: bufferEvent.messageBytes,
            projectedBytes: bufferEvent.projectedBytes,
            limitBytes: bufferEvent.limitBytes,
            closeCode: slowClose.code,
            controlSessionUsable: true,
            reconnectSuccessful: true
        })
    );

    await closeClient(replacement);
    await closeClient(control);

    await server.close();
    server = undefined;

    console.log("BACKPRESSURE_RUNTIME_VERIFIED");

    // -------------------------------------------------
    // F.4: Accelerated real session lifetime timer
    // -------------------------------------------------

    // Only intercept timers whose requested duration
    // exactly matches the approved 48-hour lifetime.
    // All authentication, ACK and cleanup timers
    // retain their original durations.

    globalThis.setTimeout = function (
        callback,
        delay,
        ...args
    ) {
        if (
            acceleratedLifetime &&
            delay === lifetimeMs
        ) {
            lifetimeTimers.push({
                requestedMs: delay,
                effectiveMs: acceleratedLifetimeMs
            });

            return originalSetTimeout(
                callback,
                acceleratedLifetimeMs,
                ...args
            );
        }

        return originalSetTimeout(
            callback,
            delay,
            ...args
        );
    };

    acceleratedLifetime = true;

    server = await startRuntime();

    const lifetimeDevice = registerDevice();

    const lifetimeStartedAt = Date.now();

    const expiring = await connect(lifetimeDevice);

    await ping(expiring);

    assert.equal(lifetimeTimers.length, 1);

    assert.deepEqual(
        lifetimeTimers[0],
        {
            requestedMs: 172800000,
            effectiveMs: 8000
        }
    );

    pass("Real 48-hour session timer intercepted and accelerated");

    await sleep(1000);

    await ping(expiring);

    assert.equal(
        expiring.ws.readyState,
        WebSocket.OPEN
    );

    pass("Session remains usable before timer expiration");

    const expired = await waitFor(
        () => expiring.closeInfo,
        "Maximum session lifetime expiration",
        20000
    );

    const elapsedMs =
        Date.now() - lifetimeStartedAt;

    assert.deepEqual(expired, {
        code: 1000,
        reason: "Maximum session lifetime reached"
    });

    assert.ok(elapsedMs >= 7500);
    assert.ok(elapsedMs < 20000);

    pass("Actual lifetime callback closes session with code 1000");

    acceleratedLifetime = false;
    globalThis.setTimeout = originalSetTimeout;

    await sleep(100);

    const renewed = await connect(lifetimeDevice);

    await ping(renewed);

    pass("Device can establish a new session after expiration");

    await closeClient(renewed);

    assert.equal(readyClients.size, 0);

    pass("Expired and replacement sessions released");

    console.log(
        "FINAL_LIFETIME_COUNTS:",
        JSON.stringify({
            configuredHours: policy.maxSessionHours,
            requestedTimerMs: lifetimeMs,
            acceleratedTimerMs: acceleratedLifetimeMs,
            elapsedMs,
            closeCode: expired.code,
            closeReason: expired.reason,
            reconnectSuccessful: true
        })
    );

    console.log("SESSION_LIFETIME_RUNTIME_VERIFIED");

    assert.equal(assertionGroups, 12);

    console.log(
        "ASSERTION_GROUPS_PASSED:",
        assertionGroups
    );

    console.log("FINAL_RESOURCE_RUNTIME_VERIFIED");

} catch (error) {
    console.error("FAIL: Final resource runtime:", error);
    process.exitCode = 1;

} finally {
    acceleratedLifetime = false;

    globalThis.setTimeout = originalSetTimeout;
    console.warn = originalWarn;

    for (const ws of sockets) {
        if (ws._socket?.isPaused()) {
            ws._socket.resume();
        }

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