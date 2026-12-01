import { DatabaseSync } from "node:sqlite";

import {
    realpathSync,
    statSync
} from "node:fs";

export interface DevicePairingRestoreResult {
    examined: number;
    retained: number;
    removed: number;
    renamed: number;
    currentOnlyLinks: number;
}

interface DeviceOwnerLink {
    deviceId: string;
    ownerTwitchId: string;
    name: string;
    linkedAt: number;
}

function tableExists(
    db: DatabaseSync,
    name: string
): boolean {

    return Boolean(
        db.prepare(`
            SELECT 1
            FROM sqlite_master
            WHERE type = 'table'
              AND name = ?
        `).get(name)
    );
}

function assertIntegrity(
    db: DatabaseSync
): void {

    const rows = db.prepare(
        "PRAGMA integrity_check"
    ).all();

    if (
        rows.length !== 1 ||
        Object.values(rows[0] ?? {})[0] !== "ok"
    ) {
        throw new Error(
            "SQLite integrity verification failed."
        );
    }

    if (
        db.prepare(
            "PRAGMA foreign_key_check"
        ).all().length !== 0
    ) {
        throw new Error(
            "SQLite foreign key verification failed."
        );
    }
}

function readLinks(
    db: DatabaseSync
): DeviceOwnerLink[] {

    const rows = db.prepare(`
        SELECT
            links.device_id AS deviceId,

            links.owner_twitch_id AS ownerTwitchId,

            links.device_name AS name,

            links.linked_at AS linkedAt

        FROM hud_device_owner_links AS links

        INNER JOIN hud_devices AS devices
            ON devices.device_id = links.device_id
    `).all() as unknown as DeviceOwnerLink[];

    for (const row of rows) {

        if (
            typeof row.deviceId !== "string" ||
            !/^device:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
                .test(row.deviceId) ||

            typeof row.ownerTwitchId !== "string" ||
            !/^[1-9][0-9]{0,31}$/
                .test(row.ownerTwitchId) ||

            typeof row.name !== "string" ||
            row.name.length < 1 ||
            row.name.length > 40 ||
            /[\p{Cc}\p{Cf}]/u.test(row.name) ||

            !Number.isSafeInteger(row.linkedAt) ||
            row.linkedAt < 1
        ) {
            throw new Error(
                "Invalid device ownership data."
            );
        }
    }

    const count = db.prepare(`
        SELECT COUNT(*) AS count
        FROM hud_device_owner_links
    `).get() as { count: number };

    if (count.count !== rows.length) {

        throw new Error(
            "Device owner links contain missing device references."
        );
    }

    return rows;
}

function readRemovedOwners(
    db: DatabaseSync
): Set<string> {

    if (!tableExists(db, "privacy_subjects")) {

        throw new Error(
            "Required privacy subject table is missing."
        );
    }

    const rows = db.prepare(`
        SELECT twitch_user_id AS ownerTwitchId
        FROM privacy_subjects
        WHERE mode = 'remove-channel'
    `).all() as unknown as {
        ownerTwitchId: string;
    }[];

    return new Set(
        rows.map(row => row.ownerTwitchId)
    );
}

/**
 * Reconciles optional device ownership metadata in an
 * isolated, writable restore candidate against a separately
 * verified, authoritative current database.
 *
 * Preconditions:
 *
 * - Both databases belong to the same deployment.
 * - Both are offline, consistent SQLite databases.
 * - The current database is verified as authoritative.
 * - No service may access the staging database.
 * - The staging database is disposable.
 *
 * This function does not restore or modify credentials,
 * apply the independent privacy register, revoke sessions,
 * reconcile Twitch tokens, or authorize production startup.
 */
