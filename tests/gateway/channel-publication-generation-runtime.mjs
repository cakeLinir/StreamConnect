import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

const moduleUrl = pathToFileURL(
    join(
        process.cwd(),
        "apps/gateway/dist/auth/channel-registry-store.js"
    )
).href;

const { ChannelRegistryStore } = await import(moduleUrl);

test("Publication generation and migration", () => {
    const dir = mkdtempSync(
        join(tmpdir(), "hkc-publication-generation-")
    );

    const path = join(dir, "gateway.sqlite");
    let store;

    try {
        // Simuliert die bisherige Datenbankstruktur.
        const legacy = new DatabaseSync(path);

        legacy.exec(`
            CREATE TABLE twitch_channel_registry (
                channel_id TEXT PRIMARY KEY,
                channel_login TEXT NOT NULL,
                display_name TEXT NOT NULL,
                owner_twitch_id TEXT NOT NULL,
                is_public INTEGER NOT NULL DEFAULT 0,
                registered_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
        `);

        legacy.close();

        store = new ChannelRegistryStore(path);

        const registered = store.register(
            "123456",
            "example",
            "Example",
            "123456"
        );

        assert.equal(registered.isPublic, false);
        assert.equal(registered.publicationGeneration, 0);

        assert.equal(store.setPublic("123456", "123456", true), true);
        assert.equal(store.get("123456").publicationGeneration, 1);

        assert.equal(store.setPublic("123456", "123456", true), false);
        assert.equal(store.get("123456").publicationGeneration, 1);

        assert.equal(store.setPublic("123456", "123456", false), true);
        assert.equal(store.get("123456").publicationGeneration, 2);

        assert.equal(store.setPublic("123456", "123456", true), true);
        assert.equal(store.get("123456").publicationGeneration, 3);

        assert.throws(() => {
            store.setPublic("123456", "different-owner", false);
        });

        assert.equal(store.get("123456").publicationGeneration, 3);

        // Eine erneute Registrierung darf die Freigabe
        // und die Generation nicht verändern.
        store.register("123456", "renamed", "Renamed", "123456");

        assert.equal(store.get("123456").publicationGeneration, 3);
        assert.equal(store.get("123456").isPublic, true);

        store.close();
        store = null;

        // Persistenz über Neustart.
        store = new ChannelRegistryStore(path);

        assert.equal(store.get("123456").publicationGeneration, 3);
        assert.equal(store.get("123456").isPublic, true);

        console.log(
            "PASS: Migration, Generation, Eigentümerprüfung, " +
            "Idempotenz und Neustart."
        );
    } finally {
        store?.close();
        rmSync(dir, { recursive: true, force: true });
    }
});