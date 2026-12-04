import { setTimeout as delay } from "node:timers/promises";
import type { TwitchTokenRecord, TwitchTokenStore } from "./token-store.js";
import {
    TwitchOAuthError,
    type TwitchOAuthClient,
    type TwitchOAuthTokens,
    type TwitchValidatedUser
} from "./twitch-oauth-client.js";

const VALIDATION_INTERVAL_MS = 55 * 60_000;
const FAILURE_COOLDOWN_MS = 60_000;
const TICK_MS = 5_000;

export type ReauthorizationReason =
    | "authorization_revoked"
    | "invalid_refresh_token"
    | "client_mismatch"
    | "user_mismatch"
    | "missing_scope";

type TerminalReason = ReauthorizationReason | "disconnected_by_user";
type RefreshResult = "not_attempted" | "pending" | "succeeded" | "deferred" |
    "failed" | "reauthorization_required";
type Status = "validated" | "refreshed" | "retry_scheduled" | "reauthorization_required";

interface LifecycleOptions {
    tokens: TwitchTokenStore;
    oauth: TwitchOAuthClient;
    clientId: string;
    requiredScopes: string[];
    now?: () => number;
    onStatus?: (status: {
        twitchUserId: string;
        streamerId: string;
        status: Status;
        lastValidatedAt: string | null;
        lastRefreshedAt: string | null;
        expiresAt: string;
        refreshResult: RefreshResult;
        reauthorizationReason: TerminalReason | null;
        httpStatus: number | null;
        nextAttemptAt: string | null;
        timestamp: string;
    }) => void;
    onAuthorizationRequired?: (twitchUserId: string, reason: ReauthorizationReason) => void;
}

interface AccountState {
    authorizationId: string | undefined;
    twitchUserId: string;
    operation?: Promise<TwitchTokenRecord>;
    issued?: { tokens: TwitchOAuthTokens; expiresAt: number };
    lastValidatedAt?: number;
    lastRefreshedAt?: number;
    validationDueAt: number;
    expiresAt: number;
    nextAttemptAt: number;
    refreshResult: RefreshResult;
    recoveryNeeded: boolean;
    rejectedByHelix?: string;
    terminal?: TerminalReason;
}

class AuthorizationRequired extends Error {
    constructor(readonly reason: TerminalReason) {
        super("Twitch chat authorization requires renewed consent.");
    }
}

class AuthorizationChanged extends Error {
    constructor() {
        super("Twitch chat authorization changed during token maintenance.");
    }
}

class TokenMaintenanceDeferred extends Error {
    constructor(readonly retryAfterMs: number) {
        super("Twitch token maintenance is temporarily unavailable.");
    }
}

function iso(timestamp: number | undefined): string | null {
    return timestamp === undefined ? null : new Date(timestamp).toISOString();
}

export class TwitchTokenLifecycle {
    private readonly now: () => number;
    private readonly states = new Map<string, AccountState>();
    private readonly operations = new Set<Promise<unknown>>();
    private readonly controller = new AbortController();
    private timer: NodeJS.Timeout | undefined;
    private closed = false;

    constructor(private readonly options: LifecycleOptions) {
        this.now = options.now ?? Date.now;
    }

    start(): void {
        if (this.timer || this.closed) return;
        void this.maintain();
        this.timer = setInterval(() => void this.maintain(), TICK_MS);
        this.timer.unref();
    }

    async maintain(): Promise<void> {
        if (this.closed) return;
        const ids = this.options.tokens.listStreamerIds();
        await Promise.allSettled(ids.map(async id => {
            const record = this.options.tokens.get(id);

            if (
                !record ||
                this.options.tokens.isRevocationTransition(
                    record.twitchUserId
                )
            ) {
                return;
            }
            const state = this.stateFor(record);
            if (state.terminal) {
                if (!state.operation && this.now() >= state.nextAttemptAt) {
                    await this.invalidate(record, state, state.terminal);
                }
                return;
            }
            await this.getToken(id);
        }));
    }

    isAuthorized(record: TwitchTokenRecord): boolean {

        if (
            this.options.tokens.hasPendingRevocation(
                record.twitchUserId
            ) ||
            this.options.tokens.isRevocationTransition(
                record.twitchUserId
            )
        ) {
            return false;
        }

        const state = this.states.get(record.streamerId);
        return !state || !this.matches(state, record) || state.terminal === undefined;
    }

