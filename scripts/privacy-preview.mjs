import { DatabaseSync } from "node:sqlite";

import {
    realpathSync,
    statSync
} from "node:fs";

import { resolve } from "node:path";

import { pathToFileURL } from "node:url";

const ACTIONS = new Set([
    "erase-author",
    "opt-out-author",
    "remove-channel"
]);

export function previewPrivacyAction(
    databasePath,
    action,
    subject
) {

    if (!ACTIONS.has(action)) {
        throw new Error("Unsupported privacy operation.");
    }

    if (
        typeof subject !== "string" ||
        !/^[1-9][0-9]{0,31}$/.test(subject)
    ) {
        throw new Error("Verified numeric Twitch user ID required.");
    }

    if (
        typeof databasePath !== "string" ||
        !databasePath.trim()
    ) {
        throw new Error("Existing database path required.");
    }

    const absolutePath = realpathSync(
        resolve(databasePath)
    );

    if (!statSync(absolutePath).isFile()) {
        throw new Error("Existing database file required.");
    }

    // Never open the database in writable mode.
    const db = new DatabaseSync(
        absolutePath,
        {
            readOnly: true
        }
    );

    let transaction = false;

    try {

        db.exec(`
            PRAGMA query_only = ON;
            PRAGMA busy_timeout = 5000;
        `);

        const queryOnly = db.prepare(
            "PRAGMA query_only"
        ).get();

        if (Number(queryOnly.query_only) !== 1) {
            throw new Error("Read-only verification failed.");
        }

        // All counts belong to the same SQLite snapshot.
        db.exec("BEGIN");

        transaction = true;

        const tableExists = db.prepare(`
            SELECT 1
            FROM sqlite_master
            WHERE type = 'table'
              AND name = ?
        `);

        const requiredTables = [
            "incoming_chat_messages",
            "eventsub_deduplication",
            "privacy_subjects"
        ];

        for (const table of requiredTables) {

            if (!tableExists.get(table)) {
                throw new Error(
                    "Required privacy schema missing: " + table
                );
            }
        }

        const optionalTables = [
            "hud_message_deliveries",
            "twitch_channel_registry",
            "owner_sessions",
            "hud_channel_authorizations",
            "hud_excluded_users",
            "hud_device_owner_links",
            "hud_devices",
            "hud_beta_admissions"
        ];

        const availableTables = Object.fromEntries(
            optionalTables.map(table => [
                table,
                Boolean(tableExists.get(table))
            ])
        );

        const channelRemoval =
            action === "remove-channel";

        // Keep this selection equivalent to
        // MessageStore.applyPrivacyAction().
        //
        // Integration tests compare the preview
        // with actual deletion results.

        const target = channelRemoval

            ? `COALESCE(
                channel_id,
                json_extract(payload_json, '$.channel.id')
              ) = $subject`

            : `(
                json_extract(
                    payload_json,
                    '$.author.id'
                ) = $subject

                OR EXISTS (
                    SELECT 1
                    FROM json_each(
                        payload_json,
                        '$.fragments'
                    ) AS f

                    WHERE f.type = 'object'

                      AND json_extract(
                          f.value,
                          '$.type'
                      ) = 'mention'

                      AND json_extract(
                          f.value,
                          '$.userId'
                      ) = $subject
                )
            )`;

        const selection = `
            SELECT eventsub_message_id
            FROM incoming_chat_messages
            WHERE CASE

                WHEN json_valid(payload_json)
                    THEN (${target})

                ELSE 0

            END
        `;

        const param = {
            $subject: subject
        };

        function count(sql, args) {

            const row = args === undefined
                ? db.prepare(sql).get()
                : db.prepare(sql).get(args);

            const value = Number(row.total);

            if (
                !Number.isSafeInteger(value) ||
                value < 0
            ) {
                throw new Error("Invalid preview count.");
            }

            return value;
        }

        function optionalCount(table, sql, args) {

            if (!availableTables[table]) {
                return null;
            }

            return count(sql, args);
        }

        function channelCount(table, column) {

            if (!channelRemoval) {
                return 0;
            }

            return optionalCount(
                table,
                `
                    SELECT COUNT(*) AS total
                    FROM ${table}
                    WHERE ${column} = $subject
                `,
                param
            );
        }

        const affected = {

            messages: count(
                `
                    SELECT COUNT(*) AS total
                    FROM incoming_chat_messages
                    WHERE eventsub_message_id
                        IN (${selection})
                `,
                param
            ),

            deliveries: optionalCount(
                "hud_message_deliveries",
                `
                    SELECT COUNT(*) AS total
                    FROM hud_message_deliveries
                    WHERE eventsub_message_id
                        IN (${selection})
                `,
                param
            ),

            deduplicationIds: count(
                `
                    SELECT COUNT(*) AS total
                    FROM eventsub_deduplication
                    WHERE eventsub_message_id
                        IN (${selection})
                `,
                param
            ),

            channelRegistrations: channelCount(
                "twitch_channel_registry",
                "channel_id"
            ),

            ownerSessions: channelCount(
                "owner_sessions",
                "twitch_user_id"
            ),

            channelAuthorizations: channelCount(
                "hud_channel_authorizations",
                "channel_id"
            ),

            channelFilters: channelCount(
                "hud_excluded_users",
                "channel_id"
            ),

            creatorLinks: channelCount(
                "hud_device_owner_links",
                "owner_twitch_id"
            ),

            supersededChannelMarkers:
                channelRemoval
                    ? count(
                        `
                            SELECT COUNT(*) AS total
                            FROM privacy_subjects
                            WHERE twitch_user_id = $subject
                              AND mode IN (
                                  'pause-channel',
                                  'channel-cutoff'
                              )
                        `,
                        param
                    )
                    : 0
        };

        const existingMarkers = db.prepare(`
            SELECT
                mode,
                cutoff,
                expires_at AS expiresAt,
                remote_state AS remoteState
            FROM privacy_subjects
            WHERE twitch_user_id = $subject
            ORDER BY mode
        `).all(param);

        const filterReferences = optionalCount(
            "hud_excluded_users",
            `
                SELECT COUNT(*) AS total
                FROM hud_excluded_users
                WHERE twitch_user_id = $subject
            `,
            param
        );

        // These malformed records are deliberately not
        // attributed to a subject or silently included
        // in the predicted deletion count.
        const invalidPayloadRows = count(`
            SELECT COUNT(*) AS total
            FROM incoming_chat_messages
            WHERE NOT json_valid(payload_json)
        `);

        const result = {

            schemaVersion: 1,

            mode: "READ_ONLY_PREVIEW",

            observedAtUtc: new Date().toISOString(),

            action,

            twitchUserId: subject,

            affected,

            existingMarkers,

            availableTables,

            additionalObservations: {

                invalidPayloadRows,

                filterReferencesToSubject:
                    filterReferences,

                filterReferencesFullyCovered:
                    false
            },

            expectedMarkerEffect: {

                mode: action,

                operation: "insert-or-update",

                persistent:
                    action !== "erase-author",

                replacesPauseAndCutoff:
                    channelRemoval
            },

            scope: {

                databaseOnly: true,

                chatTextIncluded: false,

                credentialsIncluded: false,

                deviceCredentialsRevoked: false,

                betaAdmissionRevoked: false,

                remoteAuthorizationAction:
                    channelRemoval
                        ? "required-verification"
                        : "not-part-of-action",

                logsAndBackupsInspected: false,

                clientCopiesInspected: false,

                completePersonalDataInventory: false
            }
        };

        db.exec("COMMIT");

        transaction = false;

        return result;

    } catch (error) {

        if (transaction) {
            db.exec("ROLLBACK");
        }

        throw error;

    } finally {

        db.close();
    }
}

function main() {

    const args = process.argv.slice(2);

    if (args.length !== 3) {

        throw new Error(
            "Usage: privacy-preview.mjs DATABASE ACTION TWITCH_USER_ID"
        );
    }

    const [database, action, subject] = args;

    const result = previewPrivacyAction(
        database,
        action,
        subject
    );

    console.log(
        JSON.stringify(result, null, 2)
    );
}

if (
    process.argv[1] &&
    pathToFileURL(
        resolve(process.argv[1])
    ).href === import.meta.url
) {

    try {

        main();

    } catch (error) {

        console.error(
            "Privacy preview failed:",
            error instanceof Error
                ? error.message
                : "Unknown error"
        );

        process.exitCode = 1;
    }
}