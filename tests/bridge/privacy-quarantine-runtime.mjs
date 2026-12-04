import assert from "node:assert/strict";
import test from "node:test";

import {
    randomBytes,
    randomUUID,
    createDecipheriv
} from "node:crypto";

import {
    mkdtemp,
    readFile,
    rm
} from "node:fs/promises";

import { tmpdir } from "node:os";
import { join } from "node:path";

import {
    TwitchTokenStore
} from "../../apps/bridge/dist/auth/token-store.js";

import {
    TwitchTokenLifecycle
} from "../../apps/bridge/dist/auth/twitch-token-lifecycle.js";

import {
    TwitchOAuthClient
} from "../../apps/bridge/dist/auth/twitch-oauth-client.js";

import {
    TwitchOAuthService
} from "../../apps/bridge/dist/auth/twitch-oauth-service.js";

import {
    OAuthStateStore
} from "../../apps/bridge/dist/auth/oauth-state-store.js";

import {
    EventSubSubscriptionManager
} from "../../apps/bridge/dist/twitch/eventsub-subscription-manager.js";

const SCOPES = ["user:read:chat"];

function grant(streamerId, twitchUserId) {

    return {
        streamerId,
        twitchUserId,
        twitchLogin: streamerId,
        authorizationId: randomUUID(),

        accessToken:
            "synthetic-access-" + randomUUID(),

        refreshToken:
            "synthetic-refresh-" + randomUUID(),

        scopes: [...SCOPES],

        expiresAt:
            new Date(Date.now() + 3600000).toISOString(),

        updatedAt:
            new Date().toISOString()
    };
}

async function fixture(t, requestHandler, subscriptionHandler) {

    const directory = await mkdtemp(
        join(tmpdir(), "hkc-privacy-quarantine-")
    );

    const path = join(directory, "tokens.enc");

    const key = randomBytes(32).toString("hex");

    const first = grant("first", "10001");
    const second = grant("second", "10002");

    let tokens;
    let lifecycle;
    let manager;

    let externalRequests = 0;

    // These are synthetic credentials. No actual
    // external Twitch request is permitted.
    const oauth = new TwitchOAuthClient({

        clientId: "isolated-quarantine-test",

        clientSecret: "synthetic-test-secret",

        redirectUri:
            "http://127.0.0.1:3003/bridge/auth/twitch/callback",

        scopes: SCOPES,

        fetchImpl: async (url, request) => {

            externalRequests++;

            if (requestHandler) {
                return requestHandler(url, request);
            }

            if (
                url === "https://id.twitch.tv/oauth2/validate" &&
                request.headers.Authorization ===
                    `OAuth ${second.accessToken}`
            ) {

                return Response.json({

                    client_id:
                        "isolated-quarantine-test",

                    user_id: second.twitchUserId,

                    login: second.twitchLogin,

                    scopes: SCOPES,

                    expires_in: 3600
                });
            }

            throw new Error(
                "Unexpected external OAuth request in fixture."
            );
        }
    });

    async function open() {

        tokens = new TwitchTokenStore(path, key);

        await tokens.load();

        lifecycle = new TwitchTokenLifecycle({

            tokens,

            oauth,

            clientId:
                "isolated-quarantine-test",

            requiredScopes: SCOPES
        });

        manager = new EventSubSubscriptionManager({

            tokens,

            oauth,

            lifecycle,

            clientId:
                "isolated-quarantine-test",

            fetchImpl: async (url, request) => {

                if (subscriptionHandler) {
                    return subscriptionHandler(
                        url,
                        request
                    );
                }

                throw new Error(
                    "Unexpected EventSub HTTP request."
                );
            }
        });
    }

    async function close() {

        await manager?.close();
        await lifecycle?.close();
        await tokens?.close();

        manager = undefined;
        lifecycle = undefined;
        tokens = undefined;
    }

    t.after(async () => {

        try {
            await close();
        } finally {
            await rm(directory, {
                recursive: true,
                force: true
            });
        }
    });

    await open();

    await tokens.save(first);
    await tokens.save(second);

    async function inspectEncryptedDatabase() {

        const raw = await readFile(path, "utf8");

        assert.ok(!raw.includes(first.accessToken));
        assert.ok(!raw.includes(first.refreshToken));

        assert.ok(!raw.includes(second.accessToken));
        assert.ok(!raw.includes(second.refreshToken));

        const encrypted = JSON.parse(raw);

        assert.equal(encrypted.version, 1);

        const decipher = createDecipheriv(

            "aes-256-gcm",

            Buffer.from(key, "hex"),

            Buffer.from(encrypted.iv, "base64")
        );

        decipher.setAuthTag(
            Buffer.from(encrypted.authTag, "base64")
        );

        const plaintext = Buffer.concat([

            decipher.update(
                Buffer.from(encrypted.ciphertext, "base64")
            ),

            decipher.final()
        ]);

        try {
            return JSON.parse(
                plaintext.toString("utf8")
            );
        } finally {
            plaintext.fill(0);
        }
    }

    return {

        first,
        second,

        oauth,

        get tokens() {
            return tokens;
        },

        get lifecycle() {
            return lifecycle;
        },

        get manager() {
            return manager;
        },

        requests() {
            return externalRequests;
        },

        inspectEncryptedDatabase,

        async restart() {
            await close();
            await open();
        }
    };
}

test(
    "Encrypted quarantine atomically removes a grant from active records and survives restart",
    async t => {

        const f = await fixture(t);

        const before =
            await f.inspectEncryptedDatabase();

        assert.equal(before.version, 1);
        assert.equal(before.records.length, 2);

        assert.equal(
            await f.tokens.quarantine(f.first),
            true
        );

        assert.equal(
            f.tokens.get(f.first.streamerId),
            null
        );

        assert.deepEqual(
            f.tokens.listStreamerIds(),
            [f.second.streamerId]
        );

        const metadata =
            f.tokens.getPendingRevocation(
                f.first.twitchUserId
            );

        assert.equal(
            metadata.authorizationId,
            f.first.authorizationId
        );

        assert.ok(
            !Object.hasOwn(metadata, "accessToken")
        );

        assert.ok(
            !Object.hasOwn(metadata, "refreshToken")
        );

        const stored =
            await f.inspectEncryptedDatabase();

        assert.equal(stored.version, 2);

        assert.deepEqual(
            stored.records,
            [f.second]
        );

        assert.equal(
            stored.pendingRevocations.length,
            1
        );

        assert.deepEqual(
            stored.pendingRevocations[0].record,
            f.first
        );

        await f.restart();

        assert.equal(
            f.tokens.get(f.first.streamerId),
            null
        );

        assert.deepEqual(
            f.tokens.getPendingRevocation(
                f.first.twitchUserId
            ),
            metadata
        );

        assert.deepEqual(
            f.tokens.readQuarantinedGrant(
                f.first.twitchUserId,
                f.first.authorizationId
            ),
            f.first
        );

        assert.equal(
            f.tokens.readQuarantinedGrant(
                f.first.twitchUserId,
                randomUUID()
            ),
            null
        );

        assert.deepEqual(
            f.tokens.get(f.second.streamerId),
            f.second
        );
    }
);