    async getToken(
        streamerId: string,
        rejected?: TwitchTokenRecord
    ): Promise<TwitchTokenRecord> {
        if (this.closed) throw new Error("Twitch token lifecycle is closed.");
        const record = this.options.tokens.get(streamerId);
        if (!record) throw new Error("No Twitch chat authorization.");

        if (
            this.options.tokens.isRevocationTransition(
                record.twitchUserId
            )
        ) {
            throw new Error(
                "Twitch revocation transition in progress."
            );
        }

        const state = this.stateFor(record);

        if (state.operation) {
            const previouslyRefreshed = state.lastRefreshedAt;
            const ready = await state.operation;

            if (
                this.options.tokens.hasPendingRevocation(
                    ready.twitchUserId
                ) ||
                this.options.tokens.isRevocationTransition(
                    ready.twitchUserId
                )
            ) {
                throw new AuthorizationChanged();
            }

            if (!rejected || previouslyRefreshed !== state.lastRefreshedAt ||
                rejected.accessToken !== ready.accessToken ||
                rejected.refreshToken !== ready.refreshToken ||
                rejected.authorizationId !== ready.authorizationId) {
                return ready;
            }
            // Another caller may already have converted the concurrent 401 into a refresh.
            return this.getToken(streamerId, rejected);
        }
        if (state.terminal) throw new AuthorizationRequired(state.terminal);
        const retryAfterMs = state.nextAttemptAt - this.now();
        if (retryAfterMs > 0) throw new TokenMaintenanceDeferred(retryAfterMs);
        const forceRefresh = rejected?.accessToken === record.accessToken &&
            rejected.refreshToken === record.refreshToken &&
            rejected.authorizationId === record.authorizationId &&
            state.rejectedByHelix !== record.accessToken;
        if (!forceRefresh && !state.recoveryNeeded &&
            this.now() < Math.min(state.validationDueAt, state.expiresAt)) {
            return record;
        }

        const operation = this.track(this.check(record, state, forceRefresh));
        state.operation = operation;
        try {
            const ready = await operation;

            if (
                this.options.tokens.hasPendingRevocation(
                    ready.twitchUserId
                ) ||
                this.options.tokens.isRevocationTransition(
                    ready.twitchUserId
                )
            ) {
                throw new AuthorizationChanged();
            }

            return ready;
        } finally {
            if (state.operation === operation) delete state.operation;
        }
    }

    deferAfterRepeatedUnauthorized(record: TwitchTokenRecord): void {
        const current = this.options.tokens.get(record.streamerId);
        if (!current || current.accessToken !== record.accessToken ||
            current.refreshToken !== record.refreshToken ||
            current.authorizationId !== record.authorizationId) return;
        const state = this.stateFor(current);
        if (state.terminal) return;
        state.rejectedByHelix = current.accessToken;
        state.nextAttemptAt = this.now() + FAILURE_COOLDOWN_MS;
        this.report(current, state, "retry_scheduled", 401);
    }

    revoke(
        record: TwitchTokenRecord,
        reason: "authorization_revoked" | "disconnected_by_user" = "authorization_revoked"
    ): Promise<boolean> {
        return this.track(this.revokeGrant(record, reason));
    }

    private async revokeGrant(
        record: TwitchTokenRecord,
        reason: "authorization_revoked" | "disconnected_by_user"
    ): Promise<boolean> {
        if (
            this.options.tokens.isRevocationTransition(
                record.twitchUserId
            )
        ) {
            return false;
        }

        const current = this.options.tokens.get(record.streamerId);
        if (!current || current.authorizationId !== record.authorizationId ||
            current.twitchUserId !== record.twitchUserId) return false;
        const state = this.stateFor(current);
        const pending = state.operation;
        const removed = await this.invalidate(current, state, reason);
        await pending?.catch(() => undefined);
        // A concurrent relink can replace this grant while the revocation is persisted.
        const latest = this.options.tokens.get(record.streamerId);
        if (!latest) return true;
        if (!this.matches(state, latest)) return false;
        if (!removed || latest.accessToken !== current.accessToken || latest.refreshToken !== current.refreshToken) {
            const saved = await this.invalidate(latest, state, reason);
            if (!saved && reason === "disconnected_by_user") {
                const remaining = this.options.tokens.get(record.streamerId);
                if (remaining && this.matches(state, remaining)) {
                    throw new Error("Could not remove the stored Twitch authorization.");
                }
            }
        }
        return true;
    }

