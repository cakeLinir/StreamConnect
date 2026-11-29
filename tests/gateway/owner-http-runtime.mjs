import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { get as httpGet } from "node:http";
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
const ZIP = "HKC-StreamConnect-Client-0.1.0-beta.4-rc.1.zip";
const DOWNLOAD_PATH = `/assets/releases/${ZIP}`;
const METADATA_PATH = "/assets/releases/release-metadata.json";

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

async function withServer(callback, options = {}) {
    const directory = mkdtempSync(
        join(tmpdir(), "hkc-owner-http-")
    );

    const registry = new ChannelRegistryStore(
        join(directory, "gateway.sqlite")
    );

    if (options.registerOwner !== false) {
        registry.register(
            OWNER_ID,
            "hundekuchenlive",
            "Hundekuchenlive",
            OWNER_ID
        );
    }

    registry.register(
        OTHER_ID,
        "otherstreamer",
        "OtherStreamer",
        OTHER_ID
    );

    const changes = [];
    const sessions = new OwnerSessionStore();

    const server = await startOwnerHttpServer({
        publicOrigin: options.publicOrigin ?? PUBLIC_ORIGIN,
        redirectUri: options.publicOrigin
            ? `${options.publicOrigin}/auth/twitch/callback`
            : REDIRECT_URI,
        port: 0,
        localReleaseDirectory: options.localReleaseDirectory,
        states: new OwnerOAuthStateStore(),
        sessions,
        registry,
        requestChatAuthorization:
            options.requestChatAuthorization,
        getChatAuthorizationStatus:
            options.getChatAuthorizationStatus,
        disconnectChatAuthorization:
            options.disconnectChatAuthorization,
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
            base,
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
        `__Host-hkc_oauth_${state}`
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
        assert.deepEqual(body.chatAuthorization, {
            authorized: null,
            eventSubConnected: null
        });
    });
});

test("Portal landing and dashboard use no-store security headers", async () => {
    await withServer(async ({ request }) => {
        const landing = await request("/");
        assert.equal(landing.status, 200);
        assert.match(
            landing.headers.get("content-type"),
            /text\/html/
        );
        assert.equal(landing.headers.get("cache-control"), "no-store");
        assert.match(
            landing.headers.get("content-security-policy"),
            /script-src 'self'/
        );
        assert.match(
            landing.headers.get("content-security-policy"),
            /frame-ancestors 'none'/
        );
        assert.match(await landing.text(), /HKC StreamConnect/);

        const css = await request("/assets/portal.css");
        assert.equal(css.headers.get("cache-control"), "no-store");
        assert.match(await css.text(), /@media\(max-width:560px\)/);

        const js = await request("/assets/portal.js");
        const script = await js.text();
        assert.match(script, /textContent/);
        assert.doesNotMatch(script, /\.innerHTML/);
        assert.match(script, /\(!isPublic && authorized !== true\)/);

        const dashboard = await request("/dashboard");
        assert.equal(dashboard.status, 302);
        assert.equal(dashboard.headers.get("location"), "/");
    });
});

test("Valid owner session is redirected from landing to dashboard", async () => {
    await withServer(async ({ request }) => {
        const session = await login(request);
        const response = await request("/", {
            headers: { Cookie: session }
        });
        assert.equal(response.status, 302);
        assert.equal(response.headers.get("location"), "/dashboard");

        const dashboard = await request("/dashboard", {
            headers: { Cookie: session }
        });
        assert.equal(dashboard.status, 200);
        const dashboardHtml = await dashboard.text();
        assert.match(dashboardHtml, /CREATOR-DASHBOARD/);
        assert.match(dashboardHtml, /href="\/assets\/product"/);

        const product = await request("/assets/product", {
            headers: { Cookie: session }
        });
        assert.equal(product.status, 200);
        assert.match(await product.text(), /href="\/dashboard">Creator-Dashboard/);
    });
});

test("Product page announces candidate while downloads are gated on public origin", async () => {
    await withServer(async ({ request }) => {
        const page = await request("/");
        const html = await page.text();
        assert.match(html, /0\.1\.0-beta\.4-rc\.1 · Release Candidate/);
        assert.match(html, /wartet auf die Betreiberfreigabe/);
        assert.ok(!html.includes(DOWNLOAD_PATH));
        assert.equal((await request(DOWNLOAD_PATH)).status, 404);
        assert.equal((await request(METADATA_PATH)).status, 404);
    }, { localReleaseDirectory: join(tmpdir(), "unused-public-origin-release") });
});

