
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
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

const { TwitchTokenStore } = await loadCompiled(
    "auth/token-store"
);

const { TwitchOAuthError } = await loadCompiled(
    "auth/twitch-oauth-client"
);

const { EventSubSubscriptionManager } = await loadCompiled(
    "twitch/eventsub-subscription-manager"
);

function tokenRecord(id, expiresInMs = 3600000) {
    const now = Date.now();

    return {
        streamerId: id,
        twitchUserId: `twitch-${id}`,
        twitchLogin: `login_${id}`,
        accessToken: `access-${id}`,
        refreshToken: `refresh-${id}`,
        scopes: ["user:read:chat"],
        expiresAt: new Date(
            now + expiresInMs
        ).toISOString(),
        updatedAt: new Date(now).toISOString()
    };
}

function response(status, data) {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            "content-type": "application/json"
        }
    });
}

function successResponse(id) {
    return response(202, {
        data: [{
            id,
            status: "enabled",
            type: "channel.chat.message",
            version: "1"
        }]
    });
}

async function fixture(records = []) {
    const directory = await mkdtemp(
        join(tmpdir(), "hkc-eventsub-")
    );

    const file = join(directory, "tokens.enc");
    const key = randomBytes(32).toString("hex");
    const tokens = new TwitchTokenStore(file, key);

    await tokens.load();

    for (const record of records) {
        await tokens.save(record);
    }

    const calls = {
        requests: [],
        refreshes: [],
        validations: [],
        revocations: [],
        errors: []
    };

    let fetchHandler = async () =>
        successResponse("subscription-default");

    const oauth = {
        async refreshTokens(refreshToken) {
            calls.refreshes.push(refreshToken);

            return {
                accessToken: "access-refreshed",
                refreshToken: "refresh-refreshed",
                expiresIn: 3600,
                scopes: ["user:read:chat"]
            };
        },

        async validateToken(accessToken) {
            calls.validations.push(accessToken);
            const current = tokens.listStreamerIds().map(id => tokens.get(id)).find(
                record => record.accessToken === accessToken
            );
            if (current && Date.parse(current.expiresAt) <= Date.now()) {
                throw new TwitchOAuthError("http", 401);
            }

            return {
                userId: current?.twitchUserId ?? "twitch-alice",
                login: current?.twitchLogin ?? "login_alice",
                clientId: "test-client",
                scopes: ["user:read:chat"],
                expiresIn: 3600
            };
        },

        async revokeToken(accessToken) {
            calls.revocations.push(accessToken);
        }
    };

    const manager = new EventSubSubscriptionManager({
        clientId: "test-client",
        tokens,
        oauth,

        fetchImpl: async (url, options) => {
            calls.requests.push({
                url: String(url),
                options
            });

            return fetchHandler(url, options);
        },

        onError(failure) {
            calls.errors.push(failure);
        }
    });

    return {
        directory,
        file,
        key,
        tokens,
        manager,
        calls,

        setFetchHandler(handler) {
            fetchHandler = handler;
        },

        async cleanup() {
            await manager.close();
            await tokens.close();

            await rm(directory, {
                recursive: true,
                force: true
            });
        }
    };
}

test("01: Register chat subscription", async () => {
    const f = await fixture([
        tokenRecord("alice")
    ]);

    try {
        f.setFetchHandler(async () =>
            successResponse("sub-001")
        );

        const result = await f.manager.registerStreamer(
            "alice",
            "session-001"
        );

        assert.equal(result.subscriptionId, "sub-001");
        assert.equal(result.sessionId, "session-001");
        assert.equal(f.calls.requests.length, 1);

        const request = f.calls.requests[0];

        assert.equal(
            request.url,
            "https://api.twitch.tv/helix/eventsub/subscriptions"
        );

        assert.equal(request.options.method, "POST");

        const body = JSON.parse(request.options.body);

        assert.equal(body.type, "channel.chat.message");
        assert.equal(body.version, "1");
        assert.equal(
            body.condition.broadcaster_user_id,
            "twitch-alice"
        );
        assert.equal(
            body.condition.user_id,
            "twitch-alice"
        );
        assert.equal(
            body.transport.session_id,
            "session-001"
        );
    } finally {
        await f.cleanup();
    }
});

