import assert from "node:assert/strict";
import test from "node:test";

import {
    OwnerOAuthStateStore
} from "../../apps/gateway/dist/auth/owner-oauth-state-store.js";

import {
    OwnerSessionStore
} from "../../apps/gateway/dist/auth/owner-session-store.js";

test("OAuth state is single-use", () => {
    const store = new OwnerOAuthStateStore();
    const state = store.issue("http://localhost:3006/callback");

    assert.ok(store.consume(state));
    assert.equal(store.consume(state), null);
    assert.equal(store.consume("invalid"), null);
});

test("OAuth state expires", async () => {
    const store = new OwnerOAuthStateStore(1);
    const state = store.issue("http://localhost:3006/callback");

    await new Promise(resolve => setTimeout(resolve, 20));

    assert.equal(store.cleanup(), 1);
    assert.equal(store.consume(state), null);
});

test("Owner session resolves authenticated identity", () => {
    const store = new OwnerSessionStore();

    const identity = {
        twitchUserId: "123456",
        login: "streamer",
        displayName: "Streamer"
    };

    const token = store.issue(identity);

    assert.deepEqual(store.get(token), identity);
    assert.equal(store.get("invalid"), null);
    assert.equal(store.revoke(token), true);
    assert.equal(store.get(token), null);
});

test("Owner session expires", async () => {
    const store = new OwnerSessionStore(1);

    const token = store.issue({
        twitchUserId: "123456",
        login: "streamer",
        displayName: "Streamer"
    });

    await new Promise(resolve => setTimeout(resolve, 20));

    assert.equal(store.get(token), null);
});

test("Owner session rejects invalid identity", () => {
    const store = new OwnerSessionStore();

    assert.throws(() => store.issue({
        twitchUserId: "not-a-twitch-id",
        login: "streamer",
        displayName: "Streamer"
    }));
});