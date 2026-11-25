import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MessageStore } from "../../apps/gateway/dist/messaging/message-store.js";
import { DeliveryStore } from "../../apps/gateway/dist/messaging/delivery-store.js";
import { readChatQueue } from "../../apps/gateway/dist/messaging/queue-reader.js";
import { planDeliveries } from "../../apps/gateway/dist/messaging/delivery-planner.js";

const directory = mkdtempSync(
    join(tmpdir(), "hkc-delivery-planner-")
);

const databasePath = join(directory, "planner-test.sqlite");

const messageStore = new MessageStore(databasePath);
const deliveryStore = new DeliveryStore(databasePath);

try {
    const eventSubMessageId = randomUUID();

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
        text: "HKC delivery planner integration test",
        fragments: [{
            type: "text",
            text: "HKC delivery planner integration test"
        }],
        badges: [],
        color: null,
        sentAt: new Date().toISOString()
    };

    const stored = messageStore.store({
        eventSubMessageId,
        protocolMessageId: randomUUID(),
        payloadJson: JSON.stringify(message)
    });

    assert.equal(stored.stored, true);

    const queue = readChatQueue(messageStore);

    assert.equal(queue.messages.length, 1);
    assert.equal(queue.invalidMessages, 0);

    const recipients = [
        {
            recipientId: "hud-a",
            channelIds: ["123456"]
        },
        {
            recipientId: "hud-b",
            channelIds: ["123456"]
        },
        {
            recipientId: "hud-c",
            channelIds: ["999999"]
        }
    ];

    const first = planDeliveries(
        deliveryStore,
        queue.messages,
        recipients
    );

    assert.deepEqual(first, {
        created: 2,
        existing: 0,
        messagesWithoutRecipients: 0
    });

    assert.equal(deliveryStore.countPending("hud-a"), 1);
    assert.equal(deliveryStore.countPending("hud-b"), 1);
    assert.equal(deliveryStore.countPending("hud-c"), 0);

    console.log("PASS - Kanalbasierte Zustellungsplanung.");

    const second = planDeliveries(
        deliveryStore,
        queue.messages,
        recipients
    );

    assert.deepEqual(second, {
        created: 0,
        existing: 2,
        messagesWithoutRecipients: 0
    });

    console.log("PASS - Wiederholte Planung erzeugt keine Duplikate.");

    assert.equal(messageStore.countPending(), 1);

    console.log("PASS - Quellnachricht bleibt pending.");
    console.log("PASS - Delivery Planner Integrationstest vollständig bestanden.");
} catch (error) {
    console.error("FAIL -", error);
    process.exitCode = 1;
} finally {
    try {
        deliveryStore.close();
    } finally {
        try {
            messageStore.close();
        } finally {
            rmSync(directory, {
                recursive: true,
                force: true
            });
        }
    }
}
