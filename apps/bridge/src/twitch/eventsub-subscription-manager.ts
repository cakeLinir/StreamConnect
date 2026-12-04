
import type {
    TwitchTokenRecord
} from "../auth/token-store.js";

import {
    TwitchTokenStore
} from "../auth/token-store.js";

import {
    TwitchOAuthClient
} from "../auth/twitch-oauth-client.js";

import { TwitchTokenLifecycle } from "../auth/twitch-token-lifecycle.js";

const SUBSCRIPTION_URL =
    "https://api.twitch.tv/helix/eventsub/subscriptions";

const REQUIRED_SCOPE = "user:read:chat";
const REQUEST_TIMEOUT_MS = 10_000;
const SUBSCRIPTION_REQUEST_TIMEOUT_MS = 8_000;

export interface EventSubSubscriptionManagerOptions {
    clientId: string;
    tokens: TwitchTokenStore;
    oauth: TwitchOAuthClient;
    lifecycle?: TwitchTokenLifecycle;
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

interface StoredRegistration extends SubscriptionRegistration {
    authorizationId: string | undefined;
}

interface TwitchSubscriptionResponse {
    data: Array<{
        id: string;
        status: string;
        type: string;
        version: string;
    }>;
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

    private readonly lifecycle: TwitchTokenLifecycle;

    private readonly registrationOperations =
        new Map<
            string,
            Promise<SubscriptionRegistration>
        >();

    private readonly registrations =
        new Map<string, StoredRegistration>();

    private readonly disconnectingGrants = new Map<string, string | undefined>();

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
        this.lifecycle = options.lifecycle ?? new TwitchTokenLifecycle({
            tokens: options.tokens,
            oauth: options.oauth,
            clientId: options.clientId,
            requiredScopes: [REQUIRED_SCOPE]
        });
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
        const message = httpError?.safeMessage ?? "Twitch subscription request did not complete.";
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

    private isAuthorized(record: TwitchTokenRecord): boolean {
        return record.scopes.includes(REQUIRED_SCOPE) && this.lifecycle.isAuthorized(record) &&
            (!this.disconnectingGrants.has(record.twitchUserId) ||
                this.disconnectingGrants.get(record.twitchUserId) !== record.authorizationId);
    }

