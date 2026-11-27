import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
    setTimeout as sleep
} from "node:timers/promises";
import { createRequire } from "node:module";

const root = process.cwd();

const paths = [
    "apps/bridge/dist/twitch/eventsub-client.js",
    "apps/bridge/dist/src/twitch/eventsub-client.js"
];

const compiled = paths
    .map(path => resolve(root, path))
    .find(existsSync);

if (!compiled) {
    throw new Error(
        "Compiled EventSub client not found. Run npm run build first."
    );
}

// Windows-compatible ESM import.
const moduleUrl = pathToFileURL(compiled).href;

const { EventSubClient } =
    await import(moduleUrl);

const require = createRequire(
    resolve(root, "apps/bridge/package.json")
);

const { WebSocketServer } =
    require("ws");

function envelope(type, payload) {
    return {
        metadata: {
            message_id: randomUUID(),
            message_type: type,
            message_timestamp:
                new Date().toISOString()
        },
        payload
    };
}

function session(
    id,
    reconnectUrl = null
) {
    return {
        id,
        status: "connected",
        connected_at:
            new Date().toISOString(),

        keepalive_timeout_seconds: 30,

        reconnect_url: reconnectUrl
    };
}

function send(
    socket,
    type,
    payload
) {
    socket.send(
        JSON.stringify(
            envelope(type, payload)
        )
    );
}

async function until(
    predicate,
    label,
    timeout = 4000
) {
    const start = Date.now();

    while (!predicate()) {
        if (
            Date.now() - start > timeout
        ) {
            throw new Error(
                `Timeout: ${label}`
            );
        }

        await sleep(20);
    }
}

async function makeServer() {
    const server = new WebSocketServer({
        host: "127.0.0.1",
        port: 0
    });

    await new Promise((ok, fail) => {
        server.once("listening", ok);
        server.once("error", fail);
    });

    const port =
        server.address().port;

    const sockets = [];

    server.on(
        "connection",
        socket => sockets.push(socket)
    );

    return {
        server,
        sockets,

        url:
            `ws://127.0.0.1:${port}/ws`,

        async close() {
            for (const socket of sockets) {
                socket.terminate();
            }

            await new Promise(ok => {
                server.close(ok);
            });
        }
    };
}