test(
    "Quarantined grant cannot be refreshed or returned by the real subscription manager",
    async t => {

        const f = await fixture(t);

        await f.tokens.quarantine(f.first);

        await f.restart();

        assert.equal(
            f.lifecycle.isAuthorized(f.first),
            false
        );

        await assert.rejects(
            f.lifecycle.getToken(f.first.streamerId),
            /No Twitch chat authorization/
        );

        assert.deepEqual(
            f.manager.getChatStatus(
                f.first.twitchUserId,
                true
            ),
            {
                authorized: false,
                eventSubConnected: false
            }
        );

        assert.equal(
            f.manager.getAccountIdentity(
                f.first.streamerId
            ),
            null
        );

        assert.deepEqual(
            f.manager.getAuthorizedTwitchUserIds(),
            [f.second.twitchUserId]
        );

        await f.lifecycle.maintain();

        assert.equal(f.requests(), 1);

        assert.equal(
            f.lifecycle.isAuthorized(f.second),
            true
        );

        assert.equal(
            f.tokens.hasPendingRevocation(
                f.first.twitchUserId
            ),
            true
        );
    }
);

test(
    "Stale grant cannot quarantine a newer authorization",
    async t => {

        const f = await fixture(t);

        const replacement = grant(
            f.first.streamerId,
            f.first.twitchUserId
        );

        await f.tokens.save(replacement);

        assert.equal(
            await f.tokens.quarantine(f.first),
            false
        );

        assert.deepEqual(
            f.tokens.get(f.first.streamerId),
            replacement
        );

        assert.equal(
            f.tokens.getPendingRevocation(
                f.first.twitchUserId
            ),
            null
        );

        assert.equal(
            await f.tokens.quarantine(replacement),
            true
        );

        await f.restart();

        assert.deepEqual(
            f.tokens.readQuarantinedGrant(
                replacement.twitchUserId,
                replacement.authorizationId
            ),
            replacement
        );
    }
);

test(
    "Refresh replacement cannot overwrite quarantined credentials",
    async t => {

        const f = await fixture(t);

        const refreshed = {

            ...f.first,

            accessToken:
                "synthetic-rotated-access",

            refreshToken:
                "synthetic-rotated-refresh",

            updatedAt:
                new Date().toISOString()
        };

        // Both actual store mutations are submitted to
        // the real serialized encrypted write queue.
        const quarantined =
            f.tokens.quarantine(f.first);

        const replacement =
            f.tokens.replace(f.first, refreshed);

        const results = await Promise.all([
            quarantined,
            replacement
        ]);

        assert.deepEqual(
            results,
            [true, false]
        );

        assert.equal(
            await f.tokens.delete(
                f.first.streamerId
            ),
            false
        );

        await f.restart();

        assert.deepEqual(
            f.tokens.readQuarantinedGrant(
                f.first.twitchUserId,
                f.first.authorizationId
            ),
            f.first
        );
    }
);

test(
    "Normal writes cannot replace a quarantined subject and preserve its encrypted record",
    async t => {

        const f = await fixture(t);

        await f.tokens.quarantine(f.first);

        await assert.rejects(

            f.tokens.save(
                grant(
                    "different-streamer",
                    f.first.twitchUserId
                )
            ),

            /Pending Twitch revocation/
        );

        await assert.rejects(

            f.tokens.save(
                grant(
                    f.first.streamerId,
                    "10003"
                )
            ),

            /Pending Twitch revocation/
        );

        const updatedSecond = {

            ...f.second,

            accessToken:
                "updated-unrelated-access",

            refreshToken:
                "updated-unrelated-refresh"
        };

        await f.tokens.save(updatedSecond);

        await f.restart();

        assert.deepEqual(
            f.tokens.get(f.second.streamerId),
            updatedSecond
        );

        assert.deepEqual(
            f.tokens.readQuarantinedGrant(
                f.first.twitchUserId,
                f.first.authorizationId
            ),
            f.first
        );
    }
);

test(
    "OAuth service rejects new and outstanding authorizations for quarantined subjects",
    async t => {

        const f = await fixture(t);

        const service = new TwitchOAuthService({

            states: new OAuthStateStore(),

            oauth: f.oauth,

            tokens: f.tokens,

            redirectUri:
                "http://127.0.0.1:3003/bridge/auth/twitch/callback",

            requiredScopes: SCOPES
        });

        const url = new URL(
            service.createAuthorizationForTwitchUser(
                f.first.twitchUserId
            )
        );

        const state =
            url.searchParams.get("state");

        assert.ok(state);

        await f.tokens.quarantine(f.first);

        assert.throws(

            () => service.createAuthorizationForTwitchUser(
                f.first.twitchUserId
            ),

            /Pending Twitch revocation/
        );

        await assert.rejects(

            service.completeAuthorization(
                state,
                "synthetic-test-code"
            ),

            /Pending Twitch revocation/
        );

        // No OAuth exchange or validation was attempted
        // for either rejected authorization request.
        assert.equal(f.requests(), 0);

        assert.doesNotThrow(
            () => service.createAuthorizationForTwitchUser(
                f.second.twitchUserId
            )
        );
    }
);

test(
    "Legacy unidentified grant cannot be quarantined under an ambiguous authorization ID",
    async t => {

        const f = await fixture(t);

        const legacy = { ...f.first };

        delete legacy.authorizationId;

        await f.tokens.save(legacy);

        await assert.rejects(
            f.tokens.quarantine(legacy),
            /Identified Twitch authorization required/
        );

        assert.deepEqual(
            f.tokens.get(legacy.streamerId),
            legacy
        );

        assert.equal(
            f.tokens.getPendingRevocation(
                legacy.twitchUserId
            ),
            null
        );
    }
);

function issuedResponse(accessToken, refreshToken) {

    return Response.json({
        access_token: accessToken,
        refresh_token: refreshToken,
        expires_in: 3600,
        scope: SCOPES,
        token_type: "bearer"
    });
}

