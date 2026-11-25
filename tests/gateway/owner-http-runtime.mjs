import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { OwnerOAuthStateStore } from "../../apps/gateway/dist/auth/owner-oauth-state-store.js";
import { OwnerSessionStore } from "../../apps/gateway/dist/auth/owner-session-store.js";
import { ChannelRegistryStore } from "../../apps/gateway/dist/auth/channel-registry-store.js";
import { startOwnerHttpServer } from "../../apps/gateway/dist/auth/owner-http-server.js";

const PUBLIC_ORIGIN = "https://streamconnect.hundekuchenlive.de";
const REDIRECT_URI = `${PUBLIC_ORIGIN}/auth/twitch/callback`;
const OWNER_ID = "123456789";
const OTHER_ID = "987654321";

function getCookie(response, name) {
    const header = response.headers
        .getSetCookie()
        .find(value => value.startsWith(`${name}=`));

    assert.ok(header, `Missing cookie: ${name}`);
    return header.split(";")[0];
}

function startState(response) {
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get("location"));
    assert.equal(location.origin, "https://id.twitch.tv");
    return location.searchParams.get("state");
}

async function withServer(callback) {
    const directory = mkdtempSync(
        join(tmpdir(), "hkc-owner-http-")
    );

    const registry = new ChannelRegistryStore(
        join(directory, "gateway.sqlite")
    );

    registry.register(
        OWNER_ID,
        "hundekuchenlive",
        "Hundekuchenlive",
        OWNER_ID
    );

    registry.register(
        OTHER_ID,
        "otherstreamer",
        "OtherStreamer",
        OTHER_ID
    );

    const changes = [];
    const sessions = new OwnerSessionStore();

    const server = await startOwnerHttpServer({
        publicOrigin: PUBLIC_ORIGIN,
        redirectUri: REDIRECT_URI,
        port: 0,
        states: new OwnerOAuthStateStore(),
        sessions,
        registry,
        oauth: {
            authorizationUrl(state) {
                const url = new URL(
                    "https://id.twitch.tv/oauth2/authorize"
                );
                url.searchParams.set("state", state);
                return url.toString();
            },
            async authenticate(code) {
                if (code !== "valid-code") {
                    throw new Error("Rejected test authorization.");
                }
                return {
                    twitchUserId: OWNER_ID,
                    login: "hundekuchenlive",
                    expiresIn: 3600
                };
            }
        },
        onPublicationChanged(channelId) {
            changes.push(channelId);
        }
    });

    const base = `http://127.0.0.1:${server.port}`;

    async function request(path, options = {}) {
        return fetch(`${base}${path}`, {
            redirect: "manual",
            ...options
        });
    }

    try {
        await callback({
            request,
            registry,
            sessions,
            changes
        });
    } finally {
        await server.close();
        registry.close();
        rmSync(directory, {
            recursive: true,
            force: true
        });
    }
}

async function login(request) {
    const start = await request("/auth/twitch/start");
    const state = startState(start);
    const binding = getCookie(
        start,
        "__Host-hkc_oauth"
    );

    const callback = await request(
        `/auth/twitch/callback?state=${encodeURIComponent(state)}&code=valid-code`,
        {
            headers: {
                Cookie: binding
            }
        }
    );

    assert.equal(callback.status, 302);

    return getCookie(callback, "__Host-hkc_owner");
}

function actionHeaders(session) {
    return {
        Cookie: session,
        Origin: PUBLIC_ORIGIN,
        "X-HKC-Owner-Action": "1",
        "Content-Type": "application/json"
    };
}

test("OAuth login creates an authenticated owner session", async () => {
    await withServer(async ({ request }) => {
        const session = await login(request);

        const response = await request("/api/owner/me", {
            headers: {
                Cookie: session
            }
        });

        assert.equal(response.status, 200);

        const body = await response.json();

        assert.equal(
            body.identity.twitchUserId,
            OWNER_ID
        );
        assert.equal(
            body.channel.channelId,
            OWNER_ID
        );
        assert.equal(body.channel.isPublic, false);
    });
});

