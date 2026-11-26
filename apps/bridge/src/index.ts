import { APP_VERSION } from "./version.js";

import {
    loadBridgeConfig
} from "./config.js";

import {
    startOAuthRuntime,
    type OAuthRuntime
} from "./services/oauth-runtime.js";

import {
    EventSubClient
} from "./twitch/eventsub-client.js";

import {
    EventSubSubscriptionManager
} from "./twitch/eventsub-subscription-manager.js";

import {
    convertEventSubChat
} from "./twitch/chat-message-converter.js";

import type {
    closeGatewayClient,
    sendChatMessage,
    registerChannel,
    setChatAuthorizationHandler,
    setChatConnectionStatusHandler,
    setChatAuthorizationDisconnectHandler,
    setChatAuthorizationSnapshotProvider,
    notifyChatAuthorizationRevoked
} from "./services/gateway-client.js";

let oauthRuntime: OAuthRuntime | null = null;

let gatewayClose:
    typeof closeGatewayClient | null = null;

let gatewaySend:
    typeof sendChatMessage | null = null;

let gatewayRegister:
    typeof registerChannel | null = null;

let gatewaySetChatAuthorizationHandler:
    typeof setChatAuthorizationHandler | null = null;
let gatewaySetChatConnectionStatusHandler:
    typeof setChatConnectionStatusHandler | null = null;
let gatewaySetChatAuthorizationDisconnectHandler:
    typeof setChatAuthorizationDisconnectHandler | null = null;
let gatewaySetChatAuthorizationSnapshotProvider:
    typeof setChatAuthorizationSnapshotProvider | null = null;
let gatewayNotifyChatAuthorizationRevoked:
    typeof notifyChatAuthorizationRevoked | null = null;

type LinkedAccount = {
    streamerId: string;
    twitchUserId: string;
    twitchLogin: string;
};

const linkedBeforeGateway: LinkedAccount[] = [];

function registerLinkedAccount(account: LinkedAccount): void {
    if (shuttingDown) return;
    if (!gatewayRegister) {
        linkedBeforeGateway.push(account);
        return;
    }
    gatewayRegister({
        channelId: account.twitchUserId,
        channelLogin: account.twitchLogin,
        displayName: account.twitchLogin,
        ownerTwitchId: account.twitchUserId
    });

    const manager = subscriptionManager;
    if (manager) {
        void manager.onAccountLinked(account.streamerId).catch(() => {
            console.error(
                "[Bridge] New Twitch chat subscription could not be registered."
            );
        });
    }
}

let eventSubClient: EventSubClient | null = null;

let subscriptionManager:
    EventSubSubscriptionManager | null = null;

let shuttingDown = false;
let startupFailed = false;

let shutdownPromise: Promise<void> | null = null;
let startupPromise: Promise<void>;

const testShutdownEnabled =
    process.env.NODE_ENV === "test" &&
    process.env.BRIDGE_TEST_SHUTDOWN_STDIN === "true";

function describeError(error: unknown): string {
    return error instanceof Error
        ? error.message
        : "Unknown error";
}

