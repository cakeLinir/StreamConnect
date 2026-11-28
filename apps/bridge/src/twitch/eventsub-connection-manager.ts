import {
    EventSubClient,
    type EventSubClientOptions,
    type EventSubClientState
} from "./eventsub-client.js";

import type {
    EventSubNotification,
    EventSubRevocation
} from "./eventsub-validation.js";

import type {
    EventSubSubscriptionManager
} from "./eventsub-subscription-manager.js";

const MAX_CONCURRENT_STARTS = 2;
const MAX_RECOVERY_ATTEMPTS = 3;
const RECOVERY_DELAY_MS = 5000;
const STATUS_REPORT_INTERVAL_MS = 5 * 60 * 1000;
const MAX_TIMER_DELAY_MS = 2_147_000_000;

export type EventSubAccountStatus =
    | "authorized_not_connected"
    | "connecting"
    | "connected"
    | "reconnecting"
    | "subscription_failed"
    | "revoked";

export interface EventSubClientLike {
    start(): void;
    stop(): void;
    isConnected(): boolean;
}

export interface EventSubAccountSnapshot {
    streamerId: string;
    twitchUserId: string;
    status: EventSubAccountStatus;
    lastEventAt: string | null;
    authorizationRequiredReason: string | null;
    connected: boolean;
    timestamp: string;
}

export interface EventSubConnectionManagerOptions {
    subscriptions: EventSubSubscriptionManager;
    createClient?: (
        streamerId: string,
        options: EventSubClientOptions
    ) => EventSubClientLike;
    onNotification(
        streamerId: string,
        twitchUserId: string,
        notification: EventSubNotification
    ): Promise<void> | void;
    onAuthorizationRevoked?(
        twitchUserId: string
    ): Promise<void> | void;
    onStatusChange?(snapshot: EventSubAccountSnapshot): void;
    onError?(
        streamerId: string,
        twitchUserId: string,
        error: Error
    ): void;
}

interface ManagedAccount extends Omit<EventSubAccountSnapshot, "connected" | "timestamp"> {
    client: EventSubClientLike | null;
    startPending: boolean;
    generation: number;
    subscriptionFailed: boolean;
    recoveryAttempts: number;
    recoveryTimer: ReturnType<typeof setTimeout> | null;
}

export class EventSubConnectionManager {
    private readonly options: EventSubConnectionManagerOptions;

    private readonly entries =
        new Map<string, ManagedAccount>();

    private readonly pendingStarts: ManagedAccount[] = [];

    private concurrentStarts = 0;
    private closed = false;
    private readonly statusTimer: ReturnType<typeof setInterval> | null;

    constructor(options: EventSubConnectionManagerOptions) {
        this.options = options;
        this.statusTimer = options.onStatusChange
            ? setInterval(() => {
                for (const account of this.entries.values()) {
                    this.reportStatus(account);
                }
            }, STATUS_REPORT_INTERVAL_MS).unref()
            : null;
    }

    private requireOpen(): void {
        if (this.closed) {
            throw new Error(
                "EventSub connection manager is closed."
            );
        }
    }

    startAuthorizedAccounts(): void {
        this.requireOpen();

        for (const account of this.options.subscriptions.getAuthorizedAccounts()) {
            this.ensureAccount(account.streamerId);
        }
    }

    ensureAccount(streamerId: string): void {
        this.requireOpen();

        const identity =
            this.options.subscriptions.getAccountIdentity(streamerId);

        if (!identity) {
            throw new Error(
                "Authorized Twitch account is unavailable."
            );
        }

        let account = this.entries.get(identity.twitchUserId);
        if (account) {
            if (account.streamerId !== streamerId) {
                throw new Error(
                    "Twitch user is already assigned to another streamer."
                );
            }

            if (
                account.status === "connecting" ||
                account.status === "connected" ||
                account.status === "reconnecting" ||
                account.startPending ||
                account.recoveryTimer !== null ||
                this.pendingStarts.includes(account)
            ) {
                return;
            }

            if (account.status === "revoked") {
                account.recoveryAttempts = 0;
                account.authorizationRequiredReason = null;
            }
            this.setStatus(account, "authorized_not_connected");
            account.subscriptionFailed = false;
        } else {
            account = {
                ...identity,
                status: "authorized_not_connected",
                lastEventAt: null,
                authorizationRequiredReason: null,
                client: null,
                startPending: false,
                generation: 0,
                subscriptionFailed: false,
                recoveryAttempts: 0,
                recoveryTimer: null
            };
            this.entries.set(identity.twitchUserId, account);
        }

        this.pendingStarts.push(account);
        this.pumpStarts();
    }

    restartAccount(streamerId: string): void {
        this.requireOpen();

        const identity = this.options.subscriptions.getAccountIdentity(streamerId);
        const account = identity && this.entries.get(identity.twitchUserId);
        if (account?.streamerId === streamerId) {
            this.stopAccount(account);
            account.authorizationRequiredReason = null;
            account.recoveryAttempts = 0;
            this.setStatus(account, "authorized_not_connected");
        }

        this.ensureAccount(streamerId);
    }

