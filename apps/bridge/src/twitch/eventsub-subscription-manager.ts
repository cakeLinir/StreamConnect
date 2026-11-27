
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

const TOKEN_REVOKE_URL =
    "https://id.twitch.tv/oauth2/revoke";

const REQUIRED_SCOPE = "user:read:chat";
const TOKEN_REFRESH_MARGIN_MS = 60_000;
const PRECONNECT_TOKEN_MARGIN_MS = 20_000;
const REQUEST_TIMEOUT_MS = 10_000;
const SUBSCRIPTION_REQUEST_TIMEOUT_MS = 8_000;

export interface EventSubSubscriptionManagerOptions {
    clientId: string;
    tokens: TwitchTokenStore;
    oauth: TwitchOAuthClient;
    fetchImpl?: typeof fetch;
    onError?: (failure: EventSubSubscriptionFailure) => void;
}

export interface EventSubSubscriptionFailure {
    streamerId: string;
    twitchUserId: string;
    httpStatus: number | null;
    retryAfterMs?: number;
    message: string;
    subscriptionType: "channel.chat.message";
    category:
        | "authentication"
        | "permission"
        | "validation"
        | "rate_limit"
        | "upstream"
        | "network"
        | "internal";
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

function sanitizeErrorMessage(value: string): string {
    return value
        .replace(/[\u0000-\u001f\u007f]+/g, " ")
        .replace(/https?:\/\/\S+/gi, "[url]")
        .replace(
            /\b(access[_-]?token|refresh[_-]?token|client[_-]?secret|code)\s*[:=]\s*["']?[^,\s"']+/gi,
            "$1=[redacted]"
        )
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 240);
}

async function readTwitchErrorMessage(
    response: Response
): Promise<string> {
    const body = await response.text();
    if (!body) return "Twitch returned an empty error response.";

    try {
        const parsed: unknown = JSON.parse(body);
        if (
            typeof parsed === "object" &&
            parsed !== null &&
            "message" in parsed &&
            typeof parsed.message === "string"
        ) {
            return sanitizeErrorMessage(parsed.message);
        }
    } catch {
        return sanitizeErrorMessage(body) ||
            "Twitch returned an unreadable error response.";
    }

    return "Twitch returned an error response without a message.";
}

function getRateLimitRetryDelayMs(
    response: Response
): number | null {
    const delays: number[] = [];
    const retryAfter = response.headers.get("retry-after");

    if (retryAfter) {
        const seconds = Number(retryAfter);
        const date = Date.parse(retryAfter);
        const delay = Number.isFinite(seconds)
            ? seconds * 1000
            : Number.isFinite(date)
                ? date - Date.now()
                : NaN;
        if (Number.isFinite(delay) && delay > 0) {
            delays.push(delay);
        }
    }

    const reset = Number(
        response.headers.get("ratelimit-reset")
    );
    if (Number.isFinite(reset) && reset > 0) {
        const delay = reset * 1000 - Date.now();
        if (delay > 0) delays.push(delay);
    }

    return delays.length > 0
        ? Math.max(...delays)
        : null;
}

class TwitchSubscriptionHttpError extends Error {
    constructor(
        readonly httpStatus: number,
        readonly safeMessage: string,
        readonly retryAfterMs: number | null = null
    ) {
        super(
            `Twitch subscription registration failed: HTTP ${httpStatus}: ${safeMessage}`
        );
        this.name = "TwitchSubscriptionHttpError";
    }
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

    private readonly invalidatedTwitchUserIds =
        new Set<string>();

    private readonly disconnectOperations =
        new Map<string, Promise<void>>();

    private readonly sessionIds =
        new Map<string, string>();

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
        const record = this.options.tokens.get(streamerId);
        const httpError =
            error instanceof TwitchSubscriptionHttpError
                ? error
                : null;
        const message = sanitizeErrorMessage(
            httpError?.safeMessage ??
            (error instanceof Error
                ? error.message
                : "Unknown subscription error.")
        );
        const httpStatus = httpError?.httpStatus ?? null;