    quarantineForRevocation(
        twitchUserId: string,
        authorizationId: string | undefined,
        legacyRecord?: TwitchTokenRecord,
        subscriptionId?: string
    ): Promise<boolean> {

        if (this.closed) {
            return Promise.reject(
                new Error("Twitch token lifecycle is closed.")
            );
        }

        return this.track(
            this.performQuarantine(
                twitchUserId,
                authorizationId,
                legacyRecord,
                subscriptionId
            )
        );
    }

    private async performQuarantine(
        twitchUserId: string,
        authorizationId: string | undefined,
        legacyRecord?: TwitchTokenRecord,
        subscriptionId?: string
    ): Promise<boolean> {

        const legacy =
            authorizationId === undefined &&
            legacyRecord !== undefined &&
            legacyRecord.authorizationId === undefined &&
            legacyRecord.twitchUserId === twitchUserId;

        if (
            !legacy &&
            (
                typeof authorizationId !== "string" ||
                authorizationId.trim().length === 0
            )
        ) {
            throw new Error(
                "Identified Twitch authorization required."
            );
        }

        // This synchronous reservation precedes the
        // first await in the transition.
        const release =
            this.options.tokens.beginRevocationTransition(
                twitchUserId
            );

        try {

            const streamerId =
                this.options.tokens.listStreamerIds().find(id =>
                    this.options.tokens.get(id)?.twitchUserId ===
                        twitchUserId
                );

            const original = streamerId
                ? this.options.tokens.get(streamerId)
                : null;

            if (
                !original ||
                original.authorizationId !== authorizationId ||
                (
                    legacy &&
                    (
                        original.streamerId !== legacyRecord!.streamerId ||
                        original.accessToken !== legacyRecord!.accessToken ||
                        original.refreshToken !== legacyRecord!.refreshToken ||
                        original.updatedAt !== legacyRecord!.updatedAt
                    )
                )
            ) {
                throw new Error(
                    "Twitch authorization identity changed."
                );
            }

            const state = this.stateFor(original);

            const related: TwitchTokenRecord[] = [
                original
            ];

            const captureIssued = (): void => {

                const issued = state.issued;

                if (!issued) return;

                related.push({
                    ...original,

                    accessToken:
                        issued.tokens.accessToken,

                    refreshToken:
                        issued.tokens.refreshToken,

                    scopes:
                        [...issued.tokens.scopes],

                    expiresAt:
                        new Date(issued.expiresAt).toISOString()
                });
            };

            // Capture a staged credential that may be
            // replaced by the already running operation.
            captureIssued();

            // Existing maintenance may finish, but no
            // new lifecycle operation can be acquired.
            await state.operation?.catch(() => undefined);

            await this.options.tokens.flush();

            captureIssued();

            const current =
                this.options.tokens.get(original.streamerId);

            if (
                !current ||
                current.twitchUserId !== twitchUserId ||
                current.authorizationId !== authorizationId
            ) {
                throw new Error(
                    "Twitch authorization identity changed during transition."
                );
            }

            const stored =
                await this.options.tokens.quarantine(
                    current,
                    related,
                    {
                        legacyMigration: legacy,
                        subscriptionId
                    }
                );

            if (!stored) {
                throw new Error(
                    "Twitch authorization changed before quarantine persistence."
                );
            }

            // Only discard the in-memory staged credentials
            // after the encrypted quarantine was saved.
            if (this.states.get(original.streamerId) === state) {
                this.states.delete(original.streamerId);
            }

            return true;

        } finally {

            release();
        }
    }

    async settle(streamerId: string): Promise<void> {
        await this.states.get(streamerId)?.operation?.catch(() => undefined);
    }

    async close(): Promise<void> {
        this.closed = true;
        clearInterval(this.timer);
        this.controller.abort();
        await Promise.allSettled(this.operations);
        this.states.clear();
    }

