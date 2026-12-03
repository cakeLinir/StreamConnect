import {
    createHash,
    randomBytes
} from "node:crypto";

import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";

import type {
    DeviceStore
} from "./device-store.js";

export const DEFAULT_PAIRING_TTL_MS = 300_000;

export const DEFAULT_MAX_OWNER_DEVICES = 10;

export const DEFAULT_MAX_PENDING_PAIRINGS = 1000;

export interface DevicePairingCode {
    code: string;
    expiresAt: number;
}

export interface OwnedDevice {
    deviceId: string;
    name: string;
    linkedAt: number;
    createdAt: number;
    lastSeenAt: number;
    expiresAt: number;
    revokedAt: number | null;
}

interface PendingPairing {
    deviceId: string;
    expiresAt: number;
}

export interface DevicePairingOptions {
    ttlMs?: number;
    maxOwnerDevices?: number;
    maxPendingPairings?: number;
    now?: () => number;
}

export class DevicePairingStore {
    private readonly db: DatabaseSync;

    private readonly pending =
        new Map<string, PendingPairing>();

    private readonly ttlMs: number;

    private readonly maxOwnerDevices: number;

    private readonly maxPendingPairings: number;

    private readonly now: () => number;

    private readonly cleanupTimer:
        ReturnType<typeof setInterval>;

    private closed = false;

    constructor(
        databasePath: string,
        private readonly devices: DeviceStore,
        options: DevicePairingOptions = {}
    ) {
        this.ttlMs =
            options.ttlMs ?? DEFAULT_PAIRING_TTL_MS;

        this.maxOwnerDevices =
            options.maxOwnerDevices ??
            DEFAULT_MAX_OWNER_DEVICES;

        this.maxPendingPairings =
            options.maxPendingPairings ??
            DEFAULT_MAX_PENDING_PAIRINGS;

        this.now = options.now ?? Date.now;

        this.validatePositiveInteger(
            this.ttlMs,
            "Pairing TTL"
        );

        this.validatePositiveInteger(
            this.maxOwnerDevices,
            "Owner device capacity"
        );

        this.validatePositiveInteger(
            this.maxPendingPairings,
            "Pending pairing capacity"
        );

        const db = new DatabaseSync(
            resolve(databasePath)
        );

        try {
            db.exec(`
                PRAGMA journal_mode = WAL;
                PRAGMA synchronous = FULL;
                PRAGMA busy_timeout = 5000;
                PRAGMA foreign_keys = ON;
            `);

            const deviceTable = db.prepare(`
                SELECT name
                FROM sqlite_master
                WHERE type = 'table'
                  AND name = 'hud_devices'
            `).get();

            if (!deviceTable) {
                throw new Error(
                    "DeviceStore must be initialized first."
                );
            }

            db.exec("BEGIN IMMEDIATE");

            try {
                db.exec(`
                    CREATE TABLE IF NOT EXISTS hud_device_owner_links (
                        device_id TEXT PRIMARY KEY,

                        owner_twitch_id TEXT NOT NULL,

                        device_name TEXT NOT NULL
                            CHECK (
                                length(device_name) BETWEEN 1 AND 40
                            ),

                        linked_at INTEGER NOT NULL,

                        FOREIGN KEY (device_id)
                            REFERENCES hud_devices(device_id)
                            ON DELETE CASCADE
                    );

                    CREATE INDEX IF NOT EXISTS idx_device_owner_links_owner
                    ON hud_device_owner_links(owner_twitch_id);

                    CREATE TRIGGER IF NOT EXISTS trg_device_owner_links_cleanup
                    AFTER DELETE ON hud_devices
                    BEGIN
                        DELETE FROM hud_device_owner_links
                        WHERE device_id = OLD.device_id;
                    END;
                `);

                db.exec("COMMIT");
            } catch (error) {
                db.exec("ROLLBACK");
                throw error;
            }

        } catch (error) {
            db.close();
            throw error;
        }

        this.db = db;

        this.cleanupTimer = setInterval(
            () => this.cleanupExpired(),
            Math.min(this.ttlMs, 60_000)
        );

        this.cleanupTimer.unref();
    }

