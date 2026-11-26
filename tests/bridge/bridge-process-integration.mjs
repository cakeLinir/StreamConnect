
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { WebSocketServer } from "ws";

import {
    BridgeToGatewaySchema,
    GatewayToBridgeSchema
} from "@hkc/streamconnect-shared";

const BRIDGE_ENTRY = resolve(
    "apps/bridge/dist/index.js"
);

const SECRET = randomBytes(48).toString("hex");
const TIMEOUT_MS = 10000;

const directory = await mkdtemp(
    join(tmpdir(), "hkc-bridge-process-")
);

let passed = 0;

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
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

async function waitFor(predicate, description) {
    const start = Date.now();

    while (Date.now() - start < TIMEOUT_MS) {
        if (await predicate()) return;
        await delay(25);
    }

    throw new Error(`Timeout waiting for ${description}`);
}

async function test(name, callback) {
    await callback();
    passed++;
    console.log(`PASS: ${name}`);
}

async function reservePort() {
    const server = createServer();

    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });

    const address = server.address();

    assert.ok(address);
    assert.notEqual(typeof address, "string");

    return {
        port: address.port,
        server,
        async close() {
            await new Promise((resolve, reject) => {
                server.close(error =>
                    error ? reject(error) : resolve()
                );
            });
        }
    };
}

async function freePort() {
    const reservation = await reservePort();

    try {
        return reservation.port;
    } finally {
        await reservation.close();
    }
}

