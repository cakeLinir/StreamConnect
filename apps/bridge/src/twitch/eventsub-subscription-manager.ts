
import type {
    TwitchTokenRecord
} from "../auth/token-store.js";

import {
    TwitchTokenStore
} from "../auth/token-store.js";

import {
    TwitchOAuthClient
} from "../auth/twitch-oauth-client.js";

const SUBSCRIPTION_URL =
    "https://api.twitch.tv/helix/eventsub/subscriptions";

const REQUIRED_SCOPE = "user:read:chat";
const TOKEN_REFRESH_MARGIN_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;

export interface EventSubSubscriptionManagerOptions {
    clientId: string;
    tokens: TwitchTokenStore;
    oauth: TwitchOAuthClient;
    fetchImpl?: typeof fetch;
    onError?: (
        streamerId: string,
        error: Error
    ) => void;
}

export interface SubscriptionRegistration {
    streamerId: string;
    twitchUserId: string;
    subscriptionId: string;
    sessionId: string;
}

interface TwitchSubscriptionResponse {
    data: Array<{
        id: string;
        status: string;
        type: string;
        version: string;
    }>;
}

export class EventSubSubscriptionManager {
    private readonly options:
        EventSubSubscriptionManagerOptions;

    private readonly request: typeof fetch;

    private readonly controller =
        new AbortController();

    private readonly refreshOperations =
        new Map<
            string,
            Promise<TwitchTokenRecord>
        >();

    private readonly registrationOperations =
        new Map<
            string,
            Promise<SubscriptionRegistration>
        >();

    private readonly registrations =
        new Map<string, SubscriptionRegistration>();

    private closed = false;

    private closePromise: Promise<void> | null = null;

    constructor(
        options: EventSubSubscriptionManagerOptions
    ) {
        if (!options.clientId.trim()) {
            throw new Error(
                "Twitch client ID is required."
            );
        }

        this.options = options;
        this.request = options.fetchImpl ?? fetch;
    }

    private requireOpen(): void {
        if (this.closed) {
            throw new Error(
                "Subscription manager is closed."
            );
        }
    }

    private report(
        streamerId: string,
        error: unknown
    ): void {
        const normalized =
            error instanceof Error
                ? error
                : new Error(
                    "Unknown subscription error."
                );

        try {
            this.options.onError?.(
                streamerId,
                normalized
            );
        } catch {
            // Logging must not interrupt operation.
        }
    }

    private async refreshToken(
        streamerId: string,
        record: TwitchTokenRecord
    ): Promise<TwitchTokenRecord> {
        this.requireOpen();

        const existing =
            this.refreshOperations.get(streamerId);

        if (existing) {
            return existing;
        }

        const operation = (async () => {
            const refreshed =
                await this.options.oauth.refreshTokens(
                    record.refreshToken
                );

            this.requireOpen();

            if (
                !refreshed.scopes.includes(
                    REQUIRED_SCOPE
                )
            ) {
                throw new Error(
                    "Refreshed token lacks user:read:chat."
                );
            }

            const validated =
                await this.options.oauth.validateToken(
                    refreshed.accessToken
                );

            this.requireOpen();

            if (
                validated.userId !==
                record.twitchUserId
            ) {
                throw new Error(
                    "Refreshed token belongs to another Twitch user."
                );
            }

            if (
                !validated.scopes.includes(
                    REQUIRED_SCOPE
                )
            ) {
                throw new Error(
                    "Validated token lacks user:read:chat."
                );
            }

            const now = Date.now();

            const updated: TwitchTokenRecord = {
                ...record,

                twitchLogin:
                    validated.login,

                accessToken:
                    refreshed.accessToken,

                refreshToken:
                    refreshed.refreshToken,

                scopes:
                    validated.scopes,

                expiresAt:
                    new Date(
                        now +
                        validated.expiresIn * 1000
                    ).toISOString(),

                updatedAt:
                    new Date(now).toISOString()
            };

            this.requireOpen();

            await this.options.tokens.save(
                updated
            );

            this.requireOpen();

            return updated;
        })();

        this.refreshOperations.set(
            streamerId,
            operation
        );

        try {
            return await operation;
        } finally {
            if (
                this.refreshOperations.get(
                    streamerId
                ) === operation
            ) {
                this.refreshOperations.delete(
                    streamerId
                );
            }
        }
    }