    getStatus(
        deviceId: string,
        codeFingerprint?: string
    ): {
        linked: boolean;
        name: string | null;
        codeActive: boolean;
    } {
        this.ensureOpen();

        if (!this.isValidDeviceId(deviceId)) {
            throw new TypeError("Invalid device identity.");
        }

        if (
            codeFingerprint !== undefined &&
            !/^[0-9a-f]{64}$/.test(codeFingerprint)
        ) {
            throw new TypeError("Invalid code fingerprint.");
        }

        const link = this.db.prepare(`
            SELECT device_name AS name
            FROM hud_device_owner_links
            WHERE device_id = ?
        `).get(deviceId);

        if (link) {
            return {
                linked: true,
                name: String(link.name),
                codeActive: false
            };
        }

        const pending = codeFingerprint === undefined
            ? undefined
            : this.pending.get(codeFingerprint);

        return {
            linked: false,
            name: null,
            codeActive: Boolean(
                pending &&
                pending.deviceId === deviceId &&
                pending.expiresAt > this.now()
            )
        };
    }

    issue(
        deviceId: string,
        credential: string
    ): DevicePairingCode | null {
        this.ensureOpen();

        this.cleanupExpired();

        const identity = this.devices.authenticate(
            deviceId,
            credential
        );

        if (!identity) {
            return null;
        }

        const existing = this.db.prepare(`
            SELECT device_id
            FROM hud_device_owner_links
            WHERE device_id = ?
        `).get(identity.deviceId);

        if (existing) {
            return null;
        }

        const databaseDevice = this.db.prepare(`
            SELECT device_id
            FROM hud_devices
            WHERE device_id = ?
              AND revoked_at IS NULL
              AND expires_at > ?
        `).get(
            identity.deviceId,
            this.now()
        );

        if (!databaseDevice) {
            return null;
        }

        this.cancelForDevice(identity.deviceId);

        if (
            this.pending.size >=
            this.maxPendingPairings
        ) {
            return null;
        }

        let code: string;

        let digest: string;

        do {
            code = randomBytes(16)
                .toString("base64url");

            digest = this.hash(code);

        } while (this.pending.has(digest));

        const expiresAt = Math.min(
            this.now() + this.ttlMs,
            identity.expiresAt
        );

        this.pending.set(digest, {
            deviceId: identity.deviceId,
            expiresAt
        });

        return {
            code,
            expiresAt
        };
    }

    claim(
        ownerTwitchId: string,
        code: string,
        name = "Spielinstallation"
    ): boolean {
        this.ensureOpen();

        this.validateOwner(ownerTwitchId);

        const normalizedName =
            this.normalizeName(name);

        this.cleanupExpired();

        if (
            typeof code !== "string" ||
            !/^[A-Za-z0-9_-]{22}$/.test(code)
        ) {
            return false;
        }

        const digest = this.hash(code);

        const pairing = this.pending.get(digest);

        if (!pairing) {
            return false;
        }

        // A recognized code is single-use, even if
        // the subsequent ownership claim is rejected.
        this.pending.delete(digest);

        const now = this.now();

        if (pairing.expiresAt <= now) {
            return false;
        }

        // Standalone pairing stores may be used without MessageStore.
        // In the regular gateway, MessageStore initializes privacy_subjects
        // before the pairing store becomes available.
        const hasPrivacySubjects = Boolean(
            this.db.prepare(`
                SELECT 1
                FROM sqlite_master
                WHERE type = 'table'
                  AND name = 'privacy_subjects'
            `).get()
        );

        // Evaluate the removal marker within the same SQL statement
        // that creates the owner link.
        const ownerPrivacyCondition = hasPrivacySubjects
            ? `AND NOT EXISTS (
                SELECT 1
                FROM privacy_subjects
                WHERE mode = 'remove-channel'
                  AND twitch_user_id = ?
            )`
            : "";

        const result = this.db.prepare(`
            INSERT INTO hud_device_owner_links (
                device_id,
                owner_twitch_id,
                device_name,
                linked_at
            )
            SELECT
                device_id,
                ?,
                ?,
                ?
            FROM hud_devices
            WHERE device_id = ?
              AND revoked_at IS NULL
              AND expires_at > ?
              ${ownerPrivacyCondition}
              AND (
                  SELECT COUNT(*)
                  FROM hud_device_owner_links
                  WHERE owner_twitch_id = ?
              ) < ?
            ON CONFLICT(device_id) DO NOTHING
        `).run(
            ownerTwitchId,
            normalizedName,
            now,
            pairing.deviceId,
            now,
            ...(hasPrivacySubjects ? [ownerTwitchId] : []),
            ownerTwitchId,
            this.maxOwnerDevices
        );

        return result.changes === 1;
    }

