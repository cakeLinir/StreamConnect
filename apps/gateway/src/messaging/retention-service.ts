import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";
import {
    DEVICE_INACTIVITY_MS,
    type DeviceStore
} from "../auth/device-store.js";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export interface RetentionPolicy {
    chatRetentionHours: number;
    dedupRetentionDays: number;
    intervalMinutes: number;
}

export interface RetentionResult {
    deletedDeliveries: number;
    deletedMessages: number;
    deletedDeduplicationIds: number;
    deletedDevices: number;
    deletedDeviceAuthorizations: number;
    deletedDeviceFilters: number;
    deletedPrivacyCutoffs: number;
    chatCutoff: string;
    dedupCutoff: string;
    deviceInactivityCutoff: string;
}

export const DEFAULT_RETENTION_POLICY:
    Readonly<RetentionPolicy> = Object.freeze({
        chatRetentionHours: 24,
        dedupRetentionDays: 7,
        intervalMinutes: 60
    });

function validateInteger(
    value: number,
    minimum: number,
    maximum: number,
    name: string
): number {
    if (
        !Number.isSafeInteger(value) ||
        value < minimum ||
        value > maximum
    ) {
        throw new RangeError(
            `${name} must be an integer between ` +
            `${minimum} and ${maximum}.`
        );
    }

    return value;
}

export function validateRetentionPolicy(
    policy: RetentionPolicy
): RetentionPolicy {
    const validated = {
        chatRetentionHours: validateInteger(
            policy.chatRetentionHours,
            1,
            168,
            "Chat retention hours"
        ),
        dedupRetentionDays: validateInteger(
            policy.dedupRetentionDays,
            1,
            365,
            "Deduplication retention days"
        ),
        intervalMinutes: validateInteger(
            policy.intervalMinutes,
            1,
            1440,
            "Retention interval minutes"
        )
    };

    if (
        validated.dedupRetentionDays * 24 <
        validated.chatRetentionHours
    ) {
        throw new Error(
            "Deduplication retention must not be " +
            "shorter than chat retention."
        );
    }

    return validated;
}

function readInteger(
    env: NodeJS.ProcessEnv,
    name: string,
    fallback: number
): number {
    const raw = env[name];

    if (raw === undefined) {
        return fallback;
    }

    if (!/^\d+$/.test(raw)) {
        throw new Error(
            `Invalid retention environment variable: ${name}`
        );
    }

    return Number(raw);
}

export function readRetentionPolicy(
    env: NodeJS.ProcessEnv = process.env
): RetentionPolicy {
    return validateRetentionPolicy({
        chatRetentionHours: readInteger(
            env,
            "GATEWAY_CHAT_RETENTION_HOURS",
            DEFAULT_RETENTION_POLICY.chatRetentionHours
        ),
        dedupRetentionDays: readInteger(
            env,
            "GATEWAY_DEDUP_RETENTION_DAYS",
            DEFAULT_RETENTION_POLICY.dedupRetentionDays
        ),
        intervalMinutes: readInteger(
            env,
            "GATEWAY_RETENTION_INTERVAL_MINUTES",
            DEFAULT_RETENTION_POLICY.intervalMinutes
        )
    });
}

export class RetentionService {
    private readonly db: DatabaseSync;
    private readonly policy: Readonly<RetentionPolicy>;
    private readonly hasDevices: boolean;
    private readonly hasDeviceAuthorizations: boolean;
    private readonly hasDeviceFilters: boolean;
    private readonly hasPrivacySubjects: boolean;

    private timer:
        ReturnType<typeof setInterval> | null = null;

    private closed = false;

    constructor(
        databasePath: string,
        policy: RetentionPolicy =
            DEFAULT_RETENTION_POLICY,
        private readonly devices?: Pick<DeviceStore, "flushActivity">
    ) {
        this.policy = Object.freeze(
            validateRetentionPolicy(policy)
        );

        this.db = new DatabaseSync(
            resolve(databasePath)
        );

        try {
            this.db.exec(`
                PRAGMA foreign_keys = ON;
                PRAGMA journal_mode = WAL;
                PRAGMA synchronous = FULL;
                PRAGMA busy_timeout = 5000;
                PRAGMA secure_delete = ON;
            `);

            const requiredTables = [
                "incoming_chat_messages",
                "hud_message_deliveries",
                "eventsub_deduplication"
            ];

            const exists = this.db.prepare(`
                SELECT name
                FROM sqlite_master
                WHERE type = 'table'
                    AND name = ?
            `);

            for (const table of requiredTables) {
                if (!exists.get(table)) {
                    throw new Error(
                        `Required retention table missing: ${table}`
                    );
                }
            }
            this.hasDevices = Boolean(exists.get("hud_devices"));
            this.hasDeviceAuthorizations = Boolean(
                exists.get("hud_channel_authorizations")
            );
            this.hasDeviceFilters = Boolean(exists.get("hud_excluded_users"));
            this.hasPrivacySubjects = Boolean(exists.get("privacy_subjects"));
        } catch (error) {
            this.db.close();
            throw error;
        }
    }