test("02: Refresh expired token after validation returns 401 and persist encrypted", async () => {
    const f = await fixture([
        tokenRecord("alice", -1000)
    ]);

    try {
        await f.manager.registerStreamer(
            "alice",
            "session-refresh"
        );

        assert.equal(f.calls.refreshes.length, 1);
        assert.deepEqual(f.calls.validations, ["access-alice", "access-refreshed"]);

        const updated = f.tokens.get("alice");

        assert.equal(
            updated.accessToken,
            "access-refreshed"
        );

        assert.equal(
            updated.refreshToken,
            "refresh-refreshed"
        );

        const encrypted = await readFile(f.file, "utf8");

        assert.equal(
            encrypted.includes("access-refreshed"),
            false
        );

        assert.equal(
            encrypted.includes("refresh-refreshed"),
            false
        );

        await f.tokens.flush();
    } finally {
        await f.cleanup();
    }
});

test("03: HTTP failures are rejected", async () => {
    for (const status of [401, 403, 429, 500]) {
        const f = await fixture([
            tokenRecord("alice")
        ]);

        try {
            f.setFetchHandler(async () =>
                response(status, {
                    error: "Test error",
                    status
                })
            );

            await assert.rejects(
                f.manager.registerStreamer(
                    "alice",
                    `session-${status}`
                ),
                new RegExp(`HTTP ${status}`)
            );

            assert.equal(
                f.manager.getRegistrations().length,
                0
            );
        } finally {
            await f.cleanup();
        }
    }
});

test("04: Accounts register against their own sessions", async () => {
    const f = await fixture([
        tokenRecord("alice"),
        tokenRecord("bob")
    ]);

    try {
        f.setFetchHandler(async (_url, options) => {
            const body = JSON.parse(options.body);

            if (
                body.condition.broadcaster_user_id ===
                "twitch-bob"
            ) {
                return response(403, {
                    error: "Forbidden"
                });
            }

            return successResponse("sub-alice");
        });

        await f.manager.onSessionWelcome(
            "alice",
            "session-alice",
            false
        );
        await assert.rejects(
            f.manager.onSessionWelcome(
                "bob",
                "session-bob",
                false
            ),
            /HTTP 403/
        );

        assert.equal(
            f.manager.getRegistrations()[0].sessionId,
            "session-alice"
        );
        assert.equal(
            f.manager.getChatStatus(
                "twitch-alice",
                true
            ).eventSubConnected,
            true
        );
        assert.deepEqual(
            f.calls.errors.map(failure => failure.streamerId),
            ["bob"]
        );
    } finally {
        await f.cleanup();
    }
});

test("05: Planned handover retains subscriptions", async () => {
    const f = await fixture([
        tokenRecord("alice")
    ]);

    try {
        await f.manager.onSessionWelcome(
            "alice",
            "session-original",
            false
        );
        await f.manager.onSessionWelcome(
            "alice",
            "session-handover",
            true
        );

        assert.equal(f.calls.requests.length, 1);

        const registrations =
            f.manager.getRegistrations();

        assert.equal(registrations.length, 1);
        assert.equal(
            registrations[0].sessionId,
            "session-handover"
        );
    } finally {
        await f.cleanup();
    }
});

test("06: New session recreates subscriptions", async () => {
    const f = await fixture([
        tokenRecord("alice")
    ]);

    try {
        let counter = 0;

        f.setFetchHandler(async () => {
            counter++;
            return successResponse(`sub-${counter}`);
        });

        await f.manager.onSessionWelcome(
            "alice",
            "session-old",
            false
        );
        await f.manager.onSessionWelcome(
            "alice",
            "session-new",
            false
        );

        assert.equal(f.calls.requests.length, 2);

        const registrations =
            f.manager.getRegistrations();

        assert.equal(registrations.length, 1);
        assert.equal(
            registrations[0].subscriptionId,
            "sub-2"
        );
    } finally {
        await f.cleanup();
    }
});