    list(ownerTwitchId: string): OwnedDevice[] {
        this.ensureOpen();

        this.validateOwner(ownerTwitchId);

        this.devices.flushActivity();

        return this.db.prepare(`
            SELECT
                devices.device_id AS deviceId,

                links.device_name AS name,

                links.linked_at AS linkedAt,

                devices.created_at AS createdAt,

                devices.last_seen_at AS lastSeenAt,

                devices.expires_at AS expiresAt,

                devices.revoked_at AS revokedAt

            FROM hud_device_owner_links AS links

            INNER JOIN hud_devices AS devices
                ON devices.device_id = links.device_id

            WHERE links.owner_twitch_id = ?

            ORDER BY
                links.linked_at DESC,
                devices.device_id ASC
        `).all(ownerTwitchId) as unknown as OwnedDevice[];
    }

    rename(
        ownerTwitchId: string,
        deviceId: string,
        name: string
    ): boolean {
        this.ensureOpen();

        this.validateOwner(ownerTwitchId);

        if (!this.isValidDeviceId(deviceId)) {
            return false;
        }

        const normalizedName =
            this.normalizeName(name);

        const result = this.db.prepare(`
            UPDATE hud_device_owner_links
            SET device_name = ?
            WHERE device_id = ?
              AND owner_twitch_id = ?
        `).run(
            normalizedName,
            deviceId,
            ownerTwitchId
        );

        return result.changes === 1;
    }

    unlink(
        ownerTwitchId: string,
        deviceId: string
    ): boolean {
        this.ensureOpen();

        this.validateOwner(ownerTwitchId);

        if (!this.isValidDeviceId(deviceId)) {
            return false;
        }

        const result = this.db.prepare(`
            DELETE FROM hud_device_owner_links
            WHERE device_id = ?
              AND owner_twitch_id = ?
        `).run(
            deviceId,
            ownerTwitchId
        );

        if (result.changes === 1) {
            this.cancelForDevice(deviceId);
            return true;
        }

        return false;
    }

    removeOwner(ownerTwitchId: string): number {
        this.ensureOpen();

        this.validateOwner(ownerTwitchId);

        const result = this.db.prepare(`
            DELETE FROM hud_device_owner_links
            WHERE owner_twitch_id = ?
        `).run(ownerTwitchId);

        return Number(result.changes);
    }

    cancelForDevice(deviceId: string): void {
        this.ensureOpen();

        for (const [digest, pairing] of this.pending) {
            if (pairing.deviceId === deviceId) {
                this.pending.delete(digest);
            }
        }
    }

    cleanupExpired(): void {
        if (this.closed) {
            return;
        }

        const now = this.now();

        for (const [digest, pairing] of this.pending) {
            if (pairing.expiresAt <= now) {
                this.pending.delete(digest);
            }
        }
    }

    close(): void {
        if (this.closed) {
            return;
        }

        this.closed = true;

        clearInterval(this.cleanupTimer);

        this.pending.clear();

        this.db.close();
    }

    private hash(code: string): string {
        return createHash("sha256")
            .update(code, "utf8")
            .digest("hex");
    }

    private validateOwner(ownerTwitchId: string): void {
        if (
            typeof ownerTwitchId !== "string" ||
            !/^[0-9]{1,32}$/.test(ownerTwitchId)
        ) {
            throw new TypeError(
                "Invalid verified Twitch owner identity."
            );
        }
    }

    private isValidDeviceId(deviceId: string): boolean {
        return (
            typeof deviceId === "string" &&
            /^device:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
                .test(deviceId)
        );
    }

    private normalizeName(name: string): string {
        if (typeof name !== "string") {
            throw new TypeError(
                "Device name must be a string."
            );
        }

        const normalized = name.trim().normalize("NFC");

        if (
            normalized.length < 1 ||
            normalized.length > 40 ||
            /[\p{Cc}\p{Cf}]/u.test(normalized)
        ) {
            throw new TypeError(
                "Invalid device name."
            );
        }

        return normalized;
    }

    private validatePositiveInteger(
        value: number,
        label: string
    ): void {
        if (
            !Number.isSafeInteger(value) ||
            value <= 0
        ) {
            throw new RangeError(
                `${label} must be a positive integer.`
            );
        }
    }

    private ensureOpen(): void {
        if (this.closed) {
            throw new Error(
                "DevicePairingStore is closed."
            );
        }
    }
}