    private pumpStarts(): void {
        while (
            !this.closed &&
            this.pendingStarts.length > 0 &&
            this.concurrentStarts < MAX_CONCURRENT_STARTS
        ) {
            const account = this.pendingStarts.shift()!;
            if (
                this.entries.get(account.twitchUserId) !== account ||
                account.status === "revoked"
            ) {
                continue;
            }

            account.startPending = true;
            this.concurrentStarts++;
            const generation = ++account.generation;
            this.setStatus(account, "connecting");

            void this.startAccount(account, generation);
        }
    }

    private async startAccount(
        account: ManagedAccount,
        generation: number
    ): Promise<void> {
        if (generation !== account.generation) return;

        try {
            await this.options.subscriptions.prepareAccount(
                account.streamerId
            );

            if (
                this.closed ||
                generation !== account.generation ||
                account.status === "revoked"
            ) {
                return;
            }

            account.client = this.createClient(account, generation);
            account.client.start();
        } catch (error) {
            if (
                this.closed ||
                generation !== account.generation ||
                account.status === "revoked"
            ) {
                return;
            }

            this.reportError(account, error);
            account.subscriptionFailed = true;
            this.setStatus(account, "subscription_failed");
            this.releaseStart(account);
            this.scheduleRecovery(account, this.getRetryAfterMs(error));
            this.pumpStarts();
        }
    }

    private createClient(
        account: ManagedAccount,
        generation: number
    ): EventSubClientLike {
        const thisManager = this;
        const isCurrent = () => !this.closed && generation === account.generation;
        const options: EventSubClientOptions = {
            async onWelcome(sessionId, handover) {
                if (!isCurrent()) return;
                await thisManager.options.subscriptions.onSessionWelcome(
                    account.streamerId,
                    sessionId,
                    handover
                );
            },
            async onNotification(notification) {
                if (
                    !isCurrent() ||
                    !thisManager.options.subscriptions.isSubscriptionActive(
                        notification.payload.subscription.id,
                        account.streamerId
                    )
                ) {
                    return;
                }
                thisManager.recordEvent(account);
                await thisManager.options.onNotification(
                    account.streamerId,
                    account.twitchUserId,
                    notification
                );
            },
            async onRevocation(message) {
                if (isCurrent()) {
                    await thisManager.handleRevocation(account, generation, message);
                }
            },
            onConnectionStateChange(connected) {
                if (!connected && isCurrent() && account.status === "reconnecting") {
                    thisManager.reportStatus(account);
                }
            },
            onStateChange(state, retryAfterMs) {
                if (isCurrent()) {
                    thisManager.handleStateChange(account, state, retryAfterMs);
                }
            },
            onError(error) {
                if (isCurrent()) thisManager.reportError(account, error);
            }
        };

        return this.options.createClient
            ? this.options.createClient(account.streamerId, options)
            : new EventSubClient(options);
    }

    private handleStateChange(
        account: ManagedAccount,
        state: EventSubClientState,
        retryAfterMs?: number
    ): void {
        if (
            this.closed ||
            account.status === "revoked" ||
            this.entries.get(account.twitchUserId) !== account
        ) {
            return;
        }

        if (state === "stopped") return;

        if (state === "connected") {
            account.recoveryAttempts = 0;
            this.setStatus(account, "connected");
            account.subscriptionFailed = false;
            this.releaseStart(account);
            this.pumpStarts();
            return;
        }

        if (state === "connecting") {
            this.setStatus(account, "connecting");
            return;
        }

        if (state === "reconnecting") {
            this.setStatus(account, "reconnecting");
            this.releaseStart(account);
            this.pumpStarts();
            return;
        }

        this.setStatus(account, account.subscriptionFailed
            ? "subscription_failed"
            : "authorized_not_connected");
        this.releaseStart(account);
        this.scheduleRecovery(account, retryAfterMs);
        this.pumpStarts();
    }

    private async handleRevocation(
        account: ManagedAccount,
        generation: number,
        message: EventSubRevocation
    ): Promise<void> {
        const result =
            await this.options.subscriptions.handleRevocation(
                account.streamerId,
                message.payload.subscription.id,
                message.payload.subscription.status
            );

        if (!result || generation !== account.generation) return;

        this.recordEvent(account);
        if (result.authorizationRevoked) {
            this.markAuthorizationRequired(
                account.twitchUserId,
                "authorization_revoked"
            );
        } else {
            this.stopAccount(account);
            this.setStatus(account, "subscription_failed");
            this.pumpStarts();
        }

        if (result.authorizationRevoked) {
            await this.options.onAuthorizationRevoked?.(
                result.twitchUserId
            );
        }
    }

    private getRetryAfterMs(error: unknown): number {
        return typeof error === "object" &&
            error !== null &&
            "retryAfterMs" in error &&
            typeof error.retryAfterMs === "number" &&
            Number.isFinite(error.retryAfterMs)
            ? error.retryAfterMs
            : 0;
    }

