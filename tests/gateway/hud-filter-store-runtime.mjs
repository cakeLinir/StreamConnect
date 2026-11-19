
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
    HudFilterStore
} from "../../apps/gateway/dist/filters/hud-filter-store.js";

const directory = mkdtempSync(
    join(tmpdir(), "hkc-filters-")
);

const store = new HudFilterStore(
    join(directory, "filters.sqlite")
);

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
} finally {
    store.close();
    rmSync(directory, {
        recursive: true,
        force: true
    });
}