        const category: EventSubSubscriptionFailure["category"] =
            httpStatus === 401
                ? "authentication"
                : httpStatus === 403
                    ? "permission"
                    : httpStatus === 400
                        ? "validation"
                        : httpStatus === 429
                            ? "rate_limit"
                            : httpStatus !== null && httpStatus >= 500
                                ? "upstream"
                                : httpStatus !== null
                                    ? "internal"
                                    : "network";

        try {
            this.options.onError?.({
                streamerId,
                twitchUserId:
                    record?.twitchUserId ?? "unknown",
                httpStatus,
                ...(httpError?.retryAfterMs === null ||
                    httpError?.retryAfterMs === undefined
                    ? {}
                    : { retryAfterMs: httpError.retryAfterMs }),
                message,
                subscriptionType: "channel.chat.message",
                category
            });
        } catch {
            // Diagnostics must not interrupt subscription handling.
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
        streamerId: string,
        refreshMarginMs = TOKEN_REFRESH_MARGIN_MS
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
            expiresAt - Date.now() <= refreshMarginMs
        ) {
            return this.refreshToken(
                streamerId,
                record
            );
        }

        return record;
    }

    async prepareAccount(streamerId: string): Promise<void> {
        await this.getValidToken(
            streamerId,
            TOKEN_REFRESH_MARGIN_MS +
                PRECONNECT_TOKEN_MARGIN_MS
        );
    }

