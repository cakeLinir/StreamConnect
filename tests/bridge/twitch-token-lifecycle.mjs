import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { WebSocketServer } from "ws";

import { TwitchTokenStore } from "../../apps/bridge/dist/auth/token-store.js";
import { TwitchOAuthClient } from "../../apps/bridge/dist/auth/twitch-oauth-client.js";
import { TwitchTokenLifecycle } from "../../apps/bridge/dist/auth/twitch-token-lifecycle.js";
import { EventSubClient } from "../../apps/bridge/dist/twitch/eventsub-client.js";
import { EventSubConnectionManager } from "../../apps/bridge/dist/twitch/eventsub-connection-manager.js";
import { EventSubSubscriptionManager } from "../../apps/bridge/dist/twitch/eventsub-subscription-manager.js";

const START = Date.parse("2026-11-28T10:00:00.000Z");
const MINUTE = 60_000;
const CLIENT_ID = "fixture-client";
const SCOPES = ["user:read:chat"];

function grant(streamerId, twitchUserId, lifetime = 60 * MINUTE) {
    return {
        streamerId,
        twitchUserId,
        twitchLogin: streamerId,
        accessToken: `fixture-existing-access-${streamerId}`,
        refreshToken: `fixture-existing-refresh-${streamerId}`,
        scopes: SCOPES,
        expiresAt: new Date(START + lifetime).toISOString(),
        updatedAt: new Date(START).toISOString()
    };
}

function validation(record, expiresIn = 3600, overrides = {}) {
    return Response.json({
        client_id: CLIENT_ID,
        user_id: record.twitchUserId,
        login: record.twitchLogin,
        scopes: SCOPES,
        expires_in: expiresIn,
        ...overrides
    });
}

function rotated(record, suffix) {
    return {
        ...record,
        accessToken: `fixture-rotated-access-${record.streamerId}-${suffix}`,
        refreshToken: `fixture-rotated-refresh-${record.streamerId}-${suffix}`
    };
}

function issue(record, expiresIn = 3600) {
    return Response.json({
        access_token: record.accessToken,
        refresh_token: record.refreshToken,
        scope: SCOPES,
        expires_in: expiresIn,
        token_type: "bearer"
    });
}

function reject(status, message = "Fixture request failed", headers) {
    return Response.json({ status, message }, { status, headers });
}

async function fixture(t, records, handlers) {
    const directory = await mkdtemp(join(tmpdir(), "streamconnect-token-lifecycle-"));
    const tokenFile = join(directory, "tokens.enc");
    const key = randomBytes(32).toString("hex");
    const clock = { now: START };
    const validations = [];
    const refreshes = [];
    const statuses = [];
    const authorizationFailures = [];
    const subscriptions = new Set();

    const oauth = new TwitchOAuthClient({
        clientId: CLIENT_ID,
        clientSecret: "fixture-client-secret",
        redirectUri: "http://localhost:3003/bridge/auth/twitch/callback",
        scopes: SCOPES,
        fetchImpl: async (url, request) => {
            if (url === "https://id.twitch.tv/oauth2/validate") {
                assert.equal(request.method, "GET");
                const token = request.headers.Authorization.replace(/^OAuth /, "");
                validations.push(token);
                return handlers.validate(token, clock.now);
            }
            assert.equal(url, "https://id.twitch.tv/oauth2/token");
            assert.equal(request.method, "POST");
            const body = new URLSearchParams(request.body);
            assert.equal(body.get("grant_type"), "refresh_token");
            const token = body.get("refresh_token");
            refreshes.push(token);
            return handlers.refresh(token);
        }
    });

    let tokens;
    let lifecycle;
    const startup = Promise.withResolvers();

    async function open() {
        tokens = new TwitchTokenStore(tokenFile, key);
        await tokens.load();
        lifecycle = new TwitchTokenLifecycle({
            tokens,
            oauth,
            clientId: CLIENT_ID,
            requiredScopes: SCOPES,
            now: () => clock.now,
            onStatus(status) {
                statuses.push(status);
                startup.resolve(status);
            },
            onAuthorizationRequired(twitchUserId, reason) {
                authorizationFailures.push({ twitchUserId, reason });
            }
        });
    }

    t.after(async () => {
        await Promise.allSettled([...subscriptions].map(manager => manager.close()));
        await lifecycle?.close();
        await tokens?.close();
        await rm(directory, { recursive: true, force: true });
    });
    await open();
    for (const record of records) await tokens.save(record);

    return {
        clock, tokenFile, validations, refreshes, statuses, authorizationFailures, startup,
        get lifecycle() { return lifecycle; },
        get tokens() { return tokens; },
        async restart() {
            await lifecycle.close();
            await tokens.close();
            await open();
        },
        subscriptionManager(fetchImpl) {
            const manager = new EventSubSubscriptionManager({
                clientId: CLIENT_ID, lifecycle, oauth, tokens, fetchImpl
            });
            subscriptions.add(manager);
            return manager;
        }
    };
}