    private async getValidToken(
        streamerId: string
    ): Promise<TwitchTokenRecord> {
        this.requireOpen();

        const pending =
            this.refreshOperations.get(
                streamerId
            );

        if (pending) {
            return pending;
        }

        const record =
            this.options.tokens.get(
                streamerId
            );

        if (!record) {
            throw new Error(
                `No Twitch token for streamer: ${streamerId}`
            );
        }

        if (
            !record.scopes.includes(
                REQUIRED_SCOPE
            )
        ) {
            throw new Error(
                `Streamer ${streamerId} has not granted ${REQUIRED_SCOPE}.`
            );
        }

        const expiresAt =
            Date.parse(record.expiresAt);

        if (
            !Number.isFinite(expiresAt) ||
            expiresAt - Date.now() <=
            TOKEN_REFRESH_MARGIN_MS
        ) {
            return this.refreshToken(
                streamerId,
                record
            );
        }

        return record;
    }

    private async createSubscription(
        sessionId: string,
        record: TwitchTokenRecord
    ): Promise<string> {
        this.requireOpen();

        const signal = AbortSignal.any([
            this.controller.signal,
            AbortSignal.timeout(
                REQUEST_TIMEOUT_MS
            )
        ]);

        const response = await this.request(
            SUBSCRIPTION_URL,
            {
                method: "POST",

                headers: {
                    Authorization:
                        `Bearer ${record.accessToken}`,

                    "Client-Id":
                        this.options.clientId,

                    "Content-Type":
                        "application/json"
                },

                body: JSON.stringify({
                    type: "channel.chat.message",
                    version: "1",

                    condition: {
                        broadcaster_user_id:
                            record.twitchUserId,

                        user_id:
                            record.twitchUserId
                    },

                    transport: {
                        method: "websocket",
                        session_id: sessionId
                    }
                }),

                redirect: "error",
                signal
            }
        );

        this.requireOpen();

        if (response.status === 401) {
            throw new SubscriptionUnauthorizedError();
        }

        if (response.status !== 202) {
            throw new Error(
                `Twitch subscription registration failed: HTTP ${response.status}`
            );
        }

        const body: unknown =
            await response.json();

        this.requireOpen();

        if (
            typeof body !== "object" ||
            body === null ||
            !("data" in body) ||
            !Array.isArray(body.data) ||
            body.data.length === 0
        ) {
            throw new Error(
                "Invalid Twitch subscription response."
            );
        }

        const result =
            body as TwitchSubscriptionResponse;

        const subscription =
            result.data[0];

        if (
            typeof subscription?.id !== "string" ||
            !subscription.id.trim() ||
            subscription.type !==
            "channel.chat.message" ||
            subscription.version !== "1"
        ) {
            throw new Error(
                "Unexpected Twitch subscription response."
            );
        }

        return subscription.id;
    }

    private async performRegistration(
        streamerId: string,
        sessionId: string
    ): Promise<SubscriptionRegistration> {
        let record =
            await this.getValidToken(
                streamerId
            );

        let subscriptionId: string;

        try {
            subscriptionId =
                await this.createSubscription(
                    sessionId,
                    record
                );
        } catch (error) {
            if (
                !(error instanceof
                    SubscriptionUnauthorizedError)
            ) {
                throw error;
            }

            this.requireOpen();

            // Retry only once after a forced refresh.
            record = await this.refreshToken(
                streamerId,
                record
            );

            subscriptionId =
                await this.createSubscription(
                    sessionId,
                    record
                );
        }

        this.requireOpen();

        const registration:
            SubscriptionRegistration = {
            streamerId,

            twitchUserId:
                record.twitchUserId,

            subscriptionId,
            sessionId
        };

        this.registrations.set(
            streamerId,
            registration
        );

        return {
            ...registration
        };
    }