test("07: Duplicate registration is avoided", async () => {
    const f = await fixture([
        tokenRecord("alice")
    ]);

    try {
        const first = await f.manager.registerStreamer(
            "alice",
            "session-same"
        );

        const second = await f.manager.registerStreamer(
            "alice",
            "session-same"
        );

        assert.deepEqual(first, second);
        assert.equal(f.calls.requests.length, 1);
    } finally {
        await f.cleanup();
    }
});

test("Disconnect revokes Twitch token and removes active subscription", async () => {
    const alice = tokenRecord("alice");
    alice.twitchUserId = "1122334455";
    const f = await fixture([
        alice
    ]);

    try {
        f.setFetchHandler(async (_url, options) => {
            if (options.method === "DELETE") {
                return new Response(null, { status: 204 });
            }
            return successResponse("sub-disconnect");
        });

        await f.manager.onSessionWelcome(
            "alice",
            "session-disconnect",
            false
        );
        assert.deepEqual(
            f.manager.getChatStatus("1122334455", true),
            { authorized: true, eventSubConnected: true }
        );
        assert.equal(
            f.manager.isSubscriptionActive("sub-disconnect"),
            true
        );

        await f.manager.disconnectChatAuthorization("1122334455");

        assert.equal(f.tokens.get("alice"), null);
        assert.deepEqual(
            f.manager.getChatStatus("1122334455", true),
            { authorized: false, eventSubConnected: false }
        );
        assert.equal(
            f.manager.isSubscriptionActive("sub-disconnect"),
            false
        );
        assert.deepEqual(f.calls.revocations, ["access-alice"]);
        assert.equal(f.calls.requests[1].options.method, "DELETE");
        assert.equal(
            new URL(f.calls.requests[1].url).searchParams.get("id"),
            "sub-disconnect"
        );
    } finally {
        await f.cleanup();
    }
});

test("08: Shutdown rejects new registrations", async () => {
    const f = await fixture([
        tokenRecord("alice")
    ]);

    try {
        await f.manager.close();

        await assert.rejects(
            f.manager.registerStreamer(
                "alice",
                "session-after-close"
            ),
            /closed/
        );

        assert.equal(f.calls.requests.length, 0);
    } finally {
        await f.cleanup();
    }
});

test("09: Newly authorized streamer subscribes without a restart", async () => {
    const f = await fixture([
        tokenRecord("alice")
    ]);

    try {
        f.setFetchHandler(async (_url, options) => {
            const body = JSON.parse(options.body);
            return successResponse(
                body.condition.broadcaster_user_id === "twitch-bob"
                    ? "sub-bob"
                    : "sub-alice"
            );
        });

        await f.manager.onSessionWelcome(
            "alice",
            "session-alice",
            false
        );
        await f.tokens.save(tokenRecord("bob"));
        await f.manager.onSessionWelcome(
            "bob",
            "session-bob",
            false
        );

        assert.equal(f.calls.requests.length, 2);
        assert.ok(
            f.manager.getRegistrations().some(
                registration =>
                    registration.streamerId === "bob" &&
                    registration.sessionId === "session-bob"
            )
        );

        const revokedUserId = await f.manager.handleRevocation(
            "bob",
            "sub-bob",
            "authorization_revoked"
        );
        assert.deepEqual(revokedUserId, {
            twitchUserId: "twitch-bob",
            authorizationRevoked: true
        });
        assert.equal(f.tokens.get("bob"), null);
        assert.deepEqual(
            f.manager.getChatStatus("twitch-bob", true),
            { authorized: false, eventSubConnected: false }
        );
        assert.equal(
            f.manager.getRegistrations().some(
                registration => registration.streamerId === "bob"
            ),
            false
        );
    } finally {
        await f.cleanup();
    }
});
