
import { randomBytes } from "node:crypto";

export interface OAuthStateRecord {
    streamerId: string;
    expectedTwitchUserId: string;
    redirectUri: string;
    createdAt: number;
    expiresAt: number;
}

export interface OAuthStateStoreOptions {
    ttlMs?: number;
    maxPending?: number;
    now?: () => number;
}

const DEFAULT_TTL_MS = 10 * 60 * 1000;
const DEFAULT_MAX_PENDING = 1000;

export class OAuthStateStore {
    private readonly states =
        new Map<string, OAuthStateRecord>();

    private readonly ttlMs: number;
    private readonly maxPending: number;
    private readonly now: () => number;

    constructor(
        options: OAuthStateStoreOptions = {}
    ) {
        this.ttlMs =
            options.ttlMs ?? DEFAULT_TTL_MS;

        this.maxPending =
            options.maxPending ?? DEFAULT_MAX_PENDING;

        this.now = options.now ?? Date.now;

        if (
            !Number.isSafeInteger(this.ttlMs) ||
            this.ttlMs <= 0
        ) {
            throw new Error(
                "Invalid OAuth state TTL."
            );
        }

        if (
            !Number.isSafeInteger(this.maxPending) ||
            this.maxPending <= 0
        ) {
            throw new Error(
                "Invalid OAuth state capacity."
            );
        }
    }

    create(
        streamerId: string,
        redirectUri: string,
        expectedTwitchUserId: string
    ): string {
        if (!streamerId.trim()) {
            throw new Error(
                "streamerId is required."
            );
        }

        if (!redirectUri.trim()) {
            throw new Error(
                "redirectUri is required."
            );
        }
        if (!/^[0-9]+$/.test(expectedTwitchUserId)) {
            throw new Error("Invalid expected Twitch user ID.");
        }

        this.cleanup();

        if (
            this.states.size >= this.maxPending
        ) {
            throw new Error(
                "Too many pending OAuth authorizations."
            );
        }

        const state =
            randomBytes(32).toString("hex");

        const createdAt = this.now();

        this.states.set(state, {
            streamerId,
            expectedTwitchUserId,
            redirectUri,
            createdAt,
            expiresAt: createdAt + this.ttlMs
        });

        return state;
    }

    consume(
        state: string
    ): OAuthStateRecord | null {
        if (
            typeof state !== "string" ||
            !state
        ) {
            return null;
        }

        const record =
            this.states.get(state);

        if (!record) {
            return null;
        }

        // State ist unabhängig vom Ergebnis
        // nach einem Versuch verbraucht.
        this.states.delete(state);

        if (
            record.expiresAt <= this.now()
        ) {
            return null;
        }

        return { ...record };
    }

    cleanup(): number {
        const now = this.now();
        let removed = 0;

        for (
            const [state, record] of
            this.states
        ) {
            if (
                record.expiresAt <= now
            ) {
                this.states.delete(state);
                removed++;
            }
        }

        return removed;
    }

    get pendingCount(): number {
        this.cleanup();
        return this.states.size;
    }
}