export function reconcileRestoredDeviceLinks(
    currentDatabasePath: string,
    stagingDatabasePath: string
): DevicePairingRestoreResult {

    if (
        typeof currentDatabasePath !== "string" ||
        !currentDatabasePath.trim() ||
        typeof stagingDatabasePath !== "string" ||
        !stagingDatabasePath.trim()
    ) {
        throw new TypeError(
            "Both existing database paths are required."
        );
    }

    // realpathSync also prevents implicit creation of
    // missing database files by DatabaseSync.
    const currentPath = realpathSync(
        currentDatabasePath
    );

    const stagingPath = realpathSync(
        stagingDatabasePath
    );

    const currentFile = statSync(
        currentPath,
        { bigint: true }
    );

    const stagingFile = statSync(
        stagingPath,
        { bigint: true }
    );

    if (
        !currentFile.isFile() ||
        !stagingFile.isFile()
    ) {
        throw new Error(
            "Both database paths must reference regular files."
        );
    }

    const comparableCurrent =
        process.platform === "win32"
            ? currentPath.toLowerCase()
            : currentPath;

    const comparableStaging =
        process.platform === "win32"
            ? stagingPath.toLowerCase()
            : stagingPath;

    const sameFile =
        currentFile.ino !== 0n &&
        currentFile.ino === stagingFile.ino &&
        currentFile.dev === stagingFile.dev;

    if (
        comparableCurrent === comparableStaging ||
        sameFile
    ) {
        throw new Error(
            "Current and staging databases must be different files."
        );
    }

    const current = new DatabaseSync(
        currentPath,
        { readOnly: true }
    );

    try {

        current.exec(`
            PRAGMA query_only = ON;
            PRAGMA foreign_keys = ON;
            PRAGMA busy_timeout = 5000;
        `);

        current.exec("BEGIN");

        try {

            assertIntegrity(current);

            if (
                !tableExists(current, "hud_device_owner_links") ||
                !tableExists(current, "hud_devices")
            ) {
                throw new Error(
                    "Authoritative pairing data is unavailable."
                );
            }

            const currentLinks =
                readLinks(current);

            const removedOwners =
                readRemovedOwners(current);

            const currentByDevice = new Map(
                currentLinks.map(link => [
                    link.deviceId,
                    link
                ])
            );

            const staging =
                new DatabaseSync(stagingPath);

            try {

                staging.exec(`
                    PRAGMA foreign_keys = ON;
                    PRAGMA busy_timeout = 5000;
                    PRAGMA secure_delete = ON;
                    PRAGMA synchronous = FULL;
                `);

                staging.exec("BEGIN IMMEDIATE");

                try {

                    assertIntegrity(staging);

                    const result: DevicePairingRestoreResult = {
                        examined: 0,
                        retained: 0,
                        removed: 0,
                        renamed: 0,
                        currentOnlyLinks: 0
                    };

                    if (
                        !tableExists(
                            staging,
                            "hud_device_owner_links"
                        )
                    ) {

                        result.currentOnlyLinks =
                            currentLinks.length;

                        staging.exec("COMMIT");

                        return result;
                    }

                    const historicalLinks =
                        readLinks(staging);

                    const stagingRemovedOwners =
                        readRemovedOwners(staging);

                    const retainedIds =
                        new Set<string>();

                    const remove = staging.prepare(`
                        DELETE FROM hud_device_owner_links
                        WHERE device_id = ?
                          AND owner_twitch_id = ?
                          AND linked_at = ?
                    `);

                    const rename = staging.prepare(`
                        UPDATE hud_device_owner_links
                        SET device_name = ?
                        WHERE device_id = ?
                          AND owner_twitch_id = ?
                          AND linked_at = ?
                    `);

                    for (const historical of historicalLinks) {

                        result.examined++;

                        const live = currentByDevice.get(
                            historical.deviceId
                        );

                        const keep =
                            live !== undefined &&

                            live.ownerTwitchId ===
                                historical.ownerTwitchId &&

                            live.linkedAt ===
                                historical.linkedAt &&

                            !removedOwners.has(
                                historical.ownerTwitchId
                            ) &&

                            !stagingRemovedOwners.has(
                                historical.ownerTwitchId
                            );

                        if (!keep || !live) {

                            const changed = remove.run(
                                historical.deviceId,
                                historical.ownerTwitchId,
                                historical.linkedAt
                            );

                            if (changed.changes !== 1) {

                                throw new Error(
                                    "Unexpected restore deletion result."
                                );
                            }

                            result.removed++;

                            continue;
                        }

                        if (
                            historical.name !== live.name
                        ) {

                            const changed = rename.run(
                                live.name,
                                historical.deviceId,
                                historical.ownerTwitchId,
                                historical.linkedAt
                            );

                            if (changed.changes !== 1) {

                                throw new Error(
                                    "Unexpected restore rename result."
                                );
                            }

                            result.renamed++;
                        }

                        retainedIds.add(
                            historical.deviceId
                        );

                        result.retained++;
                    }

                    result.currentOnlyLinks =
                        currentLinks.filter(
                            link =>
                                !retainedIds.has(link.deviceId)
                        ).length;

                    assertIntegrity(staging);

                    staging.exec("COMMIT");

                    return result;

                } catch (error) {

                    staging.exec("ROLLBACK");

                    throw error;
                }

            } finally {

                staging.close();
            }

        } finally {

            current.exec("ROLLBACK");
        }

    } finally {

        current.close();
    }
}