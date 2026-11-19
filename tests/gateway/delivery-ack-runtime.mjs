import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MessageStore } from "../../apps/gateway/dist/messaging/message-store.js";
import { DeliveryStore } from "../../apps/gateway/dist/messaging/delivery-store.js";

const directory = mkdtempSync(
    join(tmpdir(), "hkc-delivery-ack-")
);

const databasePath = join(directory, "gateway.sqlite");

let messages;
let deliveries;

try {
    messages = new MessageStore(databasePath);
    deliveries = new DeliveryStore(databasePath);

    messages.store({
        eventSubMessageId: "event-001",
        protocolMessageId: "protocol-001",
        payloadJson: "{}"
    });

    assert.equal(
        deliveries.createDelivery("hud-a", "event-001"),
        true
    );

    assert.equal(
        deliveries.createDelivery("hud-b", "event-001"),
        true
    );

    assert.equal(
        deliveries.acknowledge("hud-a", "event-001"),
        false
    );

    console.log(
        "PASS - ACK ohne Zustellversuch abgelehnt."
    );

    assert.equal(
        deliveries.recordAttempt("hud-a", "event-001"),
        true
    );

    assert.equal(
        deliveries.getDelivery("hud-a", "event-001")
            ?.attemptCount,
        1
    );

    console.log(
        "PASS - Zustellversuch persistiert."
    );

    assert.equal(
        deliveries.acknowledge("hud-a", "event-001"),
        true
    );

    const acknowledged = deliveries.getDelivery(
        "hud-a",
        "event-001"
    );

    assert.equal(
        acknowledged?.status,
        "acknowledged"
    );

    assert.ok(acknowledged?.acknowledgedAt);

    console.log(
        "PASS - Zustellung erfolgreich bestätigt."
    );

    assert.equal(
        deliveries.acknowledge("hud-a", "event-001"),
        false
    );

    console.log(
        "PASS - Doppeltes ACK verändert nichts."
    );

    assert.equal(
        deliveries.acknowledge("hud-b", "event-001"),
        false
    );

    assert.equal(
        deliveries.getDelivery("hud-b", "event-001")
            ?.status,
        "pending"
    );

    console.log(
        "PASS - Fremde Zustellung bleibt unbestätigt."
    );

    assert.equal(
        deliveries.recordAttempt("hud-a", "event-001"),
        false
    );

    console.log(
        "PASS - Bestätigte Zustellung nicht erneut versendbar."
    );

    assert.equal(
        deliveries.countPending("hud-a"),
        0
    );

    assert.equal(
        deliveries.countPending("hud-b"),
        1
    );

    console.log(
        "PASS - Empfängerbezogene Queue korrekt."
    );

    console.log(
        "PASS - SQLite-ACK-Integration bestanden."
    );
} finally {
    deliveries?.close();
    messages?.close();

    rmSync(directory, {
        recursive: true,
        force: true
    });
}