function validatedResponse(userId, login) {

    return Response.json({
        client_id: "isolated-quarantine-test",
        user_id: userId,
        login,
        scopes: SCOPES,
        expires_in: 3600
    });
}

function createService(f) {

    return new TwitchOAuthService({
        states: new OAuthStateStore(),
        oauth: f.oauth,
        tokens: f.tokens,
        redirectUri:
            "http://127.0.0.1:3003/bridge/auth/twitch/callback",
        requiredScopes: SCOPES
    });
}

test(
    "Quarantine settles an in-flight refresh and preserves both known credential generations",
    { timeout: 10000 },
    async t => {

        const entered = Promise.withResolvers();
        const release = Promise.withResolvers();

        const rotatedAccess = "fixture-transition-access";
        const rotatedRefresh = "fixture-transition-refresh";

        const f = await fixture(t, async (url, request) => {

            if (url.endsWith("/validate")) {

                const token =
                    request.headers.Authorization;

                if (token === `OAuth ${rotatedAccess}`) {
                    return validatedResponse("10001", "first");
                }

                return Response.json({}, { status: 401 });
            }

            assert.ok(url.endsWith("/token"));

            entered.resolve();

            await release.promise;

            return issuedResponse(
                rotatedAccess,
                rotatedRefresh
            );
        });

        const refresh =
            f.lifecycle.getToken(f.first.streamerId);

        const refreshRejected = assert.rejects(
            refresh,
            /changed during token maintenance/
        );

        await entered.promise;

        const transition =
            f.lifecycle.quarantineForRevocation(
                f.first.twitchUserId,
                f.first.authorizationId
            );

        // Attach immediately so a failure cannot become
        // an unhandled promise rejection.
        void transition.catch(() => undefined);

        try {

            assert.equal(
                f.lifecycle.isAuthorized(f.first),
                false
            );

            await assert.rejects(
                f.lifecycle.getToken(f.first.streamerId),
                /revocation transition in progress/
            );

            assert.throws(
                () => createService(f)
                    .createAuthorizationForTwitchUser(
                        f.first.twitchUserId
                    ),
                /Pending Twitch revocation/
            );

            await assert.rejects(
                f.lifecycle.quarantineForRevocation(
                    f.first.twitchUserId,
                    f.first.authorizationId
                ),
                /revocation already pending/
            );

        } finally {

            release.resolve();

            await refreshRejected;

            assert.equal(await transition, true);
        }

        await f.restart();

        assert.equal(
            f.tokens.get(f.first.streamerId),
            null
        );

        const captured =
            f.tokens.readQuarantinedCredentials(
                f.first.twitchUserId,
                f.first.authorizationId
            );

        assert.equal(captured.length, 2);

        assert.equal(
            captured[0].accessToken,
            rotatedAccess
        );

        assert.equal(
            captured[0].refreshToken,
            rotatedRefresh
        );

        assert.equal(
            captured[1].accessToken,
            f.first.accessToken
        );

        const stored =
            await f.inspectEncryptedDatabase();

        assert.equal(stored.version, 3);

        assert.deepEqual(
            f.tokens.get(f.second.streamerId),
            f.second
        );

        await assert.rejects(
            f.lifecycle.getToken(f.first.streamerId),
            /No Twitch chat authorization/
        );
    }
);

test(
    "A previously staged but unpersisted refresh is captured without another token request",
    { timeout: 10000 },
    async t => {

        const stagedAccess = "fixture-staged-access";
        const stagedRefresh = "fixture-staged-refresh";

        const f = await fixture(t, async (url, request) => {

            if (url.endsWith("/validate")) {

                return Response.json(
                    {},
                    {
                        status:
                            request.headers.Authorization ===
                                `OAuth ${stagedAccess}`
                                ? 403
                                : 401
                    }
                );
            }

            assert.ok(url.endsWith("/token"));

            return issuedResponse(
                stagedAccess,
                stagedRefresh
            );
        });

        await assert.rejects(
            f.lifecycle.getToken(f.first.streamerId),
            { httpStatus: 403 }
        );

        assert.equal(
            f.tokens.get(f.first.streamerId).accessToken,
            f.first.accessToken
        );

        const requestsBefore = f.requests();

        assert.equal(
            await f.lifecycle.quarantineForRevocation(
                f.first.twitchUserId,
                f.first.authorizationId
            ),
            true
        );

        assert.equal(
            f.requests(),
            requestsBefore
        );

        await f.restart();

        const captured =
            f.tokens.readQuarantinedCredentials(
                f.first.twitchUserId,
                f.first.authorizationId
            );

        assert.equal(captured.length, 2);

        assert.ok(
            captured.some(record =>
                record.accessToken === stagedAccess &&
                record.refreshToken === stagedRefresh
            )
        );

        assert.ok(
            captured.some(record =>
                record.accessToken === f.first.accessToken
            )
        );

        assert.equal(
            f.tokens.get(f.first.streamerId),
            null
        );
    }
);

test(
    "An active OAuth completion blocks quarantine and a stale authorization cannot affect the replacement",
    { timeout: 10000 },
    async t => {

        const entered = Promise.withResolvers();
        const release = Promise.withResolvers();

        const f = await fixture(t, async url => {

            if (url.endsWith("/token")) {

                entered.resolve();

                await release.promise;

                return issuedResponse(
                    "fixture-new-oauth-access",
                    "fixture-new-oauth-refresh"
                );
            }

            assert.ok(url.endsWith("/validate"));

            return validatedResponse("10001", "first");
        });

        const service = createService(f);

        const url = new URL(
            service.createAuthorizationForTwitchUser(
                f.first.twitchUserId
            )
        );

        const completing =
            service.completeAuthorization(
                url.searchParams.get("state"),
                "synthetic-oauth-code"
            );

        void completing.catch(() => undefined);

        await entered.promise;

        try {

            await assert.rejects(
                f.lifecycle.quarantineForRevocation(
                    f.first.twitchUserId,
                    f.first.authorizationId
                ),
                /OAuth completion in progress/
            );

            assert.equal(
                f.tokens.getPendingRevocation(
                    f.first.twitchUserId
                ),
                null
            );

        } finally {

            release.resolve();

            await completing;
        }

        const replacement =
            f.tokens.get(f.first.streamerId);

        assert.notEqual(
            replacement.authorizationId,
            f.first.authorizationId
        );

        await assert.rejects(
            f.lifecycle.quarantineForRevocation(
                f.first.twitchUserId,
                f.first.authorizationId
            ),
            /authorization identity changed/
        );

        assert.deepEqual(
            f.tokens.get(f.first.streamerId),
            replacement
        );

        assert.equal(
            f.tokens.isRevocationTransition(
                f.first.twitchUserId
            ),
            false
        );
    }
);

