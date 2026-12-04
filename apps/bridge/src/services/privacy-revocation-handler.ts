import type {
    GatewayToBridgeSchema,
    BridgeToGatewaySchema
} from "@hkc/streamconnect-shared";

import type {
    TwitchTokenStore
} from "../auth/token-store.js";

import type {
    EventSubSubscriptionManager
} from "../twitch/eventsub-subscription-manager.js";

type PrivacyRequest = Extract<
    ReturnType<typeof GatewayToBridgeSchema.parse>,
    { type: "privacy.revocation.request" }
>["payload"];

type PrivacyResult = Extract<
    ReturnType<typeof BridgeToGatewaySchema.parse>,
    { type: "privacy.revocation.result" }
>["payload"];

type PrivacyEvidence =
    NonNullable<PrivacyResult["evidence"]>;

export function createPrivacyRevocationHandler(options: {

    tokens: TwitchTokenStore;

    subscriptions: EventSubSubscriptionManager;

    disconnect(
        twitchUserId: string
    ): Promise<void>;

}): (
    request: PrivacyRequest
) => Promise<PrivacyEvidence> {

    const { tokens, subscriptions } = options;

    function findActive(twitchUserId: string) {

        const id = tokens.listStreamerIds().find(
            streamerId =>
                tokens.get(streamerId)?.twitchUserId ===
                    twitchUserId
        );

        return id ? tokens.get(id) : null;
    }

    function inspect(
        twitchUserId: string,
        authorizationId: string | null
    ): PrivacyEvidence {

        // Historical receipts are never selected by
        // Twitch subject alone.
        if (authorizationId !== null) {

            const receipt =
                tokens.listKnownAccessRevocationReceipts()
                    .find(item =>
                        item.twitchUserId === twitchUserId &&
                        item.authorizationId === authorizationId
                    );

            if (receipt) {
                return {
                    kind: "known-access-tokens",
                    authorizationId:
                        receipt.authorizationId,
                    completedAt:
                        receipt.completedAt,
                    knownAccessTokens:
                        receipt.knownAccessTokens,
                    knownSubscriptionDeleted:
                        receipt.knownSubscriptionDeleted
                };
            }
        }

        const pending =
            tokens.getPendingRevocation(twitchUserId);

        if (
            pending &&
            (
                authorizationId === null ||
                pending.authorizationId === authorizationId
            )
        ) {

            const progress =
                tokens.getKnownAccessRevocationProgress(
                    twitchUserId,
                    pending.authorizationId
                );

            if (!progress) {
                throw new Error(
                    "Pending authorization progress unavailable."
                );
            }

            return {
                kind: "quarantined",

                authorizationId:
                    pending.authorizationId,

                ...progress
            };
        }

        const active = findActive(twitchUserId);

        if (
            active &&
            (
                authorizationId === null ||
                active.authorizationId === authorizationId
            )
        ) {

            return {
                kind: "active",

                authorizationId:
                    active.authorizationId ?? null
            };
        }

        return {
            kind: "unknown"
        };
    }

    return async request => {

        const {
            mode,
            operationId,
            twitchUserId,
            authorizationId
        } = request;

        if (mode === "inspect") {

            return inspect(
                twitchUserId,
                authorizationId
            );
        }

        if (
            authorizationId === null ||
            request.confirmation !==
                `${mode} ${operationId} ${twitchUserId} ${authorizationId}`
        ) {
            throw new Error(
                "Invalid privacy execution confirmation."
            );
        }

        // Do not automatically turn an unknown or
        // historical authorization into a new disconnect.
        const current = inspect(
            twitchUserId,
            authorizationId
        );

        if (mode === "start") {

            if (
                current.kind !== "active" ||
                current.authorizationId !== authorizationId
            ) {
                throw new Error(
                    "Exact active authorization required."
                );
            }

            // The callback enters the existing connection
            // manager and guarded Disconnect synchronously,
            // before yielding at its first await.
            await options.disconnect(twitchUserId);

        } else {

            if (
                current.kind !== "quarantined" ||
                current.authorizationId !== authorizationId
            ) {
                throw new Error(
                    "Exact quarantined authorization required."
                );
            }

            await subscriptions.resumeKnownAccessRevocation(
                twitchUserId,
                authorizationId,
                `resume ${twitchUserId} ${authorizationId}`
            );
        }

        const completed = inspect(
            twitchUserId,
            authorizationId
        );

        if (
            completed.kind !== "known-access-tokens" ||
            completed.authorizationId !== authorizationId
        ) {
            throw new Error(
                "Matching durable revocation receipt unavailable."
            );
        }

        return completed;
    };
}