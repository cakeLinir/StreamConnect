import {
    readBetaAllowedDeviceIds
} from "./auth/beta-access-policy.js";

import { APP_VERSION } from "./version.js";
import {
    readHudResourcePolicy
} from "./resource-policy.js";
import {
    RetentionService,
    readRetentionPolicy
} from "./messaging/retention-service.js";
import { DeviceStore } from "./auth/device-store.js";
import { DevicePairingStore } from "./auth/device-pairing-store.js";
import { startDeviceAuthHttpServer } from "./auth/device-auth-http-server.js";


import {
    startBridgeServer,
    type GatewayRuntime
} from "./connections/bridge-server.js";

import {
    startHudServer
} from "./connections/hud-server.js";

import {
    HudTicketStore
} from "./auth/hud-ticket-store.js";

import {
    ChannelAuthorizationStore
} from "./auth/channel-authorization-store.js";

import {
    DeliveryStore
} from "./messaging/delivery-store.js";

import {
    HudFilterStore
} from "./filters/hud-filter-store.js";

import { startLocalAdminServer } from "./admin/local-admin-server.js";
import { ChannelRegistryStore } from "./auth/channel-registry-store.js";

import { OwnerOAuthStateStore } from "./auth/owner-oauth-state-store.js";
import { OwnerSessionStore } from "./auth/owner-session-store.js";
import { OwnerTwitchClient } from "./auth/owner-twitch-client.js";
import { startOwnerHttpServer } from "./auth/owner-http-server.js";

interface ApplicationRuntime {
    close(): Promise<void>;
}

let runtime: ApplicationRuntime | null = null;
let startupPromise: Promise<void>;
let shutdownPromise: Promise<void> | null = null;

let shuttingDown = false;
let startupFailed = false;

const testShutdownEnabled =
    process.env.NODE_ENV === "test" &&
    process.env.GATEWAY_TEST_SHUTDOWN_STDIN === "true";

function hudPort(): number {
    const raw = process.env.GATEWAY_HUD_PORT ?? "3004";

    if (!/^\d+$/.test(raw)) {
        throw new Error("Invalid GATEWAY_HUD_PORT.");
    }

    const port = Number(raw);

    if (
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535
    ) {
        throw new Error("Invalid GATEWAY_HUD_PORT.");
    }

    return port;
}

function ownerHttpConfig(): {
    port: number;
    publicOrigin: string;
    redirectUri: string;
    clientId: string;
    clientSecret: string;
} | null {
    const names = [
        "GATEWAY_OWNER_PORT",
        "GATEWAY_OWNER_PUBLIC_ORIGIN",
        "GATEWAY_OWNER_REDIRECT_URI",
        "GATEWAY_OWNER_TWITCH_CLIENT_ID",
        "GATEWAY_OWNER_TWITCH_CLIENT_SECRET"
    ] as const;

    const present = names.filter(
        name => process.env[name] !== undefined
    );

    if (present.length === 0) {
        return null;
    }

    if (
        present.length !== names.length ||
        names.some(name => !process.env[name]?.trim())
    ) {
        throw new Error("Incomplete GATEWAY_OWNER configuration.");
    }

    const portRaw = process.env.GATEWAY_OWNER_PORT!;

    if (!/^[0-9]+$/.test(portRaw)) {
        throw new Error("Invalid GATEWAY_OWNER_PORT.");
    }

    const port = Number(portRaw);

    if (
        !Number.isSafeInteger(port) ||
        port < 1 ||
        port > 65535
    ) {
        throw new Error("Invalid GATEWAY_OWNER_PORT.");
    }

    const publicOrigin = process.env.GATEWAY_OWNER_PUBLIC_ORIGIN!;
    const redirectUri = process.env.GATEWAY_OWNER_REDIRECT_URI!;

    const origin = new URL(publicOrigin);
    const redirect = new URL(redirectUri);
    const localDevelopment =
        process.env.NODE_ENV !== "production" &&
        origin.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(origin.hostname);

    if (
        (origin.protocol !== "https:" && !localDevelopment) ||
        origin.username ||
        origin.password ||
        origin.search ||
        origin.hash ||
        origin.pathname !== "/" ||
        origin.origin !== publicOrigin ||
        redirect.origin !== origin.origin ||
        redirect.pathname !== "/auth/twitch/callback" ||
        redirect.search ||
        redirect.hash
    ) {
        throw new Error("Invalid GATEWAY_OWNER public URLs.");
    }

    return {
        port,
        publicOrigin,
        redirectUri,
        clientId: process.env.GATEWAY_OWNER_TWITCH_CLIENT_ID!,
        clientSecret: process.env.GATEWAY_OWNER_TWITCH_CLIENT_SECRET!
    };
}

