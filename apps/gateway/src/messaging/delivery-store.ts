import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export type DeliveryStatus = "pending" | "acknowledged";

export interface HudDelivery {
    recipientId: string;
    eventSubMessageId: string;
    status: DeliveryStatus;
    attemptCount: number;
    createdAt: string;
    acknowledgedAt: string | null;
}

export class DeliveryStore {
    private readonly db: DatabaseSync;

    constructor(databasePath: string) {
        const absolutePath = resolve(databasePath);

        mkdirSync(dirname(absolutePath), {
            recursive: true
        });

        this.db = new DatabaseSync(absolutePath);

        this.db.exec(`
            PRAGMA foreign_keys = ON;
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = FULL;
            PRAGMA busy_timeout = 5000;

            CREATE TABLE IF NOT EXISTS hud_message_deliveries (
                recipient_id TEXT NOT NULL,
                eventsub_message_id TEXT NOT NULL,
                delivery_status TEXT NOT NULL DEFAULT 'pending'
                    CHECK (delivery_status IN ('pending', 'acknowledged')),
                attempt_count INTEGER NOT NULL DEFAULT 0
                    CHECK (attempt_count >= 0),
                created_at TEXT NOT NULL,
                acknowledged_at TEXT,

                PRIMARY KEY (
                    recipient_id,
                    eventsub_message_id
                ),

                FOREIGN KEY (eventsub_message_id)
                    REFERENCES incoming_chat_messages(eventsub_message_id)
                    ON DELETE RESTRICT
            );

            CREATE INDEX IF NOT EXISTS idx_hud_delivery_pending
            ON hud_message_deliveries(
                recipient_id,
                delivery_status,
                created_at
            );
        `);
    }

    createDelivery(
        recipientId: string,
        eventSubMessageId: string
    ): boolean {
        if (!recipientId.trim() || !eventSubMessageId.trim()) {
            throw new Error("Recipient ID and EventSub ID are required.");
        }

        const result = this.db.prepare(`
            INSERT OR IGNORE INTO hud_message_deliveries (
                recipient_id,
                eventsub_message_id,
                created_at
            )
            VALUES (?, ?, ?)
        `).run(
            recipientId,
            eventSubMessageId,
            new Date().toISOString()
        );

        if (result.changes === 0) {
            const existing = this.getDelivery(
                recipientId,
                eventSubMessageId
            );

            if (!existing) {
                throw new Error(
                    "Delivery could not be created. Verify the source message exists."
                );
            }
        }

        return result.changes === 1;
    }

    getDelivery(
        recipientId: string,
        eventSubMessageId: string
    ): HudDelivery | null {
        const row = this.db.prepare(`
            SELECT
                recipient_id AS recipientId,
                eventsub_message_id AS eventSubMessageId,
                delivery_status AS status,
                attempt_count AS attemptCount,
                created_at AS createdAt,
                acknowledged_at AS acknowledgedAt
            FROM hud_message_deliveries
            WHERE recipient_id = ?
                AND eventsub_message_id = ?
        `).get(recipientId, eventSubMessageId);

        return (row as HudDelivery | undefined) ?? null;
    }

    readPending(
        recipientId: string,
        limit = 100
    ): HudDelivery[] {
        if (
            !Number.isSafeInteger(limit) ||
            limit < 1 ||
            limit > 1000
        ) {
            throw new RangeError(
                "Delivery batch limit must be between 1 and 1000."
            );
        }

        return this.db.prepare(`
            SELECT
                recipient_id AS recipientId,
                eventsub_message_id AS eventSubMessageId,
                delivery_status AS status,
                attempt_count AS attemptCount,
                created_at AS createdAt,
                acknowledged_at AS acknowledgedAt
            FROM hud_message_deliveries
            WHERE recipient_id = ?
                AND delivery_status = 'pending'
            ORDER BY created_at ASC, eventsub_message_id ASC
            LIMIT ?
        `).all(recipientId, limit) as unknown as HudDelivery[];
    }

    countPending(recipientId: string): number {
        const row = this.db.prepare(`
            SELECT COUNT(*) AS count
            FROM hud_message_deliveries
            WHERE recipient_id = ?
                AND delivery_status = 'pending'
        `).get(recipientId) as { count: number };

        return row.count;
    }

    recordAttempt(
        recipientId: string,
        eventSubMessageId: string
    ): boolean {
        const result = this.db.prepare(`
            UPDATE hud_message_deliveries
            SET attempt_count = attempt_count + 1
            WHERE recipient_id = ?
                AND eventsub_message_id = ?
                AND delivery_status = 'pending'
    `).run(recipientId, eventSubMessageId);

        return result.changes === 1;
    }

    acknowledge(
        recipientId: string,
        eventSubMessageId: string
    ): boolean {
        const result = this.db.prepare(`
            UPDATE hud_message_deliveries
            SET
                delivery_status = 'acknowledged',
                acknowledged_at = ?
            WHERE recipient_id = ?
                AND eventsub_message_id = ?
                AND delivery_status = 'pending'
                AND attempt_count > 0
        `).run(
            new Date().toISOString(),
            recipientId,
            eventSubMessageId
        );

        return result.changes === 1;
    }

    close(): void {
        this.db.close();
    }
}
