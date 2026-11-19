import type {
    ChatMessage,
    IsoDateTime,
    TwitchChannelIdentity
} from "../contracts/index.js";

import type {
    ProtocolEnvelope
} from "./messages.js";

export type BridgeToGatewayMessage =
    | ProtocolEnvelope<
        "bridge.hello",
        {
            bridgeVersion: string;
            nodeVersion: string;
        }
    >
    | ProtocolEnvelope<
        "twitch.chat.message",
        {
            eventSubMessageId: string;
            message: ChatMessage;
        }
    >
    | ProtocolEnvelope<
        "twitch.subscription.status",
        {
            subscriptionId: string;
            subscriptionType: string;
            status:
                | "enabled"
                | "webhook_callback_verification_pending"
                | "webhook_callback_verification_failed"
                | "notification_failures_exceeded"
                | "authorization_revoked"
                | "moderator_removed"
                | "user_removed"
                | "version_removed";

            channel: TwitchChannelIdentity | null;
            updatedAt: IsoDateTime;
        }
    >;

export type GatewayToBridgeMessage =
    | ProtocolEnvelope<
        "bridge.ready",
        {
            gatewayVersion: string;
        }
    >
    | ProtocolEnvelope<
        "bridge.ack",
        {
            acknowledgedMessageId: string;
            eventSubMessageId: string | null;
            accepted: boolean;
            reason: string | null;
        }
    >;
