import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { readRetentionPolicy } from "./retention-service.js";

export interface StoredChatMessage {
    eventSubMessageId: string;
    protocolMessageId: string;
    payloadJson: string;
    channelId?: string | null;
    publicationGeneration?: number | null;
}

export interface StoreResult {
    stored: boolean;
    duplicate: boolean;
    suppressed?: true;
}

export type PrivacyAction =
    | "erase-author"
    | "opt-out-author"
    | "remove-channel"
    | "pause-channel";

export interface PendingChatMessage {
    eventSubMessageId: string;
    protocolMessageId: string;
    payloadJson: string;
    channelId: string | null;
    publicationGeneration: number | null;
    receivedAt: string;
    deliveryStatus: "pending";
}

export interface StoredChatMessageRecord {
    eventSubMessageId: string;
    protocolMessageId: string;
    payloadJson: string;
    channelId: string | null;
    publicationGeneration: number | null;
    receivedAt: string;
    deliveryStatus: "pending" | "delivered";
}

export class MessageStore {
    private readonly db: DatabaseSync;
    private readonly policy = readRetentionPolicy();

    private readonly chatRetentionMs =
        this.policy.chatRetentionHours *
        60 * 60 * 1000;

    private chatCutoff(): string {
        return new Date(
            Date.now() - this.chatRetentionMs
        ).toISOString();
    }

    constructor(databasePath: string) {
        const absolutePath = resolve(databasePath);

        mkdirSync(dirname(absolutePath), {
            recursive: true
        });

        this.db = new DatabaseSync(absolutePath);

        this.db.exec(`
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = FULL;
            PRAGMA busy_timeout = 5000;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS incoming_chat_messages (
                eventsub_message_id TEXT PRIMARY KEY,
                protocol_message_id TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                received_at TEXT NOT NULL,
                delivery_status TEXT NOT NULL DEFAULT 'pending'
                    CHECK (delivery_status IN ('pending', 'delivered'))
            );

            CREATE INDEX IF NOT EXISTS idx_incoming_chat_delivery
            ON incoming_chat_messages(delivery_status, received_at);

            CREATE INDEX IF NOT EXISTS idx_incoming_chat_received
            ON incoming_chat_messages(received_at);

            CREATE TABLE IF NOT EXISTS eventsub_deduplication (
                eventsub_message_id TEXT PRIMARY KEY NOT NULL,
                first_seen_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_eventsub_deduplication_seen
            ON eventsub_deduplication(first_seen_at);

            CREATE TABLE IF NOT EXISTS privacy_subjects (
                mode TEXT NOT NULL CHECK (
                    mode IN ('opt-out-author', 'erase-author', 'remove-channel', 'pause-channel', 'channel-cutoff')
                ),
                twitch_user_id TEXT NOT NULL,
                cutoff TEXT NOT NULL,
                expires_at TEXT,
                remote_state TEXT CHECK (remote_state IN ('verification-required', 'bridge-confirmed')),
                PRIMARY KEY (mode, twitch_user_id)
            );
            CREATE INDEX IF NOT EXISTS idx_privacy_subject_expiry
            ON privacy_subjects(expires_at) WHERE expires_at IS NOT NULL;
        `);

        const columns = this.db.prepare(
            "PRAGMA table_info(incoming_chat_messages)"
        ).all() as { name: string }[];

        if (!columns.some(c => c.name === "channel_id")) {
            this.db.exec(
                "ALTER TABLE incoming_chat_messages " +
                "ADD COLUMN channel_id TEXT"
            );
        }

        if (!columns.some(c =>
            c.name === "publication_generation"
        )) {
            this.db.exec(
                "ALTER TABLE incoming_chat_messages " +
                "ADD COLUMN publication_generation INTEGER " +
                "CHECK (publication_generation >= 1)"
            );
        }
        this.db.exec("BEGIN IMMEDIATE");

        try {
            this.db.exec(`
                INSERT OR IGNORE INTO eventsub_deduplication (
                    eventsub_message_id,
                    first_seen_at
                )
                SELECT
                    eventsub_message_id,
                    received_at
                FROM incoming_chat_messages;
            `);

            this.db.exec("COMMIT");
        } catch (error) {
            this.db.exec("ROLLBACK");
            throw error;
        }
    }

