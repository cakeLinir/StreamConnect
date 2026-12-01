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
    MessageStore
} from "../../apps/gateway/dist/messaging/message-store.js";

import {
    DeviceStore
} from "../../apps/gateway/dist/auth/device-store.js";

import {
    DevicePairingStore
} from "../../apps/gateway/dist/auth/device-pairing-store.js";

import {
    ChannelRegistryStore
} from "../../apps/gateway/dist/auth/channel-registry-store.js";

import {
    OwnerSessionStore
} from "../../apps/gateway/dist/auth/owner-session-store.js";

const OWNER = "900000001";
const OTHER = "900000002";

function identity(id) {
    return {
        twitchUserId: id,
        login: "creator_" + id,
        displayName: "Creator " + id
    };
}

function fixture(t) {

    const directory = mkdtempSync(
        join(tmpdir(), "hkc-pairing-privacy-")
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

    t.after(() => {

        const errors = [];

        for (const resource of resources.reverse()) {

            try {
                resource.close();
            } catch (error) {
                errors.push(error);
            }
        }

        if (errors.length > 0) {
            throw new AggregateError(
                errors,
                "Privacy test cleanup failed."
            );
        }

        rmSync(directory, {
            recursive: true,
            force: true
        });
    });

    const messages = track(
        new MessageStore(databasePath)
    );

    const devices = track(
        new DeviceStore(databasePath)
    );

    const pairing = track(
        new DevicePairingStore(
            databasePath,
            devices
        )
    );

    const registry = track(
        new ChannelRegistryStore(
            databasePath,
            id => !messages.isChannelRemoved(id)
        )
    );

    // Use real persistent sessions, like the regular gateway.
    const sessions = track(
        new OwnerSessionStore(
            43_200_000,
            1000,
            databasePath
        )
    );

    const db = track(
        new DatabaseSync(databasePath)
    );

    db.exec(`
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 5000;
    `);

    function registerOwner(id) {

        const user = identity(id);

        registry.register(
            id,
            user.login,
            user.displayName,
            id
        );

        return sessions.issue(user);
    }

    function issue(device) {

        const issued = pairing.issue(
            device.deviceId,
            device.credential
        );

        assert.ok(issued);

        return issued;
    }

    function link(owner, name) {

        const device = devices.register();

        const issued = issue(device);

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

    function integrity(database = db) {

        assert.equal(
            Object.values(
                database.prepare(
                    "PRAGMA integrity_check"
                ).get()
            )[0],
            "ok"
        );

        assert.deepEqual(
            database.prepare(
                "PRAGMA foreign_key_check"
            ).all(),
            []
        );
    }

    function storeChat(channelId, authorId, id) {

        const saved = messages.store({
            eventSubMessageId: id,
            protocolMessageId: "protocol-" + id,
            channelId,

            payloadJson: JSON.stringify({
                channel: { id: channelId },
                author: { id: authorId },
                text: "Synthetic privacy fixture"
            })
        });

        assert.equal(saved.stored, true);
    }

    return {
        directory,
        databasePath,
        track,

        messages,
        devices,
        pairing,
        registry,
        sessions,
        db,

        registerOwner,
        issue,
        link,
        integrity,
        storeChat
    };
}

test(
    "Creator removal deletes all own links and persistent sessions while preserving device credentials",
    t => {

        const context = fixture(t);

        const ownerToken =
            context.registerOwner(OWNER);

        const secondOwnerToken =
            context.sessions.issue(identity(OWNER));

        const otherToken =
            context.registerOwner(OTHER);

        const first = context.link(
            OWNER,
            "Gaming-PC"
        );

        const second = context.link(
            OWNER,
            "Second installation"
        );

        const other = context.link(
            OTHER,
            "Other creator installation"
        );

        context.storeChat(
            OWNER,
            "900000003",
            "owner-chat"
        );

        context.storeChat(
            OTHER,
            "900000004",
            "other-chat"
        );

        assert.equal(
            context.messages.applyPrivacyAction(
                "remove-channel",
                OWNER
            ),
            1
        );

        assert.deepEqual(
            context.pairing.list(OWNER),
            []
        );

        assert.equal(
            context.sessions.get(ownerToken),
            null
        );

        assert.equal(
            context.sessions.get(secondOwnerToken),
            null
        );

        assert.equal(
            context.registry.get(OWNER),
            null
        );

        assert.equal(
            context.messages.isChannelRemoved(OWNER),
            true
        );

        assert.equal(
            context.messages.getMessage("owner-chat"),
            null
        );

        assert.ok(
            context.messages.getMessage("other-chat")
        );

        assert.ok(
            context.sessions.get(otherToken)
        );

        assert.ok(
            context.registry.get(OTHER)
        );

        assert.equal(
            context.pairing.list(OTHER).length,
            1
        );

        assert.equal(
            context.pairing.list(OTHER)[0].deviceId,
            other.deviceId
        );

        for (const device of [
            first,
            second,
            other
        ]) {

            assert.ok(
                context.devices.authenticate(
                    device.deviceId,
                    device.credential
                )
            );
        }

        context.integrity();
    }
);

test(
    "Removed creators cannot claim old or new codes even after a pairing-store restart",
    t => {

        const context = fixture(t);

        context.registerOwner(OWNER);

        context.registerOwner(OTHER);

        const device = context.devices.register();

        const pending = context.issue(device);

        context.messages.applyPrivacyAction(
            "remove-channel",
            OWNER
        );

        assert.equal(
            context.pairing.claim(
                OWNER,
                pending.code,
                "Old code"
            ),
            false
        );

        const replacement = context.issue(device);

        assert.equal(
            context.pairing.claim(
                OWNER,
                replacement.code,
                "New code"
            ),
            false
        );

        assert.deepEqual(
            context.pairing.list(OWNER),
            []
        );

        context.pairing.close();

        const restarted = context.track(
            new DevicePairingStore(
                context.databasePath,
                context.devices
            )
        );

        const afterRestart = restarted.issue(
            device.deviceId,
            device.credential
        );

        assert.ok(afterRestart);

        assert.equal(
            restarted.claim(
                OWNER,
                afterRestart.code,
                "Restart bypass"
            ),
            false
        );

        const otherCode = restarted.issue(
            device.deviceId,
            device.credential
        );

        assert.ok(otherCode);

        assert.equal(
            restarted.claim(
                OTHER,
                otherCode.code,
                "Valid other creator"
            ),
            true
        );

        assert.equal(
            restarted.list(OTHER).length,
            1
        );

        assert.deepEqual(
            restarted.list(OWNER),
            []
        );

        context.integrity();
    }
);

test(
    "Author erasure, author opt-out and channel pause preserve device links",
    t => {

        const context = fixture(t);

        const token = context.registerOwner(OWNER);

        const linked = context.link(
            OWNER,
            "Preserved installation"
        );

        for (const action of [
            "erase-author",
            "opt-out-author",
            "pause-channel"
        ]) {

            context.messages.applyPrivacyAction(
                action,
                OWNER
            );

            assert.equal(
                context.pairing.list(OWNER).length,
                1
            );

            assert.equal(
                context.pairing.list(OWNER)[0].deviceId,
                linked.deviceId
            );

            assert.ok(
                context.sessions.get(token)
            );

            assert.equal(
                context.messages.isChannelRemoved(OWNER),
                false
            );
        }

        const second = context.link(
            OWNER,
            "Additional installation"
        );

        assert.equal(
            context.pairing.list(OWNER).length,
            2
        );

        assert.ok(
            context.devices.authenticate(
                second.deviceId,
                second.credential
            )
        );

        context.integrity();
    }
);

test(
    "Failure during owner-link deletion rolls back the entire privacy transaction",
    t => {

        const context = fixture(t);

        const token = context.registerOwner(OWNER);

        const linked = context.link(
            OWNER,
            "Rollback installation"
        );

        context.storeChat(
            OWNER,
            "900000003",
            "rollback-chat"
        );

        context.db.exec(`
            CREATE TRIGGER test_fail_owner_link_deletion

            BEFORE DELETE ON hud_device_owner_links

            BEGIN
                SELECT RAISE(
                    ABORT,
                    'Injected owner link deletion failure'
                );
            END;
        `);

        try {

            assert.throws(
                () => context.messages.applyPrivacyAction(
                    "remove-channel",
                    OWNER
                ),

                /Injected owner link deletion failure/
            );

            assert.equal(
                context.messages.isChannelRemoved(OWNER),
                false
            );

            assert.ok(
                context.registry.get(OWNER)
            );

            assert.ok(
                context.sessions.get(token)
            );

            assert.ok(
                context.messages.getMessage("rollback-chat")
            );

            assert.equal(
                context.pairing.list(OWNER).length,
                1
            );

            assert.equal(
                context.pairing.list(OWNER)[0].deviceId,
                linked.deviceId
            );

        } finally {

            context.db.exec(`
                DROP TRIGGER test_fail_owner_link_deletion
            `);
        }

        assert.equal(
            context.messages.applyPrivacyAction(
                "remove-channel",
                OWNER
            ),
            1
        );

        assert.deepEqual(
            context.pairing.list(OWNER),
            []
        );

        assert.equal(
            context.sessions.get(token),
            null
        );

        context.integrity();
    }
);

test(
    "Repeated creator removal is idempotent and preserves unrelated ownership",
    t => {

        const context = fixture(t);

        context.registerOwner(OWNER);

        context.registerOwner(OTHER);

        context.link(
            OWNER,
            "Removed installation"
        );

        const other = context.link(
            OTHER,
            "Preserved installation"
        );

        context.messages.applyPrivacyAction(
            "remove-channel",
            OWNER
        );

        const before =
            context.pairing.list(OTHER);

        assert.equal(
            context.messages.applyPrivacyAction(
                "remove-channel",
                OWNER
            ),
            0
        );

        assert.deepEqual(
            context.pairing.list(OWNER),
            []
        );

        assert.deepEqual(
            context.pairing.list(OTHER),
            before
        );

        assert.ok(
            context.devices.authenticate(
                other.deviceId,
                other.credential
            )
        );

        context.integrity();
    }
);

test(
    "Creator removal remains compatible with databases without the optional pairing table",
    t => {

        const directory = mkdtempSync(
            join(tmpdir(), "hkc-no-pairing-privacy-")
        );

        const databasePath = join(
            directory,
            "gateway.sqlite"
        );

        const messages = new MessageStore(
            databasePath
        );

        t.after(() => {

            messages.close();

            rmSync(directory, {
                recursive: true,
                force: true
            });
        });

        assert.equal(
            messages.applyPrivacyAction(
                "remove-channel",
                OWNER
            ),
            0
        );

        assert.equal(
            messages.isChannelRemoved(OWNER),
            true
        );
    }
);

test(
    "Reapplying creator removal to a restored SQLite snapshot removes resurrected links and sessions",
    t => {

        const context = fixture(t);

        const token = context.registerOwner(OWNER);

        const otherToken =
            context.registerOwner(OTHER);

        const device = context.link(
            OWNER,
            "Pre-deletion backup device"
        );

        const other = context.link(
            OTHER,
            "Other creator backup device"
        );

        const snapshotPath = join(
            context.directory,
            "restored-snapshot.sqlite"
        );

        // Create an actual consistent SQLite snapshot before deletion.
        context.db.prepare(
            "VACUUM INTO ?"
        ).run(snapshotPath);

        context.messages.applyPrivacyAction(
            "remove-channel",
            OWNER
        );

        assert.deepEqual(
            context.pairing.list(OWNER),
            []
        );

        const restoredMessages = context.track(
            new MessageStore(snapshotPath)
        );

        const restoredDevices = context.track(
            new DeviceStore(snapshotPath)
        );

        const restoredPairing = context.track(
            new DevicePairingStore(
                snapshotPath,
                restoredDevices
            )
        );

        const restoredSessions = context.track(
            new OwnerSessionStore(
                43_200_000,
                1000,
                snapshotPath
            )
        );

        const restoredDb = context.track(
            new DatabaseSync(snapshotPath)
        );

        // Demonstrate why restore-time deletion replay is required.
        assert.equal(
            restoredPairing.list(OWNER).length,
            1
        );

        assert.ok(
            restoredSessions.get(token)
        );

        // Replay the verified deletion before exposing any listeners.
        restoredMessages.applyPrivacyAction(
            "remove-channel",
            OWNER
        );

        assert.deepEqual(
            restoredPairing.list(OWNER),
            []
        );

        assert.equal(
            restoredSessions.get(token),
            null
        );

        assert.ok(
            restoredSessions.get(otherToken)
        );

        assert.equal(
            restoredMessages.isChannelRemoved(OWNER),
            true
        );

        assert.ok(
            restoredDevices.authenticate(
                device.deviceId,
                device.credential
            )
        );

        assert.equal(
            restoredPairing.list(OTHER)[0].deviceId,
            other.deviceId
        );

        assert.ok(
            restoredDevices.authenticate(
                other.deviceId,
                other.credential
            )
        );

        const newCode = restoredPairing.issue(
            device.deviceId,
            device.credential
        );

        assert.ok(newCode);

        assert.equal(
            restoredPairing.claim(
                OWNER,
                newCode.code,
                "Restore bypass"
            ),
            false
        );

        context.integrity(restoredDb);
    }
);