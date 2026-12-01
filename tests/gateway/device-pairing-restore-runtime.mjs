import assert from "node:assert/strict";
import { test } from "node:test";

import {
    mkdtempSync,
    rmSync,
    existsSync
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
    MessageStore
} from "../../apps/gateway/dist/messaging/message-store.js";

import {
    reconcileRestoredDeviceLinks
} from "../../apps/gateway/dist/auth/device-pairing-restore.js";

const OWNER = "900000001";
const OTHER = "900000002";

function createFixture(t) {

    const directory = mkdtempSync(
        join(tmpdir(), "hkc-pairing-restore-")
    );

    const currentPath = join(
        directory,
        "current.sqlite"
    );

    const stagingPath = join(
        directory,
        "staging.sqlite"
    );

    let clock = Date.now();

    let resources = [];

    function track(resource) {
        resources.push(resource);
        return resource;
    }

    function closeCurrent() {

        const errors = [];

        for (const resource of resources.reverse()) {

            try {
                resource.close();
            } catch (error) {
                errors.push(error);
            }
        }

        resources = [];

        if (errors.length) {

            throw new AggregateError(
                errors,
                "Fixture cleanup failed."
            );
        }
    }

    t.after(() => {

        closeCurrent();

        rmSync(directory, {
            recursive: true,
            force: true
        });
    });

    const messages = track(
        new MessageStore(currentPath)
    );

    const devices = track(
        new DeviceStore(
            currentPath,
            undefined,
            () => clock
        )
    );

    const pairing = track(
        new DevicePairingStore(
            currentPath,
            devices,
            { now: () => clock }
        )
    );

    const db = track(
        new DatabaseSync(currentPath)
    );

    function claim(device, owner, name) {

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
    }

    function link(owner, name) {

        const device = devices.register();

        claim(device, owner, name);

        return device;
    }

    function snapshot() {

        db.prepare(
            "VACUUM INTO ?"
        ).run(stagingPath);
    }

    function advance(ms) {
        clock += ms;
    }

    return {
        directory,
        currentPath,
        stagingPath,

        messages,
        devices,
        pairing,
        db,

        link,
        claim,
        snapshot,
        advance,
        closeCurrent
    };
}

function inspectLinks(path) {

    const db = new DatabaseSync(
        path,
        { readOnly: true }
    );

    try {

        return db.prepare(`
            SELECT
                device_id AS deviceId,
                owner_twitch_id AS ownerTwitchId,
                device_name AS name,
                linked_at AS linkedAt

            FROM hud_device_owner_links

            ORDER BY device_id
        `).all();

    } finally {

        db.close();
    }
}

test(
    "Restoration removes a historical link that was subsequently unlinked",
    t => {

        const context = createFixture(t);

        const removed = context.link(
            OWNER,
            "Old installation"
        );

        const preserved = context.link(
            OWNER,
            "Current installation"
        );

        context.snapshot();

        assert.equal(
            context.pairing.unlink(
                OWNER,
                removed.deviceId
            ),
            true
        );

        context.closeCurrent();

        const result =
            reconcileRestoredDeviceLinks(
                context.currentPath,
                context.stagingPath
            );

        assert.equal(result.examined, 2);
        assert.equal(result.retained, 1);
        assert.equal(result.removed, 1);
        assert.equal(result.renamed, 0);

        const links = inspectLinks(
            context.stagingPath
        );

        assert.equal(links.length, 1);

        assert.equal(
            links[0].deviceId,
            preserved.deviceId
        );

        // Ownership reconciliation must not revoke
        // independent device authentication.
        const restoredDevices = new DeviceStore(
            context.stagingPath
        );

        try {

            assert.ok(
                restoredDevices.authenticate(
                    removed.deviceId,
                    removed.credential
                )
            );

        } finally {

            restoredDevices.close();
        }
    }
);