    async registerStreamer(
        streamerId: string,
        sessionId: string
    ): Promise<SubscriptionRegistration> {
        this.requireOpen();

        if (
            !streamerId.trim() ||
            !sessionId.trim()
        ) {
            throw new Error(
                "Streamer ID and session ID are required."
            );
        }

        const existing =
            this.registrations.get(
                streamerId
            );

        if (
            existing?.sessionId === sessionId
        ) {
            return {
                ...existing
            };
        }

        const operationKey =
            JSON.stringify([
                streamerId,
                sessionId
            ]);

        const pending =
            this.registrationOperations.get(
                operationKey
            );

        if (pending) {
            return pending;
        }

        const operation =
            this.performRegistration(
                streamerId,
                sessionId
            );

        this.registrationOperations.set(
            operationKey,
            operation
        );

        try {
            return await operation;
        } catch (error) {
            this.report(
                streamerId,
                error
            );

            throw error;
        } finally {
            if (
                this.registrationOperations.get(
                    operationKey
                ) === operation
            ) {
                this.registrationOperations.delete(
                    operationKey
                );
            }
        }
    }

    async registerAll(
        sessionId: string
    ): Promise<{
        successful: SubscriptionRegistration[];
        failed: string[];
    }> {
        this.requireOpen();

        const streamerIds =
            this.options.tokens.listStreamerIds();

        const successful:
            SubscriptionRegistration[] = [];

        const failed: string[] = [];

        // Small batches avoid unbounded concurrency.
        const batchSize = 5;

        for (
            let index = 0;
            index < streamerIds.length;
            index += batchSize
        ) {
            this.requireOpen();

            const batch =
                streamerIds.slice(
                    index,
                    index + batchSize
                );

            const results =
                await Promise.allSettled(
                    batch.map(
                        streamerId =>
                            this.registerStreamer(
                                streamerId,
                                sessionId
                            )
                    )
                );

            for (
                let offset = 0;
                offset < results.length;
                offset++
            ) {
                const result =
                    results[offset];

                if (
                    result.status === "fulfilled"
                ) {
                    successful.push(
                        result.value
                    );
                } else {
                    failed.push(
                        batch[offset]
                    );
                }
            }
        }

        this.requireOpen();

        return {
            successful,
            failed
        };
    }

    async onSessionWelcome(
        sessionId: string,
        handover: boolean
    ): Promise<void> {
        this.requireOpen();

        if (!sessionId.trim()) {
            throw new Error(
                "Session ID is required."
            );
        }

        if (handover) {
            for (
                const [
                    streamerId,
                    registration
                ] of this.registrations
            ) {
                this.registrations.set(
                    streamerId,
                    {
                        ...registration,
                        sessionId
                    }
                );
            }

            return;
        }

        this.registrations.clear();

        const result =
            await this.registerAll(
                sessionId
            );

        console.log(
            "[Bridge] Twitch subscriptions registered:",
            result.successful.length
        );

        if (result.failed.length > 0) {
            console.warn(
                "[Bridge] Twitch subscription registration failures:",
                result.failed.length
            );
        }
    }

    getRegistrations():
        SubscriptionRegistration[] {
        return [
            ...this.registrations.values()
        ].map(
            registration => ({
                ...registration
            })
        );
    }

    close(): Promise<void> {
        if (this.closePromise) {
            return this.closePromise;
        }

        this.closed = true;

        this.controller.abort();

        this.closePromise = (async () => {
            await Promise.allSettled([
                ...this.registrationOperations.values(),
                ...this.refreshOperations.values()
            ]);

            this.registrations.clear();
        })();

        return this.closePromise;
    }
}

class SubscriptionUnauthorizedError
    extends Error {
    constructor() {
        super(
            "Twitch subscription registration failed: HTTP 401"
        );

        this.name =
            "SubscriptionUnauthorizedError";
    }
}
