import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import WebSocket from "ws";

import { ChannelAuthorizationStore } from "../../apps/gateway/dist/auth/channel-authorization-store.js";
import { DEVICE_INACTIVITY_MS, DeviceStore } from "../../apps/gateway/dist/auth/device-store.js";
import { HudTicketStore } from "../../apps/gateway/dist/auth/hud-ticket-store.js";
import { startHudServer } from "../../apps/gateway/dist/connections/hud-server.js";
import { HudFilterStore } from "../../apps/gateway/dist/filters/hud-filter-store.js";
import { DeliveryStore } from "../../apps/gateway/dist/messaging/delivery-store.js";
import { MessageStore } from "../../apps/gateway/dist/messaging/message-store.js";
import { RetentionService } from "../../apps/gateway/dist/messaging/retention-service.js";

const start = Date.now();
const cutoff = start - DEVICE_INACTIVITY_MS;
const dayMs = 24 * 60 * 60 * 1000;
const channelId = "test-channel";

function fixture(t) {
    const directory = mkdtempSync(join(tmpdir(), "streamconnect-device-retention-"));
    const databasePath = join(directory, "gateway.sqlite");
    const clock = { now: start };
    const devices = new DeviceStore(databasePath, undefined, () => clock.now);
    const messages = new MessageStore(databasePath);
    const deliveries = new DeliveryStore(databasePath);
    const authorizations = new ChannelAuthorizationStore(databasePath);
    const filters = new HudFilterStore(databasePath);
    const db = new DatabaseSync(databasePath, { enableForeignKeyConstraints: true });
    const retention = new RetentionService(databasePath, undefined, devices);

    t.after(() => {
        retention.close();
        db.close();
        filters.close();
        authorizations.close();
        deliveries.close();
        messages.close();
        devices.close();
        rmSync(directory, { recursive: true, force: true });
    });

    return { devices, messages, deliveries, authorizations, filters, db, retention, clock };
}

function registerAt(fixture, timestamp) {
    fixture.clock.now = timestamp;
    return fixture.devices.register();
}

function storeChat(messages, eventSubMessageId) {
    const saved = messages.store({
        eventSubMessageId,
        protocolMessageId: randomUUID(),
        channelId,
        publicationGeneration: 1,
        payloadJson: JSON.stringify({
            author: { id: "810411" },
            text: "Synthetic device retention fixture"
        })
    });
    assert.equal(saved.stored, true);
}

