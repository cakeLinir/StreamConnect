import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export interface RegisteredChannel {
    channelId: string;
    channelLogin: string;
    displayName: string;
    ownerTwitchId: string;
    isPublic: boolean;
    publicationGeneration: number;
    registeredAt: string;
    updatedAt: string;
}

interface ChannelRow {
    channelId: string;
    channelLogin: string;
    displayName: string;
    ownerTwitchId: string;
    isPublic: number;
    publicationGeneration: number;
    registeredAt: string;
    updatedAt: string;
}

export class ChannelRegistryStore {
    private readonly db: DatabaseSync;

    constructor(
        databasePath: string,
        private readonly canRegister: (channelId: string) => boolean = () => true
    ) {
        const absolutePath = resolve(databasePath);

        mkdirSync(dirname(absolutePath), {
            recursive: true
        });

        this.db = new DatabaseSync(absolutePath);

        this.db.exec(`
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = FULL;
            PRAGMA busy_timeout = 5000;

            CREATE TABLE IF NOT EXISTS twitch_channel_registry (
                channel_id TEXT PRIMARY KEY,
                channel_login TEXT NOT NULL,
                display_name TEXT NOT NULL,
                owner_twitch_id TEXT NOT NULL,
                is_public INTEGER NOT NULL DEFAULT 0
                    CHECK (is_public IN (0, 1)),
                registered_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_twitch_channel_registry_public
            ON twitch_channel_registry(is_public, channel_login);
        `);

        const columns = this.db.prepare(
            "PRAGMA table_info(twitch_channel_registry)"
        ).all() as { name: string }[];

        if (!columns.some(column =>
            column.name === "publication_generation"
        )) {
            this.db.exec(`
                ALTER TABLE twitch_channel_registry
                ADD COLUMN publication_generation
                INTEGER NOT NULL DEFAULT 0
                CHECK (publication_generation >= 0);
            `);
        }
    }

    register(
        channelId: string,
        channelLogin: string,
        displayName: string,
        ownerTwitchId: string
    ): RegisteredChannel {
        this.requireId(channelId);
        this.requireId(channelLogin);
        this.requireId(ownerTwitchId);

        if (typeof displayName !== "string") {
            throw new Error("Invalid display name.");
        }

        if (channelId !== ownerTwitchId) {
            throw new Error("Channel owner must match Twitch identity.");
        }
        if (!this.canRegister(channelId)) {
            throw new Error("Channel registration is unavailable.");
        }

        const existing = this.get(channelId);

        if (existing && existing.ownerTwitchId !== ownerTwitchId) {
            throw new Error("Channel belongs to another owner.");
        }

        const now = new Date().toISOString();

        this.db.prepare(`
            INSERT INTO twitch_channel_registry (
                channel_id, channel_login, display_name,
                owner_twitch_id, is_public, registered_at, updated_at
            )
            VALUES (?, ?, ?, ?, 0, ?, ?)
            ON CONFLICT(channel_id) DO UPDATE SET
                channel_login = excluded.channel_login,
                display_name = excluded.display_name,
                updated_at = excluded.updated_at
        `).run(
            channelId,
            channelLogin.toLowerCase(),
            displayName,
            ownerTwitchId,
            now,
            now
        );

        return this.get(channelId)!;
    }

    setPublic(
        channelId: string,
        authenticatedOwnerTwitchId: string,
        isPublic: boolean
    ): boolean {
        this.requireId(channelId);
        this.requireId(authenticatedOwnerTwitchId);

        if (typeof isPublic !== "boolean") {
            throw new Error("Invalid public status.");
        }

        const existing = this.get(channelId);

        if (!existing) {
            throw new Error("Channel is not registered.");
        }

        if (existing.ownerTwitchId !== authenticatedOwnerTwitchId) {
            throw new Error("Channel ownership verification failed.");
        }

        if (existing.isPublic === isPublic) {
            return false;
        }

        const result = this.db.prepare(`
            UPDATE twitch_channel_registry
            SET is_public = ?,
                publication_generation = publication_generation + 1,
                updated_at = ?
            WHERE channel_id = ?
              AND owner_twitch_id = ?
              AND is_public <> ?
        `).run(
            isPublic ? 1 : 0,
            new Date().toISOString(),
            channelId,
            authenticatedOwnerTwitchId,
            isPublic ? 1 : 0
        );

        return result.changes === 1;
    }

    get(channelId: string): RegisteredChannel | null {
        this.requireId(channelId);

        const row = this.db.prepare(`
            SELECT
                channel_id AS channelId,
                channel_login AS channelLogin,
                display_name AS displayName,
                owner_twitch_id AS ownerTwitchId,
                is_public AS isPublic,
                publication_generation AS publicationGeneration,
                registered_at AS registeredAt,
                updated_at AS updatedAt
            FROM twitch_channel_registry
            WHERE channel_id = ?
        `).get(channelId) as unknown as ChannelRow | undefined;

        return row ? this.mapRow(row) : null;
    }

    listPublic(): RegisteredChannel[] {
        const rows = this.db.prepare(`
            SELECT
                channel_id AS channelId,
                channel_login AS channelLogin,
                display_name AS displayName,
                owner_twitch_id AS ownerTwitchId,
                is_public AS isPublic,
                publication_generation AS publicationGeneration,
                registered_at AS registeredAt,
                updated_at AS updatedAt
            FROM twitch_channel_registry
            WHERE is_public = 1
            ORDER BY channel_login ASC
        `).all() as unknown as ChannelRow[];

        return rows.map(row => this.mapRow(row));
    }

    isPublic(channelId: string): boolean {
        return this.get(channelId)?.isPublic === true;
    }

    close(): void {
        this.db.close();
    }

    private mapRow(row: ChannelRow): RegisteredChannel {
        return {
            ...row,
            isPublic: row.isPublic === 1
        };
    }

    private requireId(value: string): void {
        if (
            typeof value !== "string" ||
            value.trim().length === 0 ||
            value.length > 128
        ) {
            throw new Error("Invalid identifier.");
        }
    }
}