test(
    "Restoration preserves a newer device name without modifying the current database",
    t => {

        const context = createFixture(t);

        const device = context.link(
            OWNER,
            "Old name"
        );

        context.snapshot();

        assert.equal(
            context.pairing.rename(
                OWNER,
                device.deviceId,
                "New name"
            ),
            true
        );

        context.closeCurrent();

        const before = inspectLinks(
            context.currentPath
        );

        const result =
            reconcileRestoredDeviceLinks(
                context.currentPath,
                context.stagingPath
            );

        assert.equal(result.retained, 1);
        assert.equal(result.removed, 0);
        assert.equal(result.renamed, 1);

        assert.deepEqual(
            inspectLinks(context.currentPath),
            before
        );

        assert.equal(
            inspectLinks(context.stagingPath)[0].name,
            "New name"
        );

        const repeated =
            reconcileRestoredDeviceLinks(
                context.currentPath,
                context.stagingPath
            );

        assert.equal(repeated.retained, 1);
        assert.equal(repeated.removed, 0);
        assert.equal(repeated.renamed, 0);
    }
);

test(
    "A historical association is not restored after transfer to another creator",
    t => {

        const context = createFixture(t);

        const device = context.link(
            OWNER,
            "Original owner"
        );

        context.snapshot();

        assert.equal(
            context.pairing.unlink(
                OWNER,
                device.deviceId
            ),
            true
        );

        context.advance(1000);

        context.claim(
            device,
            OTHER,
            "New owner"
        );

        context.closeCurrent();

        const result =
            reconcileRestoredDeviceLinks(
                context.currentPath,
                context.stagingPath
            );

        assert.equal(result.removed, 1);
        assert.equal(result.retained, 0);
        assert.equal(result.currentOnlyLinks, 1);

        assert.deepEqual(
            inspectLinks(context.stagingPath),
            []
        );

        assert.equal(
            inspectLinks(context.currentPath)[0].ownerTwitchId,
            OTHER
        );
    }
);

test(
    "A newly created association is not replaced by an older association for the same owner",
    t => {

        const context = createFixture(t);

        const device = context.link(
            OWNER,
            "First association"
        );

        context.snapshot();

        assert.equal(
            context.pairing.unlink(
                OWNER,
                device.deviceId
            ),
            true
        );

        context.advance(1000);

        context.claim(
            device,
            OWNER,
            "Second association"
        );

        context.closeCurrent();

        const result =
            reconcileRestoredDeviceLinks(
                context.currentPath,
                context.stagingPath
            );

        assert.equal(result.removed, 1);

        assert.deepEqual(
            inspectLinks(context.stagingPath),
            []
        );
    }
);

test(
    "Restoration does not recreate associations belonging to a removed creator or deleted device",
    t => {

        const context = createFixture(t);

        context.link(
            OWNER,
            "Removed creator device"
        );

        const deletedDevice = context.link(
            OTHER,
            "Deleted device"
        );

        const retainedDevice = context.link(
            OTHER,
            "Retained device"
        );

        context.snapshot();

        context.messages.applyPrivacyAction(
            "remove-channel",
            OWNER
        );

        context.db.prepare(`
            DELETE FROM hud_devices
            WHERE device_id = ?
        `).run(deletedDevice.deviceId);

        context.closeCurrent();

        const result =
            reconcileRestoredDeviceLinks(
                context.currentPath,
                context.stagingPath
            );

        assert.equal(result.examined, 3);
        assert.equal(result.removed, 2);
        assert.equal(result.retained, 1);

        const remaining = inspectLinks(
            context.stagingPath
        );

        assert.equal(remaining.length, 1);

        assert.equal(
            remaining[0].deviceId,
            retainedDevice.deviceId
        );
    }
);

test(
    "A backup without the optional pairing table remains unchanged",
    t => {

        const context = createFixture(t);

        context.link(
            OWNER,
            "New installation"
        );

        context.closeCurrent();

        const legacy = new MessageStore(
            context.stagingPath
        );

        legacy.close();

        const result =
            reconcileRestoredDeviceLinks(
                context.currentPath,
                context.stagingPath
            );

        assert.equal(result.examined, 0);
        assert.equal(result.removed, 0);
        assert.equal(result.currentOnlyLinks, 1);

        const db = new DatabaseSync(
            context.stagingPath,
            { readOnly: true }
        );

        try {

            assert.equal(
                db.prepare(`
                    SELECT 1
                    FROM sqlite_master
                    WHERE type = 'table'
                      AND name = 'hud_device_owner_links'
                `).get(),
                undefined
            );

        } finally {

            db.close();
        }
    }
);