    private scheduleRecovery(account: ManagedAccount, retryAfterMs = 0): void {
        if (
            this.closed ||
            account.recoveryTimer ||
            account.status === "revoked" ||
            account.recoveryAttempts >= MAX_RECOVERY_ATTEMPTS
        ) {
            return;
        }

        const delay = Math.min(MAX_TIMER_DELAY_MS, Math.max(
            RECOVERY_DELAY_MS * 3 ** account.recoveryAttempts++,
            retryAfterMs
        ));

        account.recoveryTimer = setTimeout(() => {
            account.recoveryTimer = null;
            if (this.closed || account.status === "revoked") return;
            this.pendingStarts.push(account);
            this.pumpStarts();
        }, delay).unref();
    }

    private setStatus(account: ManagedAccount, status: EventSubAccountStatus): void {
        if (account.status === status) return;
        account.status = status;
        this.reportStatus(account);
    }

    private recordEvent(account: ManagedAccount): void {
        const first = account.lastEventAt === null;
        account.lastEventAt = new Date().toISOString();
        if (first) this.reportStatus(account);
    }

    private snapshot(account: ManagedAccount): EventSubAccountSnapshot {
        return {
            streamerId: account.streamerId,
            twitchUserId: account.twitchUserId,
            status: account.status,
            lastEventAt: account.lastEventAt,
            authorizationRequiredReason: account.authorizationRequiredReason,
            connected: account.client?.isConnected() === true,
            timestamp: new Date().toISOString()
        };
    }

    private reportStatus(account: ManagedAccount): void {
        try {
            this.options.onStatusChange?.(this.snapshot(account));
        } catch {
            // Diagnostics must not interrupt another account's connection.
        }
    }

    private reportError(
        account: ManagedAccount,
        error: unknown
    ): void {
        const normalized = error instanceof Error
            ? error
            : new Error("Unknown EventSub connection error.");

        try {
            this.options.onError?.(
                account.streamerId,
                account.twitchUserId,
                normalized
            );
        } catch {
            // Diagnostics must not interrupt another account's connection.
        }
    }

    markSubscriptionFailure(twitchUserId: string): void {
        const account = this.entries.get(twitchUserId);
        if (!account || account.status === "revoked") return;

        account.subscriptionFailed = true;
        if (account.status !== "connected") {
            this.setStatus(account, "subscription_failed");
        }
    }

    getStatus(twitchUserId: string): EventSubAccountStatus {
        const account = this.entries.get(twitchUserId);
        if (account) return account.status;

        return this.options.subscriptions
            .getAuthorizedAccounts()
            .some(item => item.twitchUserId === twitchUserId)
            ? "authorized_not_connected"
            : "revoked";
    }

    getSnapshot(): EventSubAccountSnapshot[] {
        return [...this.entries.values()].map(account => this.snapshot(account));
    }

    getChatStatus(twitchUserId: string): {
        authorized: boolean;
        eventSubConnected: boolean;
    } {
        const account = this.entries.get(twitchUserId);
        return this.options.subscriptions.getChatStatus(
            twitchUserId,
            account?.client?.isConnected() === true
        );
    }

    markAuthorizationRequired(twitchUserId: string, reason: string): void {
        const account = this.entries.get(twitchUserId);
        if (!account) return;

        this.stopAccount(account);
        account.authorizationRequiredReason = reason;
        this.setStatus(account, "revoked");
        this.pumpStarts();
    }

    async disconnectChatAuthorization(
        twitchUserId: string
    ): Promise<void> {
        this.requireOpen();

        this.markAuthorizationRequired(twitchUserId, "disconnected_by_user");

        try {
            await this.options.subscriptions
                .disconnectChatAuthorization(twitchUserId);
        } finally {
            this.pumpStarts();
        }
    }

    private stopAccount(account: ManagedAccount): void {
        account.generation++;
        this.removePendingStart(account);
        if (account.recoveryTimer) {
            clearTimeout(account.recoveryTimer);
            account.recoveryTimer = null;
        }
        account.client?.stop();
        account.client = null;
        this.releaseStart(account);
    }

    private removePendingStart(account: ManagedAccount): void {
        const index = this.pendingStarts.indexOf(account);
        if (index >= 0) this.pendingStarts.splice(index, 1);
    }

    private releaseStart(account: ManagedAccount): void {
        if (!account.startPending) return;
        account.startPending = false;
        this.concurrentStarts = Math.max(
            0,
            this.concurrentStarts - 1
        );
    }

    close(): void {
        if (this.closed) return;
        this.closed = true;
        if (this.statusTimer) clearInterval(this.statusTimer);
        this.pendingStarts.length = 0;

        for (const account of this.entries.values()) {
            this.stopAccount(account);
            if (account.status !== "revoked") {
                this.setStatus(account, "authorized_not_connected");
            }
        }

        this.concurrentStarts = 0;
    }
}
