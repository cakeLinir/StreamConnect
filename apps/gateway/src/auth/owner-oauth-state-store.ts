import { randomBytes } from "node:crypto";

export interface PendingOwnerOAuthState {
    redirectUri: string;
    createdAt: number;
    expiresAt: number;
}

export class OwnerOAuthStateStore {
    private readonly states = new Map<string, PendingOwnerOAuthState>();

    constructor(
        private readonly ttlMs = 600_000,
        private readonly maxPending = 1000
    ) {
        if (!Number.isSafeInteger(ttlMs) || ttlMs < 1) {
            throw new RangeError("Invalid OAuth state TTL.");
        }
        if (!Number.isSafeInteger(maxPending) || maxPending < 1) {
            throw new RangeError("Invalid OAuth state capacity.");
        }
    }

    issue(redirectUri: string): string {
        if (!redirectUri || typeof redirectUri !== "string") {
            throw new Error("Invalid redirect URI.");
        }

        this.cleanup();

        if (this.states.size >= this.maxPending) {
            throw new Error("OAuth state capacity exceeded.");
        }

        const state = randomBytes(32).toString("base64url");
        const now = Date.now();

        this.states.set(state, {
            redirectUri,
            createdAt: now,
            expiresAt: now + this.ttlMs
        });

        return state;
    }

    consume(state: string): PendingOwnerOAuthState | null {
        if (typeof state !== "string") return null;

        const entry = this.states.get(state);
        if (!entry) return null;

        this.states.delete(state);

        if (entry.expiresAt <= Date.now()) return null;

        return entry;
    }

    cleanup(): number {
        const now = Date.now();
        let removed = 0;

        for (const [state, entry] of this.states) {
            if (entry.expiresAt <= now) {
                this.states.delete(state);
                removed++;
            }
        }

        return removed;
    }
}