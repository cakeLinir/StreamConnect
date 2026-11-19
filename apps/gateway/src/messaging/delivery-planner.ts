import type { ChatMessage } from "@hkc/streamconnect-shared";
import type { DeliveryStore } from "./delivery-store.js";

export interface AuthorizedRecipient {
    recipientId: string;
    channelIds: readonly string[];
}

export interface DeliveryPlanResult {
    created: number;
    existing: number;
    messagesWithoutRecipients: number;
}

export function planDeliveries(
    deliveryStore: DeliveryStore,
    messages: readonly {
        eventSubMessageId: string;
        message: ChatMessage;
    }[],
    recipients: readonly AuthorizedRecipient[]
): DeliveryPlanResult {
    let created = 0;
    let existing = 0;
    let messagesWithoutRecipients = 0;

    for (const entry of messages) {
        const channelId = entry.message.channel.id;

        const eligibleRecipients = new Set(
            recipients
                .filter(recipient =>
                    recipient.channelIds.includes(channelId)
                )
                .map(recipient => recipient.recipientId)
        );

        if (eligibleRecipients.size === 0) {
            messagesWithoutRecipients++;
            continue;
        }

        for (const recipientId of eligibleRecipients) {
            const wasCreated = deliveryStore.createDelivery(
                recipientId,
                entry.eventSubMessageId
            );

            if (wasCreated) {
                created++;
            } else {
                existing++;
            }
        }
    }

    return {
        created,
        existing,
        messagesWithoutRecipients
    };
}