test("Validates on startup and at 55 minutes, rotates on expiry and reuses the encrypted refresh after restart", { timeout: 8000 }, async t => {
    const original = grant("alice", "1001", 57 * MINUTE);
    const first = rotated(original, "first");
    const second = rotated(original, "second");
    const known = new Map([original, first, second].map(record => [record.accessToken, record]));
    let firstRejected = false;
    const f = await fixture(t, [original], {
        validate(token, now) {
            if (token === original.accessToken) {
                const remaining = Math.ceil((Date.parse(original.expiresAt) - now) / 1000);
                return remaining > 0 ? validation(original, remaining) : reject(401);
            }
            if (token === first.accessToken && firstRejected) return reject(401);
            assert.ok(known.has(token));
            return validation(known.get(token), 1800);
        },
        refresh(token) {
            if (token === original.refreshToken) return issue(first, 3600);
            assert.equal(token, first.refreshToken);
            return issue(second);
        }
    });

    f.lifecycle.start();
    assert.equal((await f.startup.promise).lastValidatedAt, new Date(START).toISOString());
    f.clock.now += 55 * MINUTE - 1;
    await f.lifecycle.maintain();
    assert.equal(f.validations.length, 1);
    f.clock.now++;
    await f.lifecycle.maintain();
    assert.equal(f.validations.length, 2);
    assert.equal(f.refreshes.length, 0);

    f.clock.now += 2 * MINUTE;
    await f.lifecycle.maintain();
    assert.deepEqual(f.validations, [original.accessToken, original.accessToken, original.accessToken, first.accessToken]);
    assert.deepEqual(f.refreshes, [original.refreshToken]);
    const refreshStatus = f.statuses.at(-1);
    const expiry = new Date(f.clock.now + 30 * MINUTE).toISOString();
    assert.equal(refreshStatus.status, "refreshed");
    assert.equal(refreshStatus.refreshResult, "succeeded");
    assert.equal(refreshStatus.lastRefreshedAt, new Date(f.clock.now).toISOString());
    assert.equal(refreshStatus.expiresAt, expiry);
    const onDisk = await readFile(f.tokenFile, "utf8");
    assert.equal(JSON.parse(onDisk).version, 1);
    assert.ok(!onDisk.includes(first.accessToken) && !onDisk.includes(first.refreshToken));
    assert.ok(!JSON.stringify(f.statuses).includes(first.accessToken));

    await f.restart();
    assert.equal(f.tokens.get(original.streamerId).expiresAt, expiry);
    assert.equal(f.tokens.get(original.streamerId).refreshToken, first.refreshToken);
    assert.equal((await f.lifecycle.getToken(original.streamerId)).accessToken, first.accessToken);
    firstRejected = true;
    f.clock.now += 30 * MINUTE;
    assert.equal((await f.lifecycle.getToken(original.streamerId)).accessToken, second.accessToken);
    assert.deepEqual(f.refreshes, [original.refreshToken, first.refreshToken]);
});

test("Joins concurrent refresh requests for one grant and refreshes a different account independently", { timeout: 8000 }, async t => {
    const alice = grant("alice", "1001");
    const bob = grant("bob", "2002");
    const aliceNext = rotated(alice, "next");
    const bobNext = rotated(bob, "next");
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const f = await fixture(t, [alice, bob], {
        validate(token) {
            if (token === aliceNext.accessToken) return validation(aliceNext);
            if (token === bobNext.accessToken) return validation(bobNext);
            return reject(401);
        },
        async refresh(token) {
            if (token === alice.refreshToken) {
                entered.resolve();
                await release.promise;
                return issue(aliceNext);
            }
            assert.equal(token, bob.refreshToken);
            return issue(bobNext);
        }
    });

    const first = f.lifecycle.getToken(alice.streamerId);
    const joined = Promise.all([
        first,
        f.lifecycle.getToken(alice.streamerId),
        f.lifecycle.getToken(alice.streamerId, alice)
    ]);
    const observedJoin = joined.catch(() => undefined);
    try {
        await entered.promise;
        assert.equal((await f.lifecycle.getToken(bob.streamerId)).accessToken, bobNext.accessToken);
        assert.equal(f.tokens.get(alice.streamerId).accessToken, alice.accessToken);
    } finally {
        release.resolve();
        await observedJoin;
    }
    for (const result of await joined) assert.equal(result.accessToken, aliceNext.accessToken);
    assert.deepEqual(f.refreshes, [alice.refreshToken, bob.refreshToken]);
    assert.equal(f.tokens.get(bob.streamerId).refreshToken, bobNext.refreshToken);
});

