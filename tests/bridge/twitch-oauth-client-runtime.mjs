
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const moduleUrl = pathToFileURL(
    resolve(
        "apps/bridge/dist/auth/twitch-oauth-client.js"
    )
).href;

const { TwitchOAuthClient } =
    await import(moduleUrl);

const state = "a".repeat(64);
const requests = [];

const fakeFetch = async (url, options) => {
    requests.push({
        url: String(url),
        options
    });

    if (String(url).endsWith("/validate")) {
        return new Response(
            JSON.stringify({
                client_id: "test-client",
                login: "streamer_a",
                user_id: "1001",
                scopes: ["user:read:chat"],
                expires_in: 3600
            }),
            {
                status: 200,
                headers: {
                    "Content-Type":
                        "application/json"
                }
            }
        );
    }

    return new Response(
        JSON.stringify({
            access_token: "test-access",
            refresh_token: "test-refresh",
            expires_in: 3600,
            scope: ["user:read:chat"],
            token_type: "bearer"
        }),
        {
            status: 200,
            headers: {
                "Content-Type":
                    "application/json"
            }
        }
    );
};

const client = new TwitchOAuthClient({
    clientId: "test-client",
    clientSecret: "test-secret",
    redirectUri:
        "http://localhost:3000/auth/twitch/callback",
    scopes: ["user:read:chat"],
    fetchImpl: fakeFetch
});

const url = new URL(
    client.createAuthorizationUrl(state)
);

assert.equal(
    url.hostname,
    "id.twitch.tv"
);

assert.equal(
    url.searchParams.get("response_type"),
    "code"
);

assert.equal(
    url.searchParams.get("state"),
    state
);

console.log("PASS: Authorization URL");

const tokens = await client.exchangeCode(
    "test-code"
);

assert.equal(
    tokens.accessToken,
    "test-access"
);

const exchangeBody = new URLSearchParams(
    requests.at(-1).options.body
);

assert.equal(
    exchangeBody.get("grant_type"),
    "authorization_code"
);

assert.equal(
    exchangeBody.get("code"),
    "test-code"
);

console.log("PASS: Authorization code exchange");

const refreshed = await client.refreshTokens(
    "old-refresh"
);

assert.equal(
    refreshed.refreshToken,
    "test-refresh"
);

const refreshBody = new URLSearchParams(
    requests.at(-1).options.body
);

assert.equal(
    refreshBody.get("grant_type"),
    "refresh_token"
);

assert.equal(
    refreshBody.get("refresh_token"),
    "old-refresh"
);

console.log("PASS: Token refresh");

const user = await client.validateToken(
    "test-access"
);

assert.equal(user.userId, "1001");
assert.equal(user.login, "streamer_a");

console.log("PASS: Twitch identity validation");

const invalidClient = new TwitchOAuthClient({
    clientId: "other-client",
    clientSecret: "test-secret",
    redirectUri:
        "http://localhost:3000/auth/twitch/callback",
    scopes: ["user:read:chat"],
    fetchImpl: fakeFetch
});

await assert.rejects(
    () => invalidClient.validateToken("test-access"),
    /another application/
);

console.log("PASS: Foreign client ID rejected");

console.log(
    "\nHKC Twitch OAuth client runtime tests: ALL PASS"
);
