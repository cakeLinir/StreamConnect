
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const modulePath = resolve(
    "apps/bridge/dist/auth/token-store.js"
);

const { TwitchTokenStore } = await import(
    pathToFileURL(modulePath).href
);

const directory = await mkdtemp(
    join(tmpdir(), "hkc-concurrency-")
);

const filePath = join(directory, "tokens.enc");
const key = randomBytes(32).toString("hex");

function record(id) {
    return {
        streamerId: id,
        twitchUserId: id,
        twitchLogin: `streamer_${id}`,
        accessToken: `access_${id}`,
        refreshToken: `refresh_${id}`,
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
    const store = new TwitchTokenStore(
        filePath,
        key
    );

    await store.load();

    await test("Concurrent writes preserve all accounts", async () => {
        await Promise.all(
            Array.from({ length: 50 }, (_, index) =>
                store.save(record(String(index)))
            )
        );

        assert.equal(
            store.listStreamerIds().length,
            50
        );
    });

    await test("Concurrent updates and deletes are ordered", async () => {
        const operations = [];

        for (let index = 0; index < 25; index++) {
            operations.push(
                store.delete(String(index))
            );
        }

        for (let index = 50; index < 75; index++) {
            operations.push(
                store.save(record(String(index)))
            );
        }

        await Promise.all(operations);

        assert.equal(
            store.listStreamerIds().length,
            50
        );
    });

    await test("Second active instance rejected", async () => {
        const second = new TwitchTokenStore(
            filePath,
            key
        );

        await assert.rejects(
            () => second.load(),
            /already opened/
        );
    });

    await store.flush();
    await store.close();

    await test("Reopening preserves final state", async () => {
        const reopened = new TwitchTokenStore(
            filePath,
            key
        );

        await reopened.load();

        assert.equal(
            reopened.listStreamerIds().length,
            50
        );

        assert.equal(reopened.get("0"), null);
        assert.equal(
            reopened.get("74")?.accessToken,
            "access_74"
        );

        await reopened.close();
    });

    console.log(
        "\nHKC OAuth concurrency tests: ALL PASS"
    );
} finally {
    await rm(directory, {
        recursive: true,
        force: true
    });
}
