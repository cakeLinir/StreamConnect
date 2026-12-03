import assert from "node:assert/strict";
import test from "node:test";

import { DatabaseSync } from "node:sqlite";

import {
    mkdtempSync,
    rmSync,
    existsSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

import {
    previewPrivacyAction
} from "../../scripts/privacy-preview.mjs";

import {
    MessageStore
} from "../../apps/gateway/dist/messaging/message-store.js";

import {
    DeliveryStore
} from "../../apps/gateway/dist/messaging/delivery-store.js";

import {
    ChannelRegistryStore
} from "../../apps/gateway/dist/auth/channel-registry-store.js";

import {
    ChannelAuthorizationStore
} from "../../apps/gateway/dist/auth/channel-authorization-store.js";

import {
    OwnerSessionStore
} from "../../apps/gateway/dist/auth/owner-session-store.js";

import {
    DeviceStore
} from "../../apps/gateway/dist/auth/device-store.js";

import {
    DevicePairingStore
} from "../../apps/gateway/dist/auth/device-pairing-store.js";

import {
    HudFilterStore
} from "../../apps/gateway/dist/filters/hud-filter-store.js";

const SUBJECT = "10001";
const OTHER = "10002";

const CLI = fileURLToPath(
    new URL(
        "../../scripts/privacy-preview.mjs",
        import.meta.url
    )
);

const TABLES = {

    messages:
        "incoming_chat_messages",

    deliveries:
        "hud_message_deliveries",

    deduplicationIds:
        "eventsub_deduplication",

    channelRegistrations:
        "twitch_channel_registry",

    ownerSessions:
        "owner_sessions",

    channelAuthorizations:
        "hud_channel_authorizations",

    channelFilters:
        "hud_excluded_users",

    creatorLinks:
        "hud_device_owner_links"
};

function withFixture(run) {

    // Production paths and environment variables
    // are never used as test database destinations.
    const directory = mkdtempSync(
        join(tmpdir(), "hkc-privacy-preview-")
    );

    const database = join(
        directory,
        "isolated.sqlite"
    );

    const resources = [];

    function remember(resource) {

        resources.push(resource);

        return resource;
    }

    try {

        const messages = remember(
            new MessageStore(database)
        );

        const deliveries = remember(
            new DeliveryStore(database)
        );

        const registry = remember(
            new ChannelRegistryStore(database)
        );

        const authorizations = remember(
            new ChannelAuthorizationStore(database)
        );

        const owners = remember(
            new OwnerSessionStore(
                43_200_000,
                1000,
                database
            )
        );

        const devices = remember(
            new DeviceStore(database)
        );

        const pairing = remember(
            new DevicePairingStore(
                database,
                devices
            )
        );

        const filters = remember(
            new HudFilterStore(database)
        );

        const first = devices.register();
        const second = devices.register();

        devices.initializeBetaAdmission(
            new Set([
                first.deviceId,
                second.deviceId
            ])
        );

        for (const [id, device] of [
            [SUBJECT, first],
            [OTHER, second]
        ]) {

            registry.register(
                id,
                "test" + id,
                "Test " + id,
                id
            );

            owners.issue({
                twitchUserId: id,
                login: "test" + id,
                displayName: "Test " + id
            });

            const code = pairing.issue(
                device.deviceId,
                device.credential
            );

            assert.ok(code);

            assert.equal(
                pairing.claim(
                    id,
                    code.code,
                    "Test device " + id
                ),
                true
            );

            authorizations.grant(
                device.deviceId,
                id
            );

            filters.add(
                device.deviceId,
                "channel",
                id,
                OTHER,
                "test-other"
            );
        }

        // An author's global filter reference is
        // intentionally outside the current deletion scope.
        filters.add(
            second.deviceId,
            "global",
            null,
            SUBJECT,
            "test-subject"
        );

        const db = remember(
            new DatabaseSync(database)
        );

        db.exec(`
            PRAGMA foreign_keys = ON;
            PRAGMA busy_timeout = 5000;
        `);

        const now = new Date().toISOString();

        const insert = db.prepare(`
            INSERT INTO incoming_chat_messages (
                eventsub_message_id,
                protocol_message_id,
                payload_json,
                received_at,
                delivery_status,
                channel_id
            )
            VALUES (?, ?, ?, ?, 'pending', ?)
        `);

        const insertDedup = db.prepare(`
            INSERT INTO eventsub_deduplication (
                eventsub_message_id,
                first_seen_at
            )
            VALUES (?, ?)
        `);

        function payload(author, channel, mentions = []) {

            return JSON.stringify({

                author: {
                    id: author
                },

                channel: {
                    id: channel
                },

                text:
                    "TEST_PAYLOAD_NOT_FOR_PREVIEW",

                sentAt: now,

                fragments: mentions.map(userId => ({
                    type: "mention",
                    userId
                }))
            });
        }

        const rows = [

            [
                "author",
                OTHER,
                payload(SUBJECT, OTHER)
            ],

            [
                "mention",
                OTHER,
                payload(
                    OTHER,
                    OTHER,
                    [SUBJECT]
                )
            ],

            [
                "channel",
                SUBJECT,
                payload(OTHER, SUBJECT)
            ],

            [
                "overlap",
                SUBJECT,
                payload(
                    SUBJECT,
                    SUBJECT,
                    [SUBJECT]
                )
            ],

            [
                "unrelated",
                OTHER,
                payload(OTHER, OTHER)
            ],

            [
                "malformed",
                SUBJECT,
                "INVALID_TEST_JSON"
            ]
        ];

        for (const [id, channel, json] of rows) {

            insert.run(
                id,
                "protocol-" + id,
                json,
                now,
                channel
            );

            insertDedup.run(id, now);

            deliveries.createDelivery(
                first.deviceId,
                id
            );
        }

        deliveries.createDelivery(
            second.deviceId,
            "overlap"
        );

        db.prepare(`
            INSERT INTO privacy_subjects (
                mode,
                twitch_user_id,
                cutoff,
                expires_at
            )
            VALUES (
                'pause-channel',
                ?,
                ?,
                NULL
            )
        `).run(SUBJECT, now);

        function counts() {

            return Object.fromEntries(
                Object.entries(TABLES)
                    .map(([key, table]) => [

                        key,

                        Number(
                            db.prepare(`
                                SELECT COUNT(*) AS total
                                FROM ${table}
                            `).get().total
                        )
                    ])
            );
        }

        function snapshot() {

            const tables = [
                ...Object.values(TABLES),
                "hud_devices",
                "hud_beta_state",
                "hud_beta_admissions",
                "privacy_subjects"
            ];

            return Object.fromEntries(
                tables.map(table => [
                    table,
                    db.prepare(`
                        SELECT *
                        FROM ${table}
                        ORDER BY rowid
                    `).all()
                ])
            );
        }

        run({
            database,
            db,
            messages,
            counts,
            snapshot,
            first,
            second
        });

    } finally {

        for (const resource of resources.reverse()) {
            resource.close();
        }

        rmSync(directory, {
            recursive: true,
            force: true
        });
    }
}

function compareDeletion(
    context,
    action,
    expectedMessages,
    expectedDeliveries
) {

    const before = context.counts();

    const completeBefore =
        context.snapshot();

    const preview = previewPrivacyAction(
        context.database,
        action,
        SUBJECT
    );

    assert.equal(
        preview.mode,
        "READ_ONLY_PREVIEW"
    );

    assert.equal(
        preview.affected.messages,
        expectedMessages
    );

    assert.equal(
        preview.affected.deliveries,
        expectedDeliveries
    );

    assert.equal(
        preview.affected.deduplicationIds,
        expectedMessages
    );

    assert.equal(
        preview.additionalObservations.invalidPayloadRows,
        1
    );

    // A real preview must leave every row unchanged.
    assert.deepEqual(
        context.snapshot(),
        completeBefore
    );

    // Execute the actual existing deletion method.
    // This database was created exclusively for this test.
    const deleted = context.messages.applyPrivacyAction(
        action,
        SUBJECT
    );

    assert.equal(
        deleted,
        preview.affected.messages
    );

    const after = context.counts();

    for (const key of Object.keys(TABLES)) {

        assert.equal(
            before[key] - after[key],
            preview.affected[key],
            "Preview differs from actual deletion: " + key
        );
    }

    const completeAfter =
        context.snapshot();

    assert.deepEqual(
        completeAfter.hud_devices,
        completeBefore.hud_devices
    );

    assert.deepEqual(
        completeAfter.hud_beta_admissions,
        completeBefore.hud_beta_admissions
    );

    assert.deepEqual(
        completeAfter.hud_beta_state,
        completeBefore.hud_beta_state
    );

    assert.ok(
        context.db.prepare(`
            SELECT 1
            FROM incoming_chat_messages
            WHERE eventsub_message_id = 'unrelated'
        `).get()
    );

    assert.ok(
        context.db.prepare(`
            SELECT 1
            FROM incoming_chat_messages
            WHERE eventsub_message_id = 'malformed'
        `).get()
    );

    const markers = context.db.prepare(`
        SELECT mode, expires_at
        FROM privacy_subjects
        WHERE twitch_user_id = ?
          AND mode = ?
    `).all(SUBJECT, action);

    assert.equal(markers.length, 1);

    assert.equal(
        markers[0].expires_at === null,
        preview.expectedMarkerEffect.persistent
    );

    if (action === "remove-channel") {

        assert.equal(
            preview.affected.channelRegistrations,
            1
        );

        assert.equal(
            preview.affected.ownerSessions,
            1
        );

        assert.equal(
            preview.affected.channelAuthorizations,
            1
        );

        assert.equal(
            preview.affected.channelFilters,
            1
        );

        assert.equal(
            preview.affected.creatorLinks,
            1
        );

        assert.equal(
            preview.affected.supersededChannelMarkers,
            1
        );

        assert.equal(
            context.db.prepare(`
                SELECT COUNT(*) AS total
                FROM privacy_subjects
                WHERE twitch_user_id = ?
                  AND mode IN (
                      'pause-channel',
                      'channel-cutoff'
                  )
            `).get(SUBJECT).total,
            0
        );

    } else {

        assert.equal(
            preview.affected.creatorLinks,
            0
        );

        assert.equal(
            preview.additionalObservations.filterReferencesToSubject,
            1
        );
    }

    assert.deepEqual(
        context.db.prepare(
            "PRAGMA integrity_check"
        ).all().map(row => row.integrity_check),
        ["ok"]
    );

    assert.equal(
        context.db.prepare(
            "PRAGMA foreign_key_check"
        ).all().length,
        0
    );
}

test(
    "Author erasure preview matches actual message, mention and delivery deletion",
    () => {
        withFixture(context => {

            compareDeletion(
                context,
                "erase-author",
                3,
                4
            );
        });
    }
);

test(
    "Author opt-out preview matches actual persistent suppression action",
    () => {
        withFixture(context => {

            compareDeletion(
                context,
                "opt-out-author",
                3,
                4
            );
        });
    }
);

test(
    "Channel removal preview matches actual channel and Creator data deletion",
    () => {
        withFixture(context => {

            compareDeletion(
                context,
                "remove-channel",
                2,
                3
            );
        });
    }
);

test(
    "Actual operator CLI does not change any database rows or expose secrets",
    () => {
        withFixture(context => {

            const before =
                context.snapshot();

            const result = spawnSync(
                process.execPath,
                [
                    CLI,
                    context.database,
                    "remove-channel",
                    SUBJECT
                ],
                {
                    encoding: "utf8",
                    timeout: 10000,
                    windowsHide: true
                }
            );

            assert.equal(
                result.status,
                0,
                result.stderr
            );

            const output = JSON.parse(
                result.stdout
            );

            assert.equal(
                output.affected.messages,
                2
            );

            assert.equal(
                output.mode,
                "READ_ONLY_PREVIEW"
            );

            for (const forbidden of [
                context.first.credential,
                context.second.credential,
                context.first.deviceId,
                context.second.deviceId,
                "TEST_PAYLOAD_NOT_FOR_PREVIEW",
                "credential_hash",
                "token_hash"
            ]) {

                assert.equal(
                    result.stdout.includes(
                        forbidden
                    ),
                    false
                );
            }

            assert.deepEqual(
                context.snapshot(),
                before
            );
        });
    }
);

test(
    "Unknown subject has no matching messages or channel data",
    () => {
        withFixture(context => {

            const before =
                context.snapshot();

            const preview = previewPrivacyAction(
                context.database,
                "remove-channel",
                "999999"
            );

            for (const value of Object.values(
                preview.affected
            )) {

                assert.equal(value, 0);
            }

            assert.equal(
                preview.existingMarkers.length,
                0
            );

            assert.deepEqual(
                context.snapshot(),
                before
            );
        });
    }
);

test(
    "Invalid identities and unsupported operations are rejected",
    () => {
        withFixture(context => {

            const before =
                context.snapshot();

            for (const value of [
                "",
                "0",
                "-1",
                "username",
                "1 OR 1=1",
                "1".repeat(33)
            ]) {

                assert.throws(() =>
                    previewPrivacyAction(
                        context.database,
                        "erase-author",
                        value
                    )
                );
            }

            for (const action of [
                "pause-channel",
                "delete",
                "execute",
                "revoke-device"
            ]) {

                assert.throws(() =>
                    previewPrivacyAction(
                        context.database,
                        action,
                        SUBJECT
                    )
                );
            }

            assert.deepEqual(
                context.snapshot(),
                before
            );
        });
    }
);

test(
    "Missing database is rejected without creating a new file",
    () => {

        const directory = mkdtempSync(
            join(tmpdir(), "hkc-privacy-missing-")
        );

        const database = join(
            directory,
            "missing.sqlite"
        );

        try {

            assert.throws(() =>
                previewPrivacyAction(
                    database,
                    "erase-author",
                    SUBJECT
                )
            );

            assert.equal(
                existsSync(database),
                false
            );

        } finally {

            rmSync(directory, {
                recursive: true,
                force: true
            });
        }
    }
);

test(
    "Incomplete required schema fails closed",
    () => {

        const directory = mkdtempSync(
            join(tmpdir(), "hkc-privacy-schema-")
        );

        const database = join(
            directory,
            "incomplete.sqlite"
        );

        try {

            const db = new DatabaseSync(
                database
            );

            db.exec(`
                CREATE TABLE unrelated (
                    id INTEGER
                )
            `);

            db.close();

            assert.throws(
                () => previewPrivacyAction(
                    database,
                    "erase-author",
                    SUBJECT
                ),
                /Required privacy schema missing/
            );

        } finally {

            rmSync(directory, {
                recursive: true,
                force: true
            });
        }
    }
);

test(
    "Missing optional stores are reported rather than silently counted as zero",
    () => {

        const directory = mkdtempSync(
            join(tmpdir(), "hkc-privacy-optional-")
        );

        const database = join(
            directory,
            "messages-only.sqlite"
        );

        let store;

        try {

            store = new MessageStore(
                database
            );

            const preview = previewPrivacyAction(
                database,
                "remove-channel",
                SUBJECT
            );

            assert.equal(
                preview.affected.messages,
                0
            );

            assert.equal(
                preview.affected.deliveries,
                null
            );

            assert.equal(
                preview.affected.creatorLinks,
                null
            );

            assert.equal(
                preview.availableTables.hud_device_owner_links,
                false
            );

        } finally {

            store?.close();

            rmSync(directory, {
                recursive: true,
                force: true
            });
        }
    }
);