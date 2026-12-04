import { z } from "zod";

const NonEmptyString = z.string().min(1);
const Timestamp = z.iso.datetime({ offset: true });

const ChannelIdentity = z.strictObject({
    id: NonEmptyString,
    login: NonEmptyString,
    displayName: z.string()
});

const UserIdentity = z.strictObject({
    id: NonEmptyString,
    login: NonEmptyString,
    displayName: z.string()
});

const ChatBadge = z.strictObject({
    setId: NonEmptyString,
    id: NonEmptyString,
    info: z.string()
});

const ChatFragment = z.discriminatedUnion("type", [
    z.strictObject({
        type: z.literal("text"),
        text: z.string()
    }),
    z.strictObject({
        type: z.literal("emote"),
        text: z.string(),
        emoteId: NonEmptyString,
        emoteSetId: z.string(),
        ownerId: z.string(),
        format: z.array(z.string())
    }),
    z.strictObject({
        type: z.literal("cheermote"),
        text: z.string(),
        prefix: NonEmptyString,
        bits: z.number().int().nonnegative(),
        tier: z.number().int().nonnegative()
    }),
    z.strictObject({
        type: z.literal("mention"),
        text: z.string(),
        userId: NonEmptyString,
        userLogin: NonEmptyString,
        userDisplayName: z.string()
    })
]);

export const ChatMessageSchema = z.strictObject({
    twitchMessageId: NonEmptyString,
    channel: ChannelIdentity,
    author: UserIdentity,
    text: z.string(),
    fragments: z.array(ChatFragment).max(100),
    badges: z.array(ChatBadge).max(50),
    color: z.string().nullable(),
    sentAt: Timestamp
});

const Envelope = z.strictObject({
    protocolVersion: z.literal(1),
    messageId: z.uuid(),
    type: NonEmptyString,
    sentAt: Timestamp,
    payload: z.unknown()
});

const FilterScope = z.enum([
    "global",
    "channel"
]);

const FilterTarget = z.discriminatedUnion("scope", [
    z.strictObject({
        scope: z.literal("global"),
        channelId: z.null(),
        twitchUserId: NonEmptyString
    }),
    z.strictObject({
        scope: z.literal("channel"),
        channelId: NonEmptyString,
        twitchUserId: NonEmptyString
    })
]);

const ClientFilterListGet = Envelope.safeExtend({
    type: z.literal("filter.list.get"),
    payload: z.strictObject({})
});

const ClientFilterUserAdd = Envelope.safeExtend({
    type: z.literal("filter.user.add"),
    payload: z.discriminatedUnion("scope", [
        z.strictObject({
            scope: z.literal("global"),
            channelId: z.null(),
            twitchUserId: NonEmptyString,
            twitchLogin: NonEmptyString
        }),
        z.strictObject({
            scope: z.literal("channel"),
            channelId: NonEmptyString,
            twitchUserId: NonEmptyString,
            twitchLogin: NonEmptyString
        })
    ])
});

const ClientFilterUserRemove = Envelope.safeExtend({
    type: z.literal("filter.user.remove"),
    payload: FilterTarget
});

const GatewayFilterListUpdated = Envelope.safeExtend({
    type: z.literal("filter.list.updated"),
    payload: z.strictObject({
        excludedUsers: z.array(
            z.strictObject({
                scope: FilterScope,
                channelId: z.string().nullable(),
                twitchUserId: NonEmptyString,
                twitchLogin: NonEmptyString,
                createdAt: Timestamp
            })
        ).max(1000)
    })
});

const BridgeHello = Envelope.safeExtend({
    type: z.literal("bridge.hello"),
    payload: z.strictObject({
        bridgeVersion: NonEmptyString,
        nodeVersion: NonEmptyString
    })
});

const ChannelRegister = Envelope.safeExtend({
    type: z.literal("channel.register"),
    payload: z.strictObject({
        channelId: NonEmptyString.max(128),
        channelLogin: NonEmptyString.max(128),
        displayName: z.string().max(256),
        ownerTwitchId: NonEmptyString.max(128)
    }).refine(
        value => value.channelId === value.ownerTwitchId,
        { message: "Channel owner mismatch", path: ["ownerTwitchId"] }
    )
});