    store(message: StoredChatMessage): StoreResult {
        const generation =
            message.publicationGeneration ?? null;

        const channelId = message.channelId ?? null;

        if (
            generation !== null &&
            (!Number.isSafeInteger(generation) ||
             generation < 1 ||
             !channelId ||
             !channelId.trim())
        ) {
            throw new Error("Invalid publication generation.");
        }

        const receivedAt = new Date().toISOString();

        this.db.exec("BEGIN IMMEDIATE");

        try {
            if (this.isSuppressed(message.payloadJson, channelId, receivedAt)) {
                this.db.exec("COMMIT");
                return { stored: false, duplicate: false, suppressed: true };
            }
            const deduplication = this.db.prepare(`
                INSERT INTO eventsub_deduplication (
                    eventsub_message_id,
                    first_seen_at
                )
                VALUES (?, ?)
                ON CONFLICT(eventsub_message_id) DO NOTHING
            `).run(
                message.eventSubMessageId,
                receivedAt
            );

            if (deduplication.changes === 0) {
                this.db.exec("COMMIT");

                return {
                    stored: false,
                    duplicate: true
                };
            }

            const result = this.db.prepare(`
                INSERT INTO incoming_chat_messages (
                    eventsub_message_id,
                    protocol_message_id,
                    payload_json,
                    received_at,
                    channel_id,
                    publication_generation
                )
                VALUES (?, ?, ?, ?, ?, ?)
            `).run(
                message.eventSubMessageId,
                message.protocolMessageId,
                message.payloadJson,
                receivedAt,
                channelId,
                generation
            );

            if (result.changes !== 1) {
                throw new Error(
                    "Chat message persistence failed."
                );
            }

            this.db.exec("COMMIT");

            return {
                stored: true,
                duplicate: false
            };
        } catch (error) {
            this.db.exec("ROLLBACK");
            throw error;
        }
    }

    private isSuppressed(payload: string, channelId: string | null, receivedAt: string): boolean {
        return this.db.prepare(`
            SELECT 1 FROM privacy_subjects AS p
            WHERE
                (p.mode IN ('remove-channel', 'pause-channel')
                    AND p.twitch_user_id = COALESCE(?, json_extract(?, '$.channel.id')))
                OR (p.mode = 'channel-cutoff'
                    AND p.twitch_user_id = COALESCE(?, json_extract(?, '$.channel.id'))
                    AND p.expires_at > ?
                    AND COALESCE(julianday(json_extract(?, '$.sentAt')) <= julianday(p.cutoff), 1))
                OR (
                    p.mode IN ('opt-out-author', 'erase-author')
                    AND (
                        p.twitch_user_id = json_extract(?, '$.author.id')
                        OR EXISTS (
                            SELECT 1 FROM json_each(?, '$.fragments') AS f
                            WHERE f.type = 'object'
                                AND json_extract(f.value, '$.type') = 'mention'
                                AND json_extract(f.value, '$.userId') = p.twitch_user_id
                        )
                    )
                    AND (
                        p.expires_at IS NULL OR (
                            p.expires_at > ?
                            AND COALESCE(julianday(json_extract(?, '$.sentAt')) <= julianday(p.cutoff), 1)
                        )
                    )
                )
            LIMIT 1
        `).get(channelId, payload, channelId, payload, receivedAt, payload,
            payload, payload, receivedAt, payload) !== undefined;
    }

    isChannelRemoved(twitchUserId: string): boolean {
        return this.db.prepare(`
            SELECT 1 FROM privacy_subjects
            WHERE mode = 'remove-channel' AND twitch_user_id = ?
        `).get(twitchUserId) !== undefined;
    }

    getPausedChannelCutoff(twitchUserId: string): string | undefined {
        const row = this.db.prepare(`
            SELECT cutoff FROM privacy_subjects
            WHERE mode = 'pause-channel' AND twitch_user_id = ?
        `).get(twitchUserId) as { cutoff: string } | undefined;
        return row?.cutoff;
    }

    resumeChannel(twitchUserId: string, pausedAt: string): void {
        this.db.exec("BEGIN IMMEDIATE");
        try {
            const updated = this.db.prepare(`
                DELETE FROM privacy_subjects
                WHERE mode = 'pause-channel' AND twitch_user_id = ? AND cutoff = ?
            `).run(twitchUserId, pausedAt);
            if (updated.changes !== 0) {
                const now = new Date();
                this.db.prepare(`
                    INSERT INTO privacy_subjects (mode, twitch_user_id, cutoff, expires_at)
                    VALUES ('channel-cutoff', ?, ?, ?)
                    ON CONFLICT(mode, twitch_user_id) DO UPDATE SET
                        cutoff = excluded.cutoff, expires_at = excluded.expires_at
                `).run(twitchUserId, now.toISOString(), this.privacyCutoffExpiry(now));
            }
            this.db.exec("COMMIT");
        } catch (error) {
            this.db.exec("ROLLBACK");
            throw error;
        }
    }