test("Honors Retry-After and bounds network retries before the next maintenance attempt", { timeout: 8000 }, async t => {
    const original = grant("alice", "1001");
    const next = rotated(original, "next");
    let attempt = 0;
    const f = await fixture(t, [original], {
        validate(token) {
            return token === original.accessToken ? reject(401) : validation(next);
        },
        refresh() {
            attempt++;
            if (attempt === 1) return reject(429, "Slow down", { "Retry-After": "90" });
            if (attempt <= 4) throw new Error("Synthetic connection reset");
            return issue(next);
        }
    });

    await assert.rejects(f.lifecycle.getToken(original.streamerId), { httpStatus: 429 });
    assert.equal(f.statuses.at(-1).nextAttemptAt, new Date(START + 90_000).toISOString());
    f.clock.now += 89_999;
    await assert.rejects(f.lifecycle.getToken(original.streamerId), /temporarily unavailable/);
    assert.equal(attempt, 1);
    f.clock.now++;
    await assert.rejects(f.lifecycle.getToken(original.streamerId), { reason: "network" });
    assert.equal(attempt, 4);
    assert.equal(f.statuses.at(-1).nextAttemptAt, new Date(START + 150_000).toISOString());
    assert.equal(f.lifecycle.isAuthorized(f.tokens.get(original.streamerId)), true);
    assert.deepEqual(f.authorizationFailures, []);
    f.clock.now += MINUTE;
    await f.lifecycle.maintain();
    assert.equal(attempt, 5);
    assert.equal(f.tokens.get(original.streamerId).refreshToken, next.refreshToken);
});

