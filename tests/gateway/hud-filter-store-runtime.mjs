
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
    HudFilterCapacityError,
    HudFilterStore
} from "../../apps/gateway/dist/filters/hud-filter-store.js";

const directory = mkdtempSync(
    join(tmpdir(), "hkc-filters-")
);

const databasePath = join(directory, "filters.sqlite");
const store = new HudFilterStore(databasePath);

try {
    const recipientId = "hud-1";

    store.add(
        recipientId,
        "global",
        null,
        "user-bot",
        "nightbot"
    );

    store.add(
        recipientId,
        "channel",
        "channel-partner",
        "user-special",
        "specialuser"
    );

    const check = (channelId, authorId) =>
        store.isExcluded({
            recipientId,
            channelId,
            authorId
        });

    assert.equal(
        check("channel-own", "user-bot"),
        true
    );

    assert.equal(
        check("channel-partner", "user-bot"),
        true
    );

    assert.equal(
        check("channel-partner", "user-special"),
        true
    );

    assert.equal(
        check("channel-own", "user-special"),
        false
    );

    assert.equal(
        check("channel-own", "normal-viewer"),
        false
    );

    assert.equal(store.list(recipientId).length, 2);

    store.remove(
        recipientId,
        "global",
        null,
        "user-bot"
    );

    assert.equal(
        check("channel-own", "user-bot"),
        false
    );

    console.log(
        "OK: Global and channel-specific HUD filters."
    );

    const full = "hud-capacity";
    for (let index = 0; index < 1000; index++) {
        assert.equal(store.add(full, "global", null, `id-${index}`, `user-${index}`), true);
    }
    assert.equal(store.list(full).length, 1000);
    assert.equal(store.add(full, "global", null, "id-0", "user-0"), false);
    assert.throws(
        () => store.add(full, "global", null, "extra", "extra-user"),
        HudFilterCapacityError
    );
    assert.equal(store.add("other-recipient", "global", null, "extra", "extra-user"), true);

    // A database created before the limit can contain more rows. Keep the
    // existing exclusions applied and allow removal without deleting entries automatically.
    const previous = new DatabaseSync(databasePath);
    try {
        previous.prepare(`
            INSERT INTO hud_excluded_users VALUES (?, 'global', '', 'legacy', 'legacy-user', ?)
        `).run(full, new Date().toISOString());
    } finally {
        previous.close();
    }
    assert.throws(() => store.list(full), HudFilterCapacityError);
    assert.equal(store.isExcluded({ recipientId: full, channelId: "channel", authorId: "legacy" }), true);
    assert.equal(store.remove(full, "global", null, "id-0"), true);
    assert.equal(store.list(full).length, 1000);
    assert.equal(store.remove(full, "global", null, "legacy"), true);
    assert.equal(store.add(full, "global", null, "extra", "extra-user"), true);
    console.log("OK: Existing filter protocol capacity, recipient isolation, and recovery by removal.");
} finally {
    store.close();
    rmSync(directory, {
        recursive: true,
        force: true
    });
}
