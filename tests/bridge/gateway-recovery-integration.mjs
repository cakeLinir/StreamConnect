import {
    stripVTControlCharacters as stripRecoveryAnsi
} from "node:util";

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import WebSocket from "ws";

import {
    BridgeToGatewaySchema,
    GatewayToBridgeSchema
} from "@hkc/streamconnect-shared";

const ROOT = process.cwd();
const SECRET = randomBytes(48).toString("hex");
const TIMEOUT_MS = 15000;

const directory = await mkdtemp(
    join(tmpdir(), "hkc-gateway-recovery-")
);

const databasePath = join(directory, "gateway.sqlite");

let gateway = null;
let bridge = null;
let passed = 0;

const delay = ms =>
    new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(predicate, description) {
    const started = Date.now();

    while (Date.now() - started < TIMEOUT_MS) {
        if (await predicate()) return;
        await delay(25);
    }

    throw new Error(
        `Timeout waiting for ${description}`
    );
}

async function test(name, callback) {
    await callback();
    passed++;
    console.log(`PASS: ${name}`);
}

async function freePort() {
    const server = createServer();

    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });

    const address = server.address();

    assert.ok(address);
    assert.notEqual(typeof address, "string");

    const port = address.port;

    await new Promise((resolve, reject) => {
        server.close(error =>
            error ? reject(error) : resolve()
        );
    });

    return port;
}

function startProcess(entry, environment) {
    const child = spawn(
        process.execPath,
        [resolve(ROOT, entry)],
        {
            cwd: ROOT,
            env: {
                ...Object.fromEntries(
                    Object.entries(process.env).filter(([key]) =>
                        !/^(GATEWAY_|BRIDGE_|TWITCH_|STREAMCONNECT_|NODE_ENV$|NODE_OPTIONS$)/i.test(key)
                    )
                ),
                NODE_ENV: "test",
                BRIDGE_GATEWAY_SECRET: SECRET,
                ...environment
            },
            stdio: ["pipe", "pipe", "pipe"],
            windowsHide: true
        }
    );

    let output = "";

    child.stdout.on("data", data => {
        output += data.toString();
    });

    child.stderr.on("data", data => {
        output += data.toString();
    });

    const exited = new Promise((resolve, reject) => {
        child.once("error", reject);

        child.once("exit", (code, signal) => {
            resolve({ code, signal });
        });
    });

    return {
        child,
        exited,
        output: () => output
    };
}

function hasExited(processInfo) {
    return (
        processInfo.child.exitCode !== null ||
        processInfo.child.signalCode !== null
    );
}

async function stopProcess(processInfo) {
    if (hasExited(processInfo)) {
        return processInfo.exited;
    }

    processInfo.child.stdin.write("shutdown\n");

    const deadline = Date.now() + 5000;

    while (!hasExited(processInfo)) {
        if (Date.now() >= deadline) {
            processInfo.child.kill("SIGKILL");
            await processInfo.exited;

            throw new Error(
                "Controlled shutdown timed out:\n" +
                processInfo.output()
            );
        }

        await delay(25);
    }

    return processInfo.exited;
}

async function forceStop(processInfo) {
    if (!processInfo) return;

    if (!hasExited(processInfo)) {
        processInfo.child.kill("SIGKILL");
    }

    await processInfo.exited;
}

function countMatches(output, pattern) {
    return (output.match(pattern) ?? []).length;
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

function sampleChatMessage() {
    return {
        twitchMessageId: "twitch-" + randomUUID(),
        channel: {
            id: "10001",
            login: "hkc_test",
            displayName: "HKC Test"
        },
        author: {
            id: "20001",
            login: "testviewer",
            displayName: "TestViewer"
        },
        text: "HKC recovery test",
        fragments: [{
            type: "text",
            text: "HKC recovery test"
        }],
        badges: [],
        color: null,
        sentAt: new Date().toISOString()
    };
}

async function openSocket(port) {
    const ws = new WebSocket(
        `ws://127.0.0.1:${port}`,
        {
            headers: {
                Authorization: `Bearer ${SECRET}`
            },
            handshakeTimeout: 3000
        }
    );

    await new Promise((resolve, reject) => {
        ws.once("open", resolve);
        ws.once("error", reject);
    });

    return ws;
}

function sendAndReceive(ws, outgoing, expectedType) {
    return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
            cleanup();
            reject(new Error(
                `Timeout waiting for ${expectedType}`
            ));
        }, 3000);

        function cleanup() {
            clearTimeout(timeout);
            ws.off("message", onMessage);
            ws.off("close", onClose);
            ws.off("error", onError);
        }

        function onMessage(raw) {
            let parsed;

            try {
                parsed = JSON.parse(raw.toString());

                assert.equal(
                    GatewayToBridgeSchema.safeParse(
                        parsed
                    ).success,
                    true
                );
            } catch (error) {
                cleanup();
                reject(error);
                return;
            }

            if (parsed.type === expectedType) {
                cleanup();
                resolve(parsed);
            }
        }

        function onClose(code) {
            cleanup();
            reject(new Error(
                `WebSocket closed: ${code}`
            ));
        }

        function onError(error) {
            cleanup();
            reject(error);
        }

        assert.equal(
            BridgeToGatewaySchema.safeParse(
                outgoing
            ).success,
            true
        );

        ws.on("message", onMessage);
        ws.once("close", onClose);
        ws.once("error", onError);

        ws.send(JSON.stringify(outgoing));
    });
}