test(
    "Related credentials from another authorization cannot enter the quarantine",
    async t => {

        const f = await fixture(t);

        await assert.rejects(
            f.tokens.quarantine(
                f.first,
                [f.second]
            ),
            /credential identity mismatch/
        );

        assert.deepEqual(
            f.tokens.get(f.first.streamerId),
            f.first
        );

        assert.deepEqual(
            f.tokens.get(f.second.streamerId),
            f.second
        );

        assert.equal(
            f.tokens.getPendingRevocation(
                f.first.twitchUserId
            ),
            null
        );
    }
);

test(
    "An OAuth failure releases its reservation for a subsequent coordinated quarantine",
    async t => {

        const f = await fixture(t, async () =>
            Response.json({}, { status: 400 })
        );

        const service = createService(f);

        const url = new URL(
            service.createAuthorizationForTwitchUser(
                f.first.twitchUserId
            )
        );

        await assert.rejects(
            service.completeAuthorization(
                url.searchParams.get("state"),
                "synthetic-invalid-code"
            )
        );

        assert.equal(
            await f.lifecycle.quarantineForRevocation(
                f.first.twitchUserId,
                f.first.authorizationId
            ),
            true
        );

        assert.equal(
            f.tokens.get(f.first.streamerId),
            null
        );

        assert.equal(
            f.tokens.hasPendingRevocation(
                f.first.twitchUserId
            ),
            true
        );
    }
);

test(
    "Actual disconnect quarantines before external requests and persists a credential-free receipt",
    { timeout: 10000 },
    async t => {

        let f;
        const revoked = [];
        const subscriptions = [];

        f = await fixture(
            t,

            async (url, request) => {

                if (url.endsWith("/validate")) {
                    return validatedResponse("10001", "first");
                }

                assert.ok(url.endsWith("/revoke"));

                assert.equal(
                    f.tokens.get(f.first.streamerId),
                    null
                );

                assert.ok(
                    f.tokens.getPendingRevocation("10001")
                );

                const body = new URLSearchParams(
                    request.body
                );

                revoked.push(body.get("token"));

                return new Response(null, {
                    status: 200
                });
            },

            async (url, request) => {

                subscriptions.push(request.method);

                if (request.method === "POST") {

                    return Response.json({
                        data: [{
                            id: "fixture-known-subscription",
                            status: "enabled",
                            type: "channel.chat.message",
                            version: "1"
                        }]
                    }, { status: 202 });
                }

                assert.equal(request.method, "DELETE");

                assert.equal(
                    new URL(url).searchParams.get("id"),
                    "fixture-known-subscription"
                );

                assert.equal(
                    f.tokens.get(f.first.streamerId),
                    null
                );

                assert.ok(
                    f.tokens.hasPendingRevocation("10001")
                );

                return new Response(null, {
                    status: 204
                });
            }
        );

        await f.manager.registerStreamer(
            f.first.streamerId,
            "fixture-session"
        );

        await f.manager.disconnectChatAuthorization(
            f.first.twitchUserId
        );

        assert.deepEqual(
            subscriptions,
            ["POST", "DELETE"]
        );

        assert.deepEqual(
            revoked,
            [f.first.accessToken]
        );

        assert.equal(
            f.tokens.getPendingRevocation("10001"),
            null
        );

        assert.equal(
            f.tokens.get(f.first.streamerId),
            null
        );

        const receipts =
            f.tokens.listKnownAccessRevocationReceipts();

        assert.equal(receipts.length, 1);

        assert.equal(
            receipts[0].authorizationId,
            f.first.authorizationId
        );

        assert.equal(
            receipts[0].scope,
            "known-access-tokens"
        );

        assert.equal(
            receipts[0].knownAccessTokens,
            1
        );

        assert.equal(
            receipts[0].knownSubscriptionDeleted,
            true
        );

        const stored =
            await f.inspectEncryptedDatabase();

        assert.equal(stored.version, 4);

        assert.equal(
            stored.pendingRevocations.length,
            0
        );

        assert.ok(
            !JSON.stringify(stored)
                .includes(f.first.accessToken)
        );

        assert.ok(
            !JSON.stringify(stored)
                .includes(f.first.refreshToken)
        );

        await f.restart();

        assert.deepEqual(
            f.tokens.listKnownAccessRevocationReceipts(),
            receipts
        );

        assert.deepEqual(
            f.tokens.get(f.second.streamerId),
            f.second
        );

        await assert.rejects(
            f.manager.disconnectChatAuthorization("10001"),
            /authorization could not be verified/
        );

        assert.equal(revoked.length, 1);

        // A subsequent independent authorization is
        // allowed after the known-token cleanup completed.
        const replacement = grant(
            f.first.streamerId,
            f.first.twitchUserId
        );

        await f.tokens.save(replacement);

        await f.restart();

        assert.deepEqual(
            f.tokens.get(f.first.streamerId),
            replacement
        );

        assert.deepEqual(
            f.tokens.listKnownAccessRevocationReceipts(),
            receipts
        );
    }
);

test(
    "Actual failed token revocation retains quarantine across restart and blocks blind retry",
    { timeout: 10000 },
    async t => {

        const revoked = [];

        const f = await fixture(
            t,
            async (url, request) => {

                assert.ok(url.endsWith("/revoke"));

                revoked.push(
                    new URLSearchParams(request.body)
                        .get("token")
                );

                return Response.json(
                    {},
                    { status: 503 }
                );
            }
        );

        await assert.rejects(
            f.manager.disconnectChatAuthorization("10001"),
            /cleanup was incomplete/
        );

        assert.deepEqual(
            revoked,
            [f.first.accessToken]
        );

        assert.equal(
            f.tokens.get(f.first.streamerId),
            null
        );

        assert.equal(
            f.tokens.listKnownAccessRevocationReceipts().length,
            0
        );

        await f.restart();

        assert.deepEqual(
            f.tokens.readQuarantinedCredentials(
                "10001",
                f.first.authorizationId
            ),
            [f.first]
        );

        assert.deepEqual(
            f.manager.getChatStatus("10001", true),
            {
                authorized: false,
                eventSubConnected: false
            }
        );

        await assert.rejects(
            f.manager.disconnectChatAuthorization("10001"),
            /requires explicit recovery/
        );

        assert.equal(revoked.length, 1);

        assert.deepEqual(
            f.tokens.get(f.second.streamerId),
            f.second
        );
    }
);

