import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
    mkdtemp,
    rm
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

process.env.NODE_ENV = "test";

const root = process.cwd();

async function loadCompiled(name) {
    const candidates = [
        resolve(root, `apps/bridge/dist/${name}.js`),
        resolve(root, `apps/bridge/dist/src/${name}.js`)
    ];

    const file = candidates.find(existsSync);
    if (!file) {
        throw new Error(
            `Compiled module missing: ${name}. Run npm run build.`
        );
    }

    return import(pathToFileURL(file).href);
}

const { TwitchTokenStore } = await loadCompiled("auth/token-store");
const { TwitchOAuthError } = await loadCompiled("auth/twitch-oauth-client");
const { TwitchTokenLifecycle } = await loadCompiled("auth/twitch-token-lifecycle");
const { EventSubClient } = await loadCompiled("twitch/eventsub-client");
const { EventSubSubscriptionManager } = await loadCompiled(
    "twitch/eventsub-subscription-manager"
);
const { EventSubConnectionManager } = await loadCompiled(
    "twitch/eventsub-connection-manager"
);

function tokenRecord(streamerId, twitchUserId, expiresInMs = 3600000) {
    const now = Date.now();
    return {
        streamerId,
        twitchUserId,
        twitchLogin: `login_${streamerId}`,
        accessToken: `access-${streamerId}`,
        refreshToken: `refresh-${streamerId}`,
        scopes: ["user:read:chat"],
        expiresAt: new Date(now + expiresInMs).toISOString(),
        updatedAt: new Date(now).toISOString()
    };
}

function jsonResponse(status, body) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" }
    });
}

function successResponse(subscriptionId) {
    return jsonResponse(202, {
        data: [{
            id: subscriptionId,
            status: "enabled",
            type: "channel.chat.message",
            version: "1"
        }]
    });
}

class FakeEventSubClient {
    constructor(options) {
        this.options = options;
        this.started = 0;
        this.connected = false;
        this.stopped = 0;
    }

    start() {
        this.started++;
        this.connecting = true;
        this.options.onStateChange?.("connecting");
    }

    stop() {
        this.stopped++;
        this.connecting = false;
        this.connected = false;
        this.options.onStateChange?.("stopped");
    }

    isConnected() {
        return this.connected;
    }

    async welcome(sessionId, handover = false) {
        await this.options.onWelcome(sessionId, handover);
        this.connecting = false;
        this.connected = true;
        this.options.onStateChange?.("connected");
    }

    async notify(subscriptionId, twitchUserId, messageId) {
        await this.options.onNotification({
            metadata: {
                message_id: messageId,
                message_timestamp: new Date().toISOString(),
                message_type: "notification"
            },
            payload: {
                subscription: {
                    id: subscriptionId,
                    status: "enabled",
                    type: "channel.chat.message",
                    version: "1"
                },
                event: {
                    broadcaster_user_id: twitchUserId,
                    message_id: messageId
                }
            }
        });
    }

    async revoke(subscriptionId, status) {
        await this.options.onRevocation({
            metadata: {
                message_id: `revocation-${subscriptionId}`,
                message_timestamp: new Date().toISOString(),
                message_type: "revocation"
            },
            payload: {
                subscription: {
                    id: subscriptionId,
                    status,
                    type: "channel.chat.message",
                    version: "1"
                }
            }
        });
    }
}

