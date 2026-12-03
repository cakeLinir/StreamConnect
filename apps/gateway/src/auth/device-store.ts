import {
    randomBytes,
    randomUUID,
    createHash,
    timingSafeEqual
} from "node:crypto";

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const DEFAULT_CREDENTIAL_TTL_MS =
    365 * 24 * 60 * 60 * 1000;
export const DEVICE_INACTIVITY_MS =
    365 * 24 * 60 * 60 * 1000;

export interface RegisteredDevice {
    deviceId: string;
    credential: string;
    expiresAt: number;
}

export interface DeviceIdentity {
    deviceId: string;
    createdAt: number;
    lastSeenAt: number;
    expiresAt: number;
    revokedAt: number | null;
}

interface DeviceRow extends DeviceIdentity {
    credentialHash: string;
}

export class DeviceStore {
    private readonly db: DatabaseSync;
    private readonly pendingActivity = new Map<string, number>();

    constructor(
        databasePath: string,
        private readonly ttlMs = DEFAULT_CREDENTIAL_TTL_MS,
        private readonly now: () => number = Date.now
    ) {
        if (
            !Number.isSafeInteger(ttlMs) ||
            ttlMs <= 0
        ) {
            throw new RangeError(
                "Invalid device credential TTL."
            );
        }

        const absolutePath = resolve(databasePath);

        mkdirSync(dirname(absolutePath), {
            recursive: true
        });

        this.db = new DatabaseSync(absolutePath);

        this.db.exec(`
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = FULL;
            PRAGMA busy_timeout = 5000;

            CREATE TABLE IF NOT EXISTS hud_devices (
                device_id TEXT PRIMARY KEY,
                credential_hash TEXT NOT NULL UNIQUE,
                created_at INTEGER NOT NULL,
                last_seen_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL,
                revoked_at INTEGER DEFAULT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_hud_devices_expiry
            ON hud_devices(expires_at);

            CREATE INDEX IF NOT EXISTS idx_hud_devices_revoked
            ON hud_devices(revoked_at);
            CREATE INDEX IF NOT EXISTS idx_hud_devices_last_seen
            ON hud_devices(last_seen_at);
        `);
    }

    initializeBetaAdmission(
        seed: ReadonlySet<string>
    ): Pick<ReadonlySet<string>, "has" | "size"> {

        this.db.exec("PRAGMA foreign_keys = ON");
        this.db.exec("BEGIN IMMEDIATE");

        try {

            this.db.exec(`
                CREATE TABLE IF NOT EXISTS hud_beta_state (
                    singleton INTEGER PRIMARY KEY
                        CHECK (singleton = 1),
                    initialized_at INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS hud_beta_admissions (
                    device_id TEXT PRIMARY KEY
                        REFERENCES hud_devices(device_id)
                        ON DELETE CASCADE,
                    approved_at INTEGER NOT NULL
                );
            `);

            const initialized = this.db.prepare(`
                SELECT singleton
                FROM hud_beta_state
                WHERE singleton = 1
            `).get();

            if (!initialized) {

                const existing = this.db.prepare(`
                    SELECT COUNT(*) AS total
                    FROM hud_beta_admissions
                `).get();

                if (Number(existing?.total) !== 0) {
                    throw new Error(
                        "Unexpected uninitialized beta admission state."
                    );
                }

                if (seed.size > 100) {
                    throw new Error(
                        "Too many initial beta devices."
                    );
                }

                const insert = this.db.prepare(`
                    INSERT INTO hud_beta_admissions (
                        device_id,
                        approved_at
                    )
                    VALUES (?, ?)
                `);

                for (const id of seed) {

                    if (!this.isActive(id)) {
                        throw new Error(
                            "Initial beta device is not active."
                        );
                    }

                    insert.run(id, this.now());
                }

                this.db.prepare(`
                    INSERT INTO hud_beta_state (
                        singleton,
                        initialized_at
                    )
                    VALUES (1, ?)
                `).run(this.now());
            }

            // Existing admissions must never be reseeded
            // from the original environment configuration.

            this.db.exec("COMMIT");

        } catch (error) {

            this.db.exec("ROLLBACK");
            throw error;
        }

        return this.openBetaAdmission();
    }