    private track<T>(operation: Promise<T>): Promise<T> {
        this.operations.add(operation);
        void operation.then(
            () => this.operations.delete(operation),
            () => this.operations.delete(operation)
        );
        return operation;
    }

    private matches(state: AccountState, record: TwitchTokenRecord): boolean {
        return state.authorizationId === record.authorizationId &&
            state.twitchUserId === record.twitchUserId;
    }

    private stateFor(record: TwitchTokenRecord): AccountState {
        let state = this.states.get(record.streamerId);
        if (!state || !this.matches(state, record)) {
            state = {
                authorizationId: record.authorizationId,
                twitchUserId: record.twitchUserId,
                validationDueAt: 0,
                expiresAt: Date.parse(record.expiresAt),
                nextAttemptAt: 0,
                refreshResult: "not_attempted",
                recoveryNeeded: false
            };
            this.states.set(record.streamerId, state);
        }
        return state;
    }

    private async check(
        record: TwitchTokenRecord,
        state: AccountState,
        forceRefresh: boolean
    ): Promise<TwitchTokenRecord> {
        try {
            if (!this.hasScopes(record.scopes)) {
                throw new AuthorizationRequired("missing_scope");
            }
            if (!forceRefresh && !state.recoveryNeeded) {
                const startedAt = this.now();
                const validated = await this.retry(
                    () => this.options.oauth.validateToken(record.accessToken)
                ).catch(error => {
                    if (error instanceof TwitchOAuthError && error.httpStatus === 401) return null;
                    throw error;
                });
                this.requireCurrent(record, state);
                if (validated) {
                    this.verifyIdentity(validated, record);
                    if (validated.expiresIn > 0) {
                        state.expiresAt = startedAt + validated.expiresIn * 1000;
                        this.validated(state);
                        this.report(record, state, "validated");
                        return record;
                    }
                }
                state.recoveryNeeded = true;
            }
            state.recoveryNeeded = true;
            state.refreshResult = "pending";
            const staged = state.issued;
            const issued = staged && staged.expiresAt > this.now() ? staged : await this.retry(async () => {
                const startedAt = this.now();
                const tokens = await this.options.oauth.refreshTokens(
                    staged?.tokens.refreshToken ?? record.refreshToken
                );
                return { tokens, expiresAt: startedAt + tokens.expiresIn * 1000 };
            });
            this.requireCurrent(record, state);
            state.issued = issued;
            const validationStartedAt = this.now();
            const validated = await this.retry(
                () => this.options.oauth.validateToken(issued.tokens.accessToken)
            );
            this.requireCurrent(record, state);
            this.verifyIdentity(validated, record);
            if (!this.hasScopes(issued.tokens.scopes)) {
                throw new AuthorizationRequired("missing_scope");
            }
            state.expiresAt = Math.min(
                issued.expiresAt, validationStartedAt + validated.expiresIn * 1000
            );
            if (state.expiresAt <= this.now()) {
                // Keep the rotated refresh credential in memory and defer another exchange.
                issued.expiresAt = 0;
                throw new Error("Twitch issued an expired access token.");
            }
            const updated: TwitchTokenRecord = {
                ...record,
                accessToken: issued.tokens.accessToken,
                refreshToken: issued.tokens.refreshToken,
                twitchLogin: validated.login,
                scopes: validated.scopes,
                expiresAt: new Date(state.expiresAt).toISOString(),
                updatedAt: new Date(this.now()).toISOString()
            };
            if (!await this.options.tokens.replace(record, updated)) throw new AuthorizationChanged();
            this.requireCurrent(updated, state);
            delete state.issued;
            delete state.rejectedByHelix;
            state.recoveryNeeded = false;
            state.lastRefreshedAt = this.now();
            state.refreshResult = "succeeded";
            this.validated(state);
            this.report(updated, state, "refreshed");
            return updated;
        } catch (error) {
            if (error instanceof AuthorizationChanged || state.terminal) throw error;
            this.requireCurrent(record, state);
            const oauthError = error instanceof TwitchOAuthError ? error : null;
            const terminal = error instanceof AuthorizationRequired ? error.reason :
                oauthError?.reason === "invalid_refresh_token" || oauthError?.reason === "client_mismatch"
                    ? oauthError.reason : null;
            if (terminal) {
                await this.invalidate(record, state, terminal);
                throw new AuthorizationRequired(terminal);
            }
            // A rotated credential must survive validation or disk failures in this process.
            // If its access token is rejected, only the returned refresh token may be used next.
            if (state.issued && (state.issued.expiresAt <= this.now() || oauthError?.httpStatus === 401)) {
                state.issued.expiresAt = 0;
            }
            if (state.refreshResult === "pending") {
                state.refreshResult = oauthError?.retryable || state.issued ? "deferred" : "failed";
            }
            state.nextAttemptAt = this.now() + Math.max(FAILURE_COOLDOWN_MS, oauthError?.retryAfterMs ?? 0);
            this.report(record, state, "retry_scheduled", oauthError?.httpStatus);
            throw error;
        }
    }

