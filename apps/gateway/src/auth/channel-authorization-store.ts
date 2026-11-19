import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export class ChannelAuthorizationStore {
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

            CREATE TABLE IF NOT EXISTS hud_channel_authorizations (
                recipient_id TEXT NOT NULL,
                channel_id TEXT NOT NULL,
                granted_at TEXT NOT NULL,

                PRIMARY KEY (recipient_id, channel_id)
            );

            CREATE INDEX IF NOT EXISTS idx_hud_authorizations_channel
            ON hud_channel_authorizations(channel_id);
        `);
    }

    grant(recipientId: string, channelId: string): boolean {
        this.validateId(recipientId);
        this.validateId(channelId);

        const result = this.db.prepare(`
            INSERT OR IGNORE INTO hud_channel_authorizations (
                recipient_id,
                channel_id,
                granted_at
            )
            VALUES (?, ?, ?)
        `).run(
            recipientId,
            channelId,
            new Date().toISOString()
        );

        return result.changes === 1;
    }

    revoke(recipientId: string, channelId: string): boolean {
        this.validateId(recipientId);
        this.validateId(channelId);

        const result = this.db.prepare(`
            DELETE FROM hud_channel_authorizations
            WHERE recipient_id = ?
              AND channel_id = ?
        `).run(recipientId, channelId);

        return result.changes === 1;
    }

    getAuthorizedChannels(recipientId: string): string[] {
        this.validateId(recipientId);

        const rows = this.db.prepare(`
            SELECT channel_id AS channelId
            FROM hud_channel_authorizations
            WHERE recipient_id = ?
            ORDER BY channel_id ASC
        `).all(recipientId) as {
            channelId: string;
        }[];

        return rows.map(row => row.channelId);
    }

    isAuthorized(
        recipientId: string,
        channelId: string
    ): boolean {
        this.validateId(recipientId);
        this.validateId(channelId);

        const row = this.db.prepare(`
            SELECT 1 AS authorized
            FROM hud_channel_authorizations
            WHERE recipient_id = ?
              AND channel_id = ?
            LIMIT 1
        `).get(recipientId, channelId);

        return row !== undefined;
    }

    validateSelection(
        recipientId: string,
        channelIds: readonly string[]
    ): boolean {
        this.validateId(recipientId);

        if (channelIds.length > 100) {
            return false;
        }

        return channelIds.every(channelId =>
            typeof channelId === "string" &&
            channelId.trim().length > 0 &&
            this.isAuthorized(recipientId, channelId)
        );
    }

    close(): void {
        this.db.close();
    }

    private validateId(value: string): void {
        if (
            typeof value !== "string" ||
            value.trim().length === 0
        ) {
            throw new Error("A non-empty identifier is required.");
        }
    }
}