    openBetaAdmission():
        Pick<ReadonlySet<string>, "has" | "size"> {

        const initialized = this.db.prepare(`
            SELECT singleton
            FROM hud_beta_state
            WHERE singleton = 1
        `).get();

        if (!initialized) {
            throw new Error(
                "Beta admission is not initialized."
            );
        }

        const db = this.db;
        const now = this.now;

        const lookup = db.prepare(`
            SELECT 1 AS admitted
            FROM hud_beta_admissions AS a
            INNER JOIN hud_devices AS d
                ON d.device_id = a.device_id
            WHERE a.device_id = ?
                AND d.revoked_at IS NULL
                AND d.expires_at > ?
        `);

        const count = db.prepare(`
            SELECT COUNT(*) AS total
            FROM hud_beta_admissions AS a
            INNER JOIN hud_devices AS d
                ON d.device_id = a.device_id
            WHERE d.revoked_at IS NULL
                AND d.expires_at > ?
        `);

        return {

            has(deviceId: string): boolean {

                try {

                    return lookup.get(
                        deviceId,
                        now()
                    ) !== undefined;

                } catch {

                    // Database failures must never grant access.
                    return false;
                }
            },

            get size(): number {

                return Number(
                    count.get(now())?.total ?? 0
                );
            }
        };
    }

    listBetaDevices() {

        this.openBetaAdmission();

        return this.db.prepare(`
            SELECT
                substr(d.device_id, -12) AS reference,
                CASE
                    WHEN a.device_id IS NULL THEN 0
                    ELSE 1
                END AS approved,
                d.created_at AS registeredAt,
                d.last_seen_at AS lastSeenAt,
                d.expires_at AS expiresAt,
                a.approved_at AS approvedAt
            FROM hud_devices AS d
            LEFT JOIN hud_beta_admissions AS a
                ON a.device_id = d.device_id
            WHERE d.revoked_at IS NULL
                AND d.expires_at > ?
            ORDER BY
                approved DESC,
                d.last_seen_at DESC
        `).all(this.now());
    }

    setBetaAdmission(
        reference: string,
        approved: boolean
    ) {

        if (!/^[0-9a-f]{12}$/.test(reference)) {
            throw new Error(
                "Invalid device reference."
            );
        }

        this.db.exec("BEGIN IMMEDIATE");

        try {

            const admission = this.openBetaAdmission();

            const matches = this.db.prepare(`
                SELECT device_id AS deviceId
                FROM hud_devices
                WHERE substr(device_id, -12) = ?
            `).all(reference);

            if (
                matches.length !== 1 ||
                typeof matches[0].deviceId !== "string"
            ) {
                throw new Error(
                    "Device reference missing or ambiguous."
                );
            }

            const deviceId = matches[0].deviceId;

            let changed = false;

            if (approved) {

                if (!this.isActive(deviceId)) {
                    throw new Error(
                        "Cannot approve inactive device."
                    );
                }

                if (!admission.has(deviceId)) {

                    if (admission.size >= 100) {
                        throw new Error(
                            "Beta admission capacity reached."
                        );
                    }

                    const result = this.db.prepare(`
                        INSERT INTO hud_beta_admissions (
                            device_id,
                            approved_at
                        )
                        VALUES (?, ?)
                        ON CONFLICT(device_id) DO NOTHING
                    `).run(deviceId, this.now());

                    changed = Number(result.changes) === 1;
                }

            } else {

                const result = this.db.prepare(`
                    DELETE FROM hud_beta_admissions
                    WHERE device_id = ?
                `).run(deviceId);

                changed = Number(result.changes) === 1;
            }

            const effective = admission.has(deviceId);

            if (effective !== approved) {
                throw new Error(
                    "Beta admission update verification failed."
                );
            }

            this.db.exec("COMMIT");

            return {
                reference,
                approved: effective,
                changed
            };

        } catch (error) {

            this.db.exec("ROLLBACK");
            throw error;
        }
    }

    register(): RegisteredDevice {
        const deviceId = `device:${randomUUID()}`;

        const credential = randomBytes(32)
            .toString("base64url");

        const createdAt = this.now();
        const expiresAt = createdAt + this.ttlMs;

        this.db.prepare(`
            INSERT INTO hud_devices (
                device_id,
                credential_hash,
                created_at,
                last_seen_at,
                expires_at,
                revoked_at
            )
            VALUES (?, ?, ?, ?, ?, NULL)
        `).run(
            deviceId,
            this.hash(credential),
            createdAt,
            createdAt,
            expiresAt
        );

        return {
            deviceId,
            credential,
            expiresAt
        };
    }

