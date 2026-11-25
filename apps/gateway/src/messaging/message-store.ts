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
}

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

    private readonly chatRetentionMs =
        readRetentionPolicy().chatRetentionHours *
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
