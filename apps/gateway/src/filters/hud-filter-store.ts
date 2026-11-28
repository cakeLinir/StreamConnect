
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

// The protocol v1 filter.list.updated payload supports at most 1,000 entries.
const MAX_FILTER_ENTRIES = 1000;

export class HudFilterCapacityError extends Error {
    constructor() {
        super("HUD filter capacity reached.");
    }
}

export type FilterScope = "global" | "channel";

export interface ExcludedUser {
    scope: FilterScope;
    channelId: string | null;
    twitchUserId: string;
    twitchLogin: string;
    createdAt: string;
}

export interface ChatFilterInput {
    recipientId: string;
    channelId: string;
    authorId: string;
}

export class HudFilterStore {
    private readonly db: DatabaseSync;

    constructor(databasePath: string) {
        const absolutePath = resolve(databasePath);

        mkdirSync(dirname(absolutePath), {
            recursive: true
        });

        this.db = new DatabaseSync(absolutePath);

        this.db.exec(`
            PRAGMA journal_mode = WAL;
            PRAGMA busy_timeout = 5000;

            CREATE TABLE IF NOT EXISTS hud_excluded_users (
                recipient_id TEXT NOT NULL,
                scope TEXT NOT NULL
                    CHECK (scope IN ('global', 'channel')),
                channel_id TEXT NOT NULL DEFAULT '',
                twitch_user_id TEXT NOT NULL,
                twitch_login TEXT NOT NULL,
                created_at TEXT NOT NULL,

                PRIMARY KEY (
                    recipient_id,
                    scope,
                    channel_id,
                    twitch_user_id
                ),

                CHECK (
                    (scope = 'global' AND channel_id = '')
                    OR
                    (scope = 'channel' AND channel_id <> '')
                )
            );

            CREATE INDEX IF NOT EXISTS idx_hud_filter_recipient
            ON hud_excluded_users(
                recipient_id,
                twitch_user_id
            );
        `);
    }

    private validateId(value: string): void {
        if (
            typeof value !== "string" ||
            value.trim().length === 0
        ) {
            throw new Error("Non-empty identifier required.");
        }
    }

    add(
        recipientId: string,
        scope: FilterScope,
        channelId: string | null,
        twitchUserId: string,
        twitchLogin: string
    ): boolean {
        this.validateId(recipientId);
        this.validateId(twitchUserId);
        this.validateId(twitchLogin);

        if (scope !== "global" && scope !== "channel") {
            throw new Error("Invalid filter scope.");
        }

        if (scope === "channel") {
            this.validateId(channelId ?? "");
        }

        const normalizedChannel =
            scope === "global" ? "" : channelId!;

        const result = this.db.prepare(`
            INSERT OR IGNORE INTO hud_excluded_users (
                recipient_id,
                scope,
                channel_id,
                twitch_user_id,
                twitch_login,
                created_at
            )
            SELECT ?, ?, ?, ?, ?, ?
            WHERE NOT EXISTS (
                SELECT 1 FROM hud_excluded_users
                WHERE recipient_id = ?
                LIMIT 1 OFFSET ?
            )
        `).run(
            recipientId,
            scope,
            normalizedChannel,
            twitchUserId,
            twitchLogin.toLowerCase(),
            new Date().toISOString(),
            recipientId,
            MAX_FILTER_ENTRIES - 1
        );

        if (result.changes === 1) return true;

        const existing = this.db.prepare(`
            SELECT 1 FROM hud_excluded_users
            WHERE recipient_id = ? AND scope = ? AND channel_id = ? AND twitch_user_id = ?
        `).get(recipientId, scope, normalizedChannel, twitchUserId);
        if (existing) return false;

        throw new HudFilterCapacityError();
    }

    remove(
        recipientId: string,
        scope: FilterScope,
        channelId: string | null,
        twitchUserId: string
    ): boolean {
        this.validateId(recipientId);
        this.validateId(twitchUserId);

        if (scope !== "global" && scope !== "channel") {
            throw new Error("Invalid filter scope.");
        }

        if (scope === "channel") {
            this.validateId(channelId ?? "");
        }

        const normalizedChannel =
            scope === "global" ? "" : channelId!;

        const result = this.db.prepare(`
            DELETE FROM hud_excluded_users
            WHERE recipient_id = ?
              AND scope = ?
              AND channel_id = ?
              AND twitch_user_id = ?
        `).run(
            recipientId,
            scope,
            normalizedChannel,
            twitchUserId
        );

        return result.changes === 1;
    }

    list(recipientId: string): ExcludedUser[] {
        this.validateId(recipientId);

        const rows = this.db.prepare(`
            SELECT
                scope,
                channel_id AS channelId,
                twitch_user_id AS twitchUserId,
                twitch_login AS twitchLogin,
                created_at AS createdAt
            FROM hud_excluded_users
            WHERE recipient_id = ?
            ORDER BY scope, channel_id, twitch_login
            LIMIT ?
        `).all(recipientId, MAX_FILTER_ENTRIES + 1) as unknown as ExcludedUser[];

        if (rows.length > MAX_FILTER_ENTRIES) {
            throw new HudFilterCapacityError();
        }

        return rows.map(row => ({
            ...row,
            channelId: row.channelId || null
        }));
    }

    isExcluded(input: ChatFilterInput): boolean {
        this.validateId(input.recipientId);
        this.validateId(input.channelId);
        this.validateId(input.authorId);

        const result = this.db.prepare(`
            SELECT 1
            FROM hud_excluded_users
            WHERE recipient_id = ?
              AND twitch_user_id = ?
              AND (
                  (scope = 'global' AND channel_id = '')
                  OR
                  (scope = 'channel' AND channel_id = ?)
              )
            LIMIT 1
        `).get(
            input.recipientId,
            input.authorId,
            input.channelId
        );

        return result !== undefined;
    }

    close(): void {
        this.db.close();
    }
}
