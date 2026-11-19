import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
    ChannelAuthorizationStore
} from "../../apps/gateway/dist/auth/channel-authorization-store.js";

const directory = mkdtempSync(
    join(tmpdir(), "hkc-channel-auth-")
);

const databasePath = join(directory, "gateway.sqlite");

let store;

try {
    store = new ChannelAuthorizationStore(databasePath);

    assert.equal(store.grant("hud-a", "channel-a"), true);
    assert.equal(store.grant("hud-a", "channel-b"), true);
    assert.equal(store.grant("hud-b", "channel-b"), true);

    console.log("PASS - Kanalberechtigungen vergeben.");

    assert.equal(store.grant("hud-a", "channel-a"), false);

    console.log("PASS - Doppelte Berechtigung verhindert.");

    assert.deepEqual(
        store.getAuthorizedChannels("hud-a"),
        ["channel-a", "channel-b"]
    );

    assert.deepEqual(
        store.getAuthorizedChannels("hud-b"),
        ["channel-b"]
    );

    console.log("PASS - Empfängerberechtigungen getrennt.");

    assert.equal(
        store.validateSelection("hud-a", ["channel-a"]),
        true
    );

    assert.equal(
        store.validateSelection("hud-a", ["channel-a", "channel-b"]),
        true
    );

    assert.equal(
        store.validateSelection("hud-b", ["channel-a"]),
        false
    );

    console.log("PASS - Nicht autorisierte Auswahl abgelehnt.");

    assert.equal(store.revoke("hud-a", "channel-a"), true);

    assert.equal(
        store.validateSelection("hud-a", ["channel-a"]),
        false
    );

    console.log("PASS - Berechtigungsentzug wirksam.");

    store.close();
    store = undefined;

    store = new ChannelAuthorizationStore(databasePath);

    assert.deepEqual(
        store.getAuthorizedChannels("hud-a"),
        ["channel-b"]
    );

    console.log("PASS - Berechtigungen nach Neustart erhalten.");

    console.log("PASS - SQLite-Kanalautorisierung bestanden.");
} catch (error) {
    console.error("FAIL -", error);
    process.exitCode = 1;
} finally {
    store?.close();
    rmSync(directory, {
        recursive: true,
        force: true
    });
}
