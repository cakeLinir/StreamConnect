import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { readRetentionPolicy } from "./retention-service.js";

export type DeliveryStatus = "pending" | "acknowledged";

export interface HudDelivery {
    recipientId: string;
    eventSubMessageId: string;
    status: DeliveryStatus;
    attemptCount: number;
    createdAt: string;
    acknowledgedAt: string | null;
}

export interface ReplayCursor {
    createdAt: string;
    eventSubMessageId: string;
}

export class DeliveryStore {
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

    readReplayPage(
        recipientId: string,
        channelIds: readonly string[],
        cursor: ReplayCursor | null = null,
        limit = 100
    ): HudDelivery[] {
        if (
            !Number.isSafeInteger(limit) ||
            limit < 1 ||
            limit > 1000
        ) {
            throw new RangeError(
                "Replay batch limit must be between 1 and 1000."
            );
        }

        const selectedChannels = [...new Set(channelIds)];

        if (selectedChannels.length === 0) {
            return [];
        }

        if (
            selectedChannels.length > 100 ||
            selectedChannels.some(
                id => typeof id !== "string" ||
                    !id.trim() ||
                    id.length > 128
            )
        ) {
            throw new Error("Invalid replay channel selection.");
        }

        const placeholders = selectedChannels
            .map(() => "?")
            .join(", ");

        const cursorCondition = cursor
            ? `
                AND (
                    d.created_at > ?
                    OR (
                        d.created_at = ?
                        AND d.eventsub_message_id > ?
                    )
                )
            `
            : "";

        const parameters: (string | number)[] = [
            recipientId,
            ...selectedChannels
        ];

        if (cursor) {
            parameters.push(
                cursor.createdAt,
                cursor.createdAt,
                cursor.eventSubMessageId
            );
        }

        parameters.push(this.chatCutoff(), limit);

        return this.db.prepare(`
            SELECT
                d.recipient_id AS recipientId,
                d.eventsub_message_id AS eventSubMessageId,
                d.delivery_status AS status,
                d.attempt_count AS attemptCount,
                d.created_at AS createdAt,
                d.acknowledged_at AS acknowledgedAt
            FROM hud_message_deliveries AS d
            INNER JOIN incoming_chat_messages AS m
                ON m.eventsub_message_id = d.eventsub_message_id
            INNER JOIN twitch_channel_registry AS c
                ON c.channel_id = m.channel_id
            WHERE d.recipient_id = ?
                AND d.delivery_status = 'pending'
                AND c.is_public = 1
                AND m.publication_generation >= 1
                AND m.publication_generation =
                    c.publication_generation
                AND m.channel_id IN (${placeholders})
                ${cursorCondition}
                AND m.received_at > ?
            ORDER BY
                d.created_at ASC,
                d.eventsub_message_id ASC
            LIMIT ?
        `).all(...parameters) as unknown as HudDelivery[];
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
