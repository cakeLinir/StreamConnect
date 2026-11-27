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
    onError?(
        streamerId: string,
        twitchUserId: string,
        error: Error
    ): void;
}

interface ManagedAccount extends EventSubAccountSnapshot {
    client: EventSubClientLike | null;
    startPending: boolean;
    subscriptionFailed: boolean;
}

export class EventSubConnectionManager {
    private readonly options: EventSubConnectionManagerOptions;

    private readonly entries =
        new Map<string, ManagedAccount>();

    private readonly pendingStarts: ManagedAccount[] = [];

    private concurrentStarts = 0;
    private closed = false;

    constructor(options: EventSubConnectionManagerOptions) {
        this.options = options;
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
                this.pendingStarts.includes(account)
            ) {
                return;
            }

            account.status = "authorized_not_connected";
            account.subscriptionFailed = false;
        } else {
            account = {
                ...identity,
                status: "authorized_not_connected",
                client: null,
                startPending: false,
                subscriptionFailed: false
            };
            this.entries.set(identity.twitchUserId, account);
        }

        this.pendingStarts.push(account);
        this.pumpStarts();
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
            account.status = "connecting";
            this.concurrentStarts++;

            void this.startAccount(account);
        }
    }

    private async startAccount(account: ManagedAccount): Promise<void> {
        try {
            await this.options.subscriptions.prepareAccount(
                account.streamerId
            );

            if (
                this.closed ||
                this.entries.get(account.twitchUserId) !== account ||
                account.status === "revoked"
            ) {
                return;
            }

            if (!account.client) {
                account.client = this.createClient(account);
            }
            account.client.start();
        } catch (error) {
            if (
                this.closed ||
                this.entries.get(account.twitchUserId) !== account ||
                account.status === "revoked"
            ) {
                return;
            }

            this.reportError(account, error);
            account.status = "subscription_failed";
            account.subscriptionFailed = true;
            this.releaseStart(account);
            this.pumpStarts();
        }
    }

    private createClient(account: ManagedAccount): EventSubClientLike {
        const thisManager = this;
        const options: EventSubClientOptions = {
            async onWelcome(sessionId, handover) {
                await thisManager.options.subscriptions.onSessionWelcome(
                    account.streamerId,
                    sessionId,
                    handover
                );
            },
            async onNotification(notification) {
                if (
                    !thisManager.options.subscriptions.isSubscriptionActive(
                        notification.payload.subscription.id,
                        account.streamerId
                    )
                ) {
                    return;
                }
                await thisManager.options.onNotification(
                    account.streamerId,
                    account.twitchUserId,
                    notification
                );
            },
            async onRevocation(message) {
                await thisManager.handleRevocation(account, message);
            },
            onStateChange(state) {
                thisManager.handleStateChange(account, state);
            },
            onError(error) {
                thisManager.reportError(account, error);
            }
        };

        return this.options.createClient
            ? this.options.createClient(account.streamerId, options)
            : new EventSubClient(options);
    }

    private handleStateChange(
        account: ManagedAccount,
        state: EventSubClientState
    ): void {
        if (
            this.closed ||
            this.entries.get(account.twitchUserId) !== account
        ) {
            return;
        }

        if (state === "stopped") return;

        if (state === "connected") {
            account.status = "connected";
            account.subscriptionFailed = false;
            this.releaseStart(account);
            this.pumpStarts();
            return;
        }

        if (state === "connecting") {
            account.status = "connecting";
            return;
        }

        if (state === "reconnecting") {
            account.status = "reconnecting";
            this.releaseStart(account);
            this.pumpStarts();
            return;
        }

        account.status = account.subscriptionFailed
            ? "subscription_failed"
            : "authorized_not_connected";
        this.releaseStart(account);
        this.pumpStarts();
    }

    private async handleRevocation(
        account: ManagedAccount,
        message: EventSubRevocation
    ): Promise<void> {
        const result =
            await this.options.subscriptions.handleRevocation(
                account.streamerId,
                message.payload.subscription.id,
                message.payload.subscription.status
            );

        if (!result) return;

        if (result.authorizationRevoked) {
            account.status = "revoked";
        } else {
            account.status = "subscription_failed";
        }

        account.client?.stop();
        this.releaseStart(account);
        this.pumpStarts();

        if (result.authorizationRevoked) {
            await this.options.onAuthorizationRevoked?.(
                result.twitchUserId
            );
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
            account.status = "subscription_failed";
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
        return [...this.entries.values()].map(account => ({
            streamerId: account.streamerId,
            twitchUserId: account.twitchUserId,
            status: account.status
        }));
    }

    getChatStatus(twitchUserId: string): {
        authorized: boolean;
        eventSubConnected: boolean;
    } {
        const account = this.entries.get(twitchUserId);
        return this.options.subscriptions.getChatStatus(
            twitchUserId,
            account?.status === "connected" &&
                account.client?.isConnected() === true
        );
    }

    async disconnectChatAuthorization(
        twitchUserId: string
    ): Promise<void> {
        this.requireOpen();

        const account = this.entries.get(twitchUserId);
        if (account) {
            this.removePendingStart(account);
            account.client?.stop();
            account.status = "revoked";
            this.releaseStart(account);
        }

        try {
            await this.options.subscriptions
                .disconnectChatAuthorization(twitchUserId);
        } finally {
            this.pumpStarts();
        }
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
        this.pendingStarts.length = 0;

        for (const account of this.entries.values()) {
            account.client?.stop();
            account.status = "authorized_not_connected";
            account.startPending = false;
        }

        this.concurrentStarts = 0;
    }
}