test("Local preview serves and verifies the actual client candidate archive", {
    skip: !process.env.GATEWAY_RELEASE_TEST_DIR
}, async () => {
    const directory = process.env.GATEWAY_RELEASE_TEST_DIR;
    await withServer(async ({ base, request }) => {
        const page = await request("/");
        assert.equal(page.status, 200);
        const html = await page.text();
        assert.ok(html.includes(`href="${DOWNLOAD_PATH}"`));
        assert.ok(html.includes(`href="${METADATA_PATH}"`));

        const metadataResponse = await request(METADATA_PATH);
        assert.equal(metadataResponse.status, 200);
        assert.equal(metadataResponse.headers.get("cache-control"), "no-store");
        const metadata = await metadataResponse.json();
        assert.equal(metadata.status, "release-candidate");
        assert.equal(metadata.fileName, ZIP);
        assert.equal(metadata.downloadPath, DOWNLOAD_PATH);
        assert.equal(metadata.eacMustBeDisabled, true);

        const response = await request(DOWNLOAD_PATH);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("content-type"), "application/zip");
        assert.equal(response.headers.get("content-length"), String(metadata.sizeBytes));
        assert.equal(
            response.headers.get("content-disposition"),
            `attachment; filename="${ZIP}"`
        );
        assert.equal(response.headers.get("x-content-type-options"), "nosniff");
        const archive = Buffer.from(await response.arrayBuffer());
        assert.deepEqual(archive, readFileSync(join(directory, ZIP)));
        const sha256 = createHash("sha256").update(archive).digest("hex");
        assert.equal(sha256, metadata.sha256);
        assert.ok(html.includes(`<code>${sha256}</code>`));

        const head = await request(DOWNLOAD_PATH, { method: "HEAD" });
        assert.equal(head.status, 200);
        assert.equal(head.headers.get("content-length"), String(archive.length));
        assert.equal(await head.text(), "");

        for (const path of [
            "/assets/releases/",
            "/assets/releases/HKC-StreamConnect-Backend-0.1.0-beta.4-rc.1.zip",
            "/assets/releases/deployment-manifest.json",
            `${DOWNLOAD_PATH}?download=1`,
            `/assets/releases/%48${ZIP.slice(1)}`
        ]) {
            assert.equal((await request(path)).status, 404, path);
        }
        assert.equal((await request(DOWNLOAD_PATH, { method: "POST" })).status, 404);
        const status = await new Promise((resolve, reject) => {
            httpGet(`${base}${DOWNLOAD_PATH}`, {
                headers: { Host: "streamconnect.hundekuchenlive.de" }
            }, response => {
                response.resume();
                resolve(response.statusCode);
            }).on("error", reject);
        });
        assert.equal(status, 404);
    }, {
        publicOrigin: "http://127.0.0.1",
        localReleaseDirectory: directory
    });
});

test("OAuth login registers a missing channel privately", async () => {
    await withServer(async ({ request, registry }) => {
        assert.equal(registry.get(OWNER_ID), null);
        const session = await login(request);

        assert.equal(registry.get(OWNER_ID).isPublic, false);
        const response = await request("/api/owner/me", {
            headers: { Cookie: session }
        });
        assert.equal((await response.json()).channel.channelId, OWNER_ID);
    }, { registerOwner: false });
});

test("Reauthentication preserves existing channel publication", async () => {
    await withServer(async ({ request, registry }) => {
        registry.setPublic(OWNER_ID, OWNER_ID, true);
        await login(request);
        assert.equal(registry.isPublic(OWNER_ID), true);
    });
});

test("Parallel OAuth tabs retain independent browser bindings", async () => {
    await withServer(async ({ request }) => {
        const first = await request("/auth/twitch/start");
        const firstState = startState(first);
        const firstBinding = getCookie(
            first,
            `__Host-hkc_oauth_${firstState}`
        );
        const second = await request("/auth/twitch/start");
        const secondState = startState(second);
        const secondBinding = getCookie(
            second,
            `__Host-hkc_oauth_${secondState}`
        );

        for (const [state, binding] of [
            [firstState, firstBinding],
            [secondState, secondBinding]
        ]) {
            const callback = await request(
                `/auth/twitch/callback?state=${state}&code=valid-code`,
                { headers: { Cookie: binding } }
            );
            assert.equal(callback.status, 302);
        }
    });
});