async function createFixture(records, fetchHandler, clientFactory, now = Date.now) {
    const directory = await mkdtemp(
        join(tmpdir(), "hkc-eventsub-multi-user-")
    );
    const tokenFile = join(directory, "tokens.enc");
    const encryptionKey = randomBytes(32).toString("hex");
    let tokens = new TwitchTokenStore(tokenFile, encryptionKey);
    await tokens.load();
    for (const record of records) await tokens.save(record);
    await tokens.close();
    tokens = new TwitchTokenStore(tokenFile, encryptionKey);
    await tokens.load();

    const calls = {
        requests: [],
        refreshes: [],
        validations: [],
        revocations: [],
        failures: [],
        notifications: [],
        revokedUsers: [],
        statuses: []
    };

    const oauth = {
        async refreshTokens(refreshToken) {
            calls.refreshes.push(refreshToken);
            const streamerId = refreshToken.replace("refresh-", "");
            return {
                accessToken: `access-refreshed-${streamerId}`,
                refreshToken: `refresh-refreshed-${streamerId}`,
                expiresIn: 3600,
                scopes: ["user:read:chat"]
            };
        },
        async validateToken(accessToken) {
            calls.validations.push(accessToken);
            const streamerId = accessToken
                .replace("access-refreshed-", "")
                .replace("access-", "");
            const record = records.find(
                item => item.streamerId === streamerId
            );
            const expiresIn = accessToken === record.accessToken
                ? Math.ceil((Date.parse(record.expiresAt) - now()) / 1000)
                : 3600;
            if (expiresIn <= 0) throw new TwitchOAuthError("http", 401);
            return {
                userId: record.twitchUserId,
                login: record.twitchLogin,
                clientId: "test-client",
                scopes: ["user:read:chat"],
                expiresIn
            };
        },
        async revokeToken(accessToken) {
            calls.revocations.push(accessToken);
        }
    };

    let connections = null;
    const lifecycle = new TwitchTokenLifecycle({
        clientId: "test-client",
        requiredScopes: ["user:read:chat"],
        tokens,
        oauth,
        now
    });
    const subscriptions = new EventSubSubscriptionManager({
        clientId: "test-client",
        tokens,
        oauth,
        lifecycle,
        fetchImpl: async (url, options) => {
            calls.requests.push({
                url: String(url),
                options
            });
            return fetchHandler(url, options);
        },
        onError(failure) {
            calls.failures.push(failure);
            connections?.markSubscriptionFailure(
                failure.twitchUserId
            );
        }
    });

    const clients = new Map();
    connections = new EventSubConnectionManager({
        subscriptions,
        createClient(streamerId, options) {
            if (clientFactory) {
                return clientFactory(streamerId, options, clients);
            }
            const client = new FakeEventSubClient(options);
            clients.set(streamerId, client);
            return client;
        },
        onNotification(streamerId, twitchUserId, notification) {
            calls.notifications.push({
                streamerId,
                twitchUserId,
                broadcasterUserId:
                    notification.payload.event.broadcaster_user_id,
                messageId:
                    notification.payload.event.message_id
            });
        },
        onAuthorizationRevoked(twitchUserId) {
            calls.revokedUsers.push(twitchUserId);
        },
        onStatusChange(snapshot) {
            calls.statuses.push(snapshot);
        }
    });

    return {
        directory,
        tokenFile,
        encryptionKey,
        tokens,
        lifecycle,
        subscriptions,
        connections,
        clients,
        calls,

        async cleanup() {
            connections.close();
            await subscriptions.close();
            await lifecycle.close();
            await tokens.close();
            await rm(directory, {
                recursive: true,
                force: true
            });
        }
    };
}

async function waitFor(predicate) {
    const deadline = Date.now() + 2000;
    while (!predicate()) {
        if (Date.now() >= deadline) {
            throw new Error("Timed out waiting for fixture state.");
        }
        await new Promise(resolve => setImmediate(resolve));
    }
}

