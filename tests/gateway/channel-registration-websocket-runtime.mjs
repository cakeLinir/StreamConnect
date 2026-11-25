import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const requireGateway = createRequire(
    join(root, "apps/gateway/package.json")
);
const { WebSocket } = requireGateway("ws");

const { startBridgeServer } = await import(
    pathToFileURL(
        join(root, "apps/gateway/dist/connections/bridge-server.js")
    ).href
);

const { ChannelRegistryStore } = await import(
    pathToFileURL(
        join(root, "apps/gateway/dist/auth/channel-registry-store.js")
    ).href
);

function packet(type, payload) {
    return {
        protocolVersion: 1,
        messageId: randomUUID(),
        type,
        sentAt: new Date().toISOString(),
        payload
    };
}

async function freePort() {
    const server = createServer();

    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });

    const port = server.address().port;

    await new Promise(resolve => server.close(resolve));

    return port;
}

function connect(port, secret) {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(
            `ws://127.0.0.1:${port}`,
            {
                headers: {
                    Authorization: `Bearer ${secret}`
                }
            }
        );

        ws.once("open", () => resolve(ws));
        ws.once("error", reject);
    });
}

function receive(ws) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            cleanup();
            reject(new Error("WebSocket response timeout"));
        }, 3000);

        function cleanup() {
            clearTimeout(timer);
            ws.off("message", onMessage);
            ws.off("close", onClose);
        }

        function onMessage(raw) {
            cleanup();

            try {
                resolve(JSON.parse(raw.toString()));
            } catch (error) {
                reject(error);
            }
        }

        function onClose(code) {
            cleanup();
            reject(new Error(`WebSocket closed: ${code}`));
        }

        ws.once("message", onMessage);
        ws.once("close", onClose);
    });
}

async function request(ws, message) {
    const pending = receive(ws);
    ws.send(JSON.stringify(message));
    return pending;
}

async function ready(port, secret) {
    const ws = await connect(port, secret);

    const response = await request(
        ws,
        packet("bridge.hello", {
            bridgeVersion: "test",
            nodeVersion: process.version
        })
    );

    assert.equal(response.type, "bridge.ready");
    return ws;
}

async function closeSocket(ws) {
    if (ws.readyState === WebSocket.CLOSED) return;

    await new Promise(resolve => {
        const timer = setTimeout(() => {
            ws.terminate();
            resolve();
        }, 1000);

        ws.once("close", () => {
            clearTimeout(timer);
            resolve();
        });

        ws.close();
    });
}

test("Gateway channel registration WebSocket and SQLite", async () => {
    const previous = {
        port: process.env.GATEWAY_BRIDGE_PORT,
        secret: process.env.BRIDGE_GATEWAY_SECRET,
        database: process.env.GATEWAY_DATABASE_PATH
    };

    const directory = mkdtempSync(
        join(tmpdir(), "hkc-channel-registration-")
    );

    const databasePath = join(directory, "gateway.sqlite");
    const port = await freePort();
    const secret = randomBytes(32).toString("hex");

    process.env.GATEWAY_BRIDGE_PORT = String(port);
    process.env.BRIDGE_GATEWAY_SECRET = secret;
    process.env.GATEWAY_DATABASE_PATH = databasePath;

    let bridge = null;
    let registry = null;
    const sockets = [];

    try {
        bridge = await startBridgeServer();
        registry = new ChannelRegistryStore(databasePath);

        bridge.setChannelRegistrationHandler(
            (id, login, name, owner) => {
                registry.register(id, login, name, owner);
            }
        );

        const ws = await ready(port, secret);
        sockets.push(ws);

        const registration = packet("channel.register", {
            channelId: "123456",
            channelLogin: "example_streamer",
            displayName: "Example Streamer",
            ownerTwitchId: "123456"
        });

        const response = await request(ws, registration);

        assert.equal(response.type, "channel.register.result");
        assert.equal(
            response.payload.acknowledgedMessageId,
            registration.messageId
        );
        assert.equal(response.payload.accepted, true);
        assert.equal(response.payload.reason, null);

        const saved = registry.get("123456");

        assert.ok(saved);
        assert.equal(saved.channelLogin, "example_streamer");
        assert.equal(saved.ownerTwitchId, "123456");
        assert.equal(saved.isPublic, false);

        console.log("PASS: Private Registrierung persistiert.");

        const mismatch = packet("channel.register", {
            channelId: "999999",
            channelLogin: "wrong_owner",
            displayName: "Wrong Owner",
            ownerTwitchId: "888888"
        });

        const closed = new Promise((resolve, reject) => {
            const timer = setTimeout(
                () => reject(new Error("Expected policy close")),
                3000
            );

            ws.once("close", code => {
                clearTimeout(timer);
                resolve(code);
            });
        });

        ws.send(JSON.stringify(mismatch));

        assert.equal(await closed, 1008);
        assert.equal(registry.get("999999"), null);

        console.log("PASS: Ungültiger Eigentümer abgelehnt.");

        const ws2 = await ready(port, secret);
        sockets.push(ws2);

        bridge.setChannelRegistrationHandler(null);

        const unavailable = await request(
            ws2,
            packet("channel.register", {
                channelId: "777777",
                channelLogin: "unavailable",
                displayName: "Unavailable",
                ownerTwitchId: "777777"
            })
        );

        assert.equal(
            unavailable.type,
            "channel.register.result"
        );
        assert.equal(unavailable.payload.accepted, false);
        assert.equal(
            unavailable.payload.reason,
            "REGISTRATION_UNAVAILABLE"
        );
        assert.equal(registry.get("777777"), null);

        console.log("PASS: Fehlender Handler sicher abgelehnt.");

        const ws3 = await connect(port, secret);
        sockets.push(ws3);

        const premature = packet("channel.register", {
            channelId: "555555",
            channelLogin: "premature",
            displayName: "Premature",
            ownerTwitchId: "555555"
        });

        const handshakeClose = new Promise((resolve, reject) => {
            const timer = setTimeout(
                () => reject(new Error("Expected handshake close")),
                3000
            );

            ws3.once("close", code => {
                clearTimeout(timer);
                resolve(code);
            });
        });

        ws3.send(JSON.stringify(premature));

        assert.equal(await handshakeClose, 1008);
        assert.equal(registry.get("555555"), null);

        console.log("PASS: Handshake erforderlich.");
    } finally {
        for (const ws of sockets) {
            await closeSocket(ws);
        }

        if (bridge) {
            bridge.setChannelRegistrationHandler(null);
            await bridge.close();
        }

        registry?.close();

        for (const [key, value] of [
            ["GATEWAY_BRIDGE_PORT", previous.port],
            ["BRIDGE_GATEWAY_SECRET", previous.secret],
            ["GATEWAY_DATABASE_PATH", previous.database]
        ]) {
            if (value === undefined) {
                delete process.env[key];
            } else {
                process.env[key] = value;
            }
        }

        rmSync(directory, {
            recursive: true,
            force: true
        });
    }
});