test(
    "Missing or identical database paths are rejected before modification",
    t => {

        const context = createFixture(t);

        context.link(
            OWNER,
            "Existing installation"
        );

        context.snapshot();
        context.closeCurrent();

        const before = inspectLinks(
            context.stagingPath
        );

        const missing = join(
            context.directory,
            "missing.sqlite"
        );

        assert.throws(
            () => reconcileRestoredDeviceLinks(
                missing,
                context.stagingPath
            )
        );

        assert.throws(
            () => reconcileRestoredDeviceLinks(
                context.currentPath,
                missing
            )
        );

        assert.equal(
            existsSync(missing),
            false
        );

        assert.throws(
            () => reconcileRestoredDeviceLinks(
                context.currentPath,
                context.currentPath
            ),

            /different files/
        );

        assert.deepEqual(
            inspectLinks(context.stagingPath),
            before
        );
    }
);

test(
    "Missing authoritative ownership data blocks restore reconciliation",
    t => {

        const context = createFixture(t);

        context.link(
            OWNER,
            "Existing installation"
        );

        context.snapshot();
        context.closeCurrent();

        const unrelatedPath = join(
            context.directory,
            "no-pairing-data.sqlite"
        );

        const unrelated =
            new MessageStore(unrelatedPath);

        unrelated.close();

        const before = inspectLinks(
            context.stagingPath
        );

        assert.throws(
            () => reconcileRestoredDeviceLinks(
                unrelatedPath,
                context.stagingPath
            ),

            /Authoritative pairing data is unavailable/
        );

        assert.deepEqual(
            inspectLinks(context.stagingPath),
            before
        );
    }
);

test(
    "A restore reconciliation failure rolls back every ownership modification",
    t => {

        const context = createFixture(t);

        const removed = context.link(
            OWNER,
            "Unlinked installation"
        );

        const renamed = context.link(
            OWNER,
            "Old name"
        );

        context.snapshot();

        assert.equal(
            context.pairing.unlink(
                OWNER,
                removed.deviceId
            ),
            true
        );

        assert.equal(
            context.pairing.rename(
                OWNER,
                renamed.deviceId,
                "New name"
            ),
            true
        );

        context.closeCurrent();

        const staging = new DatabaseSync(
            context.stagingPath
        );

        try {

            staging.exec(`
                CREATE TRIGGER test_fail_restore_delete
                BEFORE DELETE ON hud_device_owner_links

                BEGIN

                    SELECT RAISE(
                        ABORT,
                        'Injected restore failure'
                    );

                END;
            `);

        } finally {

            staging.close();
        }

        const before = inspectLinks(
            context.stagingPath
        );

        assert.throws(
            () => reconcileRestoredDeviceLinks(
                context.currentPath,
                context.stagingPath
            ),

            /Injected restore failure/
        );

        assert.deepEqual(
            inspectLinks(context.stagingPath),
            before
        );

        const repaired = new DatabaseSync(
            context.stagingPath
        );

        try {

            repaired.exec(`
                DROP TRIGGER test_fail_restore_delete
            `);

        } finally {

            repaired.close();
        }

        const result =
            reconcileRestoredDeviceLinks(
                context.currentPath,
                context.stagingPath
            );

        assert.equal(result.removed, 1);
        assert.equal(result.renamed, 1);
        assert.equal(result.retained, 1);
    }
);

test(
    "An existing creator removal marker prevents a historical ownership link from surviving",
    t => {

        const context = createFixture(t);

        context.link(
            OWNER,
            "Blocked creator device"
        );

        context.snapshot();

        // Simulate inconsistent current ownership metadata
        // alongside an authoritative privacy marker.
        context.db.prepare(`
            INSERT INTO privacy_subjects (
                mode,
                twitch_user_id,
                cutoff,
                expires_at
            )
            VALUES (
                'remove-channel',
                ?,
                ?,
                NULL
            )
        `).run(
            OWNER,
            new Date().toISOString()
        );

        context.closeCurrent();

        const result =
            reconcileRestoredDeviceLinks(
                context.currentPath,
                context.stagingPath
            );

        assert.equal(result.removed, 1);

        assert.deepEqual(
            inspectLinks(context.stagingPath),
            []
        );
    }
);