test("Separate sessions restore tokens, route messages, and isolate revocation", async () => {
    const records = [
        tokenRecord("alice", "1111", -1000),
        tokenRecord("bob", "2222")
    ];
    const f = await createFixture(records, async (_url, options) => {
        const body = JSON.parse(options.body);
        const twitchUserId = body.condition.broadcaster_user_id;
        return successResponse(`subscription-${twitchUserId}`);
    });

    try {
        assert.equal(
            f.tokens.get("alice").accessToken,
            "access-alice"
        );
        assert.equal(
            f.tokens.get("bob").accessToken,
            "access-bob"
        );
        f.connections.startAuthorizedAccounts();
        await waitFor(() => f.clients.size === 2);

        const aliceClient = f.clients.get("alice");
        const bobClient = f.clients.get("bob");
        assert.ok(aliceClient);
        assert.ok(bobClient);
        assert.equal(aliceClient.started, 1);
        assert.equal(bobClient.started, 1);

        await aliceClient.welcome("session-alice");
        await bobClient.welcome("session-bob");

        assert.deepEqual(
            f.calls.requests.map(call => ({
                sessionId: JSON.parse(call.options.body)
                    .transport.session_id,
                userId: JSON.parse(call.options.body)
                    .condition.broadcaster_user_id,
                accessToken: call.options.headers.Authorization
            })).sort((left, right) => left.userId.localeCompare(right.userId)),
            [
                {
                    sessionId: "session-alice",
                    userId: "1111",
                    accessToken: "Bearer access-refreshed-alice"
                },
                {
                    sessionId: "session-bob",
                    userId: "2222",
                    accessToken: "Bearer access-bob"
                }
            ]
        );
        assert.deepEqual(f.calls.refreshes, ["refresh-alice"]);
        assert.deepEqual(f.calls.validations.sort(), [
            "access-alice",
            "access-bob",
            "access-refreshed-alice"
        ]);
        assert.equal(f.connections.getStatus("1111"), "connected");
        assert.equal(f.connections.getStatus("2222"), "connected");

        await aliceClient.notify(
            "subscription-1111",
            "1111",
            "message-alice"
        );
        await bobClient.notify(
            "subscription-2222",
            "2222",
            "message-bob"
        );
        assert.deepEqual(
            f.calls.notifications.map(item => [
                item.streamerId,
                item.twitchUserId,
                item.broadcasterUserId
            ]),
            [
                ["alice", "1111", "1111"],
                ["bob", "2222", "2222"]
            ]
        );
        const aliceStatus = f.calls.statuses.findLast(
            status => status.twitchUserId === "1111"
        );
        assert.equal(aliceStatus.connected, true);
        assert.equal(aliceStatus.status, "connected");
        assert.ok(Date.parse(aliceStatus.lastEventAt) <= Date.parse(aliceStatus.timestamp));
        assert.equal(aliceStatus.authorizationRequiredReason, null);

        await aliceClient.welcome("session-alice-handover", true);
        assert.equal(
            f.subscriptions.getRegistrations().find(
                item => item.streamerId === "alice"
            ).sessionId,
            "session-alice-handover"
        );
        assert.equal(
            f.subscriptions.getRegistrations().find(
                item => item.streamerId === "bob"
            ).sessionId,
            "session-bob"
        );
        assert.equal(f.calls.requests.length, 2);
        assert.equal(f.connections.getStatus("2222"), "connected");

        f.connections.ensureAccount("alice");
        assert.equal(f.clients.size, 2);
        assert.equal(aliceClient.started, 1);

        await aliceClient.revoke(
            "subscription-1111",
            "authorization_revoked"
        );
        assert.equal(f.tokens.get("alice"), null);
        assert.notEqual(f.tokens.get("bob"), null);
        assert.equal(f.connections.getStatus("1111"), "revoked");
        assert.equal(f.connections.getStatus("2222"), "connected");
        assert.deepEqual(f.calls.revokedUsers, ["1111"]);
        assert.equal(
            f.calls.statuses.findLast(status => status.twitchUserId === "1111")
                .authorizationRequiredReason,
            "authorization_revoked"
        );
        assert.equal(
            f.subscriptions.isSubscriptionActive(
                "subscription-2222",
                "bob"
            ),
            true
        );
    } finally {
        await f.cleanup();
    }
});

test("Disconnecting one account leaves the other session and subscription active", async () => {
    const records = [
        tokenRecord("alice", "1111"),
        tokenRecord("bob", "2222")
    ];
    const f = await createFixture(records, async (_url, options) => {
        if (options.method === "DELETE") {
            return new Response(null, { status: 204 });
        }
        const body = JSON.parse(options.body);
        return successResponse(
            `subscription-${body.condition.broadcaster_user_id}`
        );
    });

    try {
        f.connections.startAuthorizedAccounts();
        await waitFor(() => f.clients.size === 2);
        await f.clients.get("alice").welcome("session-alice");
        await f.clients.get("bob").welcome("session-bob");

        await f.connections.disconnectChatAuthorization("1111");

        assert.equal(f.connections.getStatus("1111"), "revoked");
        assert.equal(f.connections.getStatus("2222"), "connected");
        assert.equal(f.tokens.get("alice"), null);
        assert.notEqual(f.tokens.get("bob"), null);
        assert.equal(
            f.subscriptions.isSubscriptionActive(
                "subscription-2222",
                "bob"
            ),
            true
        );
        assert.equal(
            f.calls.requests.filter(
                call => call.options.method === "DELETE"
            ).length,
            1
        );
        assert.deepEqual(f.calls.revocations, ["access-alice"]);
    } finally {
        await f.cleanup();
    }
});