test(
    "Failed subscription deletion retains the known subscription and never refreshes quarantined credentials",
    { timeout: 10000 },
    async t => {

        const requests = [];

        const f = await fixture(
            t,

            async url => {

                requests.push(url);

                assert.ok(url.endsWith("/validate"));

                return validatedResponse("10001", "first");
            },

            async (_url, request) => {

                if (request.method === "POST") {

                    return Response.json({
                        data: [{
                            id: "fixture-pending-subscription",
                            status: "enabled",
                            type: "channel.chat.message",
                            version: "1"
                        }]
                    }, { status: 202 });
                }

                assert.equal(request.method, "DELETE");

                return Response.json(
                    {},
                    { status: 401 }
                );
            }
        );

        await f.manager.registerStreamer(
            f.first.streamerId,
            "fixture-session"
        );

        await assert.rejects(
            f.manager.disconnectChatAuthorization("10001"),
            /cleanup was incomplete/
        );

        await f.restart();

        assert.equal(
            f.tokens.getQuarantinedSubscriptionId(
                "10001",
                f.first.authorizationId
            ),
            "fixture-pending-subscription"
        );

        assert.equal(
            f.tokens.listKnownAccessRevocationReceipts().length,
            0
        );

        assert.equal(
            requests.some(url => url.endsWith("/token")),
            false
        );

        assert.equal(
            requests.some(url => url.endsWith("/revoke")),
            false
        );
    }
);

test(
    "Actual disconnect captures and revokes both known access tokens after an in-flight refresh",
    { timeout: 10000 },
    async t => {

        const entered = Promise.withResolvers();
        const release = Promise.withResolvers();

        const rotatedAccess =
            "fixture-disconnect-rotated-access";

        const rotatedRefresh =
            "fixture-disconnect-rotated-refresh";

        const revoked = [];

        const f = await fixture(
            t,
            async (url, request) => {

                if (url.endsWith("/validate")) {

                    return request.headers.Authorization ===
                        `OAuth ${rotatedAccess}`

                        ? validatedResponse("10001", "first")

                        : Response.json(
                            {},
                            { status: 401 }
                        );
                }

                if (url.endsWith("/token")) {

                    entered.resolve();

                    await release.promise;

                    return issuedResponse(
                        rotatedAccess,
                        rotatedRefresh
                    );
                }

                assert.ok(url.endsWith("/revoke"));

                revoked.push(
                    new URLSearchParams(request.body)
                        .get("token")
                );

                return new Response(
                    null,
                    { status: 200 }
                );
            }
        );

        const refreshing = assert.rejects(
            f.lifecycle.getToken(f.first.streamerId),
            /changed during token maintenance/
        );

        await entered.promise;

        const disconnecting =
            f.manager.disconnectChatAuthorization("10001");

        void disconnecting.catch(() => undefined);

        try {

            assert.equal(
                f.lifecycle.isAuthorized(f.first),
                false
            );

            assert.equal(revoked.length, 0);

        } finally {

            release.resolve();

            await refreshing;
            await disconnecting;
        }

        assert.deepEqual(
            new Set(revoked),
            new Set([
                rotatedAccess,
                f.first.accessToken
            ])
        );

        assert.equal(revoked.length, 2);

        await f.restart();

        const receipts =
            f.tokens.listKnownAccessRevocationReceipts();

        assert.equal(receipts.length, 1);
        assert.equal(receipts[0].knownAccessTokens, 2);

        assert.equal(
            f.tokens.getPendingRevocation("10001"),
            null
        );
    }
);

test(
    "Partial known-token revocation preserves all quarantined credentials without a success receipt",
    { timeout: 10000 },
    async t => {

        const rotatedAccess =
            "fixture-partial-rotated-access";

        const rotatedRefresh =
            "fixture-partial-rotated-refresh";

        const revoked = [];

        const f = await fixture(
            t,
            async (url, request) => {

                if (url.endsWith("/validate")) {

                    return Response.json(
                        {},
                        {
                            status:
                                request.headers.Authorization ===
                                    `OAuth ${rotatedAccess}`
                                    ? 403
                                    : 401
                        }
                    );
                }

                if (url.endsWith("/token")) {

                    return issuedResponse(
                        rotatedAccess,
                        rotatedRefresh
                    );
                }

                assert.ok(url.endsWith("/revoke"));

                revoked.push(
                    new URLSearchParams(request.body)
                        .get("token")
                );

                return revoked.length === 1

                    ? new Response(
                        null,
                        { status: 200 }
                    )

                    : Response.json(
                        {},
                        { status: 503 }
                    );
            }
        );

        await assert.rejects(
            f.lifecycle.getToken(f.first.streamerId),
            { httpStatus: 403 }
        );

        await assert.rejects(
            f.manager.disconnectChatAuthorization("10001"),
            /cleanup was incomplete/
        );

        assert.equal(revoked.length, 2);

        await f.restart();

        assert.equal(
            f.tokens.listKnownAccessRevocationReceipts().length,
            0
        );

        const credentials =
            f.tokens.readQuarantinedCredentials(
                "10001",
                f.first.authorizationId
            );

        assert.equal(credentials.length, 2);

        assert.deepEqual(
            new Set(
                credentials.map(record => record.accessToken)
            ),
            new Set([
                f.first.accessToken,
                rotatedAccess
            ])
        );
    }
);

test(
    "Actual disconnect migrates a legacy grant atomically without exposing it as a new active authorization",
    { timeout: 10000 },
    async t => {

        let f;

        f = await fixture(
            t,
            async url => {

                assert.ok(url.endsWith("/revoke"));

                assert.equal(
                    f.tokens.get(f.first.streamerId),
                    null
                );

                const pending =
                    f.tokens.getPendingRevocation("10001");

                assert.match(
                    pending.authorizationId,
                    /^[0-9a-f-]{36}$/
                );

                return new Response(
                    null,
                    { status: 200 }
                );
            }
        );

        const legacy = { ...f.first };

        delete legacy.authorizationId;

        await f.tokens.save(legacy);

        await f.manager.disconnectChatAuthorization("10001");

        await f.restart();

        const receipts =
            f.tokens.listKnownAccessRevocationReceipts();

        assert.equal(receipts.length, 1);

        assert.match(
            receipts[0].authorizationId,
            /^[0-9a-f-]{36}$/
        );

        assert.equal(
            receipts[0].twitchUserId,
            "10001"
        );

        assert.equal(
            f.tokens.get(f.first.streamerId),
            null
        );
    }
);

