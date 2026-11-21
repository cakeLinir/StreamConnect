import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChannelRegistryStore } from "../../apps/gateway/dist/auth/channel-registry-store.js";

const directory = mkdtempSync(
    join(tmpdir(), "hkc-channel-registry-")
);

const database = join(directory, "registry.sqlite");
let store;

try {
    store = new ChannelRegistryStore(database);

    const channel = store.register(
        "123456",
        "StreamerA",
        "Streamer A",
        "123456"
    );

    assert.equal(channel.isPublic, false);
    assert.deepEqual(store.listPublic(), []);

    assert.throws(() => {
        store.setPublic("123456", "999999", true);
    }, /ownership verification failed/);

    assert.equal(
        store.setPublic("123456", "123456", true),
        true
    );

    assert.equal(store.isPublic("123456"), true);
    assert.equal(store.listPublic().length, 1);

    const updated = store.register(
        "123456",
        "StreamerNeu",
        "Streamer Neu",
        "123456"
    );

    assert.equal(updated.isPublic, true);
    assert.equal(updated.channelLogin, "streamerneu");

    assert.throws(() => {
        store.register(
            "123456",
            "AnderePerson",
            "Andere Person",
            "999999"
        );
    });

    assert.equal(
        store.setPublic("123456", "123456", false),
        true
    );

    assert.equal(store.isPublic("123456"), false);
    assert.deepEqual(store.listPublic(), []);

    store.close();
    store = undefined;

    store = new ChannelRegistryStore(database);

    assert.equal(store.isPublic("123456"), false);
    assert.equal(store.get("123456")?.channelLogin, "streamerneu");

    console.log(
        "OK: Registrierung, Eigentümerprüfung, Freigabe, Widerruf und Persistenz."
    );
} finally {
    store?.close();
    rmSync(directory, {
        recursive: true,
        force: true
    });
}