test("Invalid refresh and explicit EventSub authorization revocation remove only the respective grants", { timeout: 8000 }, async t => {
    const invalid = grant("invalid", "1001");
    const revoked = grant("revoked", "2002");
    const retained = grant("retained", "3003");
    const f = await fixture(t, [invalid, revoked, retained], {
        validate(token) {
            if (token === invalid.accessToken) return reject(401);
            return validation(token === revoked.accessToken ? revoked : retained);
        },
        refresh(token) {
            assert.equal(token, invalid.refreshToken);
            return reject(400, "Invalid refresh token");
        }
    });
    await assert.rejects(f.lifecycle.getToken(invalid.streamerId), { reason: "invalid_refresh_token" });
    assert.deepEqual(f.authorizationFailures, [{
        twitchUserId: invalid.twitchUserId, reason: "invalid_refresh_token"
    }]);
    const manager = f.subscriptionManager(async (_url, request) => {
        assert.equal(request.method, "POST");
        return Response.json({
            data: [{ id: "revoked-sub", status: "enabled", type: "channel.chat.message", version: "1" }]
        }, { status: 202 });
    });
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    const events = new EventEmitter();
    const nodeEnv = process.env.NODE_ENV;
    let connections;
    try {
        process.env.NODE_ENV = "test";
        await once(server, "listening", { signal: t.signal });
        const url = `ws://127.0.0.1:${server.address().port}/ws`;
        connections = new EventSubConnectionManager({
            subscriptions: manager,
            createClient(_streamerId, options) {
                return new EventSubClient({ ...options, url });
            },
            onNotification() {},
            onStatusChange(snapshot) {
                if (snapshot.status === "connected") events.emit("connected");
            },
            onAuthorizationRevoked(twitchUserId) {
                events.emit("revoked", twitchUserId);
            }
        });
        const socketConnected = once(server, "connection", { signal: t.signal });
        connections.ensureAccount(revoked.streamerId);
        const [socket] = await socketConnected;
        const timestamp = new Date(f.clock.now).toISOString();
        function send(type, payload) {
            socket.send(JSON.stringify({
                metadata: { message_id: type, message_type: type, message_timestamp: timestamp },
                payload
            }));
        }
        const connected = once(events, "connected", { signal: t.signal });
        send("session_welcome", {
            session: {
                id: "revoked-session", status: "connected", connected_at: timestamp,
                keepalive_timeout_seconds: 30, reconnect_url: null
            }
        });
        await connected;
        assert.equal(manager.isSubscriptionActive("revoked-sub", revoked.streamerId), true);
        const removed = once(events, "revoked", { signal: t.signal });
        send("revocation", {
            subscription: {
                id: "revoked-sub", status: "authorization_revoked", type: "channel.chat.message", version: "1"
            }
        });
        assert.deepEqual(await removed, [revoked.twitchUserId]);
        assert.equal(connections.getStatus(revoked.twitchUserId), "revoked");
    } finally {
        connections?.close();
        for (const socket of server.clients) socket.terminate();
        await new Promise(resolve => server.close(resolve));
        if (nodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = nodeEnv;
    }
    assert.equal(manager.isSubscriptionActive("revoked-sub", revoked.streamerId), false);
    assert.equal(f.statuses.at(-1).reauthorizationReason, "authorization_revoked");
    await f.restart();
    assert.equal(f.tokens.get(invalid.streamerId), null);
    assert.equal(f.tokens.get(revoked.streamerId), null);
    assert.equal((await f.lifecycle.getToken(retained.streamerId)).accessToken, retained.accessToken);
    assert.deepEqual(f.refreshes, [invalid.refreshToken]);
});

test("A temporary validation failure keeps the rotated credentials for the next validation", { timeout: 8000 }, async t => {
    const original = grant("alice", "1001");
    const next = rotated(original, "next");
    let validationAvailable = false;
    const f = await fixture(t, [original], {
        validate(token) {
            if (token === original.accessToken) return reject(401);
            assert.equal(token, next.accessToken);
            return validationAvailable ? validation(next) : reject(503);
        },
        refresh(token) {
            assert.equal(token, original.refreshToken);
            return issue(next);
        }
    });
    await assert.rejects(f.lifecycle.getToken(original.streamerId), { httpStatus: 503 });
    assert.equal(f.validations.filter(token => token === next.accessToken).length, 3);
    assert.equal(f.tokens.get(original.streamerId).refreshToken, original.refreshToken);
    validationAvailable = true;
    f.clock.now += MINUTE;
    assert.equal((await f.lifecycle.getToken(original.streamerId)).refreshToken, next.refreshToken);
    assert.deepEqual(f.refreshes, [original.refreshToken]);
});

test("A rejected rotated access token refreshes with the newly rotated credential", { timeout: 8000 }, async t => {
    const original = grant("alice", "1001");
    const first = rotated(original, "first");
    const second = rotated(original, "second");
    const f = await fixture(t, [original], {
        validate(token) {
            return token === second.accessToken ? validation(second) : reject(401);
        },
        refresh(token) {
            if (token === original.refreshToken) return issue(first);
            assert.equal(token, first.refreshToken);
            return issue(second);
        }
    });
    await assert.rejects(f.lifecycle.getToken(original.streamerId), { httpStatus: 401 });
    f.clock.now += MINUTE;
    assert.equal((await f.lifecycle.getToken(original.streamerId)).refreshToken, second.refreshToken);
    assert.deepEqual(f.refreshes, [original.refreshToken, first.refreshToken]);
});

test("An in-flight refresh cannot overwrite a fresh authorization callback", { timeout: 8000 }, async t => {
    const original = grant("alice", "1001");
    const stale = rotated(original, "stale");
    const replacement = { ...rotated(original, "relink"), authorizationId: "fixture-relink" };
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const f = await fixture(t, [original], {
        validate(token) {
            if (token === original.accessToken) return reject(401);
            return validation(replacement);
        },
        async refresh(token) {
            assert.equal(token, original.refreshToken);
            entered.resolve();
            await release.promise;
            return issue(stale);
        }
    });
    const staleResult = assert.rejects(f.lifecycle.getToken(original.streamerId), /changed during token maintenance/);
    try {
        await entered.promise;
        await f.tokens.save(replacement);
    } finally {
        release.resolve();
        await staleResult;
    }
    await f.restart();
    assert.equal((await f.lifecycle.getToken(original.streamerId)).refreshToken, replacement.refreshToken);
    assert.deepEqual(f.authorizationFailures, []);
});

test("Checks Twitch client ID, user ID and required scopes before use", { timeout: 8000 }, async t => {
    const clientMismatch = grant("wrong-client", "1001");
    const userMismatch = grant("wrong-user", "2002");
    const scopeMismatch = grant("wrong-scope", "3003");
    const f = await fixture(t, [clientMismatch, userMismatch, scopeMismatch], {
        validate(token) {
            if (token === clientMismatch.accessToken) return validation(clientMismatch, 3600, { client_id: "other-client" });
            if (token === userMismatch.accessToken) return validation(userMismatch, 3600, { user_id: "9999" });
            return validation(scopeMismatch, 3600, { scopes: ["user:write:chat"] });
        },
        refresh() {
            assert.fail("Identity and permissions failures must never trigger refresh.");
        }
    });
    await assert.rejects(f.lifecycle.getToken(clientMismatch.streamerId), { reason: "client_mismatch" });
    await assert.rejects(f.lifecycle.getToken(userMismatch.streamerId), { reason: "user_mismatch" });
    await assert.rejects(f.lifecycle.getToken(scopeMismatch.streamerId), { reason: "missing_scope" });
    assert.deepEqual(f.refreshes, []);
    assert.deepEqual(f.tokens.listStreamerIds(), []);
});