async function main(): Promise<void> {
    const config = loadBridgeConfig();

    if (shuttingDown) {
        return;
    }

    oauthRuntime = await startOAuthRuntime(
        config.oauth,
        registerLinkedAccount
    );

    if (shuttingDown) {
        return;
    }

    const gateway = await import(
        "./services/gateway-client.js"
    );

    gatewayClose = gateway.closeGatewayClient;
    gatewaySend = gateway.sendChatMessage;
    gatewayRegister = gateway.registerChannel;
    gatewaySetChatAuthorizationHandler =
        gateway.setChatAuthorizationHandler;
    gatewaySetChatConnectionStatusHandler =
        gateway.setChatConnectionStatusHandler;
    gatewaySetChatAuthorizationDisconnectHandler =
        gateway.setChatAuthorizationDisconnectHandler;
    gatewaySetChatAuthorizationSnapshotProvider =
        gateway.setChatAuthorizationSnapshotProvider;
    gatewayNotifyChatAuthorizationRevoked =
        gateway.notifyChatAuthorizationRevoked;
    gatewaySetChatAuthorizationHandler(async twitchUserId => {
        if (!oauthRuntime) {
            throw new Error("OAuth runtime unavailable.");
        }
        return oauthRuntime.createChatAuthorization(twitchUserId);
    });
    gatewaySetChatConnectionStatusHandler(twitchUserId => {
        if (!subscriptionManager) {
            throw new Error("Chat status is unavailable.");
        }
        return subscriptionManager.getChatStatus(
            twitchUserId,
            eventSubClient?.isConnected() ?? false
        );
    });
    gatewaySetChatAuthorizationDisconnectHandler(async twitchUserId => {
        if (!subscriptionManager) {
            throw new Error("Chat disconnection is unavailable.");
        }
        await subscriptionManager.disconnectChatAuthorization(
            twitchUserId
        );
    });

    if (oauthRuntime) {
        for (const streamerId of oauthRuntime.tokens.listStreamerIds()) {
            const account = oauthRuntime.tokens.get(streamerId);
            if (account) registerLinkedAccount(account);
        }
    }
    for (const account of linkedBeforeGateway.splice(0)) {
        registerLinkedAccount(account);
    }

    if (shuttingDown) {
        return;
    }

    if (oauthRuntime) {
        if (!config.oauth.clientId) {
            throw new Error(
                "Twitch client ID is missing."
            );
        }

        const runtime = oauthRuntime;

        subscriptionManager =
            new EventSubSubscriptionManager({
                clientId: config.oauth.clientId,
                tokens: runtime.tokens,
                oauth: runtime.oauth,

                onError(streamerId, error) {
                    console.error(
                        `[Bridge] Subscription error for ${streamerId}:`,
                        error.message
                    );
                }
            });

        const manager = subscriptionManager;
        gatewaySetChatAuthorizationSnapshotProvider(
            () => manager.getAuthorizedTwitchUserIds()
        );

        eventSubClient = new EventSubClient({
            async onWelcome(
                sessionId,
                reconnect
            ) {
                if (shuttingDown) {
                    return;
                }

                console.log(
                    "[Bridge] Twitch EventSub welcome:",
                    reconnect
                        ? "handover"
                        : "new session"
                );

                await manager.onSessionWelcome(
                    sessionId,
                    reconnect
                );
            },

            async onNotification(notification) {
                if (shuttingDown) {
                    return;
                }

                if (!manager.isSubscriptionActive(
                    notification.payload.subscription.id
                )) {
                    return;
                }

                const converted =
                    convertEventSubChat(
                        notification
                    );

                if (!converted) {
                    return;
                }

                if (!gatewaySend) {
                    throw new Error(
                        "Gateway sender unavailable."
                    );
                }

                console.log(
                    "[Bridge] Twitch chat received:",
                    converted.eventSubMessageId
                );

                await gatewaySend(converted);

                console.log(
                    "[Bridge] Twitch chat acknowledged:",
                    converted.eventSubMessageId
                );
            },

            async onRevocation(message) {
                console.warn(
                    "[Bridge] Twitch subscription revoked:",
                    message.payload.subscription.id,
                    message.payload.subscription.status
                );
                const revokedTwitchUserId =
                    await manager.handleRevocation(
                    message.payload.subscription.id,
                    message.payload.subscription.status
                );
                if (revokedTwitchUserId) {
                    gatewayNotifyChatAuthorizationRevoked?.(
                        revokedTwitchUserId
                    );
                }
            },

            onError(error) {
                if (!shuttingDown) {
                    console.error(
                        "[Bridge] EventSub error:",
                        error.message
                    );
                }
            }
        });

        if (!shuttingDown) {
            eventSubClient.start();

            console.log(
                "[Bridge] Twitch EventSub started."
            );

            console.log(
                "[Bridge] Stored Twitch streamers:",
                runtime.tokens.listStreamerIds().length
            );
        }
    } else {
        console.log(
            "[Bridge] Twitch EventSub inactive because OAuth is disabled."
        );
    }

    console.log(
        `[HKC StreamConnect] Bridge v${APP_VERSION} gestartet.`
    );
}