const ChatAuthorizationResult = Envelope.safeExtend({
    type: z.literal("chat.authorization.result"),
    payload: z.strictObject({
        acknowledgedMessageId: z.uuid(),
        accepted: z.boolean(),
        authorizationUrl: z.string().url().nullable(),
        reason: z.string().nullable()
    }).refine(
        value => value.accepted === (value.authorizationUrl !== null),
        { message: "Authorization URL must match accepted status." }
    )
});

const ChatConnectionStatusResult = Envelope.safeExtend({
    type: z.literal("chat.connection.status.result"),
    payload: z.strictObject({
        acknowledgedMessageId: z.uuid(),
        accepted: z.boolean(),
        authorized: z.boolean().nullable(),
        eventSubConnected: z.boolean().nullable(),
        reason: z.string().nullable()
    }).refine(
        value => value.accepted ||
            (value.authorized === null &&
                value.eventSubConnected === null),
        { message: "Failed status response must not contain status." }
    )
});

const ChatAuthorizationDisconnectResult = Envelope.safeExtend({
    type: z.literal("chat.authorization.disconnect.result"),
    payload: z.strictObject({
        acknowledgedMessageId: z.uuid(),
        accepted: z.boolean(),
        reason: z.string().nullable()
    })
});

const ChatAuthorizationRevoked = Envelope.safeExtend({
    type: z.literal("chat.authorization.revoked"),
    payload: z.strictObject({
        twitchUserId: z.string().regex(/^[0-9]+$/).max(128)
    })
});

const ChatAuthorizationSnapshot = Envelope.safeExtend({
    type: z.literal("chat.authorization.snapshot"),
    payload: z.strictObject({
        twitchUserIds: z.array(
            z.string().regex(/^[0-9]+$/).max(128)
        ).max(10000)
    })
});

const TwitchChatMessage = Envelope.safeExtend({
    type: z.literal("twitch.chat.message"),
    payload: z.strictObject({
        eventSubMessageId: NonEmptyString,
        message: ChatMessageSchema
    })
});

const SubscriptionStatus = z.enum([
    "enabled",
    "webhook_callback_verification_pending",
    "webhook_callback_verification_failed",
    "notification_failures_exceeded",
    "authorization_revoked",
    "moderator_removed",
    "user_removed",
    "version_removed"
]);

const TwitchSubscriptionStatus = Envelope.safeExtend({
    type: z.literal("twitch.subscription.status"),
    payload: z.strictObject({
        subscriptionId: NonEmptyString,
        subscriptionType: NonEmptyString,
        status: SubscriptionStatus,
        channel: ChannelIdentity.nullable(),
        updatedAt: Timestamp
    })
});

const PrivacyOperationId =
    z.string().regex(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );

const PrivacyTwitchUserId =
    z.string().regex(/^[1-9][0-9]{0,31}$/);

const PrivacyAuthorizationId =
    z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);

const PrivacyRevocationMode =
    z.enum(["inspect", "start", "resume"]);

const PrivacyRevocationEvidence =
    z.discriminatedUnion("kind", [

        z.strictObject({
            kind: z.literal("unknown")
        }),

        z.strictObject({
            kind: z.literal("active"),

            authorizationId:
                PrivacyAuthorizationId.nullable()
        }),

        z.strictObject({
            kind: z.literal("quarantined"),

            authorizationId:
                PrivacyAuthorizationId,

            knownAccessTokens:
                z.number().int().min(1).max(5),

            revokedAccessTokens:
                z.number().int().min(0).max(5),

            knownSubscriptionPresent:
                z.boolean(),

            knownSubscriptionDeleted:
                z.boolean()
        }),

        z.strictObject({
            kind:
                z.literal("known-access-tokens"),

            authorizationId:
                PrivacyAuthorizationId,

            completedAt:
                Timestamp,

            knownAccessTokens:
                z.number().int().min(1).max(5),

            knownSubscriptionDeleted:
                z.boolean()
        })
    ]).refine(value =>
        value.kind !== "quarantined" ||
        (
            value.revokedAccessTokens <=
                value.knownAccessTokens &&

            (
                !value.knownSubscriptionDeleted ||
                value.knownSubscriptionPresent
            ) &&

            (
                value.revokedAccessTokens === 0 ||
                !value.knownSubscriptionPresent ||
                value.knownSubscriptionDeleted
            )
        )
    );