    private privacyCutoffExpiry(now: Date): string {
        return new Date(now.getTime() + this.policy.dedupRetentionDays * 86400000).toISOString();
    }

    getChannelRevocationState(twitchUserId: string): string | null {
        const row = this.db.prepare(`
            SELECT remote_state AS state FROM privacy_subjects
            WHERE mode = 'remove-channel' AND twitch_user_id = ?
        `).get(twitchUserId) as { state: string | null } | undefined;
        return row?.state ?? null;
    }

    startChannelRevocation(twitchUserId: string): boolean {
        const updated = this.db.prepare(`
            UPDATE privacy_subjects SET remote_state = 'verification-required'
            WHERE mode = 'remove-channel' AND twitch_user_id = ? AND remote_state IS NULL
        `).run(twitchUserId);
        return updated.changes === 1;
    }

    confirmChannelRevocation(twitchUserId: string): void {
        this.db.prepare(`
            UPDATE privacy_subjects SET remote_state = 'bridge-confirmed'
            WHERE mode = 'remove-channel' AND twitch_user_id = ?
        `).run(twitchUserId);
    }

    readPrivacyReceipt(operationId: string): {
        operationId: string;
        action: string;
        twitchUserId: string;
        deletedMessages: number;
        recordedAt: string;
    } | undefined {

        if (
            !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(operationId)
        ) {
            throw new Error("Invalid privacy operation ID.");
        }

        const exists = this.db.prepare(`
            SELECT 1
            FROM sqlite_master
            WHERE type = 'table'
              AND name = 'privacy_execution_receipts'
        `).get();

        if (!exists) return undefined;

        return this.db.prepare(`
            SELECT
                operation_id AS operationId,
                action,
                twitch_user_id AS twitchUserId,
                deleted_messages AS deletedMessages,
                recorded_at AS recordedAt
            FROM privacy_execution_receipts
            WHERE operation_id = ?
        `).get(operationId) as unknown as {
            operationId: string;
            action: string;
            twitchUserId: string;
            deletedMessages: number;
            recordedAt: string;
        } | undefined;
    }

