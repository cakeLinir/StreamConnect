
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

async function load(name) {
    const file = resolve(
        `apps/bridge/dist/auth/${name}.js`
    );

    return import(pathToFileURL(file).href);
}

const { OAuthStateStore } =
    await load("oauth-state-store");

const { TwitchTokenStore } =
    await load("token-store");

const { TwitchOAuthService } =
    await load("twitch-oauth-service");

const { OAuthHttpServer } =
    await load("oauth-http-server");

const directory = await mkdtemp(
    join(tmpdir(), "hkc-oauth-callback-")
);

const tokenStore = new TwitchTokenStore(
    join(directory, "tokens.enc"),
    randomBytes(32).toString("hex")
);

const states = new OAuthStateStore();

const redirectUri =
    "http://localhost:3000/auth/twitch/callback";

const calls = [];

const oauth = {
    createAuthorizationUrl(state) {
        const url = new URL(
            "https://id.twitch.tv/oauth2/authorize"
        );

        url.searchParams.set("state", state);

        return url.toString();
    },

    async exchangeCode(code) {
        calls.push(code);

        if (code === "invalid-code") {
            throw new Error(
                "Invalid authorization code."
            );
        }

        // Erzwingt einen asynchronen Übergang,
        // damit parallele Aufrufe geprüft werden.
        await new Promise(resolve =>
            setImmediate(resolve)
        );

        return {
            accessToken: code,
            refreshToken: `refresh-${code}`,
            expiresIn: 3600,
            scopes:
                code === "missing-scope"
                    ? []
                    : ["user:read:chat"]
        };
    },

    async validateToken(accessToken) {
        const accounts = {
            "account-a": ["1001", "streamer_a"],
            "account-b": ["2002", "streamer_b"],
            "account-c": ["3003", "streamer_c"],
            "account-d": ["4004", "streamer_d"],
            "account-e": ["5005", "streamer_e"],
            "parallel-a": ["6006", "streamer_parallel"],
            "parallel-b": ["6006", "streamer_parallel"],
            "missing-scope": ["7007", "streamer_scope"]
        };

        const account =
            accounts[accessToken] ??
            ["9999", "streamer_unknown"];

        return {
            clientId: "test-client",
            userId: account[0],
            login: account[1],
            scopes:
                accessToken === "missing-scope"
                    ? []
                    : ["user:read:chat"],
            expiresIn: 3600
        };
    }
};

const service = new TwitchOAuthService({
    states,
    oauth,
    tokens: tokenStore,
    redirectUri,
    requiredScopes: ["user:read:chat"]
});

function getState(streamerId) {
    const url = new URL(
        service.createAuthorization(streamerId)
    );

    const state = url.searchParams.get("state");

    assert.ok(state);

    return state;
}

async function test(name, callback) {
    await callback();
    console.log(`PASS: ${name}`);
}

let server;

