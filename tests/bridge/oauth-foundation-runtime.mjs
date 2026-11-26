
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
    mkdtemp,
    readFile,
    rm,
    writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

async function loadModule(name) {
    const candidates = [
        `apps/bridge/dist/auth/${name}.js`,
        `apps/bridge/dist/src/auth/${name}.js`
    ];

    for (const candidate of candidates) {
        try {
            return await import(
                pathToFileURL(resolve(candidate)).href
            );
        } catch (error) {
            if (error.code !== "ERR_MODULE_NOT_FOUND") {
                throw error;
            }
        }
    }

    throw new Error(
        `Compiled module not found: ${name}`
    );
}

const { OAuthStateStore } =
    await loadModule("oauth-state-store");

const { TwitchTokenStore } =
    await loadModule("token-store");

const directory = await mkdtemp(
    join(tmpdir(), "hkc-oauth-foundation-")
);

const filePath = join(directory, "tokens.enc");
const key = randomBytes(32).toString("hex");
const wrongKey = randomBytes(32).toString("hex");

function record(streamerId, twitchUserId) {
    return {
        streamerId,
        twitchUserId,
        twitchLogin: `streamer_${streamerId}`,
        accessToken: `access_${streamerId}`,
        refreshToken: `refresh_${streamerId}`,
        scopes: ["user:read:chat"],
        expiresAt: "2027-01-01T00:00:00.000Z",
        updatedAt: "2026-11-19T00:00:00.000Z"
    };
}

async function test(name, fn) {
    await fn();
    console.log(`PASS: ${name}`);
}

try {
    await test("OAuth state one-time use", () => {
        const store = new OAuthStateStore();

        const state = store.create(
            "streamer-a",
            "http://localhost:3000/callback",
            "1001"
        );

        const result = store.consume(state);

        assert.equal(
            result?.streamerId,
            "streamer-a"
        );

        assert.equal(store.consume(state), null);
        assert.equal(store.pendingCount, 0);
    });

    await test("OAuth state expiration", () => {
        let now = 1000;

        const store = new OAuthStateStore({
            ttlMs: 100,
            now: () => now
        });

        const state = store.create(
            "streamer-a",
            "http://localhost/callback",
            "1001"
        );

        now = 1100;

        assert.equal(store.consume(state), null);
    });

    await test("OAuth state capacity", () => {
        const store = new OAuthStateStore({
            maxPending: 1
        });

        store.create("a", "http://localhost", "1001");

        assert.throws(() => {
            store.create("b", "http://localhost");
        });
    });

    await test("OAuth state requires a Twitch identity binding", () => {
        const store = new OAuthStateStore();

        assert.throws(() => {
            store.create(
                "streamer-a",
                "http://localhost/callback",
                "not-a-twitch-id"
            );
        });
    });

    await test("Invalid encryption key rejected", () => {
        assert.throws(() => {
            new TwitchTokenStore(filePath, "invalid");
        });
    });

    const store = new TwitchTokenStore(
        filePath,
        key
    );

    await store.load();

    await test("Two independent streamer accounts", async () => {
        await store.save(record("a", "1001"));
        await store.save(record("b", "1002"));

        assert.equal(
            store.listStreamerIds().length,
            2
        );

        assert.equal(
            store.get("a")?.twitchUserId,
            "1001"
        );

        assert.equal(
            store.get("b")?.twitchUserId,
            "1002"
        );
    });

    await test("Tokens encrypted on disk", async () => {
        const contents = await readFile(
            filePath,
            "utf8"
        );

        assert.equal(
            contents.includes("access_a"),
            false
        );

        assert.equal(
            contents.includes("refresh_b"),
            false
        );

        assert.equal(
            contents.includes("streamer_a"),
            false
        );
    });

    await store.close();

    await test("Persistence after reopening", async () => {
        const reopened = new TwitchTokenStore(
            filePath,
            key
        );

        await reopened.load();

        try {
            assert.equal(
                reopened.get("a")?.accessToken,
                "access_a"
            );

            assert.equal(
                reopened.get("b")?.refreshToken,
                "refresh_b"
            );
        } finally {
            await reopened.close();
        }
    });

    await test("Wrong key rejected", async () => {
        const invalid = new TwitchTokenStore(
            filePath,
            wrongKey
        );

        await assert.rejects(
            () => invalid.load()
        );
    });

    await test("Tampering rejected", async () => {
        const original = await readFile(
            filePath,
            "utf8"
        );

        const encrypted = JSON.parse(original);

        const ciphertext = Buffer.from(
            encrypted.ciphertext,
            "base64"
        );

        ciphertext[0] ^= 1;

        encrypted.ciphertext =
            ciphertext.toString("base64");

        try {
            await writeFile(
                filePath,
                JSON.stringify(encrypted)
            );

            const tampered =
                new TwitchTokenStore(filePath, key);

            await assert.rejects(
                () => tampered.load()
            );
        } finally {
            await writeFile(filePath, original);
        }
    });

    await test("Delete one streamer only", async () => {
        const active = new TwitchTokenStore(
            filePath,
            key
        );

        await active.load();

        try {
            assert.equal(
                await active.delete("a"),
                true
            );

            assert.equal(active.get("a"), null);

            assert.equal(
                active.get("b")?.twitchUserId,
                "1002"
            );
        } finally {
            await active.close();
        }

        const reopened = new TwitchTokenStore(
            filePath,
            key
        );

        await reopened.load();

        try {
            assert.equal(
                reopened.get("a"),
                null
            );

            assert.equal(
                reopened.get("b")?.twitchUserId,
                "1002"
            );
        } finally {
            await reopened.close();
        }
    });

    console.log(
        "\nHKC OAuth foundation runtime tests: ALL PASS"
    );
} finally {
    await rm(directory, {
        recursive: true,
        force: true
    });
}