const PrivacyRevocationRequestPayload =
    z.strictObject({

        operationId: PrivacyOperationId,

        twitchUserId: PrivacyTwitchUserId,

        authorizationId:
            PrivacyAuthorizationId.nullable(),

        mode: PrivacyRevocationMode,

        confirmation: z.string().max(512).nullable()

    }).refine(value =>

        value.mode === "inspect"

            ? value.confirmation === null

            : (
                value.authorizationId !== null &&

                value.confirmation ===
                    `${value.mode} ${value.operationId} ${value.twitchUserId} ${value.authorizationId}`
            )
    );

const PrivacyRevocationResultPayload =
    z.strictObject({

        acknowledgedMessageId: z.uuid(),

        operationId: PrivacyOperationId,

        twitchUserId: PrivacyTwitchUserId,

        authorizationId:
            PrivacyAuthorizationId.nullable(),

        mode: PrivacyRevocationMode,

        accepted: z.boolean(),

        evidence:
            PrivacyRevocationEvidence.nullable()

    }).refine(value =>
        value.accepted
            ? value.evidence !== null
            : value.evidence === null
    );

const PrivacyRevocationResult = Envelope.safeExtend({
    type: z.literal("privacy.revocation.result"),
    payload: PrivacyRevocationResultPayload
});

const PrivacyRevocationRequest = Envelope.safeExtend({
    type: z.literal("privacy.revocation.request"),
    payload: PrivacyRevocationRequestPayload
});

export const BridgeToGatewaySchema = z.discriminatedUnion("type", [
    PrivacyRevocationResult,
    BridgeHello,
    ChannelRegister,
    ChatAuthorizationResult,
    ChatConnectionStatusResult,
    ChatAuthorizationDisconnectResult,
    ChatAuthorizationRevoked,
    ChatAuthorizationSnapshot,
    TwitchChatMessage,
    TwitchSubscriptionStatus
]);

const BridgeReady = Envelope.safeExtend({
    type: z.literal("bridge.ready"),
    payload: z.strictObject({
        gatewayVersion: NonEmptyString
    })
});

const ChatAuthorizationRequest = Envelope.safeExtend({
    type: z.literal("chat.authorization.request"),
    payload: z.strictObject({
        twitchUserId: z.string().regex(/^[0-9]+$/).max(128)
    })
});

const ChatConnectionStatusRequest = Envelope.safeExtend({
    type: z.literal("chat.connection.status.request"),
    payload: z.strictObject({
        twitchUserId: z.string().regex(/^[0-9]+$/).max(128)
    })
});

const ChatAuthorizationDisconnectRequest = Envelope.safeExtend({
    type: z.literal("chat.authorization.disconnect.request"),
    payload: z.strictObject({
        twitchUserId: z.string().regex(/^[0-9]+$/).max(128)
    })
});

const ChannelRegisterResult = Envelope.safeExtend({
    type: z.literal("channel.register.result"),
    payload: z.strictObject({
        acknowledgedMessageId: z.uuid(),
        accepted: z.boolean(),
        reason: z.string().nullable()
    })
});

const BridgeAck = Envelope.safeExtend({
    type: z.literal("bridge.ack"),
    payload: z.strictObject({
        acknowledgedMessageId: z.uuid(),
        eventSubMessageId: z.string().nullable(),
        accepted: z.boolean(),
        reason: z.string().nullable()
    })
});

const ChatAuthorizationRevokedAck = Envelope.safeExtend({
    type: z.literal("chat.authorization.revoked.ack"),
    payload: z.strictObject({
        twitchUserId: z.string().regex(/^[0-9]+$/).max(128),
        accepted: z.boolean()
    })
});

