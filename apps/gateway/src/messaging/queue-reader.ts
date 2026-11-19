import type { ChatMessage } from "@hkc/streamconnect-shared";
import { ChatMessageSchema } from "@hkc/streamconnect-shared";
import type { MessageStore } from "./message-store.js";

export interface QueuedChatMessage {
    eventSubMessageId: string;
    protocolMessageId: string;
    receivedAt: string;
    message: ChatMessage;
}

export interface QueueReadResult {
    messages: QueuedChatMessage[];
    invalidMessages: number;
}

export function readChatQueue(
    store: MessageStore,
    limit = 100
): QueueReadResult {
    const rows = store.readPending(limit);

    const messages: QueuedChatMessage[] = [];
    let invalidMessages = 0;

    for (const row of rows) {
        try {
            const parsedJson: unknown =
                JSON.parse(row.payloadJson);

            const result =
                ChatMessageSchema.safeParse(parsedJson);

            if (!result.success) {
                invalidMessages++;

                console.error(
                    "[Gateway] Invalid persisted chat message:",
                    row.eventSubMessageId
                );

                continue;
            }

            messages.push({
                eventSubMessageId: row.eventSubMessageId,
                protocolMessageId: row.protocolMessageId,
                receivedAt: row.receivedAt,
                message: result.data
            });
        } catch {
            invalidMessages++;

            console.error(
                "[Gateway] Unreadable persisted chat message:",
                row.eventSubMessageId
            );
        }
    }

    return {
        messages,
        invalidMessages
    };
}