async function run() {
    process.env.NODE_ENV = "test";

    const main = await makeServer();
    const other = await makeServer();

    const welcomes = [];
    const notifications = [];
    const revocations = [];
    const errors = [];
    const connectionStates = [];

    const client = new EventSubClient({
        url: main.url,

        onWelcome: (
            id,
            reconnect
        ) => {
            welcomes.push({
                id,
                reconnect
            });
        },

        onNotification: msg => {
            notifications.push(msg);
        },

        onRevocation: msg => {
            revocations.push(msg);
        },

        onConnectionStateChange: connected => {
            connectionStates.push(connected);
        },

        onError: err => {
            errors.push(err.message);
        }
    });

    try {
        client.start();

        await until(
            () => main.sockets.length === 1,
            "first connection"
        );

        send(
            main.sockets[0],
            "session_welcome",
            {
                session: session(
                    "session-1"
                )
            }
        );

        await until(
            () => welcomes.length === 1,
            "welcome"
        );

        assert.deepEqual(
            welcomes[0],
            {
                id: "session-1",
                reconnect: false
            }
        );
        await until(
            () => connectionStates.includes(true),
            "connected state"
        );

        console.log(
            "PASS: Session welcome establishes session"
        );

        send(
            main.sockets[0],
            "session_keepalive",
            {}
        );

        await sleep(50);

        assert.equal(
            errors.length,
            0
        );

        console.log(
            "PASS: Keepalive is accepted"
        );

        const sub = {
            id: "sub-1",
            status: "enabled",
            type: "channel.chat.message",
            version: "1"
        };

        send(
            main.sockets[0],
            "notification",
            {
                subscription: sub,
                event: {
                    text: "Hello"
                }
            }
        );

        await until(
            () => notifications.length === 1,
            "notification"
        );

        assert.equal(
            notifications.length,
            1
        );

        console.log(
            "PASS: Notification is delivered once"
        );

        send(
            main.sockets[0],
            "revocation",
            {
                subscription: {
                    ...sub,
                    status:
                        "authorization_revoked"
                }
            }
        );

        await until(
            () => revocations.length === 1,
            "revocation"
        );

        console.log(
            "PASS: Revocation is delivered"
        );

        send(
            main.sockets[0],
            "session_reconnect",
            {
                session: session(
                    "session-1",
                    "wss://evil.example/ws"
                )
            }
        );

        await until(
            () => errors.some(
                s => s.includes(
                    "Untrusted"
                )
            ),
            "rejected URL"
        );

        assert.equal(
            other.sockets.length,
            0
        );

        assert.equal(
            main.sockets[0].readyState,
            1
        );

        console.log(
            "PASS: Untrusted reconnect URL is rejected without closing active session"
        );

        send(
            main.sockets[0],
            "session_reconnect",
            {
                session: session(
                    "session-1",
                    other.url
                )
            }
        );

        await until(
            () => other.sockets.length === 1,
            "candidate connection"
        );

        assert.equal(
            main.sockets[0].readyState,
            1
        );

        send(
            other.sockets[0],
            "session_welcome",
            {
                session: session(
                    "session-2"
                )
            }
        );

        await until(
            () => welcomes.length === 2,
            "handover welcome"
        );

        assert.deepEqual(
            welcomes[1],
            {
                id: "session-2",
                reconnect: true
            }
        );

        await until(
            () =>
                main.sockets[0].readyState !==
                1,
            "old connection closes"
        );

        console.log(
            "PASS: Planned handover preserves old session until new welcome"
        );

        other.sockets[0].terminate();

        await until(
            () => connectionStates.at(-1) === false,
            "disconnected state"
        );

        await until(
            () => main.sockets.length === 2,
            "automatic reconnect",
            5000
        );

        send(
            main.sockets[1],
            "session_welcome",
            {
                session: session(
                    "session-3"
                )
            }
        );

        await until(
            () => welcomes.length === 3,
            "new welcome"
        );
        await until(
            () => connectionStates.at(-1) === true,
            "reconnected state"
        );

        assert.deepEqual(
            welcomes[2],
            {
                id: "session-3",
                reconnect: false
            }
        );

        console.log(
            "PASS: Unexpected disconnect reconnects with a new session"
        );

        main.sockets[1].send(
            "not-json"
        );

        await until(
            () => errors.some(
                s =>
                    s.includes("JSON") ||
                    s.includes(
                        "Unexpected token"
                    )
            ),
            "invalid JSON"
        );

        await until(
            () =>
                main.sockets[1].readyState !==
                1,
            "invalid JSON closes socket"
        );

        console.log(
            "PASS: Invalid JSON closes the connection"
        );

        client.stop();
        await until(
            () => connectionStates.at(-1) === false,
            "stopped state"
        );

        const count =
            main.sockets.length;

        await sleep(1300);

        assert.equal(
            main.sockets.length,
            count
        );

        console.log(
            "PASS: Stop cancels reconnect attempts"
        );

        const rateLimitServer = await makeServer();
        const rateLimitErrors = [];
        const rateLimitStates = [];
        let rateLimitWelcomes = 0;
        const retryStartedAt = Date.now();
        const rateLimitClient = new EventSubClient({
            url: rateLimitServer.url,
            onWelcome() {
                rateLimitWelcomes++;
                if (rateLimitWelcomes === 1) {
                    const error = new Error(
                        "Twitch rate limit reached."
                    );
                    error.retryAfterMs = 1500;
                    throw error;
                }
            },
            onNotification() {},
            onRevocation() {},
            onStateChange: state => {
                rateLimitStates.push(state);
            },
            onError: error => {
                rateLimitErrors.push(error.message);
            }
        });

        try {
            rateLimitClient.start();
            await until(
                () => rateLimitServer.sockets.length === 1,
                "rate-limited initial connection"
            );
            send(
                rateLimitServer.sockets[0],
                "session_welcome",
                { session: session("rate-limit-1") }
            );
            await until(
                () =>
                    rateLimitServer.sockets[0].readyState !== 1,
                "rate-limited socket closes"
            );
            await until(
                () => rateLimitServer.sockets.length === 2,
                "retry after Twitch rate-limit reset",
                4000
            );

            assert.ok(Date.now() - retryStartedAt >= 1400);
            send(
                rateLimitServer.sockets[1],
                "session_welcome",
                { session: session("rate-limit-2") }
            );
            await until(
                () => rateLimitStates.includes("connected"),
                "connection recovers after rate-limit wait"
            );
            assert.equal(rateLimitWelcomes, 2);
            assert.ok(
                rateLimitErrors.includes(
                    "Twitch rate limit reached."
                )
            );
            console.log(
                "PASS: HTTP 429 retry honors rate-limit reset and backoff"
            );
        } finally {
            rateLimitClient.stop();
            await rateLimitServer.close();
        }

        console.log(
            "\nHKC EventSub session integration: 10/10 PASS"
        );
    } finally {
        client.stop();

        await other.close();
        await main.close();
    }
}

await run();