async function main(): Promise<void> {

    const betaSeed = readBetaAllowedDeviceIds();

    let betaAllowedDeviceIds:
        Pick<ReadonlySet<string>, "has" | "size"> | undefined =
            betaSeed;

    if (betaAllowedDeviceIds !== undefined) {

        if (!process.env.GATEWAY_DEVICE_AUTH_PORT) {
            throw new Error(
                "Beta mode requires device authentication."
            );
        }

        // Effective admission count is logged after database initialization.
    }
    let devices: DeviceStore | undefined;
    let devicePairing: DevicePairingStore | undefined;

    const pairingFlag =
        process.env.GATEWAY_ENABLE_DEVICE_PAIRING;

    if (
        pairingFlag !== undefined &&
        pairingFlag !== "true" &&
        pairingFlag !== "false"
    ) {
        throw new Error(
            "Invalid GATEWAY_ENABLE_DEVICE_PAIRING value."
        );
    }

    const pairingRequested = pairingFlag === "true";

    const ownerConfig = ownerHttpConfig();

    if (pairingRequested) {

        if (
            process.env.NODE_ENV !== "test" &&
            process.env.NODE_ENV !== "production"
        ) {
            throw new Error(
                "Device pairing requires test or production mode."
            );
        }

        if (!ownerConfig) {
            throw new Error(
                "Device pairing requires owner authentication."
            );
        }

        const deviceAuthPortRaw =
            process.env.GATEWAY_DEVICE_AUTH_PORT;

        if (
            !deviceAuthPortRaw ||
            !/^\d+$/.test(deviceAuthPortRaw) ||
            !Number.isInteger(Number(deviceAuthPortRaw)) ||
            Number(deviceAuthPortRaw) < 1 ||
            Number(deviceAuthPortRaw) > 65535
        ) {
            throw new Error(
                "Device pairing requires a valid device authentication port."
            );
        }

        if (
            process.env.NODE_ENV === "production" &&
            new URL(ownerConfig.publicOrigin).protocol !== "https:"
        ) {
            throw new Error(
                "Production device pairing requires HTTPS owner authentication."
            );
        }
    }
    let deviceAuth: Awaited<
        ReturnType<typeof startDeviceAuthHttpServer>
    > | undefined;
    if (shuttingDown) {
        return;
    }

    const databasePath =
        process.env.GATEWAY_DATABASE_PATH ??
        "./data/gateway.sqlite";

    const port = hudPort();
    const retentionPolicy = readRetentionPolicy();
    const hudResourcePolicy = readHudResourcePolicy();

    console.log(
        "[Gateway] HUD resource policy loaded:",
        JSON.stringify(hudResourcePolicy)
    );

    let bridge: GatewayRuntime | null = null;
    let authorizations: ChannelAuthorizationStore | null = null;
    let deliveries: DeliveryStore | null = null;
    let retention: RetentionService | null = null;
    let hud: Awaited<ReturnType<typeof startHudServer>> | null = null;
    let filters: HudFilterStore | null = null;
    let registry: ChannelRegistryStore | null = null;
    let localAdmin: Awaited<ReturnType<typeof startLocalAdminServer>> | null = null;
    let ownerHttp: Awaited<ReturnType<typeof startOwnerHttpServer>> | null = null;
    let ownerSessions: OwnerSessionStore | null = null;

    try {
        bridge = await startBridgeServer();

        authorizations = new ChannelAuthorizationStore(
            databasePath
        );

        deliveries = new DeliveryStore(
            databasePath
        );

        const tickets = new HudTicketStore();

        filters = new HudFilterStore(databasePath);
        const runtimeBridge = bridge;
        const messages = bridge.messageStore;
        registry = new ChannelRegistryStore(databasePath, id => !messages.isChannelRemoved(id));

        const activeChannelRegistry = registry;

        bridge.setPublicationResolver(channelId => {
            const channel = activeChannelRegistry.get(channelId);

            if (
                !channel?.isPublic ||
                !Number.isSafeInteger(
                    channel.publicationGeneration
                ) ||
                channel.publicationGeneration < 1
            ) {
                return null;
            }

            return channel.publicationGeneration;
        });

        bridge.setChannelRegistrationHandler((
            channelId,
            channelLogin,
            displayName,
            ownerTwitchId
        ) => {
            activeChannelRegistry.register(
                channelId,
                channelLogin,
                displayName,
                ownerTwitchId
            );
            const pause = messages.getPausedChannelCutoff(channelId);
            if (pause) {
                void runtimeBridge.getChatConnectionStatus(channelId).then(status => {
                    if (status.authorized && !shuttingDown) messages.resumeChannel(channelId, pause);
                }).catch(() => {
                    console.warn("[Gateway] Channel privacy pause remains in effect.");
                });
            }
        });


        const rawDeviceAuthPort =
            process.env.GATEWAY_DEVICE_AUTH_PORT;

        let deviceAuthPort: number | undefined;

        if (rawDeviceAuthPort !== undefined) {
            if (!/^\d+$/.test(rawDeviceAuthPort)) {
                throw new Error("Invalid GATEWAY_DEVICE_AUTH_PORT.");
            }

            deviceAuthPort = Number(rawDeviceAuthPort);

            if (
                !Number.isInteger(deviceAuthPort) ||
                deviceAuthPort < 1 ||
                deviceAuthPort > 65535
            ) {
                throw new Error("Invalid GATEWAY_DEVICE_AUTH_PORT.");
            }

            devices = new DeviceStore(databasePath);

            if (betaSeed !== undefined) {

                betaAllowedDeviceIds =
                    devices.initializeBetaAdmission(betaSeed);

                console.log(
                    "[Gateway] Dynamic beta access enabled. Approved devices:",
                    betaAllowedDeviceIds.size
                );
            }

            if (pairingRequested) {
                devicePairing = new DevicePairingStore(
                    databasePath,
                    devices
                );
            }
        }

        if (pairingRequested && !devicePairing) {
            throw new Error(
                "Device pairing requires device authentication."
            );
        }

        hud = await startHudServer({
            ...(betaAllowedDeviceIds !== undefined
                ? { betaAllowedDeviceIds }
                : {}),
            resourcePolicy: hudResourcePolicy,
            ...(devices ? { deviceStore: devices } : {}),
            ticketStore: tickets,
            authorizationStore: authorizations,
            messageStore: bridge.messageStore,
            deliveryStore: deliveries,
            filterStore: filters,
            channelRegistry: registry,
            port
        });

        const privacyHud = hud;
        const pauseChannel = (twitchUserId: string) => {
            if (messages.isChannelRemoved(twitchUserId)) return;
            const deletedMessages = messages.applyPrivacyAction("pause-channel", twitchUserId);
            privacyHud.refreshChannelPublication(twitchUserId);
            if (deletedMessages > 0) privacyHud.retireDeletedChat();
        };

        bridge.setChatAuthorizationRevokedHandler(pauseChannel);

        bridge.setChatAuthorizationSnapshotHandler(twitchUserIds => {
            const authorized = new Set(twitchUserIds);
            for (const channel of activeChannelRegistry.listPublic()) {
                if (authorized.has(channel.ownerTwitchId)) continue;
                pauseChannel(channel.ownerTwitchId);
            }
            for (const twitchUserId of authorized) {
                const pause = messages.getPausedChannelCutoff(twitchUserId);
                if (pause) messages.resumeChannel(twitchUserId, pause);
            }
        });

        // Only READY HUD sessions with an authorized channel selection
        // are eligible. Do not queue messages for unrelated recipients.
        const activeHudForDelivery = hud;
        const activeDeliveryStore = deliveries;
        let persistedChatHandoffs = 0;
        bridge.setPersistedChatHandler((eventSubMessageId, channelId) => {
            persistedChatHandoffs++;
            const recipients = new Set<string>();

            for (const identity of activeHudForDelivery.authenticated.values()) {
                if (
                    activeHudForDelivery.getActiveChannels(identity.recipientId)
                        .includes(channelId)
                ) {
                    recipients.add(identity.recipientId);
                }
            }

            for (const recipientId of recipients) {
                activeDeliveryStore.createDelivery(
                    recipientId,
                    eventSubMessageId
                );
                activeHudForDelivery.deliverPending(recipientId);
            }
        });

        console.log(
            `[Gateway] HUD WebSocket listening on ws://127.0.0.1:${hud.port}/hud`
        );

        const adminSecret = process.env.GATEWAY_LOCAL_ADMIN_SECRET;
        if (adminSecret) {

            // The same reviewed operator preview module is
            // used by both the standalone inspection CLI
            // and the live Gateway.
            const previewModule = await import(
                new URL(
                    "../../../scripts/privacy-preview.mjs",
                    import.meta.url
                ).href
            );

            if (
                typeof previewModule.previewPrivacyAction !==
                    "function"
            ) {
                throw new Error(
                    "Privacy preview module unavailable."
                );
            }

            const adminPortRaw = process.env.GATEWAY_LOCAL_ADMIN_PORT ?? "3005";
            if (!/^\d+$/.test(adminPortRaw)) throw new Error("Invalid local admin port.");
            localAdmin = await startLocalAdminServer({
                tickets,
                authorizations,
                secret: adminSecret,
                port: Number(adminPortRaw),
                ...(process.env.GATEWAY_PRIVACY_JOURNAL_PATH
                    ? {
                        privacyJournalPath:
                            process.env.GATEWAY_PRIVACY_JOURNAL_PATH
                    }
                    : {}),
                privacyPreview(action, twitchUserId) {

                    const preview =
                        previewModule.previewPrivacyAction(
                            databasePath,
                            action,
                            twitchUserId
                        );

                    const requiredTables = [
                        "hud_message_deliveries",
                        "twitch_channel_registry",
                        "owner_sessions",
                        "hud_channel_authorizations",
                        "hud_excluded_users",
                        "hud_device_owner_links",
                        "hud_devices",
                        "hud_beta_admissions"
                    ];

                    if (
                        preview.mode !== "READ_ONLY_PREVIEW" ||
                        preview.action !== action ||
                        preview.twitchUserId !== twitchUserId ||
                        requiredTables.some(
                            table =>
                                preview.availableTables?.[table] !== true
                        )
                    ) {
                        throw new Error(
                            "Required production privacy stores unavailable."
                        );
                    }

                    return preview;
                },

                privacyReceipt(operationId) {
                    return messages.readPrivacyReceipt(operationId);
                },

                privacyLocalRemoval(twitchUserId) {
                    return messages.isChannelRemoved(twitchUserId);
                },

                privacyRevocation(request) {
                    return runtimeBridge.requestPrivacyRevocation(
                        request
                    );
                },

                async privacyRemoteStatus(twitchUserId) {

                    const localRemovalPresent =
                        messages.isChannelRemoved(twitchUserId);

                    if (!localRemovalPresent) {
                        return {
                            localRemovalPresent: false,
                            bridgeAvailable: false,
                            authorized: null,
                            eventSubConnected: null
                        };
                    }

                    try {

                        const status =
                            await runtimeBridge.getChatConnectionStatus(
                                twitchUserId
                            );

                        if (
                            typeof status.authorized !== "boolean" ||
                            typeof status.eventSubConnected !== "boolean"
                        ) {
                            throw new Error(
                                "Invalid Bridge status."
                            );
                        }

                        return {
                            localRemovalPresent:
                                messages.isChannelRemoved(twitchUserId),

                            bridgeAvailable: true,

                            authorized:
                                status.authorized,

                            eventSubConnected:
                                status.eventSubConnected
                        };

                    } catch {

                        return {
                            localRemovalPresent:
                                messages.isChannelRemoved(twitchUserId),

                            bridgeAvailable: false,

                            authorized: null,

                            eventSubConnected: null
                        };
                    }
                },

                async applyPrivacyAction(
                    action,
                    twitchUserId,
                    operationId,
                    bindAuthorization
                ) {

                    if (
                        action === "remove-channel" &&
                        operationId &&
                        bindAuthorization
                    ) {

                        let authorizationId: string | null = null;

                        try {

                            const evidence =
                                await runtimeBridge.requestPrivacyRevocation({

                                    operationId,
                                    twitchUserId,

                                    authorizationId: null,

                                    mode: "inspect",

                                    confirmation: null
                                });

                            if (
                                evidence.kind === "active" ||
                                evidence.kind === "quarantined"
                            ) {
                                authorizationId =
                                    evidence.authorizationId;
                            }

                        } catch {

                            // Local deletion remains possible when
                            // the original authorization is unknown.
                            // This operation must never acquire a
                            // new binding retrospectively.
                        }

                        if (authorizationId !== null) {

                            // Persist before the local transaction.
                            // Storage errors must not be swallowed.
                            bindAuthorization(authorizationId);
                        }
                    }

                    const deletedMessages =
                        messages.applyPrivacyAction(
                            action,
                            twitchUserId,
                            operationId
                        );
                    if (action === "remove-channel") {
                        privacyHud.refreshChannelPublication(twitchUserId);
                    }
                    if (deletedMessages > 0) privacyHud.retireDeletedChat();
                    if (action !== "remove-channel") return { deletedMessages };

                    // Do not infer external completion from a
                    // generic Bridge Disconnect acknowledgment.
                    messages.startChannelRevocation(twitchUserId);

                    // External execution now requires a separate
                    // confirmed, authorization-bound recovery preview.
                    return {
                        deletedMessages,
                        remote: "verification-required"
                    };
                }
            });
            console.log(`[Gateway] Local admin listening on http://127.0.0.1:${localAdmin.port}`);
        }

        if (ownerConfig) {
            const activeHudForPublication = hud;

            ownerSessions = new OwnerSessionStore(43_200_000, 1000, databasePath);

            ownerHttp = await startOwnerHttpServer({
                publicOrigin: ownerConfig.publicOrigin,
                redirectUri: ownerConfig.redirectUri,
                port: ownerConfig.port,
                localReleaseDirectory: process.env.GATEWAY_LOCAL_RELEASE_DIR,
                ...(devicePairing ? { devicePairing } : {}),
                oauth: new OwnerTwitchClient({
                    clientId: ownerConfig.clientId,
                    clientSecret: ownerConfig.clientSecret,
                    redirectUri: ownerConfig.redirectUri
                }),
                states: new OwnerOAuthStateStore(),
                sessions: ownerSessions,
                registry,
                requestChatAuthorization(twitchUserId) {
                    if (!bridge) {
                        throw new Error("Bridge is unavailable.");
                    }
                    return bridge.requestChatAuthorization(
                        twitchUserId
                    );
                },
                getChatAuthorizationStatus(twitchUserId) {
                    if (!bridge) {
                        throw new Error("Bridge is unavailable.");
                    }
                    return bridge.getChatConnectionStatus(twitchUserId);
                },
                disconnectChatAuthorization(twitchUserId) {
                    if (!bridge) {
                        throw new Error("Bridge is unavailable.");
                    }
                    return bridge.disconnectChatAuthorization(twitchUserId).then(
                        () => pauseChannel(twitchUserId)
                    );
                },
                onPublicationChanged(channelId) {
                    activeHudForPublication.refreshChannelPublication(channelId);
                }
            });

            console.log(
                `[Gateway] Owner HTTP listening on http://127.0.0.1:${ownerHttp.port}`
            );
        }

        if (devices && deviceAuthPort !== undefined) {
            deviceAuth = await startDeviceAuthHttpServer({
                ...(betaAllowedDeviceIds !== undefined
                    ? { betaAllowedDeviceIds }
                    : {}),
                deviceStore: devices,
                ticketStore: tickets,
                port: deviceAuthPort,
                ...(devicePairing ? { devicePairing } : {})
            });

            console.log(
                `[Gateway] Device auth listening on http://127.0.0.1:${deviceAuth.port}`
            );
        }

        // All required stores and listeners are initialized.
        // start() performs the initial cleanup before scheduling.
        retention = new RetentionService(
            databasePath,
            retentionPolicy,
            devices
        );

        retention.start();

        const activeRetention = retention;

        const activeDevices = devices;
        const activeDevicePairing = devicePairing;
        const activeDeviceAuth = deviceAuth;

        const activeBridge = bridge;
        const activeHud = hud;
        const activeAuthorizations = authorizations;
        const activeDeliveries = deliveries;
        const activeFilters = filters;
        const activeRegistry = registry;
        const activeLocalAdmin = localAdmin;
        const activeOwnerHttp = ownerHttp;
        const activeOwnerSessions = ownerSessions;

        function reportOperations(): void {
            console.log(JSON.stringify({
                event: "gateway_community_health",
                timestamp: new Date().toISOString(),
                persistedChatHandoffs,
                hud: activeHud.getOperationalCounts(),
                deviceRateLimitRejections: activeDeviceAuth?.getRateLimitRejections() ?? null
            }));
        }

        const operationsTimer = setInterval(reportOperations, 60_000);
        operationsTimer.unref();

        let closing: Promise<void> | null = null;

        runtime = {
            close(): Promise<void> {
                if (closing) {
                    return closing;
                }

                clearInterval(operationsTimer);
                closing = (async () => {
                    const errors: unknown[] = [];

                    try {
                        activeRetention.close();
                    } catch (error) {
                        errors.push(error);
                    }

                    try {
                        await activeDeviceAuth?.close();
                    } catch (error) {
                        errors.push(error);
                    }
                    try {
                        await activeOwnerHttp?.close();
                    } catch (error) {
                        errors.push(error);
                    }

                    try {
                        activeOwnerSessions?.close();
                    } catch (error) {
                        errors.push(error);
                    }

                    try {
                        await activeLocalAdmin?.close();
                    } catch (error) {
                        errors.push(error);
                    }


                    try {
                        activeBridge.setPersistedChatHandler(null);
                        activeBridge.setChannelRegistrationHandler(null);
                        activeBridge.setPublicationResolver(null);
                        activeBridge.setChatAuthorizationRevokedHandler(null);
                        activeBridge.setChatAuthorizationSnapshotHandler(null);
                        await activeHud.close();
                    } catch (error) {
                        errors.push(error);
                    }

                    try {
                        await activeBridge.close();
                    } catch (error) {
                        errors.push(error);
                    }

                    try {
                        activeDeliveries.close();
                    } catch (error) {
                        errors.push(error);
                    }

                    try {
                        activeAuthorizations.close();
                    } catch (error) {
                        errors.push(error);
                    }

                    try {
                        activeFilters.close();
                    } catch (error) {
                        errors.push(error);
                    }

                    try {
                        activeRegistry.close();
                    } catch (error) {
                        errors.push(error);
                    }

                    try {
                        activeDevicePairing?.close();
                    } catch (error) {
                        errors.push(error);
                    }

                    try {
                        activeDevices?.close();
                    } catch (error) {
                        errors.push(error);
                    }

                    if (errors.length > 0) {
                        throw new AggregateError(
                            errors,
                            "Gateway shutdown failed."
                        );
                    }
                })();

                return closing;
            }
        };

        if (!shuttingDown) {
            reportOperations();
            console.log(
                `[HKC StreamConnect] Gateway v${APP_VERSION} gestartet.`
            );
        }
    } catch (error) {
        try {
            retention?.close();
        } catch (cleanupError) {
            console.error(
                "[Gateway] Retention cleanup failed:",
                cleanupError
            );
        }

        try {
            await deviceAuth?.close();
        } catch (cleanupError) {
            console.error(
                "[Gateway] Device auth cleanup failed:",
                cleanupError
            );
        }

        try {
            await ownerHttp?.close();
        } catch (cleanupError) {
            console.error(
                "[Gateway] Owner HTTP cleanup failed:",
                cleanupError
            );
        }

        try {
            ownerSessions?.close();
        } catch (cleanupError) {
            console.error(
                "[Gateway] Owner session cleanup failed:",
                cleanupError
            );
        }

        try {
            await localAdmin?.close();
        } catch (cleanupError) {
            console.error("[Gateway] Local admin cleanup failed:", cleanupError);
        }
        try {
            bridge?.setPersistedChatHandler(null);
            bridge?.setChannelRegistrationHandler(null);
            bridge?.setPublicationResolver(null);
            bridge?.setChatAuthorizationRevokedHandler(null);
            bridge?.setChatAuthorizationSnapshotHandler(null);
            await hud?.close();
        } catch (cleanupError) {
            console.error(
                "[Gateway] HUD cleanup failed:",
                cleanupError
            );
        }

        try {
            registry?.close();
        } catch (cleanupError) {
            console.error(
                "[Gateway] Registry cleanup failed:",
                cleanupError
            );
        }

        try {
            filters?.close();
        } catch (cleanupError) {
            console.error(
                "[Gateway] Filter store cleanup failed:",
                cleanupError
            );
        }

        try {
            await bridge?.close();
        } catch (cleanupError) {
            console.error(
                "[Gateway] Bridge cleanup failed:",
                cleanupError
            );
        }

        try {
            deliveries?.close();
        } catch (cleanupError) {
            console.error(
                "[Gateway] Delivery store cleanup failed:",
                cleanupError
            );
        }

        try {
            authorizations?.close();
        } catch (cleanupError) {
            console.error(
                "[Gateway] Authorization store cleanup failed:",
                cleanupError
            );
        }

        try {
            devicePairing?.close();
        } catch (cleanupError) {
            console.error(
                "[Gateway] Device pairing cleanup failed:",
                cleanupError
            );
        }

        try {
            devices?.close();
        } catch (cleanupError) {
            console.error(
                "[Gateway] Device store cleanup failed:",
                cleanupError
            );
        }

        throw error;
    }
}

