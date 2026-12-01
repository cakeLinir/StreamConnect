import assert from "node:assert/strict";
import { test } from "node:test";

import {
    mkdtempSync,
    rmSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import { DatabaseSync } from "node:sqlite";

import {
    DeviceStore
} from "../../apps/gateway/dist/auth/device-store.js";

import {
    DevicePairingStore
} from "../../apps/gateway/dist/auth/device-pairing-store.js";

import {
    ChannelAuthorizationStore
} from "../../apps/gateway/dist/auth/channel-authorization-store.js";

import {
    ChannelRegistryStore
} from "../../apps/gateway/dist/auth/channel-registry-store.js";

import {
    MessageStore
} from "../../apps/gateway/dist/messaging/message-store.js";

import {
    DeliveryStore
} from "../../apps/gateway/dist/messaging/delivery-store.js";

import {
    HudFilterStore
} from "../../apps/gateway/dist/filters/hud-filter-store.js";

import {
    RetentionService
} from "../../apps/gateway/dist/messaging/retention-service.js";

const DAY_MS = 24 * 60 * 60 * 1000;

const INACTIVITY_MS = 365 * DAY_MS;

const OWNER = "900000001";

const OTHER = "900000002";

async function withRetention(callback) {

    const directory = mkdtempSync(
        join(tmpdir(), "hkc-pairing-retention-")
    );

    const databasePath = join(
        directory,
        "gateway.sqlite"
    );

    const resources = [];

    function track(resource) {
        resources.push(resource);
        return resource;
    }

    try {

        track(new MessageStore(databasePath));

        track(new DeliveryStore(databasePath));

        track(new ChannelAuthorizationStore(databasePath));

        track(new HudFilterStore(databasePath));

        track(new ChannelRegistryStore(databasePath));

        const devices = track(
            new DeviceStore(databasePath)
        );

        const pairing = track(
            new DevicePairingStore(
                databasePath,
                devices
            )
        );

        const db = track(
            new DatabaseSync(databasePath)
        );

        db.exec(`
            PRAGMA foreign_keys = ON;
            PRAGMA busy_timeout = 5000;
        `);

        function registerAndLink(owner, name) {

            const device = devices.register();

            const issued = pairing.issue(
                device.deviceId,
                device.credential
            );

            assert.ok(issued);

            assert.equal(
                pairing.claim(
                    owner,
                    issued.code,
                    name
                ),
                true
            );

            return device;
        }

        function markInactive(deviceId) {

            const oldTimestamp =
                Date.now() - INACTIVITY_MS - 60_000;

            const result = db.prepare(`
                UPDATE hud_devices
                SET created_at = ?,
                    last_seen_at = ?
                WHERE device_id = ?
            `).run(
                oldTimestamp,
                oldTimestamp,
                deviceId
            );

            assert.equal(result.changes, 1);
        }

        function countLinks(deviceId) {

            const row = db.prepare(`
                SELECT COUNT(*) AS count
                FROM hud_device_owner_links
                WHERE device_id = ?
            `).get(deviceId);

            return Number(row.count);
        }

        function runRetention() {

            const retention = new RetentionService(
                databasePath,
                {
                    chatRetentionHours: 24,
                    dedupRetentionDays: 7,
                    intervalMinutes: 60
                },
                devices
            );

            try {

                // Executes the application's real initial cleanup.
                retention.start();

            } finally {

                retention.close();
            }
        }

        function checkIntegrity() {

            const integrity = db.prepare(
                "PRAGMA integrity_check"
            ).get();

            assert.equal(
                Object.values(integrity)[0],
                "ok"
            );

            assert.deepEqual(
                db.prepare(
                    "PRAGMA foreign_key_check"
                ).all(),
                []
            );
        }

        await callback({

            devices,
            pairing,
            db,

            registerAndLink,
            markInactive,
            countLinks,
            runRetention,
            checkIntegrity
        });

    } finally {

        const errors = [];

        for (const resource of resources.reverse()) {

            try {

                await resource.close();

            } catch (error) {

                errors.push(error);
            }
        }

        if (errors.length > 0) {

            throw new AggregateError(
                errors,
                "Retention integration cleanup failed."
            );
        }

        rmSync(directory, {
            recursive: true,
            force: true
        });
    }
}

test(
    "Real retention cleanup removes an inactive device and its owner link",
    async () => {

        await withRetention(context => {

            const inactive = context.registerAndLink(
                OWNER,
                "Inactive installation"
            );

            const active = context.registerAndLink(
                OWNER,
                "Active installation"
            );

            assert.equal(
                context.pairing.list(OWNER).length,
                2
            );

            context.markInactive(
                inactive.deviceId
            );

            // Verify that the fixture still has an unexpired credential.
            // Retention must act on inactivity, not credential expiry.
            assert.ok(
                context.devices.get(
                    inactive.deviceId
                ).expiresAt > Date.now()
            );

            context.runRetention();

            assert.equal(
                context.devices.get(
                    inactive.deviceId
                ),
                null
            );

            assert.equal(
                context.countLinks(
                    inactive.deviceId
                ),
                0
            );

            const remaining =
                context.pairing.list(OWNER);

            assert.equal(
                remaining.length,
                1
            );

            assert.equal(
                remaining[0].deviceId,
                active.deviceId
            );

            assert.ok(
                context.devices.authenticate(
                    active.deviceId,
                    active.credential
                )
            );

            assert.equal(
                context.devices.authenticate(
                    inactive.deviceId,
                    inactive.credential
                ),
                null
            );

            context.checkIntegrity();
        });
    }
);

test(
    "Retention does not delete active installations belonging to another creator",
    async () => {

        await withRetention(context => {

            const inactive = context.registerAndLink(
                OWNER,
                "Inactive owner device"
            );

            const other = context.registerAndLink(
                OTHER,
                "Other creator device"
            );

            context.markInactive(
                inactive.deviceId
            );

            context.runRetention();

            assert.deepEqual(
                context.pairing.list(OWNER),
                []
            );

            assert.equal(
                context.pairing.list(OTHER).length,
                1
            );

            assert.equal(
                context.pairing.list(OTHER)[0].deviceId,
                other.deviceId
            );

            assert.ok(
                context.devices.authenticate(
                    other.deviceId,
                    other.credential
                )
            );

            context.checkIntegrity();
        });
    }
);

test(
    "A pending pairing code cannot recreate a device deleted by retention",
    async () => {

        await withRetention(context => {

            const device =
                context.devices.register();

            const issued = context.pairing.issue(
                device.deviceId,
                device.credential
            );

            assert.ok(issued);

            context.markInactive(
                device.deviceId
            );

            context.runRetention();

            assert.equal(
                context.devices.get(
                    device.deviceId
                ),
                null
            );

            assert.equal(
                context.pairing.claim(
                    OWNER,
                    issued.code,
                    "Deleted installation"
                ),
                false
            );

            assert.deepEqual(
                context.pairing.list(OWNER),
                []
            );

            context.checkIntegrity();
        });
    }
);

test(
    "Retention releases occupied owner device capacity",
    async () => {

        await withRetention(context => {

            const registered = [];

            for (let index = 0; index < 10; index++) {

                registered.push(
                    context.registerAndLink(
                        OWNER,
                        "Device " + index
                    )
                );
            }

            assert.equal(
                context.pairing.list(OWNER).length,
                10
            );

            context.markInactive(
                registered[0].deviceId
            );

            context.runRetention();

            assert.equal(
                context.pairing.list(OWNER).length,
                9
            );

            const replacement =
                context.registerAndLink(
                    OWNER,
                    "Replacement installation"
                );

            const owned =
                context.pairing.list(OWNER);

            assert.equal(
                owned.length,
                10
            );

            assert.ok(
                owned.some(
                    item =>
                        item.deviceId === replacement.deviceId
                )
            );

            context.checkIntegrity();
        });
    }
);

test(
    "Repeated real retention cleanup remains idempotent for device ownership",
    async () => {

        await withRetention(context => {

            const inactive = context.registerAndLink(
                OWNER,
                "Old installation"
            );

            const active = context.registerAndLink(
                OWNER,
                "Current installation"
            );

            context.markInactive(
                inactive.deviceId
            );

            context.runRetention();

            const first =
                context.pairing.list(OWNER);

            context.runRetention();

            const second =
                context.pairing.list(OWNER);

            assert.deepEqual(
                second,
                first
            );

            assert.equal(
                second.length,
                1
            );

            assert.equal(
                second[0].deviceId,
                active.deviceId
            );

            context.checkIntegrity();
        });
    }
);