export const GatewayToBridgeSchema = z.discriminatedUnion("type", [
    PrivacyRevocationRequest,
    BridgeReady,
    ChatAuthorizationRequest,
    ChatConnectionStatusRequest,
    ChatAuthorizationDisconnectRequest,
    ChannelRegisterResult,
    BridgeAck,
    ChatAuthorizationRevokedAck
]);

export type ValidatedBridgeToGatewayMessage =
    z.infer<typeof BridgeToGatewaySchema>;

export type ValidatedGatewayToBridgeMessage =
    z.infer<typeof GatewayToBridgeSchema>;

const ClientAuthenticate = Envelope.safeExtend({
    type: z.literal("auth.authenticate"),
    payload: z.strictObject({
        ticket: NonEmptyString
    })
});

const ClientHello = Envelope.safeExtend({
    type: z.literal("client.hello"),
    payload: z.strictObject({
        clientVersion: NonEmptyString,
        gameVersion: NonEmptyString,
        modVersion: NonEmptyString
    })
});

const ClientChannelSelection = Envelope.safeExtend({
    type: z.literal("channel.selection.set"),
    payload: z.strictObject({
        channelIds: z.array(NonEmptyString).max(100)
    })
});

const ClientChatAck = Envelope.safeExtend({
    type: z.literal("chat.ack"),
    payload: z.strictObject({
        messageId: z.uuid()
    })
});

const ClientPing = Envelope.safeExtend({
    type: z.literal("connection.ping"),
    payload: z.strictObject({
        nonce: NonEmptyString
    })
});

const ClientChannelListGet = Envelope.safeExtend({
    type: z.literal("channel.list.get"),
    payload: z.strictObject({})
});

export const ClientToGatewaySchema = z.discriminatedUnion("type", [
    ClientChannelListGet,
    ClientAuthenticate,
    ClientHello,
    ClientChannelSelection,
    ClientChatAck,
    ClientFilterListGet,
    ClientFilterUserAdd,
    ClientFilterUserRemove,
    ClientPing
]);

const GatewayAuthResult = Envelope.safeExtend({
    type: z.literal("auth.result"),
    payload: z.strictObject({
        authenticated: z.boolean()
    })
});

const GatewayConnectionReady = Envelope.safeExtend({
    type: z.literal("connection.ready"),
    payload: z.strictObject({
        serverTime: Timestamp
    })
});

const GatewayChannelSelection = Envelope.safeExtend({
    type: z.literal("channel.selection.updated"),
    payload: z.strictObject({
        channelIds: z.array(NonEmptyString).max(100)
    })
});

const GatewayChatMessage = Envelope.safeExtend({
    type: z.literal("chat.message"),
    payload: ChatMessageSchema
});

const GatewayPong = Envelope.safeExtend({
    type: z.literal("connection.pong"),
    payload: z.strictObject({
        nonce: NonEmptyString
    })
});

const GatewayError = Envelope.safeExtend({
    type: z.literal("error"),
    payload: z.strictObject({
        code: z.enum([
            "AUTH_REQUIRED",
            "AUTH_INVALID",
            "AUTH_EXPIRED",
            "ACCESS_DENIED",
            "INVALID_MESSAGE",
            "UNSUPPORTED_PROTOCOL_VERSION",
            "CHANNEL_NOT_AUTHORIZED",
            "RATE_LIMITED",
            "INTERNAL_ERROR"
        ]),
        message: NonEmptyString,
        retryable: z.boolean()
    })
});

const GatewayChannelListUpdated = Envelope.safeExtend({
    type: z.literal("channel.list.updated"),
    payload: z.strictObject({
        channels: z.array(
            z.strictObject({
                channelId: NonEmptyString,
                channelLogin: NonEmptyString,
                displayName: z.string()
            })
        )
    })
});

export const GatewayToClientSchema = z.discriminatedUnion("type", [
    GatewayChannelListUpdated,
    GatewayAuthResult,
    GatewayConnectionReady,
    GatewayChannelSelection,
    GatewayChatMessage,
    GatewayFilterListUpdated,
    GatewayPong,
    GatewayError
]);

export type ValidatedClientToGatewayMessage =
    z.infer<typeof ClientToGatewaySchema>;

export type ValidatedGatewayToClientMessage =
    z.infer<typeof GatewayToClientSchema>;
