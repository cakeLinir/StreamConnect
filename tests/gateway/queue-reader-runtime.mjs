import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MessageStore } from "../../apps/gateway/dist/messaging/message-store.js";
import { readChatQueue } from "../../apps/gateway/dist/messaging/queue-reader.js";

const directory = mkdtempSync(
    join(tmpdir(), "hkc-queue-reader-")
);

const databasePath = join(directory, "gateway.sqlite");

let store;

try {
    store = new MessageStore(databasePath);

    const expectedIds = [
        randomUUID(),
        randomUUID()
    ];

    for (const eventSubMessageId of expectedIds) {
        const message = {
            twitchMessageId: randomUUID(),
            channel: {
                id: "123456",
                login: "testchannel",
                displayName: "TestChannel"
            },
            author: {
                id: "654321",
                login: "testuser",
                displayName: "TestUser"
            },
            text: "HKC queue reader integration test",
            fragments: [{
                type: "text",
                text: "HKC queue reader integration test"
            }],
            badges: [],
            color: null,
            sentAt: new Date().toISOString()
        };

        const result = store.store({
            eventSubMessageId,
            protocolMessageId: randomUUID(),
            payloadJson: JSON.stringify(message)
        });

        assert.equal(result.stored, true);
    }

    const pendingBefore = store.countPending();

    assert.equal(pendingBefore, 2);

    const result = readChatQueue(store, 100);

    assert.equal(result.invalidMessages, 0);
    assert.equal(result.messages.length, pendingBefore);

    for (const id of expectedIds) {
        assert.ok(
            result.messages.some(
                message => message.eventSubMessageId === id
            ),
            `Stored message missing: ${id}`
        );
    }

    assert.equal(store.countPending(), pendingBefore);

    console.log("PASS - Queue reader validates stored messages.");
    console.log("PASS - Queue reader preserves pending status.");
} finally {
    try {
        store?.close();
    } finally {
        rmSync(directory, {
            recursive: true,
            force: true
        });
    }
}