async function shutdownInternal(
    reason: string
): Promise<void> {
    console.log(
        `[Bridge] Shutdown requested: ${reason}`
    );

    try {
        await startupPromise;
    } catch {
        startupFailed = true;
    }

    let cleanupFailed = false;

    try {
        eventSubClient?.stop();
        eventSubClient = null;
    } catch (error) {
        cleanupFailed = true;

        console.error(
            "[Bridge] EventSub shutdown failed:",
            describeError(error)
        );
    }

    try {
        if (subscriptionManager) {
            await subscriptionManager.close();
            subscriptionManager = null;
        }
    } catch (error) {
        cleanupFailed = true;

        console.error(
            "[Bridge] Subscription shutdown failed:",
            describeError(error)
        );
    }

    try {
        if (gatewayClose) {
            await gatewayClose();
        }
    } catch (error) {
        cleanupFailed = true;

        console.error(
            "[Bridge] Gateway shutdown failed:",
            describeError(error)
        );
    }

    gatewaySend = null;
    gatewayRegister = null;
    gatewaySetChatAuthorizationHandler?.(null);
    gatewaySetChatAuthorizationHandler = null;
    gatewaySetChatConnectionStatusHandler?.(null);
    gatewaySetChatConnectionStatusHandler = null;
    gatewaySetChatAuthorizationDisconnectHandler?.(null);
    gatewaySetChatAuthorizationDisconnectHandler = null;
    gatewaySetChatAuthorizationSnapshotProvider?.(null);
    gatewaySetChatAuthorizationSnapshotProvider = null;
    gatewayNotifyChatAuthorizationRevoked = null;
    linkedBeforeGateway.length = 0;

    try {
        if (oauthRuntime) {
            await oauthRuntime.close();
            oauthRuntime = null;
        }
    } catch (error) {
        cleanupFailed = true;

        console.error(
            "[Bridge] OAuth shutdown failed:",
            describeError(error)
        );
    }

    if (testShutdownEnabled) {
        process.stdin.pause();
    }

    process.exitCode =
        startupFailed || cleanupFailed ? 1 : 0;

    console.log(
        cleanupFailed
            ? "[Bridge] Shutdown completed with errors."
            : "[Bridge] Shutdown completed."
    );
}

function shutdown(reason: string): Promise<void> {
    if (shutdownPromise) {
        return shutdownPromise;
    }

    shuttingDown = true;

    shutdownPromise = shutdownInternal(
        reason
    );

    return shutdownPromise;
}

process.once("SIGINT", () => {
    void shutdown("SIGINT");
});

process.once("SIGTERM", () => {
    void shutdown("SIGTERM");
});

if (testShutdownEnabled) {
    process.stdin.setEncoding("utf8");

    let inputBuffer = "";

    process.stdin.on(
        "data",
        (chunk: string) => {
            inputBuffer += chunk;

            if (inputBuffer.length > 4096) {
                inputBuffer = "";
                return;
            }

            let newlineIndex: number;

            while (
                (
                    newlineIndex =
                    inputBuffer.indexOf("\n")
                ) >= 0
            ) {
                const command =
                    inputBuffer
                        .slice(0, newlineIndex)
                        .trim();

                inputBuffer =
                    inputBuffer.slice(
                        newlineIndex + 1
                    );

                if (command === "shutdown") {
                    void shutdown(
                        "test stdin command"
                    );
                    return;
                }
            }
        }
    );

    process.stdin.resume();
}

startupPromise = main();

void startupPromise.catch(error => {
    startupFailed = true;

    console.error(
        "[Bridge] Startup failed:",
        describeError(error)
    );

    void shutdown("startup failure");
});