function startBridge(overrides = {}) {
    const child = spawn(
        process.execPath,
        [BRIDGE_ENTRY],
        {
            cwd: process.cwd(),
            env: {
                ...process.env,
                NODE_ENV: "test",
                BRIDGE_TEST_SHUTDOWN_STDIN: "true",
                BRIDGE_GATEWAY_SECRET: SECRET,
                BRIDGE_OAUTH_ENABLED: "false",
                ...overrides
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

async function waitForExit(bridge) {
    return Promise.race([
        bridge.exited,
        delay(TIMEOUT_MS).then(() => {
            throw new Error(
                "Bridge process did not exit.\n" +
                bridge.output()
            );
        })
    ]);
}

async function requestShutdown(bridge) {
    if (
        bridge.child.exitCode !== null ||
        bridge.child.signalCode !== null
    ) {
        return waitForExit(bridge);
    }

    bridge.child.stdin.write("shutdown\n");

    return waitForExit(bridge);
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

async function createGateway(port) {
    const server = new WebSocketServer({
        host: "127.0.0.1",
        port,
        maxPayload: 64 * 1024
    });

    const connections = [];
    const received = [];
    const closeCodes = [];

    let authorized = false;
    let handshakeCompleted = false;

    server.on("connection", (ws, request) => {
        connections.push(ws);

        authorized =
            request.headers.authorization ===
            `Bearer ${SECRET}`;

        ws.on("close", code => {
            closeCodes.push(code);
        });

        ws.on("message", raw => {
            let parsed;

            try {
                parsed = JSON.parse(raw.toString());
            } catch {
                ws.close(1007, "Invalid JSON");
                return;
            }

            const result =
                BridgeToGatewaySchema.safeParse(parsed);

            if (!result.success) {
                ws.close(1008, "Invalid protocol");
                return;
            }

            received.push(result.data);

            if (
                result.data.type === "chat.authorization.result" ||
                result.data.type === "chat.authorization.snapshot" ||
                result.data.type === "chat.authorization.revoked"
            ) {
                return;
            }

            if (result.data.type !== "bridge.hello") {
                ws.close(1008, "Unsupported message");
                return;
            }

            handshakeCompleted = true;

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
                GatewayToBridgeSchema.safeParse(response)
                    .success,
                true
            );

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
        connections,
        received,
        closeCodes,

        get authorized() {
            return authorized;
        },

        get handshakeCompleted() {
            return handshakeCompleted;
        },

        sendToBridge(message) {
            const parsed = GatewayToBridgeSchema.parse(message);
            const ws = connections[0];
            assert.ok(ws);
            ws.send(JSON.stringify(parsed));
        },

        async close() {
            for (const ws of connections) {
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

async function portResponds(port) {
    try {
        const response = await fetch(
            `http://127.0.0.1:${port}/unknown`,
            {
                signal: AbortSignal.timeout(1000)
            }
        );

        return response.status === 404;
    } catch {
        return false;
    }
}

function oauthEnvironment(port, suffix) {
    return {
        BRIDGE_OAUTH_ENABLED: "true",
        BRIDGE_OAUTH_HOST: "127.0.0.1",
        BRIDGE_OAUTH_PORT: String(port),
        TWITCH_CLIENT_ID: "local-test-client",
        TWITCH_CLIENT_SECRET: "local-test-secret",
        TWITCH_OAUTH_REDIRECT_URI:
            "https://streamconnect.hundekuchenlive.de/bridge/auth/twitch/callback",
        TWITCH_OAUTH_SCOPES: "user:read:chat",
        TWITCH_TOKEN_ENCRYPTION_KEY:
            randomBytes(32).toString("hex"),
        TWITCH_TOKEN_FILE:
            join(directory, `tokens-${suffix}.enc`)
    };
}

async function startScenario(oauthEnabled) {
    const gatewayPort = await freePort();
    const oauthPort = await freePort();

    const gateway = await createGateway(gatewayPort);

    const env = {
        BRIDGE_GATEWAY_URL:
            `ws://127.0.0.1:${gatewayPort}`
    };

    if (oauthEnabled) {
        Object.assign(
            env,
            oauthEnvironment(oauthPort, "scenario")
        );
    }

    const bridge = startBridge(env);

    try {
        await waitFor(
            () => gateway.handshakeCompleted,
            "Gateway handshake"
        );

        await waitFor(
            () => bridge.output().includes(
                "Gateway handshake completed."
            ),
            "Bridge handshake acknowledgement"
        );

        assert.equal(gateway.authorized, true);
        if (oauthEnabled) {
            await waitFor(
                () => gateway.received.some(
                    message =>
                        message.type ===
                        "chat.authorization.snapshot"
                ),
                "authorization snapshot"
            );
            assert.deepEqual(
                gateway.received.map(message => message.type),
                ["bridge.hello", "chat.authorization.snapshot"]
            );
        } else {
            assert.deepEqual(
                gateway.received.map(message => message.type),
                ["bridge.hello"]
            );
        }

        if (oauthEnabled) {
            await waitFor(
                () => portResponds(oauthPort),
                "OAuth HTTP listener"
            );
        }

        return {
            gateway,
            bridge,
            oauthPort
        };
    } catch (error) {
        await forceStop(bridge);
        await gateway.close();

        throw new Error(
            `${error.message}\nBridge output:\n` +
            bridge.output()
        );
    }
}

async function closeScenario(scenario) {
    try {
        await forceStop(scenario.bridge);
    } finally {
        await scenario.gateway.close();
    }
}

try {
    await test(
        "Bridge completes authenticated Gateway handshake",
        async () => {
            const scenario = await startScenario(false);

            try {
                assert.match(
                    scenario.bridge.output(),
                    new RegExp(
    "Bridge v" +
    JSON.parse(
        (await import("node:fs")).readFileSync(
            new URL(
                "../../apps/bridge/package.json",
                import.meta.url
            ),
            "utf8"
        )
    ).version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
    " gestartet"
)
                );

                const result = await requestShutdown(
                    scenario.bridge
                );

                assert.equal(result.code, 0);
                assert.equal(result.signal, null);

                assert.match(
                    scenario.bridge.output(),
                    /Shutdown completed\./
                );

                await waitFor(
                    () => scenario.gateway.closeCodes
                        .includes(1000),
                    "Gateway graceful WebSocket close"
                );
            } finally {
                await closeScenario(scenario);
            }
        }
    );

    await test(
        "OAuth and Gateway close gracefully",
        async () => {
            const scenario = await startScenario(true);

            try {
                assert.equal(
                    await portResponds(scenario.oauthPort),
                    true
                );

                const authorizationRequest = envelope(
                    "chat.authorization.request",
                    { twitchUserId: "123456789" }
                );
                const acknowledgedId =
                    authorizationRequest.messageId;

                scenario.gateway.sendToBridge(
                    authorizationRequest
                );
                await waitFor(
                    () => scenario.gateway.received.some(
                        message =>
                            message.type === "chat.authorization.result" &&
                            message.payload.acknowledgedMessageId ===
                                acknowledgedId
                    ),
                    "Bridge chat authorization URL"
                );

                const firstResult =
                    scenario.gateway.received.find(
                        message =>
                            message.type === "chat.authorization.result" &&
                            message.payload.acknowledgedMessageId ===
                                acknowledgedId
                    );
                assert.equal(firstResult.payload.accepted, true);

                const authorizationUrl = new URL(
                    firstResult.payload.authorizationUrl
                );
                assert.equal(
                    authorizationUrl.origin,
                    "https://id.twitch.tv"
                );
                assert.equal(
                    authorizationUrl.searchParams.get("client_id"),
                    "local-test-client"
                );
                assert.equal(
                    authorizationUrl.searchParams.get("redirect_uri"),
                    "https://streamconnect.hundekuchenlive.de/bridge/auth/twitch/callback"
                );
                assert.equal(
                    authorizationUrl.searchParams.get("scope"),
                    "user:read:chat"
                );
                assert.ok(
                    authorizationUrl.searchParams.get("state")
                );
                assert.equal(
                    authorizationUrl.searchParams.has("access_token"),
                    false
                );

                scenario.gateway.sendToBridge(
                    authorizationRequest
                );
                await waitFor(
                    () => scenario.gateway.received.filter(
                        message =>
                            message.type === "chat.authorization.result" &&
                            message.payload.acknowledgedMessageId ===
                                acknowledgedId
                    ).length === 2,
                    "Idempotent handoff replay"
                );
                const replayResult =
                    scenario.gateway.received.filter(
                        message =>
                            message.type === "chat.authorization.result" &&
                            message.payload.acknowledgedMessageId ===
                                acknowledgedId
                    )[1];
                assert.equal(
                    replayResult.payload.authorizationUrl,
                    firstResult.payload.authorizationUrl
                );

                const staleRequest = {
                    ...authorizationRequest,
                    messageId: randomUUID(),
                    sentAt: new Date(Date.now() - 16_000).toISOString()
                };
                scenario.gateway.sendToBridge(staleRequest);
                await waitFor(
                    () => scenario.gateway.received.some(
                        message =>
                            message.type === "chat.authorization.result" &&
                            message.payload.acknowledgedMessageId ===
                                staleRequest.messageId
                    ),
                    "Expired handoff rejection"
                );
                const staleResult =
                    scenario.gateway.received.find(
                        message =>
                            message.type === "chat.authorization.result" &&
                            message.payload.acknowledgedMessageId ===
                                staleRequest.messageId
                    );
                assert.equal(staleResult.payload.accepted, false);
                assert.equal(staleResult.payload.authorizationUrl, null);

                const result = await requestShutdown(
                    scenario.bridge
                );

                assert.equal(result.code, 0);

                await waitFor(
                    () => scenario.gateway.closeCodes
                        .includes(1000),
                    "Gateway close code 1000"
                );

                await waitFor(
                    async () => !await portResponds(
                        scenario.oauthPort
                    ),
                    "OAuth port release"
                );

                assert.match(
                    scenario.bridge.output(),
                    /Shutdown completed\./
                );
            } finally {
                await closeScenario(scenario);
            }
        }
    );

    await test(
        "Invalid configuration prevents Gateway startup",
        async () => {
            const port = await freePort();
            const gateway = await createGateway(port);

            const bridge = startBridge({
                BRIDGE_GATEWAY_URL:
                    `ws://127.0.0.1:${port}`,
                BRIDGE_OAUTH_ENABLED: "invalid"
            });

            try {
                const result = await waitForExit(bridge);

                assert.equal(result.code, 1);
                assert.equal(
                    gateway.connections.length,
                    0
                );
            } finally {
                await forceStop(bridge);
                await gateway.close();
            }
        }
    );

    await test(
        "Occupied OAuth port prevents Gateway startup",
        async () => {
            const occupied = await reservePort();
            const gatewayPort = await freePort();
            const gateway = await createGateway(gatewayPort);

            const bridge = startBridge({
                BRIDGE_GATEWAY_URL:
                    `ws://127.0.0.1:${gatewayPort}`,
                ...oauthEnvironment(
                    occupied.port,
                    "occupied"
                )
            });

            try {
                const result = await waitForExit(bridge);

                assert.equal(result.code, 1);
                assert.equal(
                    gateway.connections.length,
                    0
                );
            } finally {
                await forceStop(bridge);
                await gateway.close();
                await occupied.close();
            }
        }
    );

    await test(
        "Shutdown request during startup exits cleanly",
        async () => {
            const gatewayPort = await freePort();
            const oauthPort = await freePort();

            const gateway = await createGateway(gatewayPort);

            const bridge = startBridge({
                BRIDGE_GATEWAY_URL:
                    `ws://127.0.0.1:${gatewayPort}`,
                ...oauthEnvironment(
                    oauthPort,
                    "early-shutdown"
                )
            });

            try {
                const result = await requestShutdown(
                    bridge
                );

                assert.equal(result.code, 0);

                assert.match(
                    bridge.output(),
                    /Shutdown completed\./
                );

                await waitFor(
                    async () => !await portResponds(
                        oauthPort
                    ),
                    "OAuth port release after early shutdown"
                );
            } finally {
                await forceStop(bridge);
                await gateway.close();
            }
        }
    );

    console.log(
        `\nHKC Bridge process integration: ${passed}/5 PASS`
    );
} finally {
    await rm(directory, {
        recursive: true,
        force: true
    });
}