test("Chat authorization is bound to the authenticated owner session", async () => {
    const requestedIds = [];
    await withServer(async ({ request }) => {
        const session = await login(request);
        const override = await request(
            "/api/owner/chat-authorization",
            {
                method: "POST",
                headers: actionHeaders(session),
                body: JSON.stringify({
                    twitchUserId: OTHER_ID
                })
            }
        );
        assert.equal(override.status, 400);

        const response = await request(
            "/api/owner/chat-authorization",
            {
                method: "POST",
                headers: actionHeaders(session),
                body: "{}"
            }
        );
        assert.equal(response.status, 200);
        assert.equal(
            (await response.json()).authorizationUrl,
            "https://id.twitch.tv/oauth2/authorize?state=verified"
        );
        assert.deepEqual(requestedIds, [OWNER_ID]);
    }, {
        requestChatAuthorization: async twitchUserId => {
            requestedIds.push(twitchUserId);
            return "https://id.twitch.tv/oauth2/authorize?state=verified";
        }
    });

    test("Owner can disconnect only their own Twitch chat authorization", async () => {
        const disconnectedIds = [];
        await withServer(async ({ request, registry, changes }) => {
            registry.setPublic(OWNER_ID, OWNER_ID, true);
            const session = await login(request);
            const response = await request(
                "/api/owner/chat-authorization/disconnect",
                {
                    method: "POST",
                    headers: actionHeaders(session),
                    body: "{}"
                }
            );
            assert.equal(response.status, 200);
            assert.deepEqual(await response.json(), { disconnected: true });
            assert.deepEqual(disconnectedIds, [OWNER_ID]);
            assert.equal(registry.isPublic(OWNER_ID), false);
            assert.deepEqual(changes, [OWNER_ID]);

            const override = await request(
                "/api/owner/chat-authorization/disconnect",
                {
                    method: "POST",
                    headers: actionHeaders(session),
                    body: JSON.stringify({ twitchUserId: OTHER_ID })
                }
            );
            assert.equal(override.status, 400);
            assert.deepEqual(disconnectedIds, [OWNER_ID]);
        }, {
            disconnectChatAuthorization: async twitchUserId => {
                disconnectedIds.push(twitchUserId);
            }
        });
    });
});

test("A different browser cannot complete OAuth", async () => {
    await withServer(async ({ request }) => {
        const first = await request("/auth/twitch/start");
        const second = await request("/auth/twitch/start");

        const firstState = startState(first);
        const secondState = startState(second);
        const secondCookie = getCookie(
            second,
            `__Host-hkc_oauth_${secondState}`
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
            `__Host-hkc_oauth_${state}`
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
    }, {
        getChatAuthorizationStatus: async () => ({
            authorized: true,
            eventSubConnected: true
        })
    });
});

test("Publication requires a server-confirmed chat authorization", async () => {
    await withServer(async ({ request, registry }) => {
        const session = await login(request);
        const response = await request(
            "/api/owner/channel/publication",
            {
                method: "POST",
                headers: actionHeaders(session),
                body: JSON.stringify({ isPublic: true })
            }
        );
        assert.equal(response.status, 409);
        assert.equal(registry.isPublic(OWNER_ID), false);
    }, {
        getChatAuthorizationStatus: async () => ({
            authorized: false,
            eventSubConnected: false
        })
    });
});

test("Owner can make an already-public channel private when Bridge status is unavailable", async () => {
    await withServer(async ({ request, registry }) => {
        registry.setPublic(OWNER_ID, OWNER_ID, true);
        const session = await login(request);

        const status = await request("/api/owner/me", {
            headers: { Cookie: session }
        });
        assert.equal(
            (await status.json()).chatAuthorization.authorized,
            null
        );
        assert.equal(registry.isPublic(OWNER_ID), true);

        const response = await request(
            "/api/owner/channel/publication",
            {
                method: "POST",
                headers: actionHeaders(session),
                body: JSON.stringify({ isPublic: false })
            }
        );
        assert.equal(response.status, 200);
        assert.equal(registry.isPublic(OWNER_ID), false);
    }, {
        getChatAuthorizationStatus: async () => {
            throw new Error("Bridge disconnected.");
        }
    });
});

test("Owner status is server-derived and revoked authorization unpublishes channel", async () => {
    await withServer(async ({ request, registry, changes }) => {
        registry.setPublic(OWNER_ID, OWNER_ID, true);
        const session = await login(request);
        const response = await request("/api/owner/me", {
            headers: { Cookie: session }
        });
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.deepEqual(body.chatAuthorization, {
            authorized: false,
            eventSubConnected: false
        });
        assert.equal(body.channel.isPublic, false);
        assert.equal(registry.isPublic(OWNER_ID), false);
        assert.deepEqual(changes, [OWNER_ID]);
    }, {
        getChatAuthorizationStatus: async twitchUserId => {
            assert.equal(twitchUserId, OWNER_ID);
            return {
                authorized: false,
                eventSubConnected: false
            };
        }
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
    }, {
        getChatAuthorizationStatus: async () => ({
            authorized: true,
            eventSubConnected: true
        })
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
