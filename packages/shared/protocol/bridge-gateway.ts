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
        "channel.register",
        {
            channelId: string;
            channelLogin: string;
            displayName: string;
            ownerTwitchId: string;
        }
    >
    | ProtocolEnvelope<
        "chat.authorization.result",
        {
            acknowledgedMessageId: string;
            accepted: boolean;
            authorizationUrl: string | null;
            reason: string | null;
        }
    >
    | ProtocolEnvelope<
        "chat.connection.status.result",
        {
            acknowledgedMessageId: string;
            accepted: boolean;
            authorized: boolean | null;
            eventSubConnected: boolean | null;
            reason: string | null;
        }
    >
    | ProtocolEnvelope<
        "chat.authorization.disconnect.result",
        {
            acknowledgedMessageId: string;
            accepted: boolean;
            reason: string | null;
        }
    >
    | ProtocolEnvelope<
        "chat.authorization.revoked",
        {
            twitchUserId: string;
        }
    >
    | ProtocolEnvelope<
        "chat.authorization.snapshot",
        {
            twitchUserIds: string[];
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
        "chat.authorization.request",
        {
            twitchUserId: string;
        }
    >
    | ProtocolEnvelope<
        "chat.connection.status.request",
        {
            twitchUserId: string;
        }
    >
    | ProtocolEnvelope<
        "chat.authorization.disconnect.request",
        {
            twitchUserId: string;
        }
    >
    | ProtocolEnvelope<
        "channel.register.result",
        {
            acknowledgedMessageId: string;
            accepted: boolean;
            reason: string | null;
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
    >
    | ProtocolEnvelope<
        "chat.authorization.revoked.ack",
        {
            twitchUserId: string;
            accepted: boolean;
        }
    >;
