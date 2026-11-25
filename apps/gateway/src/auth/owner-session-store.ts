import { createHash, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export interface OwnerIdentity {
    twitchUserId: string;
    login: string;
    displayName: string;
}

interface StoredSession {
    identity: OwnerIdentity;
    expiresAt: number;
}

interface SessionRow {
    twitchUserId: string;
    login: string;
    displayName: string;
    expiresAt: number;
}

export class OwnerSessionStore {
    private readonly sessions = new Map<string, StoredSession>();
    private readonly db: DatabaseSync | null;

    constructor(
        private readonly ttlMs = 43_200_000,
        private readonly maxSessions = 1000,
        databasePath?: string
    ) {
        if (!Number.isSafeInteger(ttlMs) || ttlMs < 1) {
            throw new RangeError("Invalid session TTL.");
        }

        if (!Number.isSafeInteger(maxSessions) || maxSessions < 1) {
            throw new RangeError("Invalid session capacity.");
        }

        if (databasePath === undefined) {
            this.db = null;
            return;
        }

        if (typeof databasePath !== "string" || !databasePath.trim()) {
            throw new Error("Invalid session database path.");
        }

        const absolutePath = resolve(databasePath);

        mkdirSync(dirname(absolutePath), { recursive: true });

        const db = new DatabaseSync(absolutePath);

        try {
            db.exec(`
                PRAGMA journal_mode = WAL;
                PRAGMA synchronous = FULL;
                PRAGMA busy_timeout = 5000;

                CREATE TABLE IF NOT EXISTS owner_sessions (
                    token_hash TEXT PRIMARY KEY,
                    twitch_user_id TEXT NOT NULL,
                    login TEXT NOT NULL,
                    display_name TEXT NOT NULL,
                    expires_at INTEGER NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_owner_sessions_expires
                ON owner_sessions(expires_at);
            `);
        } catch (error) {
            db.close();
            throw error;
        }

        this.db = db;
    }

    private hash(token: string): string {
        return createHash("sha256").update(token).digest("hex");
    }

    issue(identity: OwnerIdentity): string {
        if (
            !identity ||
            typeof identity.twitchUserId !== "string" ||
            !/^[0-9]+$/.test(identity.twitchUserId) ||
            typeof identity.login !== "string" ||
            !identity.login.trim() ||
            typeof identity.displayName !== "string"
        ) {
            throw new Error("Invalid Twitch identity.");
        }

        const now = Date.now();
        const expiresAt = now + this.ttlMs;

        if (!Number.isSafeInteger(expiresAt)) {
            throw new RangeError("Session expiry exceeds safe integer range.");
        }

        const token = randomBytes(32).toString("base64url");
        const tokenHash = this.hash(token);

        if (!this.db) {
            this.prune();

            if (this.sessions.size >= this.maxSessions) {
                throw new Error("Owner session capacity exceeded.");
            }

            this.sessions.set(tokenHash, {
                identity: { ...identity },
                expiresAt
            });

            return token;
        }

        const db = this.db;
        db.exec("BEGIN IMMEDIATE");

        try {
            db.prepare(
                "DELETE FROM owner_sessions WHERE expires_at <= ?"
            ).run(now);

            const count = db.prepare(
                "SELECT COUNT(*) AS count FROM owner_sessions"
            ).get() as { count: number };

            if (count.count >= this.maxSessions) {
                throw new Error("Owner session capacity exceeded.");
            }

            db.prepare(`
                INSERT INTO owner_sessions (
                    token_hash,
                    twitch_user_id,
                    login,
                    display_name,
                    expires_at
                ) VALUES (?, ?, ?, ?, ?)
            `).run(
                tokenHash,
                identity.twitchUserId,
                identity.login,
                identity.displayName,
                expiresAt
            );

            db.exec("COMMIT");
        } catch (error) {
            db.exec("ROLLBACK");
            throw error;
        }

        return token;
    }

    get(token: string): OwnerIdentity | null {
        if (typeof token !== "string" || !token) {
            return null;
        }

        const tokenHash = this.hash(token);
        const now = Date.now();

        if (!this.db) {
            const entry = this.sessions.get(tokenHash);

            if (!entry) return null;

            if (entry.expiresAt <= now) {
                this.sessions.delete(tokenHash);
                return null;
            }

            return { ...entry.identity };
        }

        const row = this.db.prepare(`
            SELECT
                twitch_user_id AS twitchUserId,
                login,
                display_name AS displayName,
                expires_at AS expiresAt
            FROM owner_sessions
            WHERE token_hash = ?
        `).get(tokenHash) as unknown as SessionRow | undefined;

        if (!row) return null;

        if (row.expiresAt <= now) {
            this.db.prepare(
                "DELETE FROM owner_sessions WHERE token_hash = ?"
            ).run(tokenHash);

            return null;
        }

        return {
            twitchUserId: row.twitchUserId,
            login: row.login,
            displayName: row.displayName
        };
    }

    revoke(token: string): boolean {
        if (typeof token !== "string" || !token) {
            return false;
        }

        const tokenHash = this.hash(token);

        if (!this.db) {
            return this.sessions.delete(tokenHash);
        }

        const result = this.db.prepare(
            "DELETE FROM owner_sessions WHERE token_hash = ?"
        ).run(tokenHash);

        return result.changes === 1;
    }

    close(): void {
        this.db?.close();
        this.sessions.clear();
    }

    private prune(): void {
        const now = Date.now();

        for (const [key, entry] of this.sessions) {
            if (entry.expiresAt <= now) {
                this.sessions.delete(key);
            }
        }
    }
}