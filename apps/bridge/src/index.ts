import { APP_VERSION } from "./version.js";

import {
    createPrivacyRevocationHandler
} from "./services/privacy-revocation-handler.js";

import {
    loadBridgeConfig
} from "./config.js";

import {
    startOAuthRuntime,
    type OAuthRuntime
} from "./services/oauth-runtime.js";

import {
    EventSubSubscriptionManager
} from "./twitch/eventsub-subscription-manager.js";

import {
    EventSubConnectionManager
} from "./twitch/eventsub-connection-manager.js";

import { EventSubConnectionError } from "./twitch/eventsub-client.js";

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

function registerLinkedAccount(account: LinkedAccount, relink = false): void {
    if (shuttingDown) return;
    if (!gatewayRegister || !eventSubConnections) {
        linkedBeforeGateway.push(account);
        if (gatewayRegister) {
            gatewayRegister({
                channelId: account.twitchUserId,
                channelLogin: account.twitchLogin,
                displayName: account.twitchLogin,
                ownerTwitchId: account.twitchUserId
            });
        }
        return;
    }
    gatewayRegister({
        channelId: account.twitchUserId,
        channelLogin: account.twitchLogin,
        displayName: account.twitchLogin,
        ownerTwitchId: account.twitchUserId
    });

    try {
        if (relink) {
            eventSubConnections.restartAccount(account.streamerId);
        } else {
            eventSubConnections.ensureAccount(account.streamerId);
        }
    } catch (error) {
        console.error(
            "[Bridge] Could not start Twitch EventSub account:",
            describeError(error)
        );
    }
}

let subscriptionManager:
    EventSubSubscriptionManager | null = null;
let eventSubConnections:
    EventSubConnectionManager | null = null;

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
        account => registerLinkedAccount(account, true),
        (twitchUserId, reason) => {
            eventSubConnections?.markAuthorizationRequired(twitchUserId, reason);
            gatewayNotifyChatAuthorizationRevoked?.(twitchUserId);
        },
        streamerId => {
            if (!shuttingDown) eventSubConnections?.ensureAccount(streamerId);
        }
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
                lifecycle: runtime.lifecycle,

                onError(failure) {
                    console.error(JSON.stringify({
                        event: "eventsub_subscription_failed",
                        ...failure
                    }));
                    eventSubConnections?.markSubscriptionFailure(
                        failure.twitchUserId
                    );
                }
            });

        const manager = subscriptionManager;
        eventSubConnections =
            new EventSubConnectionManager({
                subscriptions: manager,
                async onNotification(
                    streamerId,
                    twitchUserId,
                    notification
                ) {
                    if (shuttingDown) return;

                    const converted =
                        convertEventSubChat(notification);

                    if (!converted) return;

                    if (
                        converted.message.channel.id !==
                        twitchUserId
                    ) {
                        console.error(JSON.stringify({
                            event: "eventsub_account_mismatch",
                            streamerId,
                            twitchUserId
                        }));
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
                onAuthorizationRevoked(twitchUserId) {
                    gatewayNotifyChatAuthorizationRevoked?.(
                        twitchUserId
                    );
                },
                onStatusChange(snapshot) {
                    console.log(JSON.stringify({ event: "eventsub_connection_status", ...snapshot }));
                },
                onError(streamerId, twitchUserId, error) {
                    console.error(JSON.stringify({
                        event: "eventsub_connection_error",
                        streamerId,
                        twitchUserId,
                        errorType: error.name,
                        ...(error instanceof EventSubConnectionError && {
                            reason: error.reason,
                            closeCode: error.closeCode
                        })
                    }));
                }
            });

        gatewaySetChatConnectionStatusHandler(twitchUserId => {
            if (!eventSubConnections) {
                throw new Error("Chat status is unavailable.");
            }
            return eventSubConnections.getChatStatus(twitchUserId);
        });
        gatewaySetChatAuthorizationDisconnectHandler(
            async twitchUserId => {
                if (!eventSubConnections) {
                    throw new Error(
                        "Chat disconnection is unavailable."
                    );
                }
                await eventSubConnections
                    .disconnectChatAuthorization(twitchUserId);
            }
        );
        gateway.setPrivacyRevocationHandler(
            createPrivacyRevocationHandler({

                tokens: runtime.tokens,

                subscriptions: manager,

                async disconnect(twitchUserId) {

                    if (!eventSubConnections) {
                        throw new Error(
                            "Chat disconnection unavailable."
                        );
                    }

                    await eventSubConnections
                        .disconnectChatAuthorization(
                            twitchUserId
                        );
                }
            })
        );

        gatewaySetChatAuthorizationSnapshotProvider(
            () => manager.getAuthorizedTwitchUserIds()
        );

        for (const streamerId of runtime.tokens.listStreamerIds()) {
            const account = runtime.tokens.get(streamerId);
            if (account) registerLinkedAccount(account);
        }
        for (const account of linkedBeforeGateway.splice(0)) {
            registerLinkedAccount(account);
        }

        if (shuttingDown) return;

        runtime.lifecycle.start();
        eventSubConnections.startAuthorizedAccounts();
        console.log(
            "[Bridge] Twitch EventSub accounts starting:",
            manager.getAuthorizedAccounts().length
        );
    } else {
        gatewaySetChatConnectionStatusHandler(() => ({
            authorized: false,
            eventSubConnected: false
        }));
        gatewaySetChatAuthorizationDisconnectHandler(async () => {
            throw new Error("Twitch OAuth runtime unavailable.");
        });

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
        eventSubConnections?.close();
        eventSubConnections = null;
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
