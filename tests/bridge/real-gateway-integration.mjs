
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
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

const releaseVersion = JSON.parse(
    readFileSync(
        resolve(ROOT, "apps/gateway/package.json"),
        "utf8"
    )
).version;
const SECRET = randomBytes(48).toString("hex");
const TIMEOUT = 10000;

const directory = await mkdtemp(
    join(tmpdir(), "hkc-real-gateway-")
);

let passed = 0;

const delay = ms =>
    new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(predicate, description) {
    const start = Date.now();

    while (Date.now() - start < TIMEOUT) {
        if (await predicate()) return;
        await delay(25);
    }

    throw new Error(
        `Timeout waiting for ${description}`
    );
}

async function test(name, fn) {
    await fn();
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

function startProcess(entry, env) {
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
                ...env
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

async function stopProcess(processInfo) {
    const { child, exited } = processInfo;

    if (
        child.exitCode !== null ||
        child.signalCode !== null
    ) {
        return exited;
    }

    child.stdin.write("shutdown\n");

    try {
        return await Promise.race([
            exited,
            delay(5000).then(() => {
                throw new Error(
                    "Shutdown timeout:\n" +
                    processInfo.output()
                );
            })
        ]);
    } catch (error) {
        child.kill("SIGKILL");
        await exited;
        throw error;
    }
}

async function forceStop(processInfo) {
    if (!processInfo) return;

    if (
        processInfo.child.exitCode === null &&
        processInfo.child.signalCode === null
    ) {
        processInfo.child.kill("SIGKILL");
    }

    await processInfo.exited;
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

function sendAndReceive(ws, message, expectedType) {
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

                const validation =
                    GatewayToBridgeSchema.safeParse(parsed);

                assert.equal(validation.success, true);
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
                `Socket closed with code ${code}`
            ));
        }

        function onError(error) {
            cleanup();
            reject(error);
        }

        ws.on("message", onMessage);
        ws.once("close", onClose);
        ws.once("error", onError);

        const validation =
            BridgeToGatewaySchema.safeParse(message);

        if (!validation.success) {
            cleanup();
            reject(new Error(
                "Invalid outgoing test message"
            ));
            return;
        }

        ws.send(JSON.stringify(message));
    });
}

async function closeSocket(ws) {
    if (ws.readyState === WebSocket.CLOSED) return;

    await new Promise(resolve => {
        ws.once("close", resolve);

        if (ws.readyState === WebSocket.OPEN) {
            ws.close(1000, "Test completed");
        } else {
            ws.terminate();
        }
    });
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
        text: "HKC integration test",
        fragments: [{
            type: "text",
            text: "HKC integration test"
        }],
        badges: [],
        color: null,
        sentAt: new Date().toISOString()
    };
}

function readDatabase(path, eventId) {
    const db = new DatabaseSync(path, {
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

let gateway = null;
let bridge = null;
let testSocket = null;

try {
    const ports = new Set();

    while (ports.size < 3) {
        ports.add(await freePort());
    }

    const [port, hudPort, deviceAuthPort] = [...ports];
    const databasePath = join(
        directory,
        "gateway.sqlite"
    );

    gateway = startProcess(
        "apps/gateway/dist/index.js",
        {
            GATEWAY_BRIDGE_PORT: String(port),
            GATEWAY_HUD_PORT: String(hudPort),
            GATEWAY_DEVICE_AUTH_PORT: String(deviceAuthPort),
            GATEWAY_DATABASE_PATH: databasePath,
            GATEWAY_TEST_SHUTDOWN_STDIN: "true"
        }
    );

    await test(
        "Real Gateway starts with SQLite",
        async () => {
            await waitFor(
                () => gateway.output().includes(
                    "Internal Bridge WebSocket listening"
                ),
                "real Gateway startup"
            );

            assert.match(
                gateway.output(),
                /SQLite message store initialized/
            );
        }
    );

    bridge = startProcess(
        "apps/bridge/dist/index.js",
        {
            BRIDGE_GATEWAY_URL:
                `ws://127.0.0.1:${port}`,
            BRIDGE_OAUTH_ENABLED: "false",
            BRIDGE_TEST_SHUTDOWN_STDIN: "true"
        }
    );

    await test(
        "Real Bridge completes real Gateway handshake",
        async () => {
            await waitFor(
                () => bridge.output().includes(
                    "Gateway handshake completed."
                ),
                "real Bridge handshake"
            );

            await waitFor(
                () => gateway.output().includes(
                    "Bridge handshake completed."
                ),
                "real Gateway handshake"
            );
        }
    );

    testSocket = await openSocket(port);

    await test(
        "Real Gateway persists chat and acknowledges it",
        async () => {
            const hello = await sendAndReceive(
                testSocket,
                envelope("bridge.hello", {
                    bridgeVersion: "0.1.0",
                    nodeVersion: process.version
                }),
                "bridge.ready"
            );

            assert.equal(
                hello.payload.gatewayVersion,
                releaseVersion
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
                testSocket,
                outgoing,
                "bridge.ack"
            );

            assert.equal(ack.payload.accepted, true);
            assert.equal(
                ack.payload.acknowledgedMessageId,
                outgoing.messageId
            );
            assert.equal(
                ack.payload.eventSubMessageId,
                eventId
            );

            const stored = readDatabase(
                databasePath,
                eventId
            );

            assert.ok(stored);
            assert.equal(
                stored.deliveryStatus,
                "pending"
            );
            assert.equal(
                stored.protocolMessageId,
                outgoing.messageId
            );

            assert.deepEqual(
                JSON.parse(stored.payloadJson),
                message
            );

            const duplicate = await sendAndReceive(
                testSocket,
                outgoing,
                "bridge.ack"
            );

            assert.equal(
                duplicate.payload.accepted,
                true
            );

            const afterDuplicate = readDatabase(
                databasePath,
                eventId
            );

            assert.equal(
                afterDuplicate.protocolMessageId,
                outgoing.messageId
            );
        }
    );

    await closeSocket(testSocket);
    testSocket = null;

    await test(
        "Bridge shuts down cleanly",
        async () => {
            const result = await stopProcess(bridge);

            assert.equal(result.code, 0);
            assert.match(
                bridge.output(),
                /Shutdown completed\./
            );
        }
    );

    await test(
        "Gateway closes SQLite and exits cleanly",
        async () => {
            const result = await stopProcess(gateway);

            assert.equal(result.code, 0);

            assert.match(
                gateway.output(),
                /SQLite message store closed\./
            );

            assert.match(
                gateway.output(),
                /Shutdown completed\./
            );
        }
    );

    console.log(
        `\nHKC real Gateway integration: ${passed}/5 PASS`
    );
} catch (error) {
    console.error(error);

    if (gateway) {
        console.error(
            "\nGateway output:\n" + gateway.output()
        );
    }

    if (bridge) {
        console.error(
            "\nBridge output:\n" + bridge.output()
        );
    }

    process.exitCode = 1;
} finally {
    if (testSocket) {
        try {
            await closeSocket(testSocket);
        } catch {
            testSocket.terminate();
        }
    }

    await forceStop(bridge);
    await forceStop(gateway);

    await rm(directory, {
        recursive: true,
        force: true
    });
}