test(
    "A failed legacy disconnect remains quarantined under its generated authorization ID",
    { timeout: 10000 },
    async t => {

        const f = await fixture(
            t,
            async url => {

                assert.ok(url.endsWith("/revoke"));

                return Response.json(
                    {},
                    { status: 503 }
                );
            }
        );

        const legacy = { ...f.first };

        delete legacy.authorizationId;

        await f.tokens.save(legacy);

        await assert.rejects(
            f.manager.disconnectChatAuthorization("10001"),
            /cleanup was incomplete/
        );

        const metadata =
            f.tokens.getPendingRevocation("10001");

        assert.match(
            metadata.authorizationId,
            /^[0-9a-f-]{36}$/
        );

        await f.restart();

        const credentials =
            f.tokens.readQuarantinedCredentials(
                "10001",
                metadata.authorizationId
            );

        assert.equal(credentials.length, 1);

        assert.deepEqual(
            credentials[0],
            {
                ...legacy,
                authorizationId:
                    metadata.authorizationId
            }
        );

        assert.equal(
            f.tokens.get(f.first.streamerId),
            null
        );

        assert.equal(
            f.tokens.listKnownAccessRevocationReceipts().length,
            0
        );
    }
);

function resumeConfirmation(record) {

    return `resume ${record.twitchUserId} ${record.authorizationId}`;
}

function resumeGrant(f, record = f.first) {

    return f.manager.resumeKnownAccessRevocation(
        record.twitchUserId,
        record.authorizationId,
        resumeConfirmation(record)
    );
}

test(
    "Partial token revocation resumes only the uncheckpointed token after restart",
    { timeout: 10000 },
    async t => {

        const stagedAccess =
            "fixture-recovery-staged-access";

        const stagedRefresh =
            "fixture-recovery-staged-refresh";

        const revoked = [];

        let allowSecond = false;

        const f = await fixture(
            t,
            async (url, request) => {

                if (url.endsWith("/validate")) {

                    return Response.json({}, {
                        status:
                            request.headers.Authorization ===
                                `OAuth ${stagedAccess}`
                                ? 403
                                : 401
                    });
                }

                if (url.endsWith("/token")) {

                    return issuedResponse(
                        stagedAccess,
                        stagedRefresh
                    );
                }

                assert.ok(url.endsWith("/revoke"));

                const token =
                    new URLSearchParams(request.body)
                        .get("token");

                revoked.push(token);

                if (
                    revoked.length === 2 &&
                    !allowSecond
                ) {
                    return Response.json({}, {
                        status: 503
                    });
                }

                return new Response(null, {
                    status: 200
                });
            }
        );

        await assert.rejects(
            f.lifecycle.getToken(f.first.streamerId),
            { httpStatus: 403 }
        );

        await assert.rejects(
            f.manager.disconnectChatAuthorization("10001"),
            /cleanup was incomplete/
        );

        assert.equal(revoked.length, 2);

        const progress =
            f.tokens.getKnownAccessRevocationProgress(
                "10001",
                f.first.authorizationId
            );

        assert.deepEqual(progress, {
            knownAccessTokens: 2,
            revokedAccessTokens: 1,
            knownSubscriptionPresent: false,
            knownSubscriptionDeleted: false
        });

        const stored =
            await f.inspectEncryptedDatabase();

        assert.equal(stored.version, 5);

        assert.equal(
            stored.pendingRevocations[0]
                .progress.revokedAccessTokens,
            1
        );

        await f.restart();

        assert.deepEqual(
            f.tokens.getKnownAccessRevocationProgress(
                "10001",
                f.first.authorizationId
            ),
            progress
        );

        const failedToken = revoked[1];

        allowSecond = true;

        await resumeGrant(f);

        assert.equal(revoked.length, 3);

        assert.equal(
            revoked[2],
            failedToken
        );

        assert.notEqual(
            revoked[2],
            revoked[0]
        );

        await f.restart();

        assert.equal(
            f.tokens.getPendingRevocation("10001"),
            null
        );

        const receipts =
            f.tokens.listKnownAccessRevocationReceipts();

        assert.equal(receipts.length, 1);
        assert.equal(receipts[0].knownAccessTokens, 2);

        assert.deepEqual(
            f.tokens.get(f.second.streamerId),
            f.second
        );
    }
);

test(
    "Recovery never repeats a successfully checkpointed subscription deletion",
    { timeout: 10000 },
    async t => {

        let allowRevoke = false;
        let revokeRequests = 0;

        const subscriptionRequests = [];

        const f = await fixture(
            t,

            async url => {

                if (url.endsWith("/validate")) {

                    return validatedResponse(
                        "10001",
                        "first"
                    );
                }

                assert.ok(url.endsWith("/revoke"));

                revokeRequests++;

                return allowRevoke

                    ? new Response(null, {
                        status: 200
                    })

                    : Response.json({}, {
                        status: 503
                    });
            },

            async (_url, request) => {

                subscriptionRequests.push(
                    request.method
                );

                if (request.method === "POST") {

                    return Response.json({
                        data: [{
                            id: "fixture-checkpoint-subscription",
                            status: "enabled",
                            type: "channel.chat.message",
                            version: "1"
                        }]
                    }, { status: 202 });
                }

                assert.equal(request.method, "DELETE");

                return new Response(null, {
                    status: 204
                });
            }
        );

        await f.manager.registerStreamer(
            f.first.streamerId,
            "fixture-session"
        );

        await assert.rejects(
            f.manager.disconnectChatAuthorization("10001"),
            /cleanup was incomplete/
        );

        await f.restart();

        assert.deepEqual(
            f.tokens.getKnownAccessRevocationProgress(
                "10001",
                f.first.authorizationId
            ),
            {
                knownAccessTokens: 1,
                revokedAccessTokens: 0,
                knownSubscriptionPresent: true,
                knownSubscriptionDeleted: true
            }
        );

        allowRevoke = true;

        await resumeGrant(f);

        assert.deepEqual(
            subscriptionRequests,
            ["POST", "DELETE"]
        );

        assert.equal(revokeRequests, 2);

        assert.equal(
            f.tokens.listKnownAccessRevocationReceipts()[0]
                .knownSubscriptionDeleted,
            true
        );
    }
);

