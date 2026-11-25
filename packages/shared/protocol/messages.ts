import type {
    ChatMessage,
    StreamConnectError
} from "../contracts/index.js";

export const PROTOCOL_VERSION = 1 as const;

export interface ProtocolEnvelope<
    TType extends string,
    TPayload
> {
    protocolVersion: typeof PROTOCOL_VERSION;
    messageId: string;
    type: TType;
    sentAt: string;
    payload: TPayload;
}


export type HudFilterScope = "global" | "channel";

export interface HudExcludedUser {
    scope: HudFilterScope;
    channelId: string | null;
    twitchUserId: string;
    twitchLogin: string;
    createdAt: string;
}

export interface HudFilterTarget {
    scope: HudFilterScope;
    channelId: string | null;
    twitchUserId: string;
}

/**
 * Messages sent from the game client to the gateway.
 */
export interface HudAvailableChannel {
    channelId: string;
    channelLogin: string;
    displayName: string;
}

export type ClientToGatewayMessage =
    | ProtocolEnvelope<
        "channel.list.get",
        Record<string, never>
    >
    | ProtocolEnvelope<
        "auth.authenticate",
        {
            ticket: string;
        }
    >
    | ProtocolEnvelope<
        "client.hello",
        {
            clientVersion: string;
            gameVersion: string;
            modVersion: string;
        }
    >
    | ProtocolEnvelope<
        "channel.selection.set",
        {
            channelIds: string[];
        }
    >
    | ProtocolEnvelope<
        "chat.ack",
        {
            messageId: string;
        }
    >
    | ProtocolEnvelope<
        "filter.list.get",
        Record<string, never>
    >
    | ProtocolEnvelope<
        "filter.user.add",
        HudFilterTarget & {
            twitchLogin: string;
        }
    >
    | ProtocolEnvelope<
        "filter.user.remove",
        HudFilterTarget
    >
    | ProtocolEnvelope<
        "connection.ping",
        {
            nonce: string;
        }
    >;

/**
 * Messages sent from the gateway to the game client.
 */
export type GatewayToClientMessage =
    | ProtocolEnvelope<
        "channel.list.updated",
        {
            channels: HudAvailableChannel[];
        }
    >
    | ProtocolEnvelope<
        "auth.result",
        {
            authenticated: boolean;
        }
    >
    | ProtocolEnvelope<
        "connection.ready",
        {
            serverTime: string;
        }
    >
    | ProtocolEnvelope<
        "channel.selection.updated",
        {
            channelIds: string[];
        }
    >
    | ProtocolEnvelope<
        "chat.message",
        ChatMessage
    >
    | ProtocolEnvelope<
        "filter.list.updated",
        {
            excludedUsers: HudExcludedUser[];
        }
    >
    | ProtocolEnvelope<
        "connection.pong",
        {
            nonce: string;
        }
    >
    | ProtocolEnvelope<
        "error",
        StreamConnectError
    >;