test("Disconnect waits for an in-flight registration and removes its subscription", async () => {
    let finishCreate;
    let requestStarted;
    const createStarted = new Promise(resolve => {
        requestStarted = resolve;
    });
    const createResponse = new Promise(resolve => {
        finishCreate = resolve;
    });
    const f = await createFixture(
        [tokenRecord("alice", "1111")],
        async (_url, options) => {
            if (options.method === "DELETE") {
                return new Response(null, { status: 204 });
            }
            requestStarted();
            return createResponse;
        }
    );

    try {
        f.connections.startAuthorizedAccounts();
        await waitFor(() => f.clients.size === 1);
        const welcome = f.clients.get("alice")
            .welcome("session-alice")
            .catch(error => error);
        await createStarted;

        const disconnect =
            f.connections.disconnectChatAuthorization("1111");
        finishCreate(
            successResponse("subscription-in-flight")
        );
        await welcome;
        await disconnect;

        assert.equal(f.tokens.get("alice"), null);
        assert.equal(
            f.subscriptions.getRegistrations().length,
            0
        );
        assert.deepEqual(
            f.calls.requests
                .filter(call => call.options.method === "DELETE")
                .map(call => new URL(call.url).searchParams.get("id")),
            ["subscription-in-flight"]
        );
    } finally {
        await f.cleanup();
    }
});

test("A Twitch subscription failure is structured and isolated to its account", async () => {
    const records = [
        tokenRecord("alice", "1111"),
        tokenRecord("bob", "2222")
    ];
    const f = await createFixture(records, async (_url, options) => {
        const body = JSON.parse(options.body);
        if (body.condition.broadcaster_user_id === "1111") {
            return jsonResponse(400, {
                error: "Bad Request",
                status: 400,
                message:
                    "The WebSocket session already has subscriptions that a different user created."
            });
        }
        return successResponse("subscription-2222");
    });

    try {
        f.connections.startAuthorizedAccounts();
        await waitFor(() => f.clients.size === 2);
        await assert.rejects(
            f.clients.get("alice").welcome("session-alice"),
            /Twitch rejected the subscription request\./
        );
        await f.clients.get("bob").welcome("session-bob");

        assert.equal(
            f.connections.getStatus("1111"),
            "subscription_failed"
        );
        assert.equal(f.connections.getStatus("2222"), "connected");
        assert.deepEqual(f.calls.failures, [{
            streamerId: "alice",
            twitchUserId: "1111",
            httpStatus: 400,
            message: "Twitch rejected the subscription request.",
            subscriptionType: "channel.chat.message",
            category: "validation"
        }]);
        assert.equal(
            JSON.stringify(f.calls.failures).includes("access-alice"),
            false
        );
        assert.equal(
            JSON.stringify(f.calls.failures).includes("refresh-alice"),
            false
        );

        await f.clients.get("bob").notify(
            "subscription-2222",
            "2222",
            "message-bob"
        );
        assert.deepEqual(f.calls.notifications, [{
            streamerId: "bob",
            twitchUserId: "2222",
            broadcasterUserId: "2222",
            messageId: "message-bob"
        }]);
    } finally {
        await f.cleanup();
    }
});