try {
    await tokenStore.load();

    await test(
        "Successful streamer authorization",
        async () => {
            const state = getState("streamer-a");

            const result =
                await service.completeAuthorization(
                    state,
                    "account-a"
                );

            assert.equal(
                result.twitchUserId,
                "1001"
            );

            assert.equal(
                tokenStore.get("streamer-a")
                    ?.twitchLogin,
                "streamer_a"
            );
        }
    );

    await test(
        "OAuth state cannot be reused",
        async () => {
            const state = getState("streamer-b");

            await service.completeAuthorization(
                state,
                "account-b"
            );

            await assert.rejects(
                service.completeAuthorization(
                    state,
                    "account-b"
                ),
                /Invalid or expired OAuth state/
            );
        }
    );

    await test(
        "Duplicate Twitch account rejected",
        async () => {
            const state = getState("streamer-c");

            await assert.rejects(
                service.completeAuthorization(
                    state,
                    "account-a"
                ),
                /already linked/
            );

            assert.equal(
                tokenStore.get("streamer-c"),
                null
            );
        }
    );

    await test(
        "Invalid authorization code rejected",
        async () => {
            const state = getState("streamer-d");

            await assert.rejects(
                service.completeAuthorization(
                    state,
                    "invalid-code"
                ),
                /Invalid authorization code/
            );

            assert.equal(
                tokenStore.get("streamer-d"),
                null
            );
        }
    );

    await test(
        "Missing Twitch scope rejected",
        async () => {
            const state = getState("streamer-scope");

            await assert.rejects(
                service.completeAuthorization(
                    state,
                    "missing-scope"
                ),
                /Missing Twitch scope/
            );

            assert.equal(
                tokenStore.get("streamer-scope"),
                null
            );
        }
    );

    await test(
        "Parallel account linking is serialized",
        async () => {
            const first = getState("parallel-one");
            const second = getState("parallel-two");

            const results = await Promise.allSettled([
                service.completeAuthorization(
                    first,
                    "parallel-a"
                ),
                service.completeAuthorization(
                    second,
                    "parallel-b"
                )
            ]);

            const successful = results.filter(
                result => result.status === "fulfilled"
            );

            const rejected = results.filter(
                result => result.status === "rejected"
            );

            assert.equal(successful.length, 1);
            assert.equal(rejected.length, 1);

            assert.match(
                String(rejected[0].reason),
                /already linked/
            );

            const linked = [
                tokenStore.get("parallel-one"),
                tokenStore.get("parallel-two")
            ].filter(Boolean);

            assert.equal(linked.length, 1);

            assert.equal(
                linked[0].twitchUserId,
                "6006"
            );
        }
    );

    await test(
        "Cancelled OAuth state cannot be reused",
        async () => {
            const state = getState("cancelled-user");

            assert.equal(
                service.cancelAuthorization(state),
                true
            );

            assert.equal(
                service.cancelAuthorization(state),
                false
            );

            await assert.rejects(
                service.completeAuthorization(
                    state,
                    "account-c"
                ),
                /Invalid or expired OAuth state/
            );
        }
    );

    server = new OAuthHttpServer({
        service,
        host: "127.0.0.1",
        port: 0,
        callbackPath: "/auth/twitch/callback",
        setupKey: "local-test-setup-key",
        setupStreamerId: "123456789"
    });

    const port = await server.listen();

    const base =
        `http://127.0.0.1:${port}`;

    await test(
        "HTTP callback completes valid authorization",
        async () => {
            const state = getState("http-success");

            const response = await fetch(
                `${base}/auth/twitch/callback` +
                `?state=${state}&code=account-c`
            );

            assert.equal(response.status, 200);

            assert.equal(
                tokenStore.get("http-success")
                    ?.twitchUserId,
                "3003"
            );
        }
    );

    await test(
        "HTTP callback rejects duplicate account",
        async () => {
            const state = getState("http-duplicate");

            const response = await fetch(
                `${base}/auth/twitch/callback` +
                `?state=${state}&code=account-c`
            );

            assert.equal(response.status, 400);

            assert.equal(
                tokenStore.get("http-duplicate"),
                null
            );
        }
    );

    await test(
        "HTTP denial invalidates OAuth state",
        async () => {
            const state = getState("http-denied");

            const denied = await fetch(
                `${base}/auth/twitch/callback` +
                `?state=${state}&error=access_denied`
            );

            assert.equal(denied.status, 400);

            const callsBefore = calls.length;

            const replay = await fetch(
                `${base}/auth/twitch/callback` +
                `?state=${state}&code=account-d`
            );

            assert.equal(replay.status, 400);

            assert.equal(
                calls.length,
                callsBefore
            );

            assert.equal(
                tokenStore.get("http-denied"),
                null
            );
        }
    );

    await test(
        "HTTP callback rejects missing parameters",
        async () => {
            const response = await fetch(
                `${base}/auth/twitch/callback`
            );

            assert.equal(response.status, 400);
        }
    );

    await test(
        "HTTP callback rejects invalid state",
        async () => {
            const response = await fetch(
                `${base}/auth/twitch/callback` +
                "?state=invalid&code=account-d"
            );

            assert.equal(response.status, 400);
        }
    );

    await test(
        "HTTP callback rejects unsupported method",
        async () => {
            const response = await fetch(
                `${base}/auth/twitch/callback`,
                { method: "POST" }
            );

            assert.equal(response.status, 405);
        }
    );

    await test(
        "HTTP callback returns 404 for unknown path",
        async () => {
            const response = await fetch(
                `${base}/unknown`
            );

            assert.equal(response.status, 404);
        }
    );

    console.log(
        "\nHKC OAuth callback security tests: ALL PASS"
    );
} finally {
    if (server) {
        await server.close();
    }

    await tokenStore.close();

    await rm(directory, {
        recursive: true,
        force: true
    });
}