test("Inactive identities and dependent rows expire atomically at 365 days", t => {
    const stores = fixture(t);
    const { devices, messages, deliveries, authorizations, filters, db, retention, clock } = stores;
    const immediatelyBeforeCutoff = registerAt(stores, cutoff - 1);
    const atCutoff = registerAt(stores, cutoff);
    const immediatelyAfterCutoff = registerAt(stores, cutoff + 1);
    const regularlyUsed = registerAt(stores, cutoff - 30 * dayMs);
    const recentlyRevoked = registerAt(stores, start - dayMs);

    clock.now = regularlyUsed.expiresAt - 1;
    assert.equal(devices.authenticate(regularlyUsed.deviceId, regularlyUsed.credential)?.lastSeenAt, clock.now);
    clock.now = start - 1000;
    assert.equal(devices.revoke(recentlyRevoked.deviceId), true);
    clock.now = start;

    assert.equal(atCutoff.expiresAt, start);
    assert.equal(devices.authenticate(atCutoff.deviceId, atCutoff.credential), null);
    assert.equal(devices.authenticate(regularlyUsed.deviceId, regularlyUsed.credential), null);
    assert.equal(devices.authenticate(recentlyRevoked.deviceId, recentlyRevoked.credential), null);

    const chat = "shared-message";
    storeChat(messages, chat);
    storeChat(messages, "expired-message");
    db.prepare("UPDATE incoming_chat_messages SET received_at = ? WHERE eventsub_message_id = 'expired-message'")
        .run(new Date(start - 2 * dayMs).toISOString());

    const recipientIds = [
        immediatelyBeforeCutoff.deviceId,
        atCutoff.deviceId,
        immediatelyAfterCutoff.deviceId,
        regularlyUsed.deviceId,
        recentlyRevoked.deviceId,
        "legacy-recipient"
    ];
    for (const recipient of recipientIds) {
        assert.equal(deliveries.createDelivery(recipient, chat), true);
        assert.equal(authorizations.grant(recipient, channelId), true);
        assert.equal(filters.add(recipient, "global", null, "810411", "test-user"), true);
    }
    db.exec(`
        CREATE TRIGGER fail_device_cleanup
        BEFORE DELETE ON hud_devices
        BEGIN SELECT RAISE(ABORT, 'device cleanup test failure'); END
    `);
    assert.throws(() => retention.runOnce(new Date(start)), /device cleanup test failure/);
    for (const recipient of recipientIds) {
        assert.ok(deliveries.getDelivery(recipient, chat));
        assert.equal(authorizations.isAuthorized(recipient, channelId), true);
        assert.equal(filters.list(recipient).length, 1);
    }
    assert.ok(db.prepare("SELECT 1 FROM incoming_chat_messages WHERE eventsub_message_id = 'expired-message'").get());
    db.exec("DROP TRIGGER fail_device_cleanup");

    const result = retention.runOnce(new Date(start));
    assert.equal(result.deletedDevices, 2);
    assert.equal(result.deletedDeliveries, 2);
    assert.equal(result.deletedDeviceAuthorizations, 2);
    assert.equal(result.deletedDeviceFilters, 2);
    assert.equal(result.deletedMessages, 1);
    assert.equal(result.deviceInactivityCutoff, new Date(cutoff).toISOString());
    for (const recipient of recipientIds.slice(0, 2)) {
        assert.equal(devices.get(recipient), null);
        assert.equal(deliveries.getDelivery(recipient, chat), null);
        assert.equal(authorizations.isAuthorized(recipient, channelId), false);
        assert.equal(filters.list(recipient).length, 0);
    }
    for (const recipient of recipientIds.slice(2)) {
        assert.ok(deliveries.getDelivery(recipient, chat));
        assert.equal(authorizations.isAuthorized(recipient, channelId), true);
        assert.equal(filters.list(recipient).length, 1);
    }
    assert.equal(devices.get(regularlyUsed.deviceId)?.expiresAt, regularlyUsed.expiresAt);
    assert.ok(devices.get(recentlyRevoked.deviceId)?.revokedAt);
    assert.ok(messages.getMessage(chat));
    assert.equal(retention.runOnce(new Date(start)).deletedDevices, 0);
    assert.equal(retention.runOnce(new Date(start + 1)).deletedDevices, 1);
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

async function connect(port) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/hud`);
    await once(ws, "open");
    return ws;
}

function send(ws, type, payload) {
    ws.send(JSON.stringify({
        protocolVersion: 1,
        type,
        payload,
        messageId: randomUUID(),
        sentAt: new Date().toISOString()
    }));
}

async function exchange(ws, type, payload, expectedType) {
    const response = once(ws, "message", { signal: AbortSignal.timeout(3000) });
    send(ws, type, payload);
    const [bytes] = await response;
    const packet = JSON.parse(bytes.toString());
    assert.equal(packet.type, expectedType);
    return packet.payload;
}

test("Validated HUD activity advances inactivity clock without extending expiry", async t => {
    const stores = fixture(t);
    const { devices, retention, clock } = stores;
    const active = registerAt(stores, start);
    assert.equal(devices.authenticate(active.deviceId, active.credential)?.lastSeenAt, start);

    const tickets = new HudTicketStore();
    const identity = { kind: "device", recipientId: active.deviceId, streamerId: active.deviceId };
    const hud = await startHudServer({ deviceStore: devices, ticketStore: tickets });
    const ws = await connect(hud.port);
    try {
        const authenticated = await exchange(ws, "auth.authenticate", { ticket: tickets.issue(identity) }, "auth.result");
        assert.equal(authenticated.authenticated, true);
        clock.now = start + 1000;
        await exchange(ws, "client.hello", {
            clientVersion: "0.1.0-beta.4",
            gameVersion: "3.4",
            modVersion: "0.1.0-beta.4"
        }, "connection.ready");
        clock.now += 50;
        await exchange(ws, "connection.ping", { nonce: "test-device-activity" }, "connection.pong");

        assert.equal(devices.get(active.deviceId)?.lastSeenAt, start);
        retention.runOnce(new Date(clock.now));
        assert.equal(devices.get(active.deviceId)?.lastSeenAt, start + 1050);
        assert.equal(devices.get(active.deviceId)?.expiresAt, active.expiresAt);

        const staleTicket = tickets.issue(identity);
        const terminated = once(ws, "close", { signal: AbortSignal.timeout(3000) });
        clock.now = active.expiresAt;
        assert.equal(devices.authenticate(active.deviceId, active.credential), null);
        await terminated;

        assert.equal(retention.runOnce(new Date(active.expiresAt)).deletedDevices, 0);
        clock.now = active.expiresAt + 1050;
        assert.equal(retention.runOnce(new Date(clock.now)).deletedDevices, 1);

        const unauthenticated = await connect(hud.port);
        const rejected = once(unauthenticated, "close", { signal: AbortSignal.timeout(3000) });
        send(unauthenticated, "auth.authenticate", { ticket: staleTicket });
        assert.equal((await rejected)[0], 1008);
    } finally {
        ws.terminate();
        await hud.close();
    }
});

test("Retention removes expired cutoff rows while preserving active cutoffs and opt-outs", t => {
    const { db, retention } = fixture(t);
    const write = db.prepare("INSERT INTO privacy_subjects (mode, twitch_user_id, cutoff, expires_at) VALUES (?, ?, ?, ?)");
    const now = new Date(start);
    write.run("erase-author", "910001", now.toISOString(), now.toISOString());
    write.run("channel-cutoff", "910002", now.toISOString(), new Date(start + 1).toISOString());
    write.run("opt-out-author", "910003", now.toISOString(), null);
    assert.equal(retention.runOnce(now).deletedPrivacyCutoffs, 1);
    assert.deepEqual(db.prepare("SELECT twitch_user_id FROM privacy_subjects ORDER BY twitch_user_id").all()
        .map(row => row.twitch_user_id), ["910002", "910003"]);
});
