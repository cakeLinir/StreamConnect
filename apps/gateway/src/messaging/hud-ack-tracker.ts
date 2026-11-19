export interface TrackedHudMessage {
    recipientId: string;
    eventSubMessageId: string;
    protocolMessageId: string;
}

export class HudAckTracker {
    private readonly pending = new Map<
        string,
        TrackedHudMessage
    >();

    track(message: TrackedHudMessage): boolean {
        if (
            !message.recipientId.trim() ||
            !message.eventSubMessageId.trim() ||
            !message.protocolMessageId.trim()
        ) {
            throw new Error(
                "A complete HUD delivery identity is required."
            );
        }

        if (this.pending.has(message.protocolMessageId)) {
            return false;
        }

        this.pending.set(
            message.protocolMessageId,
            { ...message }
        );

        return true;
    }

    get(
        protocolMessageId: string,
        recipientId: string
    ): TrackedHudMessage | null {
        const message = this.pending.get(protocolMessageId);

        if (!message || message.recipientId !== recipientId) {
            return null;
        }

        return { ...message };
    }

    remove(
        protocolMessageId: string,
        recipientId: string
    ): boolean {
        const message = this.get(
            protocolMessageId,
            recipientId
        );

        if (!message) {
            return false;
        }

        return this.pending.delete(protocolMessageId);
    }

    clear(): void {
        this.pending.clear();
    }

    size(): number {
        return this.pending.size;
    }
}