test("HTTP 429 exposes Twitch rate-limit reset for bounded retry backoff", async () => {
    const records = [
        tokenRecord("alice", "1111"),
        tokenRecord("bob", "2222")
    ];
    const resetAt = Math.ceil((Date.now() + 2500) / 1000);
    const f = await createFixture(records, async (_url, options) => {
        const body = JSON.parse(options.body);
        if (body.condition.broadcaster_user_id === "1111") {
            return new Response(JSON.stringify({
                message: "Too Many Requests"
            }), {
                status: 429,
                headers: {
                    "content-type": "application/json",
                    "ratelimit-reset": String(resetAt)
                }
            });
        }
        return successResponse("subscription-2222");
    });

    try {
        f.connections.startAuthorizedAccounts();
        await waitFor(() => f.clients.size === 2);
        await assert.rejects(
            f.clients.get("alice").welcome("session-alice"),
            /HTTP 429/
        );
        await f.clients.get("bob").welcome("session-bob");

        assert.equal(f.calls.failures[0].httpStatus, 429);
        assert.equal(f.calls.failures[0].category, "rate_limit");
        assert.ok(f.calls.failures[0].retryAfterMs >= 1000);
        assert.ok(f.calls.failures[0].retryAfterMs <= 4000);
        assert.equal(f.connections.getStatus("2222"), "connected");
    } finally {
        await f.cleanup();
    }
});

test("Four authorized users keep independent regular sessions", async () => {
    const records = ["alice", "bob", "carol", "dave"].map(
        (name, index) => tokenRecord(name, `${index + 1001}`)
    );
    const f = await createFixture(records, async (_url, options) => {
        if (options.method === "DELETE") {
            return new Response(null, { status: 204 });
        }
        const body = JSON.parse(options.body);
        return successResponse(
            `subscription-${body.condition.broadcaster_user_id}`
        );
    });

    try {
        f.connections.startAuthorizedAccounts();
        await waitFor(() => f.clients.size === 2);
        await f.clients.get("alice").welcome("session-alice");
        await waitFor(() => f.clients.size === 3);
        await f.clients.get("bob").welcome("session-bob");
        await waitFor(() => f.clients.size === 4);
        await f.clients.get("carol").welcome("session-carol");
        await f.clients.get("dave").welcome("session-dave");

        assert.deepEqual(
            records.map(record =>
                f.connections.getStatus(record.twitchUserId)
            ),
            ["connected", "connected", "connected", "connected"]
        );
        assert.equal(f.subscriptions.getRegistrations().length, 4);

        await f.connections.disconnectChatAuthorization("1001");
        assert.equal(f.connections.getStatus("1001"), "revoked");
        assert.equal(f.subscriptions.getRegistrations().length, 3);
        for (const userId of ["1002", "1003", "1004"]) {
            assert.equal(f.connections.getStatus(userId), "connected");
        }
    } finally {
        await f.cleanup();
    }
});

test("Ten users connect with per-account tokens and bounded startup concurrency", async () => {
    const records = Array.from({ length: 10 }, (_, index) =>
        tokenRecord(`streamer-${index}`, `${2000 + index}`, index === 0 ? -1000 : 3600000)
    );
    const f = await createFixture(records, async (_url, options) => {
        const body = JSON.parse(options.body);
        return successResponse(
            `subscription-${body.condition.broadcaster_user_id}`
        );
    });

    try {
        f.connections.startAuthorizedAccounts();
        f.connections.ensureAccount("streamer-0");
        await waitFor(() => f.clients.size === 2);
        assert.equal(
            [...f.clients.values()].filter(client => client.connecting).length,
            2
        );
        assert.deepEqual(f.calls.refreshes, ["refresh-streamer-0"]);

        for (const record of records) {
            await waitFor(() => f.clients.has(record.streamerId));
            const client = f.clients.get(record.streamerId);
            assert.equal(client.started, 1);
            await client.welcome(`session-${record.streamerId}`);
            assert.ok(
                [...f.clients.values()].filter(
                    item => item.connecting
                ).length <= 2
            );
        }

        assert.equal(f.clients.size, 10);
        assert.equal(f.subscriptions.getRegistrations().length, 10);
        for (const record of records) {
            assert.equal(
                f.connections.getStatus(record.twitchUserId),
                "connected"
            );
        }

        const requests = f.calls.requests.map(call => ({
            accessToken: call.options.headers.Authorization,
            body: JSON.parse(call.options.body)
        }));
        assert.equal(requests.length, 10);
        for (const { accessToken, body } of requests) {
            const owner = records.find(record =>
                record.twitchUserId ===
                body.condition.broadcaster_user_id
            );
            assert.ok(owner);
            assert.equal(
                accessToken,
                `Bearer ${
                    owner.streamerId === "streamer-0"
                        ? "access-refreshed-streamer-0"
                        : `access-${owner.streamerId}`
                }`
            );
            assert.equal(
                body.transport.session_id,
                `session-${owner.streamerId}`
            );
        }

        f.connections.ensureAccount("streamer-0");
        assert.equal(f.clients.size, 10);
        assert.equal(f.clients.get("streamer-0").started, 1);
    } finally {
        await f.cleanup();
    }
});

