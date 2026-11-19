import assert from "node:assert/strict";
import { MessageStore } from "../../apps/gateway/dist/messaging/message-store.js";
import { readChatQueue } from "../../apps/gateway/dist/messaging/queue-reader.js";

const databasePath = "./data/gateway.sqlite";
const store = new MessageStore(databasePath);

try {
    const pendingBefore = store.countPending();

    const result = readChatQueue(store, 100);

    console.log("Pending vorher:", pendingBefore);
    console.log("Gelesene Nachrichten:", result.messages.length);
    console.log("Ungültige Nachrichten:", result.invalidMessages);

    assert.equal(result.invalidMessages, 0);
    assert.equal(result.messages.length, pendingBefore);

    const expectedIds = [
        "b91c11ac-5e23-4278-898c-1a2f89e8e79d",
        "2185974a-fee4-4180-a2b0-4648ffa09be2"
    ];

    for (const id of expectedIds) {
        assert.ok(
            result.messages.some(
                message => message.eventSubMessageId === id
            ),
            `Gespeicherte Nachricht fehlt: ${id}`
        );
    }

    for (const message of result.messages) {
        console.log(
            `[QUEUE] ${message.eventSubMessageId} | ` +
            `${message.message.channel.login} | ` +
            `${message.message.author.displayName}: ` +
            `${message.message.text}`
        );
    }

    const pendingAfter = store.countPending();

    assert.equal(pendingAfter, pendingBefore);

    console.log("Pending nachher:", pendingAfter);
    console.log("PASS - Queue-Reader liest und validiert ohne Statusänderung.");
} catch (error) {
    console.error("FAIL -", error);
    process.exitCode = 1;
} finally {
    store.close();
}