    private validated(state: AccountState): void {
        state.lastValidatedAt = this.now();
        state.validationDueAt = state.lastValidatedAt + VALIDATION_INTERVAL_MS;
        state.nextAttemptAt = 0;
    }

    private async retry<T>(operation: () => Promise<T>): Promise<T> {
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                return await operation();
            } catch (error) {
                if (this.closed || !(error instanceof TwitchOAuthError) || !error.retryable ||
                    error.retryAfterMs > 2_000) throw error;
                await delay(Math.max(250 * 2 ** attempt, error.retryAfterMs), undefined, {
                    signal: this.controller.signal
                });
            }
        }
        return operation();
    }

    private requireCurrent(record: TwitchTokenRecord, state: AccountState): void {
        const current = this.options.tokens.get(record.streamerId);
        if (state.terminal || !current || !this.matches(state, current) ||
            current.accessToken !== record.accessToken ||
            current.refreshToken !== record.refreshToken) {
            throw new AuthorizationChanged();
        }
    }

    private hasScopes(scopes: string[]): boolean {
        return this.options.requiredScopes.every(scope => scopes.includes(scope));
    }

    private verifyIdentity(identity: TwitchValidatedUser, record: TwitchTokenRecord): void {
        if (identity.clientId !== this.options.clientId) throw new AuthorizationRequired("client_mismatch");
        if (identity.userId !== record.twitchUserId) throw new AuthorizationRequired("user_mismatch");
        if (!this.hasScopes(identity.scopes)) throw new AuthorizationRequired("missing_scope");
    }

    private async invalidate(
        record: TwitchTokenRecord,
        state: AccountState,
        reason: TerminalReason
    ): Promise<boolean> {

        // Do not discard staged credentials while the
        // coordinated quarantine transition is capturing them.
        if (
            this.options.tokens.isRevocationTransition(
                record.twitchUserId
            )
        ) {
            return false;
        }

        if (!state.terminal) {
            state.terminal = reason;
            delete state.issued;
            state.refreshResult = "reauthorization_required";
            this.report(record, state, "reauthorization_required");
            if (reason !== "authorization_revoked" && reason !== "disconnected_by_user") {
                try {
                    this.options.onAuthorizationRequired?.(record.twitchUserId, reason);
                } catch {
                    // The connection callback cannot affect token persistence.
                }
            }
        }
        state.nextAttemptAt = this.now() + FAILURE_COOLDOWN_MS;
        try {
            return await this.track(this.options.tokens.replace(record, null));
        } catch {
            this.report(record, state, "retry_scheduled");
            return false;
        }
    }

    private report(
        record: TwitchTokenRecord,
        state: AccountState,
        status: Status,
        httpStatus: number | null = null
    ): void {
        try {
            this.options.onStatus?.({
                twitchUserId: record.twitchUserId,
                streamerId: record.streamerId,
                status,
                lastValidatedAt: iso(state.lastValidatedAt),
                lastRefreshedAt: iso(state.lastRefreshedAt),
                expiresAt: iso(state.expiresAt) ?? record.expiresAt,
                refreshResult: state.refreshResult,
                reauthorizationReason: state.terminal ?? null,
                httpStatus,
                nextAttemptAt: state.nextAttemptAt ? iso(state.nextAttemptAt) : null,
                timestamp: new Date(this.now()).toISOString()
            });
        } catch {
            // Diagnostics cannot affect Twitch token maintenance.
        }
    }
}