    async prepareAccount(streamerId: string): Promise<void> {
        this.requireOpen();
        await this.lifecycle.getToken(streamerId);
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
            const message = "Twitch rejected the subscription request.";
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
            await this.lifecycle.getToken(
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

            // Retry only once with replacement credentials.
            const replacement = await this.lifecycle.getToken(streamerId, record);
            if (replacement.accessToken === record.accessToken &&
                replacement.refreshToken === record.refreshToken) {
                this.lifecycle.deferAfterRepeatedUnauthorized(record);
                throw error;
            }
            record = replacement;
            try {
                subscriptionId = await this.createSubscription(sessionId, record);
            } catch (retryError) {
                if (retryError instanceof SubscriptionUnauthorizedError) {
                    this.lifecycle.deferAfterRepeatedUnauthorized(record);
                }
                throw retryError;
            }
        }

        this.requireOpen();
        const currentSessionId =
            this.sessionIds.get(streamerId);
        const current = this.options.tokens.get(streamerId);
        if (
            !current || current.authorizationId !== record.authorizationId ||
            !this.isAuthorized(current) ||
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
            StoredRegistration = {
            streamerId,

            twitchUserId:
                record.twitchUserId,

            subscriptionId,
            sessionId,
            authorizationId: record.authorizationId
        };

        this.registrations.set(
            streamerId,
            registration
        );
        return this.publicRegistration(registration);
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
            return this.publicRegistration(existing);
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

    private publicRegistration(registration: StoredRegistration): SubscriptionRegistration {
        const { streamerId, twitchUserId, subscriptionId, sessionId } = registration;
        return { streamerId, twitchUserId, subscriptionId, sessionId };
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

        const record = this.options.tokens.get(streamerId);
        if (!record || record.authorizationId !== registration.authorizationId) return null;

        if (status === "authorization_revoked") {
            if (!await this.lifecycle.revoke(record)) return null;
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
        const authorized = Boolean(record && this.isAuthorized(record));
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
                registration.authorizationId === record?.authorizationId &&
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
                this.isAuthorized(record)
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
            !this.isAuthorized(record)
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

        return this.getAuthorizedAccounts().map(record => record.twitchUserId);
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
            record.twitchUserId === registration.twitchUserId &&
            record.authorizationId === registration.authorizationId &&
            this.isAuthorized(record)
        );
    }

    private readonly revocationRecoveries =
        new Set<string>();

    async disconnectChatAuthorization(
        twitchUserId: string
    ): Promise<void> {
        this.requireOpen();

        if (!/^[0-9]+$/.test(twitchUserId)) {
            throw new Error("Invalid Twitch user ID.");
        }

        if (this.revocationRecoveries.has(twitchUserId)) {
            throw new Error(
                "Explicit revocation recovery already in progress."
            );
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

        if (
            this.options.tokens.hasPendingRevocation(
                twitchUserId
            )
        ) {
            throw new Error(
                "Pending Twitch revocation requires explicit recovery."
            );
        }

        const streamerId =
            this.options.tokens.listStreamerIds().find(id =>
                this.options.tokens.get(id)?.twitchUserId ===
                    twitchUserId
            );

        const original = streamerId
            ? this.options.tokens.get(streamerId)
            : null;

        if (!streamerId || !original) {
            throw new Error(
                "Twitch authorization could not be verified."
            );
        }

        const registration =
            this.registrations.get(streamerId);

        const subscriptionId =
            registration?.authorizationId ===
                original.authorizationId &&
            registration?.twitchUserId === twitchUserId
                ? registration.subscriptionId
                : undefined;

        this.disconnectingGrants.set(
            twitchUserId,
            original.authorizationId
        );

        try {

            const quarantined =
                await this.lifecycle.quarantineForRevocation(
                    twitchUserId,
                    original.authorizationId,

                    original.authorizationId === undefined
                        ? original
                        : undefined,

                    subscriptionId
                );

            if (!quarantined) {
                throw new Error(
                    "Twitch authorization quarantine failed."
                );
            }

            await this.waitForAccountOperations(streamerId);

            this.requireOpen();

            const pending =
                this.options.tokens.getPendingRevocation(
                    twitchUserId
                );

            if (
                !pending ||
                pending.streamerId !== streamerId ||
                (
                    original.authorizationId !== undefined &&
                    pending.authorizationId !==
                        original.authorizationId
                )
            ) {
                throw new Error(
                    "Quarantined authorization identity mismatch."
                );
            }

            await this.performKnownAccessCleanup(
                twitchUserId,
                pending.authorizationId
            );

        } catch {

            throw new Error(
                "Twitch chat authorization cleanup was incomplete; recovery required."
            );

        } finally {

            if (!this.options.tokens.get(streamerId)) {
                this.registrations.delete(streamerId);
                this.sessionIds.delete(streamerId);
            }

            this.disconnectingGrants.delete(twitchUserId);
        }
    }

    // Internal Bridge recovery entrypoint.
    // The future authenticated Gateway protocol must
    // enforce the operator's preview and confirmation.
    async resumeKnownAccessRevocation(
        twitchUserId: string,
        authorizationId: string,
        confirmation: string
    ): Promise<void> {

        this.requireOpen();

        if (
            !/^[1-9][0-9]{0,31}$/.test(twitchUserId) ||
            typeof authorizationId !== "string" ||
            !authorizationId.trim() ||
            confirmation !==
                `resume ${twitchUserId} ${authorizationId}`
        ) {
            throw new Error(
                "Explicit revocation recovery confirmation required."
            );
        }

        if (this.disconnectOperations.has(twitchUserId)) {
            throw new Error(
                "Twitch revocation operation already in progress."
            );
        }

        const pending =
            this.options.tokens.getPendingRevocation(
                twitchUserId
            );

        if (
            !pending ||
            pending.authorizationId !== authorizationId
        ) {
            throw new Error(
                "Pending authorization identity mismatch."
            );
        }

        if (
            this.options.tokens.get(pending.streamerId) ||
            this.options.tokens.listStreamerIds().some(id =>
                this.options.tokens.get(id)?.twitchUserId ===
                    twitchUserId
            )
        ) {
            throw new Error(
                "Active authorization conflicts with revocation recovery."
            );
        }

        this.revocationRecoveries.add(twitchUserId);

        const operation =
            this.performKnownAccessCleanup(
                twitchUserId,
                authorizationId
            );

        this.disconnectOperations.set(
            twitchUserId,
            operation
        );

        try {

            await operation;

        } catch {

            throw new Error(
                "Twitch chat authorization cleanup was incomplete; recovery required."
            );

        } finally {

            this.revocationRecoveries.delete(twitchUserId);

            if (
                this.disconnectOperations.get(twitchUserId) ===
                    operation
            ) {
                this.disconnectOperations.delete(twitchUserId);
            }
        }
    }

    private async performKnownAccessCleanup(
        twitchUserId: string,
        authorizationId: string
    ): Promise<void> {

        this.requireOpen();

        const credentials =
            this.options.tokens.readQuarantinedCredentials(
                twitchUserId,
                authorizationId
            );

        const progress =
            this.options.tokens.getKnownAccessRevocationProgress(
                twitchUserId,
                authorizationId
            );

        if (!credentials?.length || !progress) {
            throw new Error(
                "Quarantined authorization unavailable."
            );
        }

        // Stable ordering from the immutable encrypted
        // quarantine records. Only the successful prefix
        // is stored as progress, never a token value.
        const accessTokens = [
            ...new Set(
                credentials.map(record => record.accessToken)
            )
        ];

        if (
            accessTokens.length !== progress.knownAccessTokens ||
            progress.revokedAccessTokens > accessTokens.length
        ) {
            throw new Error(
                "Revocation progress does not match credentials."
            );
        }

        const subscriptionId =
            this.options.tokens.getQuarantinedSubscriptionId(
                twitchUserId,
                authorizationId
            );

        if (
            subscriptionId &&
            !progress.knownSubscriptionDeleted
        ) {

            await this.deleteSubscription(
                subscriptionId,
                credentials[0],
                false
            );

            await this.options.tokens
                .checkpointKnownAccessRevocation(
                    twitchUserId,
                    authorizationId,
                    "subscription"
                );
        }

        for (
            let index = progress.revokedAccessTokens;
            index < accessTokens.length;
            index++
        ) {

            this.requireOpen();

            await this.options.oauth.revokeToken(
                accessTokens[index]
            );

            // A successful HTTP result is checkpointed
            // before starting another external request.
            await this.options.tokens
                .checkpointKnownAccessRevocation(
                    twitchUserId,
                    authorizationId,
                    "access-token",
                    index
                );
        }

        this.requireOpen();

        if (
            !await this.options.tokens
                .completeKnownAccessRevocation(
                    twitchUserId,
                    authorizationId
                )
        ) {
            throw new Error(
                "Revocation completion could not be persisted."
            );
        }
    }

    private async deleteSubscription(
        subscriptionId: string,
        record: TwitchTokenRecord,
        allowRefresh = false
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

        if (response.status === 401 && allowRefresh) {
            current = await this.lifecycle.getToken(record.streamerId, record);
            if (current.authorizationId !== record.authorizationId) {
                throw new Error("Twitch chat authorization changed during disconnect.");
            }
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
        const pending: Promise<unknown>[] = [this.lifecycle.settle(streamerId)];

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
        if (!record || !this.isAuthorized(record)) {
            throw new Error(
                "Twitch account is no longer authorized."
            );
        }

        const registration =
            this.registrations.get(streamerId);

        if (handover) {
            if (!registration || registration.authorizationId !== record.authorizationId) {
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
        ].map(registration => this.publicRegistration(registration));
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
                ...this.disconnectOperations.values(),
                this.lifecycle.close()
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