async function shutdownInternal(
    reason: string
): Promise<void> {
    console.log(
        `[Gateway] Shutdown requested: ${reason}`
    );

    try {
        await startupPromise;
    } catch {
        startupFailed = true;
    }

    let cleanupFailed = false;

    try {
        await runtime?.close();
    } catch (error) {
        cleanupFailed = true;

        console.error(
            "[Gateway] Shutdown failed:",
            error instanceof Error
                ? error.message
                : "Unknown error"
        );
    }

    if (testShutdownEnabled) {
        process.stdin.pause();
    }

    process.exitCode =
        startupFailed || cleanupFailed ? 1 : 0;

    console.log(
        cleanupFailed
            ? "[Gateway] Shutdown completed with errors."
            : "[Gateway] Shutdown completed."
    );
}

function shutdown(reason: string): Promise<void> {
    if (shutdownPromise) {
        return shutdownPromise;
    }

    shuttingDown = true;
    shutdownPromise = shutdownInternal(reason);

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

    let buffer = "";

    process.stdin.on("data", (chunk: string) => {
        buffer += chunk;

        if (buffer.length > 4096) {
            buffer = "";
            return;
        }

        let index: number;

        while ((index = buffer.indexOf("\n")) >= 0) {
            const command = buffer
                .slice(0, index)
                .trim();

            buffer = buffer.slice(index + 1);

            if (command === "shutdown") {
                void shutdown(
                    "test stdin command"
                );
                return;
            }
        }
    });

    process.stdin.resume();
}

startupPromise = main();

void startupPromise.catch(error => {
    startupFailed = true;

    console.error(
        "[Gateway] Startup failed:",
        error instanceof Error
            ? error.message
            : "Unknown error"
    );

    void shutdown("startup failure");
});
