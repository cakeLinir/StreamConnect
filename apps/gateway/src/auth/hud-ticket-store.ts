import { randomBytes, createHash } from "node:crypto";

export interface HudTicketIdentity {
    recipientId: string;
    streamerId: string;
    kind?: "legacy" | "device";
}

interface StoredTicket {
    identity: HudTicketIdentity;
    expiresAt: number;
}

export class HudTicketStore {
    private readonly tickets = new Map<string, StoredTicket>();

    constructor(
        private readonly ttlMs = 60_000,
        private readonly now: () => number = Date.now
    ) {
        if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) {
            throw new RangeError("Invalid ticket TTL.");
        }
    }

    issue(identity: HudTicketIdentity): string {
        if (!identity.recipientId.trim() || !identity.streamerId.trim()) {
            throw new Error("Valid HUD identity required.");
        }

        const ticket = randomBytes(32).toString("base64url");
        const ticketHash = this.hash(ticket);

        this.tickets.set(ticketHash, {
            identity: { ...identity },
            expiresAt: this.now() + this.ttlMs
        });

        return ticket;
    }

    consume(ticket: string): HudTicketIdentity | null {
        if (!ticket || typeof ticket !== "string") {
            return null;
        }

        const ticketHash = this.hash(ticket);
        const stored = this.tickets.get(ticketHash);

        if (!stored) {
            return null;
        }

        // Einmalige Verwendung, auch bei abgelaufenem Ticket.
        this.tickets.delete(ticketHash);

        if (this.now() >= stored.expiresAt) {
            return null;
        }

        return { ...stored.identity };
    }

    cleanupExpired(): number {
        const now = this.now();
        let removed = 0;

        for (const [hash, stored] of this.tickets) {
            if (now >= stored.expiresAt) {
                this.tickets.delete(hash);
                removed++;
            }
        }

        return removed;
    }

    private hash(ticket: string): string {
        return createHash("sha256").update(ticket).digest("hex");
    }
}
