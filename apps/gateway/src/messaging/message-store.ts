import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export interface StoredChatMessage {
    eventSubMessageId: string;
    protocolMessageId: string;
    payloadJson: string;
}

export interface StoreResult {
    stored: boolean;
    duplicate: boolean;
}

export interface PendingChatMessage {
    eventSubMessageId: string;
    protocolMessageId: string;
    payloadJson: string;
    receivedAt: string;
    deliveryStatus: "pending";
}

export interface StoredChatMessageRecord {
    eventSubMessageId: string;
    protocolMessageId: string;
    payloadJson: string;
    receivedAt: string;
    deliveryStatus: "pending" | "delivered";
}

export class MessageStore {
    private readonly db: DatabaseSync;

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
        `);
    }

    store(message: StoredChatMessage): StoreResult {
        const statement = this.db.prepare(`
            INSERT OR IGNORE INTO incoming_chat_messages (
                eventsub_message_id,
                protocol_message_id,
                payload_json,
                received_at
            ) VALUES (?, ?, ?, ?)
        `);

        const result = statement.run(
            message.eventSubMessageId,
            message.protocolMessageId,
            message.payloadJson,
            new Date().toISOString()
        );

        return {
            stored: result.changes === 1,
            duplicate: result.changes === 0
        };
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
            received_at AS receivedAt,
            delivery_status AS deliveryStatus
        FROM incoming_chat_messages
        WHERE delivery_status = 'pending'
        ORDER BY received_at ASC, eventsub_message_id ASC
        LIMIT ?
    `).all(limit) as unknown as PendingChatMessage[];

        return rows;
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
            received_at AS receivedAt,
            delivery_status AS deliveryStatus
        FROM incoming_chat_messages
        WHERE eventsub_message_id = ?
        LIMIT 1
    `).get(eventSubMessageId);

        return (row as StoredChatMessageRecord | undefined) ?? null;
    }

    close(): void {
        this.db.close();
    }
}