    authenticate(
        deviceId: string,
        credential: string
    ): DeviceIdentity | null {
        if (
            !this.isValidDeviceId(deviceId) ||
            typeof credential !== "string" ||
            !/^[A-Za-z0-9_-]{43}$/.test(credential)
        ) {
            return null;
        }

        const row = this.read(deviceId);

        if (!row) {
            return null;
        }

        const supplied = Buffer.from(
            this.hash(credential),
            "hex"
        );

        const expected = Buffer.from(
            row.credentialHash,
            "hex"
        );

        if (
            supplied.length !== expected.length ||
            !timingSafeEqual(supplied, expected)
        ) {
            return null;
        }

        const now = this.now();

        if (
            row.revokedAt !== null ||
            now >= row.expiresAt
        ) {
            return null;
        }

        const updated = this.db.prepare(`
            UPDATE hud_devices
            SET last_seen_at = MAX(last_seen_at, ?)
            WHERE device_id = ?
              AND revoked_at IS NULL
              AND expires_at > ?
            RETURNING last_seen_at AS lastSeenAt
        `).get(now, deviceId, now) as { lastSeenAt: number } | undefined;

        if (!updated) {
            return null;
        }

        return {
            deviceId: row.deviceId,
            createdAt: row.createdAt,
            lastSeenAt: updated.lastSeenAt,
            expiresAt: row.expiresAt,
            revokedAt: null
        };
    }

    get(deviceId: string): DeviceIdentity | null {
        if (!this.isValidDeviceId(deviceId)) {
            return null;
        }

        const row = this.read(deviceId);

        if (!row) {
            return null;
        }

        return {
            deviceId: row.deviceId,
            createdAt: row.createdAt,
            lastSeenAt: row.lastSeenAt,
            expiresAt: row.expiresAt,
            revokedAt: row.revokedAt
        };
    }

    isActive(deviceId: string): boolean {
        const device = this.get(deviceId);

        return (
            device !== null &&
            device.revokedAt === null &&
            this.now() < device.expiresAt
        );
    }

    revoke(deviceId: string): boolean {
        if (!this.isValidDeviceId(deviceId)) {
            return false;
        }

        const result = this.db.prepare(`
            UPDATE hud_devices
            SET revoked_at = ?
            WHERE device_id = ?
              AND revoked_at IS NULL
        `).run(this.now(), deviceId);

        return result.changes === 1;
    }

    // The HUD records observed activity after checking session identity.
    // Persist it in batches to keep SQLite writes off the chat ACK path.
    recordActivity(deviceId: string): void {
        const now = this.now();
        const previous = this.pendingActivity.get(deviceId);
        if (previous === undefined || previous < now) {
            this.pendingActivity.set(deviceId, now);
        }
    }

    flushActivity(): void {
        if (this.pendingActivity.size === 0) return;

        this.db.exec("BEGIN IMMEDIATE");
        try {
            const update = this.db.prepare(`
                UPDATE hud_devices
                SET last_seen_at = ?
                WHERE device_id = ?
                  AND last_seen_at < ?
                  AND expires_at > ?
                  AND (revoked_at IS NULL OR revoked_at > ?)
            `);
            for (const [deviceId, usedAt] of this.pendingActivity) {
                update.run(usedAt, deviceId, usedAt, usedAt, usedAt);
            }
            this.db.exec("COMMIT");
            this.pendingActivity.clear();
        } catch (error) {
            this.db.exec("ROLLBACK");
            throw error;
        }
    }

    close(): void {
        try {
            this.flushActivity();
        } finally {
            this.db.close();
        }
    }

    private read(deviceId: string): DeviceRow | null {
        const row = this.db.prepare(`
            SELECT
                device_id AS deviceId,
                credential_hash AS credentialHash,
                created_at AS createdAt,
                last_seen_at AS lastSeenAt,
                expires_at AS expiresAt,
                revoked_at AS revokedAt
            FROM hud_devices
            WHERE device_id = ?
        `).get(deviceId) as unknown as
            DeviceRow | undefined;

        return row ?? null;
    }

    private isValidDeviceId(value: string): boolean {
        return (
            typeof value === "string" &&
            /^device:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
                .test(value)
        );
    }

    private hash(credential: string): string {
        return createHash("sha256")
            .update(credential, "utf8")
            .digest("hex");
    }
}
