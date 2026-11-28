
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { WebSocketServer } from "ws";

import {
    BridgeToGatewaySchema,
    GatewayToBridgeSchema
} from "@hkc/streamconnect-shared";

const SECRET = randomBytes(48).toString("hex");
const TIMEOUT_MS = 10000;

let passed = 0;

const delay = ms =>
    new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(predicate, description) {
    const start = Date.now();

    while (Date.now() - start < TIMEOUT_MS) {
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

function startBridge(port) {
    const child = spawn(
        process.execPath,
        ["apps/bridge/dist/index.js"],
        {
            env: {
                ...process.env,
                NODE_ENV: "test",
                BRIDGE_TEST_SHUTDOWN_STDIN: "true",
                BRIDGE_TEST_HANDSHAKE_TIMEOUT_MS:
                    "400",
                BRIDGE_OAUTH_ENABLED: "false",
                BRIDGE_GATEWAY_SECRET: SECRET,
                BRIDGE_GATEWAY_URL:
                    `ws://127.0.0.1:${port}`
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

async function stopBridge(bridge) {
    if (
        bridge.child.exitCode !== null ||
        bridge.child.signalCode !== null
    ) {
        return bridge.exited;
    }

    bridge.child.stdin.write("shutdown\n");

    try {
        return await Promise.race([
            bridge.exited,
            delay(3000).then(() => {
                throw new Error(
                    "Controlled shutdown timed out."
                );
            })
        ]);
    } catch (error) {
        bridge.child.kill("SIGKILL");
        await bridge.exited;
        throw error;
    }
}

async function forceStop(bridge) {
    if (
        bridge.child.exitCode === null &&
        bridge.child.signalCode === null
    ) {
        bridge.child.kill("SIGKILL");
    }

    await bridge.exited;
}

async function createGateway(port, respondToHello = true, onMessage) {
    const server = new WebSocketServer({
        host: "127.0.0.1",
        port
    });

    const sockets = new Set();

    let connectionCount = 0;
    let helloCount = 0;
    let readyCount = 0;

    server.on("connection", (ws, request) => {
        connectionCount++;
        sockets.add(ws);

        assert.equal(
            request.headers.authorization,
            `Bearer ${SECRET}`
        );

        ws.on("close", () => {
            sockets.delete(ws);
        });

        ws.on("message", raw => {
            const result =
                BridgeToGatewaySchema.safeParse(
                    JSON.parse(raw.toString())
                );

            if (!result.success) {
                ws.close(1008, "Invalid protocol");
                return;
            }

            if (result.data.type !== "bridge.hello") {
                if (onMessage) {
                    onMessage(result.data, ws);
                } else {
                    ws.close(1008, "Unexpected message");
                }
                return;
            }

            helloCount++;

            if (!respondToHello) {
                return;
            }

            const response = {
                protocolVersion: 1,
                messageId: randomUUID(),
                type: "bridge.ready",
                sentAt: new Date().toISOString(),
                payload: {
                    gatewayVersion: "0.1.0"
                }
            };

            assert.equal(
                GatewayToBridgeSchema.safeParse(
                    response
                ).success,
                true
            );

            readyCount++;

            ws.send(JSON.stringify(response));
        });
    });

    await new Promise((resolve, reject) => {
        if (server.address()) {
            resolve();
            return;
        }

        server.once("listening", resolve);
        server.once("error", reject);
    });

    return {
        get connectionCount() {
            return connectionCount;
        },

        get helloCount() {
            return helloCount;
        },

        get readyCount() {
            return readyCount;
        },

        disconnectClients() {
            for (const ws of sockets) {
                ws.terminate();
            }
        },

        async close() {
            for (const ws of sockets) {
                ws.terminate();
            }

            await new Promise((resolve, reject) => {
                server.close(error =>
                    error ? reject(error) : resolve()
                );
            });
        }
    };
}

try {
    await test(
        "Bridge reconnects after Gateway disconnect",
        async () => {
            const port = await freePort();
            const gateway = await createGateway(port);
            const bridge = startBridge(port);

            try {
                await waitFor(
                    () => gateway.readyCount >= 1,
                    "first Gateway handshake"
                );

                await waitFor(
                    () => bridge.output().includes(
                        "Gateway handshake completed."
                    ),
                    "first Bridge acknowledgement"
                );

                gateway.disconnectClients();

                await waitFor(
                    () => gateway.readyCount >= 2,
                    "reconnected Gateway handshake"
                );

                await waitFor(
                    () => (
                        bridge.output().match(
                            /Gateway handshake completed\./g
                        ) ?? []
                    ).length >= 2,
                    "second Bridge acknowledgement"
                );

                assert.ok(
                    gateway.connectionCount >= 2
                );

                const result = await stopBridge(bridge);
                assert.equal(result.code, 0);
            } finally {
                await forceStop(bridge);
                await gateway.close();
            }
        }
    );

    await test(
        "Bridge retries after Gateway handshake timeout",
        async () => {
            const port = await freePort();
            const gateway = await createGateway(
                port,
                false
            );

            const bridge = startBridge(port);

            try {
                await waitFor(
                    () => bridge.output().includes(
                        "Gateway handshake timeout."
                    ),
                    "handshake timeout"
                );

                await waitFor(
                    () => gateway.connectionCount >= 2,
                    "reconnection after timeout"
                );

                assert.ok(gateway.helloCount >= 2);
                assert.equal(gateway.readyCount, 0);

                const result = await stopBridge(bridge);
                assert.equal(result.code, 0);
            } finally {
                await forceStop(bridge);
                await gateway.close();
            }
        }
    );

    await test(
        "Shutdown cancels pending reconnect",
        async () => {
            const port = await freePort();
            const gateway = await createGateway(port);
            const bridge = startBridge(port);

            try {
                await waitFor(
                    () => gateway.readyCount >= 1,
                    "initial Gateway handshake"
                );

                gateway.disconnectClients();

                await waitFor(
                    () => bridge.output().includes(
                        "Gateway reconnect in "
                    ),
                    "reconnect scheduling"
                );

                const result = await stopBridge(bridge);

                assert.equal(result.code, 0);
                assert.equal(result.signal, null);

                assert.match(
                    bridge.output(),
                    /Shutdown completed\./
                );
            } finally {
                await forceStop(bridge);
                await gateway.close();
            }
        }
    );

    await test(
        "Bridge replays an unacknowledged authorization revocation without channel registrations",
        async () => {
            const port = await freePort();
            const twitchUserId = "123456789";
            const revocationSockets = [];
            const gateway = await createGateway(port, true, (message, ws) => {
                assert.equal(message.type, "chat.authorization.revoked");
                assert.deepEqual(message.payload, { twitchUserId });
                revocationSockets.push(ws);
                if (revocationSockets.length === 1) {
                    ws.terminate();
                    return;
                }
                ws.send(JSON.stringify(GatewayToBridgeSchema.parse({
                    protocolVersion: 1,
                    messageId: randomUUID(),
                    type: "chat.authorization.revoked.ack",
                    sentAt: new Date().toISOString(),
                    payload: { accepted: true, twitchUserId }
                })));
            });

            const gatewayUrl = process.env.BRIDGE_GATEWAY_URL;
            const gatewaySecret = process.env.BRIDGE_GATEWAY_SECRET;
            let bridge;
            try {
                process.env.BRIDGE_GATEWAY_URL = `ws://127.0.0.1:${port}`;
                process.env.BRIDGE_GATEWAY_SECRET = SECRET;
                bridge = await import("../../apps/bridge/dist/services/gateway-client.js");
                bridge.notifyChatAuthorizationRevoked(twitchUserId);
                await waitFor(
                    () => revocationSockets.length === 2,
                    "revocation replay after Gateway reconnect"
                );
                assert.notEqual(revocationSockets[0], revocationSockets[1]);
            } finally {
                await bridge?.closeGatewayClient();
                await gateway.close();
                if (gatewayUrl === undefined) delete process.env.BRIDGE_GATEWAY_URL;
                else process.env.BRIDGE_GATEWAY_URL = gatewayUrl;
                if (gatewaySecret === undefined) delete process.env.BRIDGE_GATEWAY_SECRET;
                else process.env.BRIDGE_GATEWAY_SECRET = gatewaySecret;
            }
        }
    );

    console.log(
        `\nHKC Gateway reconnect integration: ${passed}/4 PASS`
    );
} catch (error) {
    console.error(error);
    process.exitCode = 1;
}