test("A different browser cannot complete OAuth", async () => {
    await withServer(async ({ request }) => {
        const first = await request("/auth/twitch/start");
        const second = await request("/auth/twitch/start");

        const firstState = startState(first);
        const secondCookie = getCookie(
            second,
            "__Host-hkc_oauth"
        );

        const callback = await request(
            `/auth/twitch/callback?state=${firstState}&code=valid-code`,
            {
                headers: {
                    Cookie: secondCookie
                }
            }
        );

        assert.equal(callback.status, 400);

        const body = await callback.json();
        assert.match(
            body.error,
            /browser binding/
        );
    });
});

test("OAuth state cannot be reused", async () => {
    await withServer(async ({ request }) => {
        const start = await request("/auth/twitch/start");
        const state = startState(start);
        const binding = getCookie(
            start,
            "__Host-hkc_oauth"
        );

        const path =
            `/auth/twitch/callback?state=${state}&code=valid-code`;

        const first = await request(path, {
            headers: { Cookie: binding }
        });

        assert.equal(first.status, 302);

        const replay = await request(path, {
            headers: { Cookie: binding }
        });

        assert.equal(replay.status, 400);
    });
});

test("Unauthenticated owner requests are rejected", async () => {
    await withServer(async ({ request }) => {
        const response = await request("/api/owner/me");
        assert.equal(response.status, 401);
    });
});

test("Cross-origin publication requests are rejected", async () => {
    await withServer(async ({ request, registry }) => {
        const session = await login(request);

        const response = await request(
            "/api/owner/channel/publication",
            {
                method: "POST",
                headers: {
                    ...actionHeaders(session),
                    Origin: "https://attacker.example"
                },
                body: JSON.stringify({
                    isPublic: true
                })
            }
        );

        assert.equal(response.status, 403);
        assert.equal(registry.isPublic(OWNER_ID), false);
    });
});

test("Publication requires the custom action header", async () => {
    await withServer(async ({ request }) => {
        const session = await login(request);

        const headers = actionHeaders(session);
        delete headers["X-HKC-Owner-Action"];

        const response = await request(
            "/api/owner/channel/publication",
            {
                method: "POST",
                headers,
                body: JSON.stringify({
                    isPublic: true
                })
            }
        );

        assert.equal(response.status, 403);
    });
});

test("Owner can publish and revoke own channel", async () => {
    await withServer(async ({
        request,
        registry,
        changes
    }) => {
        const session = await login(request);

        const publish = await request(
            "/api/owner/channel/publication",
            {
                method: "POST",
                headers: actionHeaders(session),
                body: JSON.stringify({
                    isPublic: true
                })
            }
        );

        assert.equal(publish.status, 200);
        assert.equal(registry.isPublic(OWNER_ID), true);

        const other = registry.get(OTHER_ID);
        assert.equal(other.isPublic, false);

        const revoke = await request(
            "/api/owner/channel/publication",
            {
                method: "POST",
                headers: actionHeaders(session),
                body: JSON.stringify({
                    isPublic: false
                })
            }
        );

        assert.equal(revoke.status, 200);
        assert.equal(registry.isPublic(OWNER_ID), false);

        assert.deepEqual(changes, [
            OWNER_ID,
            OWNER_ID
        ]);
    });
});

test("Owner cannot select another channel through request body", async () => {
    await withServer(async ({ request, registry }) => {
        const session = await login(request);

        const response = await request(
            "/api/owner/channel/publication",
            {
                method: "POST",
                headers: actionHeaders(session),
                body: JSON.stringify({
                    channelId: OTHER_ID,
                    isPublic: true
                })
            }
        );

        assert.equal(response.status, 200);
        assert.equal(registry.isPublic(OWNER_ID), true);
        assert.equal(registry.isPublic(OTHER_ID), false);
    });
});

test("Invalid publication body is rejected", async () => {
    await withServer(async ({ request }) => {
        const session = await login(request);

        const response = await request(
            "/api/owner/channel/publication",
            {
                method: "POST",
                headers: actionHeaders(session),
                body: JSON.stringify({
                    isPublic: "yes"
                })
            }
        );

        assert.equal(response.status, 400);
    });
});

test("Logout revokes the session", async () => {
    await withServer(async ({ request }) => {
        const session = await login(request);

        const logout = await request(
            "/api/owner/logout",
            {
                method: "POST",
                headers: actionHeaders(session)
            }
        );

        assert.equal(logout.status, 200);

        const afterLogout = await request(
            "/api/owner/me",
            {
                headers: {
                    Cookie: session
                }
            }
        );

        assert.equal(afterLogout.status, 401);
    });
});