    private async createSubscription(
        sessionId: string,
        record: TwitchTokenRecord
    ): Promise<string> {
        this.requireOpen();

        const signal = AbortSignal.any([
            this.controller.signal,
            AbortSignal.timeout(
                SUBSCRIPTION_REQUEST_TIMEOUT_MS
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

        if (response.status !== 202) {
            const message = await readTwitchErrorMessage(response);
            if (response.status === 401) {
                throw new SubscriptionUnauthorizedError(
                    response.status,
                    message
                );
            }

            throw new TwitchSubscriptionHttpError(
                response.status,
                message,
                response.status === 429
                    ? getRateLimitRetryDelayMs(response)
                    : null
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
        const currentSessionId =
            this.sessionIds.get(streamerId);
        if (
            this.invalidatedTwitchUserIds.has(record.twitchUserId) ||
            (
                currentSessionId !== undefined &&
                currentSessionId !== sessionId
            )
        ) {
            try {
                await this.deleteSubscription(
                    subscriptionId,
                    record
                );
            } catch (error) {
                this.report(streamerId, error);
            }
            throw new Error(
                "Twitch EventSub session changed during subscription registration."
            );
        }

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
        this.invalidatedTwitchUserIds.delete(
            record.twitchUserId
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

    async onAccountLinked(streamerId: string): Promise<void> {
        this.requireOpen();

        const sessionId = this.sessionIds.get(streamerId);
        if (!sessionId) return;

        await this.registerStreamer(streamerId, sessionId);
    }

    async handleRevocation(
        streamerId: string,
        subscriptionId: string,
        status: string
    ): Promise<{
        twitchUserId: string;
        authorizationRevoked: boolean;
    } | null> {
        this.requireOpen();

        const registration =
            this.registrations.get(streamerId);
        if (
            !registration ||
            registration.subscriptionId !== subscriptionId
        ) {
            return null;
        }

        this.registrations.delete(registration.streamerId);

        if (status === "authorization_revoked") {
            this.invalidatedTwitchUserIds.add(
                registration.twitchUserId
            );
            await this.waitForAccountOperations(
                registration.streamerId
            );
            this.requireOpen();
            try {
                await this.options.tokens.delete(registration.streamerId);
            } catch (error) {
                this.report(registration.streamerId, error);
            }
            this.sessionIds.delete(streamerId);
            return {
                twitchUserId: registration.twitchUserId,
                authorizationRevoked: true
            };
        }

        return {
            twitchUserId: registration.twitchUserId,
            authorizationRevoked: false
        };
    }

    getChatStatus(
        twitchUserId: string,
        eventSubConnected: boolean
    ): {
        authorized: boolean;
        eventSubConnected: boolean;
    } {
        this.requireOpen();

        const streamerId =
            this.options.tokens.listStreamerIds().find(id =>
                this.options.tokens.get(id)?.twitchUserId ===
                twitchUserId
            );
        const record = streamerId
            ? this.options.tokens.get(streamerId)
            : null;
        const authorized = Boolean(
            record &&
            !this.invalidatedTwitchUserIds.has(twitchUserId) &&
            record.scopes.includes(REQUIRED_SCOPE) &&
            Date.parse(record.expiresAt) > Date.now()
        );
        const registration = streamerId
            ? this.registrations.get(streamerId)
            : undefined;

        return {
            authorized,
            eventSubConnected: Boolean(
                authorized &&
                eventSubConnected &&
                streamerId !== undefined &&
                registration &&
                registration.sessionId ===
                this.sessionIds.get(streamerId)
            )
        };
    }

    getAuthorizedAccounts(): Array<{
        streamerId: string;
        twitchUserId: string;
    }> {
        this.requireOpen();

        return this.options.tokens.listStreamerIds()
            .map(streamerId => this.options.tokens.get(streamerId))
            .filter((record): record is TwitchTokenRecord =>
                record !== null &&
                /^[0-9]+$/.test(record.twitchUserId) &&
                !this.invalidatedTwitchUserIds.has(
                    record.twitchUserId
                ) &&
                record.scopes.includes(REQUIRED_SCOPE)
            )
            .map(record => ({
                streamerId: record.streamerId,
                twitchUserId: record.twitchUserId
            }));
    }

    getAccountIdentity(
        streamerId: string
    ): {
        streamerId: string;
        twitchUserId: string;
    } | null {
        this.requireOpen();

        const record = this.options.tokens.get(streamerId);
        if (
            !record ||
            !/^[0-9]+$/.test(record.twitchUserId) ||
            !record.scopes.includes(REQUIRED_SCOPE) ||
            this.invalidatedTwitchUserIds.has(record.twitchUserId)
        ) {
            return null;
        }

        return {
            streamerId,
            twitchUserId: record.twitchUserId
        };
    }

    getAuthorizedTwitchUserIds(): string[] {
        this.requireOpen();

        const now = Date.now();
        return this.options.tokens.listStreamerIds()
            .map(streamerId => this.options.tokens.get(streamerId))
            .filter((record): record is TwitchTokenRecord =>
                record !== null &&
                /^[0-9]+$/.test(record.twitchUserId) &&
                !this.invalidatedTwitchUserIds.has(
                    record.twitchUserId
                ) &&
                record.scopes.includes(REQUIRED_SCOPE) &&
                Date.parse(record.expiresAt) > now
            )
            .map(record => record.twitchUserId);
    }

    isSubscriptionActive(
        subscriptionId: string,
        expectedStreamerId?: string
    ): boolean {
        const registration = expectedStreamerId
            ? this.registrations.get(expectedStreamerId)
            : [...this.registrations.values()].find(
                item => item.subscriptionId === subscriptionId
            );

        if (
            !registration ||
            registration.subscriptionId !== subscriptionId ||
            registration.sessionId !==
            this.sessionIds.get(registration.streamerId)
        ) {
            return false;
        }

        const record = this.options.tokens.get(
            registration.streamerId
        );

        return Boolean(
            record &&
            !this.invalidatedTwitchUserIds.has(
                registration.twitchUserId
            ) &&
            record.twitchUserId === registration.twitchUserId &&
            record.scopes.includes(REQUIRED_SCOPE) &&
            Date.parse(record.expiresAt) > Date.now()
        );
    }

    async disconnectChatAuthorization(
        twitchUserId: string
    ): Promise<void> {
        this.requireOpen();

        if (!/^[0-9]+$/.test(twitchUserId)) {
            throw new Error("Invalid Twitch user ID.");
        }

        const pending = this.disconnectOperations.get(twitchUserId);
        if (pending) return pending;

        const operation = this.performDisconnect(twitchUserId);
        this.disconnectOperations.set(twitchUserId, operation);

        try {
            await operation;
        } finally {
            if (this.disconnectOperations.get(twitchUserId) === operation) {
                this.disconnectOperations.delete(twitchUserId);
            }
        }
    }

    private async performDisconnect(
        twitchUserId: string
    ): Promise<void> {
        const streamerId =
            this.options.tokens.listStreamerIds().find(id =>
                this.options.tokens.get(id)?.twitchUserId ===
                twitchUserId
            );

        if (!streamerId) {
            for (const [id, registration] of this.registrations) {
                if (registration.twitchUserId === twitchUserId) {
                    this.registrations.delete(id);
                    this.sessionIds.delete(id);
                }
            }
            this.invalidatedTwitchUserIds.add(twitchUserId);
            return;
        }

        this.invalidatedTwitchUserIds.add(twitchUserId);
        await this.waitForAccountOperations(streamerId);
        this.requireOpen();

        const record = this.options.tokens.get(streamerId);
        if (!record) {
            this.registrations.delete(streamerId);
            this.sessionIds.delete(streamerId);
            return;
        }

        const registration = this.registrations.get(streamerId);
        const errors: unknown[] = [];
        let currentRecord = record;

        if (registration) {
            try {
                currentRecord = await this.deleteSubscription(
                    registration.subscriptionId,
                    record
                );
            } catch (error) {
                errors.push(error);
            }
        }

        try {
            await this.options.oauth.revokeToken(
                currentRecord.accessToken
            );
        } catch (error) {
            errors.push(error);
        }

        this.registrations.delete(streamerId);
        this.sessionIds.delete(streamerId);

        try {
            await this.options.tokens.delete(streamerId);
        } catch (error) {
            errors.push(error);
        }

        if (errors.length > 0) {
            throw new AggregateError(
                errors,
                "Twitch chat authorization cleanup was incomplete."
            );
        }
    }

    private async deleteSubscription(
        subscriptionId: string,
        record: TwitchTokenRecord
    ): Promise<TwitchTokenRecord> {
        const url = new URL(SUBSCRIPTION_URL);
        url.searchParams.set("id", subscriptionId);

        let current = record;

        const perform = (accessToken: string) =>
            this.request(url, {
                method: "DELETE",
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    "Client-Id": this.options.clientId
                },
                redirect: "error",
                signal: AbortSignal.any([
                    this.controller.signal,
                    AbortSignal.timeout(REQUEST_TIMEOUT_MS)
                ])
            });

        let response = await perform(current.accessToken);

        if (response.status === 401) {
            current = await this.refreshToken(
                record.streamerId,
                record
            );
            response = await perform(current.accessToken);
        }

        this.requireOpen();

        if (response.status !== 204 && response.status !== 404) {
            throw new Error(
                `Twitch subscription deletion failed: HTTP ${response.status}`
            );
        }

        return current;
    }

    private async waitForAccountOperations(
        streamerId: string
    ): Promise<void> {
        const pending: Promise<unknown>[] = [];
        const refresh = this.refreshOperations.get(streamerId);
        if (refresh) pending.push(refresh);

        for (const [key, operation] of this.registrationOperations) {
            const parts: unknown = JSON.parse(key);
            if (
                Array.isArray(parts) &&
                parts[0] === streamerId
            ) {
                pending.push(operation);
            }
        }

        await Promise.allSettled(pending);
    }

    async onSessionWelcome(
        streamerId: string,
        sessionId: string,
        handover: boolean
    ): Promise<void> {
        this.requireOpen();

        if (!sessionId.trim()) {
            throw new Error(
                "Session ID is required."
            );
        }

        const record = this.options.tokens.get(streamerId);
        if (!record) {
            throw new Error(
                "Twitch account is no longer authorized."
            );
        }

        const registration =
            this.registrations.get(streamerId);

        if (handover) {
            if (!registration) {
                throw new Error(
                    "Cannot hand over a session without an active subscription."
                );
            }

            this.sessionIds.set(streamerId, sessionId);
            this.registrations.set(streamerId, {
                ...registration,
                sessionId
            });
            return;
        }

        this.sessionIds.set(streamerId, sessionId);
        this.registrations.delete(streamerId);
        await this.registerStreamer(streamerId, sessionId);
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
        this.sessionIds.clear();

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
    extends TwitchSubscriptionHttpError {
    constructor(httpStatus: number, safeMessage: string) {
        super(httpStatus, safeMessage);
        this.name =
            "SubscriptionUnauthorizedError";
    }
}