test(
    "Recovery rejects wrong confirmation and identity and serializes concurrent execution",
    { timeout: 10000 },
    async t => {

        const entered = Promise.withResolvers();
        const release = Promise.withResolvers();

        let requests = 0;

        const f = await fixture(
            t,
            async url => {

                assert.ok(url.endsWith("/revoke"));

                requests++;

                if (requests === 1) {

                    return Response.json({}, {
                        status: 503
                    });
                }

                entered.resolve();

                await release.promise;

                return new Response(null, {
                    status: 200
                });
            }
        );

        await assert.rejects(
            f.manager.disconnectChatAuthorization("10001"),
            /cleanup was incomplete/
        );

        await f.restart();

        await assert.rejects(

            f.manager.resumeKnownAccessRevocation(
                "10001",
                f.first.authorizationId,
                "wrong-confirmation"
            ),

            /confirmation required/
        );

        const incorrectId = randomUUID();

        await assert.rejects(

            f.manager.resumeKnownAccessRevocation(
                "10001",
                incorrectId,
                `resume 10001 ${incorrectId}`
            ),

            /identity mismatch/
        );

        await assert.rejects(

            f.manager.resumeKnownAccessRevocation(
                "10002",
                f.first.authorizationId,
                `resume 10002 ${f.first.authorizationId}`
            ),

            /identity mismatch/
        );

        assert.equal(requests, 1);

        const recovering = resumeGrant(f);

        void recovering.catch(() => undefined);

        try {

            await Promise.race([
                entered.promise,

                recovering.then(() => {
                    throw new Error(
                        "Recovery exited unexpectedly."
                    );
                })
            ]);

            await assert.rejects(
                resumeGrant(f),
                /operation already in progress/
            );

            await assert.rejects(
                f.manager.disconnectChatAuthorization("10001"),
                /recovery already in progress/
            );

            assert.equal(requests, 2);

        } finally {

            release.resolve();

            await recovering;
        }

        const replacement = grant(
            f.first.streamerId,
            f.first.twitchUserId
        );

        await f.tokens.save(replacement);

        await assert.rejects(
            resumeGrant(f),
            /identity mismatch/
        );

        assert.deepEqual(
            f.tokens.get(f.first.streamerId),
            replacement
        );

        assert.equal(requests, 2);
    }
);

test(
    "Recovery resumes an unfinished subscription cleanup without refreshing credentials",
    { timeout: 10000 },
    async t => {

        let allowDelete = false;

        const requests = [];
        const subscriptions = [];

        const f = await fixture(
            t,

            async url => {

                requests.push(url);

                if (url.endsWith("/validate")) {

                    return validatedResponse(
                        "10001",
                        "first"
                    );
                }

                assert.ok(url.endsWith("/revoke"));

                return new Response(null, {
                    status: 200
                });
            },

            async (_url, request) => {

                subscriptions.push(
                    request.method
                );

                if (request.method === "POST") {

                    return Response.json({
                        data: [{
                            id: "fixture-retry-subscription",
                            status: "enabled",
                            type: "channel.chat.message",
                            version: "1"
                        }]
                    }, { status: 202 });
                }

                assert.equal(request.method, "DELETE");

                return allowDelete

                    ? new Response(null, {
                        status: 204
                    })

                    : Response.json({}, {
                        status: 503
                    });
            }
        );

        await f.manager.registerStreamer(
            f.first.streamerId,
            "fixture-session"
        );

        await assert.rejects(
            f.manager.disconnectChatAuthorization("10001"),
            /cleanup was incomplete/
        );

        await f.restart();

        assert.deepEqual(
            f.tokens.getKnownAccessRevocationProgress(
                "10001",
                f.first.authorizationId
            ),
            {
                knownAccessTokens: 1,
                revokedAccessTokens: 0,
                knownSubscriptionPresent: true,
                knownSubscriptionDeleted: false
            }
        );

        allowDelete = true;

        await resumeGrant(f);

        assert.deepEqual(
            subscriptions,
            ["POST", "DELETE", "DELETE"]
        );

        assert.equal(
            requests.some(url =>
                url.endsWith("/token")
            ),
            false
        );

        assert.equal(
            requests.filter(url =>
                url.endsWith("/revoke")
            ).length,
            1
        );

        assert.equal(
            f.tokens.listKnownAccessRevocationReceipts().length,
            1
        );
    }
);

test(
    "Store refuses premature completion and invalid checkpoint ordering",
    async t => {

        const f = await fixture(t);

        assert.equal(

            await f.tokens.quarantine(
                f.first,
                [],
                {
                    subscriptionId:
                        "fixture-unfinished-subscription"
                }
            ),

            true
        );

        assert.equal(

            await f.tokens.completeKnownAccessRevocation(
                "10001",
                f.first.authorizationId
            ),

            false
        );

        await assert.rejects(

            f.tokens.checkpointKnownAccessRevocation(
                "10001",
                f.first.authorizationId,
                "access-token",
                0
            ),

            /Invalid access-token checkpoint/
        );

        await assert.rejects(

            f.tokens.checkpointKnownAccessRevocation(
                "10001",
                randomUUID(),
                "subscription"
            ),

            /identity mismatch/
        );

        await f.restart();

        assert.equal(
            f.tokens.listKnownAccessRevocationReceipts().length,
            0
        );

        assert.deepEqual(
            f.tokens.getKnownAccessRevocationProgress(
                "10001",
                f.first.authorizationId
            ),
            {
                knownAccessTokens: 1,
                revokedAccessTokens: 0,
                knownSubscriptionPresent: true,
                knownSubscriptionDeleted: false
            }
        );

        assert.deepEqual(
            f.tokens.readQuarantinedCredentials(
                "10001",
                f.first.authorizationId
            ),
            [f.first]
        );

        assert.equal(f.requests(), 0);
    }
);