test("A failed client start releases startup capacity for other accounts", async () => {
    const records = [
        tokenRecord("broken", "3001"),
        tokenRecord("working", "3002"),
        tokenRecord("queued", "3003")
    ];
    const f = await createFixture(
        records,
        async (_url, options) => {
            const body = JSON.parse(options.body);
            return successResponse(
                `subscription-${body.condition.broadcaster_user_id}`
            );
        },
        (streamerId, options, clients) => {
            if (streamerId === "broken") {
                throw new Error("Simulated client construction failure.");
            }
            const client = new FakeEventSubClient(options);
            clients.set(streamerId, client);
            return client;
        }
    );

    try {
        f.connections.startAuthorizedAccounts();
        await waitFor(() => f.clients.size === 2);
        assert.equal(f.connections.getStatus("3001"), "subscription_failed");
        await f.clients.get("working").welcome("session-working");
        await f.clients.get("queued").welcome("session-queued");
        assert.equal(f.connections.getStatus("3002"), "connected");
        assert.equal(f.connections.getStatus("3003"), "connected");
    } finally {
        await f.cleanup();
    }
});

test("Transient preparation honors retry delay and terminal authorization stops recovery", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let attempts = 0;
    let client;
    const identity = { streamerId: "alice", twitchUserId: "1111" };
    const connections = new EventSubConnectionManager({
        subscriptions: {
            getAccountIdentity: () => identity,
            async prepareAccount() {
                if (++attempts === 1) {
                    throw Object.assign(new Error("Temporary Twitch outage."), {
                        retryAfterMs: 8000
                    });
                }
            },
            async onSessionWelcome() {}
        },
        createClient(_, options) {
            client = new FakeEventSubClient(options);
            return client;
        },
        onNotification() {}
    });

    try {
        connections.ensureAccount("alice");
        await waitFor(() => connections.getStatus("1111") === "subscription_failed");
        t.mock.timers.tick(7999);
        assert.equal(attempts, 1);
        t.mock.timers.tick(1);
        await waitFor(() => client?.started === 1);
        assert.equal(attempts, 2);
        await client.welcome("recovered");
        assert.equal(connections.getStatus("1111"), "connected");

        client.options.onStateChange("retry_exhausted", 25000);
        connections.markAuthorizationRequired("1111", "invalid_refresh_token");
        t.mock.timers.tick(60000);
        assert.equal(attempts, 2);
        assert.equal(client.stopped, 1);
        assert.equal(connections.getSnapshot()[0].authorizationRequiredReason, "invalid_refresh_token");
        assert.equal(connections.getStatus("1111"), "revoked");
    } finally {
        connections.close();
    }
});