async function closeSocket(ws) {
    if (ws.readyState === WebSocket.CLOSED) {
        return;
    }

    await new Promise(resolve => {
        const timeout = setTimeout(() => {
            ws.terminate();
        }, 2000);

        ws.once("close", () => {
            clearTimeout(timeout);
            resolve();
        });

        if (ws.readyState === WebSocket.OPEN) {
            ws.close(1000, "Test completed");
        } else {
            ws.terminate();
        }
    });
}

async function persistTestMessage(port) {
    const ws = await openSocket(port);

    try {
        await sendAndReceive(
            ws,
            envelope("bridge.hello", {
                bridgeVersion: "0.1.0",
                nodeVersion: process.version
            }),
            "bridge.ready"
        );

        const eventId = "event-" + randomUUID();
        const message = sampleChatMessage();

        const outgoing = envelope(
            "twitch.chat.message",
            {
                eventSubMessageId: eventId,
                message
            }
        );

        const ack = await sendAndReceive(
            ws,
            outgoing,
            "bridge.ack"
        );

        assert.equal(ack.payload.accepted, true);
        assert.equal(
            ack.payload.eventSubMessageId,
            eventId
        );

        return {
            eventId,
            protocolMessageId: outgoing.messageId,
            message
        };
    } finally {
        await closeSocket(ws);
    }
}

function readStoredMessage(eventId) {
    const db = new DatabaseSync(databasePath, {
        readOnly: true
    });

    try {
        return db.prepare(`
            SELECT
                eventsub_message_id AS eventSubMessageId,
                protocol_message_id AS protocolMessageId,
                payload_json AS payloadJson,
                delivery_status AS deliveryStatus
            FROM incoming_chat_messages
            WHERE eventsub_message_id = ?
        `).get(eventId);
    } finally {
        db.close();
    }
}

function startGateway(port, hudPort, deviceAuthPort) {
    return startProcess(
        "apps/gateway/dist/index.js",
        {
            GATEWAY_BRIDGE_PORT: String(port),
            GATEWAY_HUD_PORT: String(hudPort),
            GATEWAY_DEVICE_AUTH_PORT: String(deviceAuthPort),
            GATEWAY_DATABASE_PATH: databasePath,
            GATEWAY_TEST_SHUTDOWN_STDIN: "true"
        }
    );
}

function startBridge(port) {
    return startProcess(
        "apps/bridge/dist/index.js",
        {
            BRIDGE_GATEWAY_URL:
                `ws://127.0.0.1:${port}`,
            BRIDGE_OAUTH_ENABLED: "false",
            BRIDGE_TEST_SHUTDOWN_STDIN: "true"
        }
    );
}

async function waitForGateway(gatewayProcess) {
    await waitFor(
        () => (
            gatewayProcess.output().includes(
                "Internal Bridge WebSocket listening"
            ) || hasExited(gatewayProcess)
        ),
        "Gateway startup"
    );

    assert.equal(
        hasExited(gatewayProcess),
        false,
        gatewayProcess.output()
    );
}