test(
    "Authenticated Gateway and Bridge exchange exact revocation evidence over the actual WebSocket",
    { timeout: 30000 },
    async t => {

        const revoked = [];

        let allowRevocation = false;

        const f = await fixture(
            t,

            async (url, request) => {

                assert.ok(url.endsWith("/revoke"));

                revoked.push(
                    new URLSearchParams(request.body)
                        .get("token")
                );

                return allowRevocation
                    ? new Response(null, {
                        status: 200
                    })
                    : Response.json({}, {
                        status: 503
                    });
            }
        );

        const { createServer } =
            await import("node:net");

        const { setTimeout: delay } =
            await import("node:timers/promises");

        const directory = await mkdtemp(
            join(tmpdir(), "hkc-privacy-wire-")
        );

        const reservation = createServer();

        await new Promise((resolve, reject) => {

            reservation.once("error", reject);

            reservation.listen(
                0,
                "127.0.0.1",
                resolve
            );
        });

        const port =
            reservation.address().port;

        await new Promise((resolve, reject) => {

            reservation.close(error =>
                error ? reject(error) : resolve()
            );
        });

        const settings = {

            NODE_ENV: "test",

            GATEWAY_BRIDGE_PORT:
                String(port),

            GATEWAY_DATABASE_PATH:
                join(directory, "gateway.sqlite"),

            BRIDGE_GATEWAY_URL:
                `ws://127.0.0.1:${port}`,

            BRIDGE_GATEWAY_SECRET:
                randomBytes(32).toString("hex")
        };

        const previous =
            Object.fromEntries(
                Object.keys(settings).map(name => [
                    name,
                    process.env[name]
                ])
            );

        let gateway;
        let client;

        try {

            Object.assign(
                process.env,
                settings
            );

            const {
                startBridgeServer
            } = await import(
                "../../apps/gateway/dist/connections/bridge-server.js"
            );

            const {
                createPrivacyRevocationHandler
            } = await import(
                "../../apps/bridge/dist/services/privacy-revocation-handler.js"
            );

            gateway = await startBridgeServer();

            client = await import(
                "../../apps/bridge/dist/services/gateway-client.js"
            );

            const actualHandler =
                createPrivacyRevocationHandler({

                    tokens: f.tokens,

                    subscriptions: f.manager,

                    disconnect:
                        twitchUserId =>
                            f.manager.disconnectChatAuthorization(
                                twitchUserId
                            )
                });

            client.setPrivacyRevocationHandler(
                actualHandler
            );

            const operationId = randomUUID();

            function request(
                mode,
                authorizationId = f.first.authorizationId
            ) {

                const twitchUserId =
                    f.first.twitchUserId;

                return gateway.requestPrivacyRevocation({

                    operationId,
                    twitchUserId,
                    authorizationId,
                    mode,

                    confirmation:
                        mode === "inspect"
                            ? null
                            : `${mode} ${operationId} ${twitchUserId} ${authorizationId}`
                });
            }

            // Only read-only handshake discovery may
            // be retried. Never repeat execution requests.
            let initial;

            for (let attempt = 0; attempt < 100; attempt++) {

                try {

                    initial = await request(
                        "inspect",
                        null
                    );

                    break;

                } catch {

                    await delay(50);
                }
            }

            assert.deepEqual(initial, {

                kind: "active",

                authorizationId:
                    f.first.authorizationId
            });

            assert.equal(revoked.length, 0);

            await assert.rejects(

                request(
                    "start",
                    randomUUID()
                ),

                /privacy evidence rejected/
            );

            await assert.rejects(

                gateway.requestPrivacyRevocation({

                    operationId,

                    twitchUserId: "10001",

                    authorizationId:
                        f.first.authorizationId,

                    mode: "start",

                    confirmation: "wrong"
                })
            );

            assert.equal(revoked.length, 0);

            // Actual Disconnect sends one external
            // request and preserves quarantine on failure.
            await assert.rejects(

                request("start"),

                /privacy evidence rejected/
            );

            assert.equal(revoked.length, 1);

            assert.equal(
                f.tokens.get(f.first.streamerId),
                null
            );

            const pending =
                await request("inspect");

            assert.deepEqual(pending, {

                kind: "quarantined",

                authorizationId:
                    f.first.authorizationId,

                knownAccessTokens: 1,

                revokedAccessTokens: 0,

                knownSubscriptionPresent: false,

                knownSubscriptionDeleted: false
            });

            await assert.rejects(

                request(
                    "resume",
                    randomUUID()
                ),

                /privacy evidence rejected/
            );

            assert.equal(revoked.length, 1);

            // Actual guarded recovery over the
            // existing authenticated WebSocket.
            allowRevocation = true;

            const completed =
                await request("resume");

            assert.equal(
                completed.kind,
                "known-access-tokens"
            );

            assert.equal(
                completed.authorizationId,
                f.first.authorizationId
            );

            assert.equal(
                completed.knownAccessTokens,
                1
            );

            assert.ok(
                Number.isFinite(
                    Date.parse(completed.completedAt)
                )
            );

            assert.equal(revoked.length, 2);

            assert.deepEqual(
                await request("inspect"),
                completed
            );

            // Subject-only lookup must never select
            // an arbitrary historical receipt.
            assert.deepEqual(
                await request("inspect", null),
                { kind: "unknown" }
            );

            assert.equal(
                f.tokens.getPendingRevocation("10001"),
                null
            );

            // Verify Gateway rejection of mismatched
            // evidence through the real wire protocol.
            client.setPrivacyRevocationHandler(
                async () => ({

                    ...completed,

                    authorizationId:
                        randomUUID()
                })
            );

            await assert.rejects(

                request("inspect"),

                /privacy evidence rejected/
            );

            client.setPrivacyRevocationHandler(
                actualHandler
            );

            const replacement = grant(
                f.first.streamerId,
                f.first.twitchUserId
            );

            await f.tokens.save(replacement);

            await assert.rejects(

                request("resume"),

                /privacy evidence rejected/
            );

            await assert.rejects(

                request("start"),

                /privacy evidence rejected/
            );

            assert.deepEqual(
                f.tokens.get(f.first.streamerId),
                replacement
            );

            assert.deepEqual(
                await request("inspect"),
                completed
            );

            assert.deepEqual(
                await request("inspect", null),
                {
                    kind: "active",

                    authorizationId:
                        replacement.authorizationId
                }
            );

            assert.deepEqual(
                f.tokens.get(f.second.streamerId),
                f.second
            );

            assert.equal(revoked.length, 2);

            assert.ok(
                !JSON.stringify(completed)
                    .includes(f.first.accessToken)
            );

            assert.ok(
                !JSON.stringify(completed)
                    .includes(f.first.refreshToken)
            );

            await client.closeGatewayClient();

            await assert.rejects(
                request("inspect"),
                /Bridge is not connected/
            );

        } finally {

            try {

                await client?.closeGatewayClient();

            } finally {

                try {

                    await gateway?.close();

                } finally {

                    for (
                        const [name, value] of
                            Object.entries(previous)
                    ) {

                        if (value === undefined) {

                            delete process.env[name];

                        } else {

                            process.env[name] = value;
                        }
                    }

                    await rm(directory, {
                        recursive: true,
                        force: true
                    });
                }
            }
        }
    }
);