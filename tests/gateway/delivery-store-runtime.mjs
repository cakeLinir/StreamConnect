import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
    DeliveryStore
} from "../../apps/gateway/dist/messaging/delivery-store.js";

const directory = mkdtempSync(
    join(tmpdir(), "hkc-delivery-store-")
);

const databasePath = join(directory, "delivery-test.sqlite");

const eventSubMessageId = randomUUID();

const db = new DatabaseSync(databasePath);

try {
    db.exec(`
        CREATE TABLE incoming_chat_messages (
            eventsub_message_id TEXT PRIMARY KEY
        );
    `);

    db.prepare(`
        INSERT INTO incoming_chat_messages (
            eventsub_message_id
        ) VALUES (?)
    `).run(eventSubMessageId);
} finally {
    db.close();
}

let store = new DeliveryStore(databasePath);

try {
    assert.equal(
        store.createDelivery("hud-a", eventSubMessageId),
        true
    );

    assert.equal(
        store.createDelivery("hud-b", eventSubMessageId),
        true
    );

    assert.equal(
        store.createDelivery("hud-a", eventSubMessageId),
        false
    );

    assert.equal(store.countPending("hud-a"), 1);
    assert.equal(store.countPending("hud-b"), 1);

    const hudA = store.readPending("hud-a");
    const hudB = store.readPending("hud-b");

    assert.equal(hudA.length, 1);
    assert.equal(hudB.length, 1);

    assert.equal(hudA[0].status, "pending");
    assert.equal(hudB[0].status, "pending");

    assert.equal(hudA[0].attemptCount, 0);
    assert.equal(hudB[0].attemptCount, 0);

    console.log("PASS - Zwei HUD-Empfänger angelegt.");
    console.log("PASS - Doppelte Zustellung verhindert.");

    store.close();

    store = new DeliveryStore(databasePath);

    assert.equal(store.countPending("hud-a"), 1);
    assert.equal(store.countPending("hud-b"), 1);

    console.log("PASS - Zustellungen nach Datenbank-Neustart erhalten.");

    const missingMessageId = randomUUID();

    assert.throws(() => {
        store.createDelivery("hud-c", missingMessageId);
    });

    console.log("PASS - Zustellung ohne gespeicherte Quellnachricht abgelehnt.");

    console.log(
        "PASS - DeliveryStore-Integrationstest vollständig bestanden."
    );
} catch (error) {
    console.error("FAIL -", error);
    process.exitCode = 1;
} finally {
    try {
        store.close();
    } finally {
        rmSync(directory, {
            recursive: true,
            force: true
        });
    }
}