    applyPrivacyAction(
        action: PrivacyAction,
        twitchUserId: string,
        operationId?: string
    ): number {

        if (
            operationId !== undefined &&
            (
                !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(operationId) ||
                ![
                    "erase-author",
                    "opt-out-author",
                    "remove-channel"
                ].includes(action)
            )
        ) {
            throw new Error("Invalid guarded privacy operation.");
        }
        if (!/^[1-9][0-9]{0,31}$/.test(twitchUserId)) {
            throw new Error("Verified Twitch user ID is required.");
        }
        const now = new Date();
        const cutoff = now.toISOString();
        const expiry = action === "erase-author"
            ? this.privacyCutoffExpiry(now)
            : null;
        const channel = action === "remove-channel" || action === "pause-channel";
        const target = channel
            ? "COALESCE(channel_id, json_extract(payload_json, '$.channel.id')) = $subject"
            : `(json_extract(payload_json, '$.author.id') = $subject
                OR EXISTS (
                    SELECT 1 FROM json_each(payload_json, '$.fragments') AS f
                    WHERE f.type = 'object' AND json_extract(f.value, '$.type') = 'mention'
                        AND json_extract(f.value, '$.userId') = $subject
                ))`;
        const tableExists = this.db.prepare(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?"
        );
        this.db.exec("PRAGMA secure_delete = ON; BEGIN IMMEDIATE;");
        try {
            this.db.prepare(`
                INSERT INTO privacy_subjects (mode, twitch_user_id, cutoff, expires_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(mode, twitch_user_id) DO UPDATE SET
                    cutoff = excluded.cutoff, expires_at = excluded.expires_at
            `).run(action, twitchUserId, cutoff, expiry);
            const selected = `
                SELECT eventsub_message_id FROM incoming_chat_messages
                WHERE CASE WHEN json_valid(payload_json) THEN (${target}) ELSE 0 END
            `;
            const param = { $subject: twitchUserId };
            if (tableExists.get("hud_message_deliveries")) {
                this.db.prepare(`
                    DELETE FROM hud_message_deliveries WHERE eventsub_message_id IN (${selected})
                `).run(param);
            }
            this.db.prepare(`
                DELETE FROM eventsub_deduplication WHERE eventsub_message_id IN (${selected})
            `).run(param);
            const result = this.db.prepare(`
                DELETE FROM incoming_chat_messages WHERE eventsub_message_id IN (${selected})
            `).run(param);
            if (channel && tableExists.get("twitch_channel_registry")) {
                const statement = action === "remove-channel"
                    ? "DELETE FROM twitch_channel_registry WHERE channel_id = ?"
                    : `UPDATE twitch_channel_registry SET is_public = 0,
                        publication_generation = publication_generation + 1
                        WHERE channel_id = ? AND is_public = 1`;
                this.db.prepare(statement).run(twitchUserId);
            }
            if (action === "remove-channel") {
                for (const [table, column] of [
                    ["owner_sessions", "twitch_user_id"],
                    ["hud_channel_authorizations", "channel_id"],
                    ["hud_excluded_users", "channel_id"],
                    ["hud_device_owner_links", "owner_twitch_id"]
                ]) {
                    if (tableExists.get(table)) {
                        this.db.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(twitchUserId);
                    }
                }
                this.db.prepare(`
                    DELETE FROM privacy_subjects WHERE mode IN ('pause-channel', 'channel-cutoff') AND twitch_user_id = ?
                `).run(twitchUserId);
            }
            if (operationId !== undefined) {

                // This table creation and receipt insertion
                // participate in the SAME transaction as deletion.
                this.db.exec(`
                    CREATE TABLE IF NOT EXISTS
                        privacy_execution_receipts (
                            operation_id TEXT PRIMARY KEY,
                            action TEXT NOT NULL CHECK (
                                action IN (
                                    'erase-author',
                                    'opt-out-author',
                                    'remove-channel'
                                )
                            ),
                            twitch_user_id TEXT NOT NULL,
                            deleted_messages INTEGER NOT NULL
                                CHECK (deleted_messages >= 0),
                            recorded_at TEXT NOT NULL
                        );
                `);

                this.db.prepare(`
                    INSERT INTO privacy_execution_receipts (
                        operation_id,
                        action,
                        twitch_user_id,
                        deleted_messages,
                        recorded_at
                    )
                    VALUES (?, ?, ?, ?, ?)
                `).run(
                    operationId,
                    action,
                    twitchUserId,
                    Number(result.changes),
                    new Date().toISOString()
                );
            }

            this.db.exec("COMMIT");
            return Number(result.changes);
        } catch (error) {
            this.db.exec("ROLLBACK");
            throw error;
        }
    }

    readPending(limit = 100): PendingChatMessage[] {
        if (
            !Number.isSafeInteger(limit) ||
            limit < 1 ||
            limit > 1000
        ) {
            throw new RangeError(
                "Queue batch limit must be between 1 and 1000."
            );
        }

        const rows = this.db.prepare(`
        SELECT
            eventsub_message_id AS eventSubMessageId,
            protocol_message_id AS protocolMessageId,
            payload_json AS payloadJson,
            channel_id AS channelId,
            publication_generation AS publicationGeneration,
            received_at AS receivedAt,
            delivery_status AS deliveryStatus
        FROM incoming_chat_messages
        WHERE delivery_status = 'pending'
            AND received_at > ?
        ORDER BY received_at ASC, eventsub_message_id ASC
        LIMIT ?
    `).all(this.chatCutoff(), limit) as unknown as PendingChatMessage[];

        return rows;
    }

    countStored(): number {
        const result = this.db.prepare(`
            SELECT COUNT(*) AS count
            FROM incoming_chat_messages
        `).get() as { count: number };

        return result.count;
    }

    countPending(): number {
        const result = this.db.prepare(`
            SELECT COUNT(*) AS count
            FROM incoming_chat_messages
            WHERE delivery_status = 'pending'
        `).get() as { count: number };

        return result.count;
    }

    getMessage(
        eventSubMessageId: string
    ): StoredChatMessageRecord | null {
        const row = this.db.prepare(`
        SELECT
            eventsub_message_id AS eventSubMessageId,
            protocol_message_id AS protocolMessageId,
            payload_json AS payloadJson,
            channel_id AS channelId,
            publication_generation AS publicationGeneration,
            received_at AS receivedAt,
            delivery_status AS deliveryStatus
        FROM incoming_chat_messages
        WHERE eventsub_message_id = ?
            AND received_at > ?
        LIMIT 1
    `).get(
            eventSubMessageId,
            this.chatCutoff()
        );

        return (row as StoredChatMessageRecord | undefined) ?? null;
    }

    close(): void {
        this.db.close();
    }
}