test("Manual re-link replaces only the affected connection and ignores stale callbacks", async () => {
    const f = await createFixture([
        tokenRecord("alice", "1111"),
        tokenRecord("bob", "2222")
    ], async (_url, options) => {
        const { session_id } = JSON.parse(options.body).transport;
        return successResponse(`subscription-${session_id}`);
    });

    try {
        f.connections.startAuthorizedAccounts();
        await waitFor(() => f.clients.size === 2);
        const oldAlice = f.clients.get("alice");
        const bob = f.clients.get("bob");
        await oldAlice.welcome("old-alice");
        await bob.welcome("bob");

        f.connections.restartAccount("alice");
        await waitFor(() => f.clients.get("alice") !== oldAlice);
        const newAlice = f.clients.get("alice");
        await newAlice.welcome("new-alice");
        await oldAlice.revoke("subscription-new-alice", "authorization_revoked");
        await oldAlice.notify("subscription-new-alice", "1111", "stale");
        oldAlice.options.onStateChange("retry_exhausted");
        await newAlice.notify("subscription-new-alice", "1111", "new");

        assert.equal(oldAlice.stopped, 1);
        assert.equal(bob.stopped, 0);
        assert.equal(f.connections.getStatus("1111"), "connected");
        assert.equal(f.connections.getStatus("2222"), "connected");
        assert.deepEqual(f.calls.notifications.map(item => item.messageId), ["new"]);
        assert.deepEqual(f.calls.revokedUsers, []);
    } finally {
        await f.cleanup();
    }
});

test("Access expiry and rotation preserve a live socket, then reconnect uses the rotated token", async () => {
    const require = createRequire(resolve(root, "apps/bridge/package.json"));
    const { WebSocketServer } = require("ws");
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    const sockets = [];
    let f;

    try {
        await new Promise((resolve, reject) => {
            server.once("listening", resolve);
            server.once("error", reject);
        });
        server.on("connection", socket => sockets.push(socket));
        const url = `ws://127.0.0.1:${server.address().port}/ws`;
        const alice = tokenRecord("alice", "1111", 10000);
        let now = Date.parse(alice.updatedAt);
        f = await createFixture(
            [alice],
            async (_url, options) => {
                const { session_id } = JSON.parse(options.body).transport;
                return successResponse(`subscription-${session_id}`);
            },
            (_streamerId, options) => new EventSubClient({ ...options, url }),
            () => now
        );

        function send(socket, id, type, payload) {
            socket.send(JSON.stringify({
                metadata: {
                    message_id: id,
                    message_type: type,
                    message_timestamp: new Date(now).toISOString()
                },
                payload
            }));
        }

        function welcome(socket, id) {
            send(socket, `welcome-${id}`, "session_welcome", {
                session: {
                    id,
                    status: "connected",
                    connected_at: new Date(now).toISOString(),
                    keepalive_timeout_seconds: 30,
                    reconnect_url: null
                }
            });
        }

        function notify(socket, sessionId, messageId) {
            send(socket, `envelope-${messageId}`, "notification", {
                subscription: {
                    id: `subscription-${sessionId}`,
                    status: "enabled",
                    type: "channel.chat.message",
                    version: "1"
                },
                event: {
                    broadcaster_user_id: "1111",
                    message_id: messageId
                }
            });
        }

        f.connections.startAuthorizedAccounts();
        await waitFor(() => sockets.length === 1);
        welcome(sockets[0], "initial");
        await waitFor(() => f.connections.getStatus("1111") === "connected");
        now += 11000;
        notify(sockets[0], "initial", "after-access-expiry");
        await waitFor(() => f.calls.notifications.length === 1);

        await f.lifecycle.maintain();
        assert.deepEqual(f.calls.refreshes, ["refresh-alice"]);
        assert.equal(f.connections.getStatus("1111"), "connected");
        assert.equal(f.connections.getChatStatus("1111").eventSubConnected, true);
        assert.equal(sockets[0].readyState, 1);
        notify(sockets[0], "initial", "after-rotation");
        await waitFor(() => f.calls.notifications.length === 2);

        sockets[0].terminate();
        await waitFor(() => sockets.length === 2);
        welcome(sockets[1], "reconnected");
        await waitFor(() => f.connections.getStatus("1111") === "connected");
        notify(sockets[1], "reconnected", "after-reconnect");
        await waitFor(() => f.calls.notifications.length === 3);
        assert.deepEqual(f.calls.requests.map(call => call.options.headers.Authorization), [
            "Bearer access-alice",
            "Bearer access-refreshed-alice"
        ]);
        assert.deepEqual(f.calls.notifications.map(item => item.messageId), [
            "after-access-expiry",
            "after-rotation",
            "after-reconnect"
        ]);
    } finally {
        await f?.cleanup();
        for (const socket of sockets) socket.terminate();
        await new Promise(resolve => server.close(resolve));
    }
});
