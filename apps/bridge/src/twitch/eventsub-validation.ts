import { z } from "zod";

const NonEmpty = z.string().min(1);

const Timestamp = z.iso.datetime({
    offset: true
});

const MetadataBase = z.strictObject({
    message_id: NonEmpty,
    message_timestamp: Timestamp,
    subscription_type: z.string().optional(),
    subscription_version: z.string().optional()
});

const Session = z.object({
    id: NonEmpty,
    status: NonEmpty,
    connected_at: Timestamp,
    keepalive_timeout_seconds:
        z.number().int().min(1).max(600).nullable(),
    reconnect_url: z.string().nullable()
});

const Subscription = z.object({
    id: NonEmpty,
    status: NonEmpty,
    type: NonEmpty,
    version: NonEmpty
});

const Welcome = z.object({
    metadata: MetadataBase.extend({
        message_type: z.literal(
            "session_welcome"
        )
    }),
    payload: z.object({
        session: Session
    })
});

const Keepalive = z.object({
    metadata: MetadataBase.extend({
        message_type: z.literal(
            "session_keepalive"
        )
    }),
    payload: z.object({})
});

const Reconnect = z.object({
    metadata: MetadataBase.extend({
        message_type: z.literal(
            "session_reconnect"
        )
    }),
    payload: z.object({
        session: Session
    })
});

const Notification = z.object({
    metadata: MetadataBase.extend({
        message_type: z.literal(
            "notification"
        )
    }),
    payload: z.object({
        subscription: Subscription,
        event: z.unknown()
    })
});

const Revocation = z.object({
    metadata: MetadataBase.extend({
        message_type: z.literal(
            "revocation"
        )
    }),
    payload: z.object({
        subscription: Subscription
    })
});

export const EventSubMessageSchema = z.union([
    Welcome,
    Keepalive,
    Reconnect,
    Notification,
    Revocation
]);

export type EventSubWelcome =
    z.infer<typeof Welcome>;

export type EventSubKeepalive =
    z.infer<typeof Keepalive>;

export type EventSubReconnect =
    z.infer<typeof Reconnect>;

export type EventSubNotification =
    z.infer<typeof Notification>;

export type EventSubRevocation =
    z.infer<typeof Revocation>;

export type EventSubMessage =
    | EventSubWelcome
    | EventSubKeepalive
    | EventSubReconnect
    | EventSubNotification
    | EventSubRevocation;

/**
 * Explizite Typprüfung für verschachtelte
 * Twitch-EventSub-Diskriminatoren.
 */
export function isWelcome(
    message: EventSubMessage
): message is EventSubWelcome {
    return (
        message.metadata.message_type ===
        "session_welcome"
    );
}

export function isKeepalive(
    message: EventSubMessage
): message is EventSubKeepalive {
    return (
        message.metadata.message_type ===
        "session_keepalive"
    );
}

export function isReconnect(
    message: EventSubMessage
): message is EventSubReconnect {
    return (
        message.metadata.message_type ===
        "session_reconnect"
    );
}

export function isNotification(
    message: EventSubMessage
): message is EventSubNotification {
    return (
        message.metadata.message_type ===
        "notification"
    );
}

export function isRevocation(
    message: EventSubMessage
): message is EventSubRevocation {
    return (
        message.metadata.message_type ===
        "revocation"
    );
}