try {
    const ports = new Set();

    while (ports.size < 3) {
        ports.add(await freePort());
    }

    const [port, hudPort, deviceAuthPort] = [...ports];

    gateway = startGateway(port, hudPort, deviceAuthPort);
    await waitForGateway(gateway);

    bridge = startBridge(port);

    await test(
        "Real Bridge and Gateway establish initial handshake",
        async () => {
            await waitFor(
                () => bridge.output().includes(
                    "Gateway handshake completed."
                ),
                "initial Bridge handshake"
            );

            assert.match(
                gateway.output(),
                /Bridge handshake completed\./
            );
        }
    );

    let savedMessage;

    await test(
        "Chat message is persisted before Gateway restart",
        async () => {
            savedMessage = await persistTestMessage(port);

            const stored = readStoredMessage(
                savedMessage.eventId
            );

            assert.ok(stored);

            assert.equal(
                stored.deliveryStatus,
                "pending"
            );

            assert.equal(
                stored.protocolMessageId,
                savedMessage.protocolMessageId
            );

            assert.deepEqual(
                JSON.parse(stored.payloadJson),
                savedMessage.message
            );
        }
    );

    await test(
        "Gateway shuts down while Bridge remains running",
        async () => {
            const result = await stopProcess(gateway);

            assert.equal(result.code, 0);

            assert.match(
                gateway.output(),
                /SQLite message store closed\./
            );

            await waitFor(
                () => bridge.output().includes(
                    "Gateway reconnect in "
                ),
                "Bridge reconnect scheduling"
            );

            assert.equal(
                hasExited(bridge),
                false
            );
        }
    );

    await test(
        "Bridge reconnects after real Gateway restart",
        async () => {
            gateway = startGateway(port, hudPort, deviceAuthPort);

            await waitForGateway(gateway);

            await waitFor(
                () => countMatches(
                    bridge.output(),
                    /Gateway handshake completed\./g
                ) >= 2,
                "Bridge handshake after restart"
            );

            assert.match(
                gateway.output(),
                /Bridge handshake completed\./
            );

            assert.equal(
                hasExited(bridge),
                false
            );
        }
    );

    await test(
        "SQLite message survives Gateway restart",
        async () => {
            const stored = readStoredMessage(
                savedMessage.eventId
            );

            assert.ok(stored);

            assert.equal(
                stored.protocolMessageId,
                savedMessage.protocolMessageId
            );

            assert.equal(
                stored.deliveryStatus,
                "pending"
            );

            assert.deepEqual(
                JSON.parse(stored.payloadJson),
                savedMessage.message
            );

            assert.match(
                stripRecoveryAnsi(gateway.output()),
                /Stored chat messages:\s*1/
            );
        }
    );

    await test(
        "Bridge reconnects after unexpected Gateway termination",
        async () => {
            const previousHandshakes = countMatches(
                bridge.output(),
                /Gateway handshake completed\./g
            );

            await forceStop(gateway);

            await waitFor(
                () => countMatches(
                    bridge.output(),
                    /Gateway reconnect in /g
                ) >= 2,
                "reconnect after unexpected termination"
            );

            assert.equal(
                hasExited(bridge),
                false
            );

            gateway = startGateway(port, hudPort, deviceAuthPort);

            await waitForGateway(gateway);

            await waitFor(
                () => countMatches(
                    bridge.output(),
                    /Gateway handshake completed\./g
                ) > previousHandshakes,
                "recovery handshake"
            );

            assert.equal(
                hasExited(bridge),
                false
            );
        }
    );

    await test(
        "Recovered Gateway retains persisted message",
        async () => {
            const stored = readStoredMessage(
                savedMessage.eventId
            );

            assert.ok(stored);

            assert.equal(
                stored.deliveryStatus,
                "pending"
            );

            assert.equal(
                stored.protocolMessageId,
                savedMessage.protocolMessageId
            );
        }
    );

    await test(
        "Both recovered processes shut down cleanly",
        async () => {
            const bridgeResult = await stopProcess(bridge);

            assert.equal(bridgeResult.code, 0);

            const gatewayResult = await stopProcess(gateway);

            assert.equal(gatewayResult.code, 0);

            assert.match(
                gateway.output(),
                /SQLite message store closed\./
            );
        }
    );

    console.log(
        `\nHKC Gateway recovery integration: ${passed}/8 PASS`
    );
} catch (error) {
    console.error(error);

    if (bridge) {
        console.error(
            "\nBridge output:\n" + bridge.output()
        );
    }

    if (gateway) {
        console.error(
            "\nGateway output:\n" + gateway.output()
        );
    }

    process.exitCode = 1;
} finally {
    await forceStop(bridge);
    await forceStop(gateway);

    await rm(directory, {
        recursive: true,
        force: true
    });
}