    runOnce(now: Date = new Date()): RetentionResult {
        if (this.closed) {
            throw new Error("Retention service is closed.");
        }

        const nowMs = now.getTime();

        if (!Number.isFinite(nowMs)) {
            throw new Error("Invalid retention timestamp.");
        }

        const chatCutoff = new Date(
            nowMs -
            this.policy.chatRetentionHours * HOUR_MS
        ).toISOString();

        const dedupCutoff = new Date(
            nowMs -
            this.policy.dedupRetentionDays * DAY_MS
        ).toISOString();

        const deviceCutoff = nowMs - DEVICE_INACTIVITY_MS;
        const deviceInactivityCutoff = new Date(deviceCutoff).toISOString();

        this.devices?.flushActivity();
        this.db.exec("BEGIN IMMEDIATE");

        try {
            const deliveries = this.db.prepare(`
                DELETE FROM hud_message_deliveries
                WHERE eventsub_message_id IN (
                    SELECT eventsub_message_id
                    FROM incoming_chat_messages
                    WHERE received_at <= ?
                )
            `).run(chatCutoff);

            const messages = this.db.prepare(`
                DELETE FROM incoming_chat_messages
                WHERE received_at <= ?
            `).run(chatCutoff);

            const deduplication = this.db.prepare(`
                DELETE FROM eventsub_deduplication
                WHERE first_seen_at <= ?
                    AND NOT EXISTS (
                        SELECT 1
                        FROM incoming_chat_messages AS m
                        WHERE m.eventsub_message_id =
                            eventsub_deduplication.eventsub_message_id
                    )
            `).run(dedupCutoff);

            let deletedDeviceDeliveries = 0;
            let deletedDeviceAuthorizations = 0;
            let deletedDeviceFilters = 0;
            let deletedDevices = 0;
            if (this.hasDevices) {
                // Recipient identifiers can also be legacy non-device identities.
                // Match dependents through the actual device table.
                const inactiveDevices =
                    "SELECT device_id FROM hud_devices WHERE last_seen_at <= ?";
                deletedDeviceDeliveries = Number(this.db.prepare(`
                    DELETE FROM hud_message_deliveries
                    WHERE recipient_id IN (${inactiveDevices})
                `).run(deviceCutoff).changes);
                if (this.hasDeviceAuthorizations) {
                    deletedDeviceAuthorizations = Number(this.db.prepare(`
                        DELETE FROM hud_channel_authorizations
                        WHERE recipient_id IN (${inactiveDevices})
                    `).run(deviceCutoff).changes);
                }
                if (this.hasDeviceFilters) {
                    deletedDeviceFilters = Number(this.db.prepare(`
                        DELETE FROM hud_excluded_users
                        WHERE recipient_id IN (${inactiveDevices})
                    `).run(deviceCutoff).changes);
                }
                deletedDevices = Number(this.db.prepare(`
                    DELETE FROM hud_devices WHERE last_seen_at <= ?
                `).run(deviceCutoff).changes);
            }

            const deletedPrivacyCutoffs = this.hasPrivacySubjects
                ? Number(this.db.prepare(`
                    DELETE FROM privacy_subjects
                    WHERE expires_at <= ?
                `).run(now.toISOString()).changes)
                : 0;

            this.db.exec("COMMIT");

            return {
                deletedDeliveries: Number(deliveries.changes) + deletedDeviceDeliveries,
                deletedMessages: Number(messages.changes),
                deletedDeduplicationIds:
                    Number(deduplication.changes),
                deletedDevices,
                deletedDeviceAuthorizations,
                deletedDeviceFilters,
                deletedPrivacyCutoffs,
                chatCutoff,
                dedupCutoff,
                deviceInactivityCutoff
            };
        } catch (error) {
            this.db.exec("ROLLBACK");
            throw error;
        }
    }

    private logResult(result: RetentionResult): void {
        console.info(
            "[Retention] Cleanup completed:",
            JSON.stringify(result)
        );
    }

    start(): void {
        if (this.closed) {
            throw new Error("Retention service is closed.");
        }

        if (this.timer !== null) {
            return;
        }

        // Initial cleanup must succeed before scheduling.
        this.logResult(this.runOnce());

        this.timer = setInterval(() => {
            try {
                this.logResult(this.runOnce());
            } catch {
                console.error(
                    "[Retention] Scheduled cleanup failed."
                );
            }
        }, this.policy.intervalMinutes * MINUTE_MS);

        this.timer.unref();

        console.info(
            "[Retention] Policy active:",
            JSON.stringify(this.policy)
        );
    }

    stop(): void {
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }
    }

    close(): void {
        if (this.closed) {
            return;
        }

        this.stop();
        this.db.close();
        this.closed = true;
    }
}
