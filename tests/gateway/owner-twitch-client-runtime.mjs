import assert from "node:assert/strict";
import { test } from "node:test";

import {
    OwnerTwitchClient
} from "../../apps/gateway/dist/auth/owner-twitch-client.js";

const config = {
    clientId: "hkc-test-client",
    clientSecret: "local-test-secret",
    redirectUri:
        "https://streamconnect.hundekuchenlive.de/auth/twitch/callback"
};

function response(body, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            "Content-Type": "application/json"
        }
    });
}

function createMock(options = {}) {
    const requests = [];

    const client = new OwnerTwitchClient({
        ...config,
        fetchImpl: async (url, init) => {
            requests.push({
                url: String(url),
                init
            });

            if (String(url).endsWith("/token")) {
                return response(
                    options.tokenBody ?? {
                        access_token: "test-access-token",
                        token_type: "bearer",
                        expires_in: 3600,
                        refresh_token: "test-refresh-token",
                        scope: []
                    },
                    options.tokenStatus ?? 200
                );
            }

            if (String(url).endsWith("/validate")) {
                return response(
                    options.validationBody ?? {
                        client_id: config.clientId,
                        user_id: "123456789",
                        login: "hundekuchenlive",
                        expires_in: 3600,
                        scopes: []
                    },
                    options.validationStatus ?? 200
                );
            }

            throw new Error("Unexpected network request.");
        }
    });

    return { client, requests };
}

test("Authorization URL uses configured redirect and state", () => {
    const { client } = createMock();
    const state = "a".repeat(43);
    const url = new URL(client.authorizationUrl(state));

    assert.equal(
        url.origin,
        "https://id.twitch.tv"
    );
    assert.equal(
        url.pathname,
        "/oauth2/authorize"
    );
    assert.equal(
        url.searchParams.get("response_type"),
        "code"
    );
    assert.equal(
        url.searchParams.get("client_id"),
        config.clientId
    );
    assert.equal(
        url.searchParams.get("redirect_uri"),
        config.redirectUri
    );
    assert.equal(url.searchParams.get("state"), state);
    assert.equal(url.searchParams.has("scope"), false);
});

test("Invalid OAuth state is rejected", () => {
    const { client } = createMock();

    assert.throws(
        () => client.authorizationUrl("invalid"),
        /Invalid owner OAuth state/
    );
});

test("Code exchange validates Twitch identity", async () => {
    const { client, requests } = createMock();

    const identity = await client.authenticate("valid-code");

    assert.deepEqual(identity, {
        twitchUserId: "123456789",
        login: "hundekuchenlive",
        expiresIn: 3600
    });

    assert.equal(requests.length, 2);

    const tokenRequest = requests[0];
    assert.equal(
        tokenRequest.url,
        "https://id.twitch.tv/oauth2/token"
    );
    assert.equal(tokenRequest.init.method, "POST");

    const parameters = new URLSearchParams(
        tokenRequest.init.body
    );

    assert.equal(
        parameters.get("grant_type"),
        "authorization_code"
    );
    assert.equal(parameters.get("code"), "valid-code");
    assert.equal(
        parameters.get("redirect_uri"),
        config.redirectUri
    );

    const validationRequest = requests[1];
    assert.equal(
        validationRequest.url,
        "https://id.twitch.tv/oauth2/validate"
    );
    assert.equal(
        validationRequest.init.headers.Authorization,
        "OAuth test-access-token"
    );
});

test("Missing authorization code is rejected", async () => {
    const { client, requests } = createMock();

    await assert.rejects(
        client.authenticate(""),
        /Authorization code required/
    );

    assert.equal(requests.length, 0);
});

test("Foreign Twitch client ID is rejected", async () => {
    const { client } = createMock({
        validationBody: {
            client_id: "foreign-client",
            user_id: "123456789",
            login: "hundekuchenlive",
            expires_in: 3600
        }
    });

    await assert.rejects(
        client.authenticate("valid-code"),
        /Invalid validated Twitch identity/
    );
});

test("Expired validated token is rejected", async () => {
    const { client } = createMock({
        validationBody: {
            client_id: config.clientId,
            user_id: "123456789",
            login: "hundekuchenlive",
            expires_in: 0
        }
    });

    await assert.rejects(
        client.authenticate("valid-code"),
        /Invalid validated Twitch identity/
    );
});

test("Invalid Twitch user ID is rejected", async () => {
    const { client } = createMock({
        validationBody: {
            client_id: config.clientId,
            user_id: "not-a-number",
            login: "hundekuchenlive",
            expires_in: 3600
        }
    });

    await assert.rejects(
        client.authenticate("valid-code"),
        /Invalid validated Twitch identity/
    );
});

test("Invalid token type is rejected", async () => {
    const { client, requests } = createMock({
        tokenBody: {
            access_token: "test-access-token",
            token_type: "invalid"
        }
    });

    await assert.rejects(
        client.authenticate("valid-code"),
        /Invalid Twitch token response/
    );

    assert.equal(requests.length, 1);
});

test("Failed token exchange is rejected", async () => {
    const { client, requests } = createMock({
        tokenStatus: 401
    });

    await assert.rejects(
        client.authenticate("valid-code"),
        /Twitch token exchange failed/
    );

    assert.equal(requests.length, 1);
});

test("Failed token validation is rejected", async () => {
    const { client, requests } = createMock({
        validationStatus: 401
    });

    await assert.rejects(
        client.authenticate("valid-code"),
        /Twitch token validation failed/
    );

    assert.equal(requests.length, 2);
});

test("Non-HTTPS public callback is rejected", () => {
    assert.throws(
        () => new OwnerTwitchClient({
            ...config,
            redirectUri:
                "http://streamconnect.hundekuchenlive.de/auth/twitch/callback"
        }),
        /Invalid OAuth redirect protocol/
    );
});