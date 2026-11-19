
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

async function main(): Promise<void> {
    if (shuttingDown) {
        return;
    }

    const databasePath =
        process.env.GATEWAY_DATABASE_PATH ??
        "./data/gateway.sqlite";

    const port = hudPort();

    let bridge: GatewayRuntime | null = null;
    let authorizations: ChannelAuthorizationStore | null = null;
    let deliveries: DeliveryStore | null = null;
    let hud: Awaited<ReturnType<typeof startHudServer>> | null = null;
    let filters: HudFilterStore | null = null;
    let localAdmin: Awaited<ReturnType<typeof startLocalAdminServer>> | null = null;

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

        hud = await startHudServer({
            ticketStore: tickets,
            authorizationStore: authorizations,
            messageStore: bridge.messageStore,
            deliveryStore: deliveries,
            filterStore: filters,
            port
        });

        // Only READY HUD sessions with an authorized channel selection
        // are eligible. Do not queue messages for unrelated recipients.
        const activeHudForDelivery = hud;
        const activeDeliveryStore = deliveries;
        bridge.setPersistedChatHandler((eventSubMessageId, channelId) => {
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
            const adminPortRaw = process.env.GATEWAY_LOCAL_ADMIN_PORT ?? "3005";
            if (!/^\d+$/.test(adminPortRaw)) throw new Error("Invalid local admin port.");
            localAdmin = await startLocalAdminServer({
                tickets,
                authorizations,
                secret: adminSecret,
                port: Number(adminPortRaw)
            });
            console.log(`[Gateway] Local admin listening on http://127.0.0.1:${localAdmin.port}`);
        }

        const activeBridge = bridge;
        const activeHud = hud;
        const activeAuthorizations = authorizations;
        const activeDeliveries = deliveries;
        const activeFilters = filters;
        const activeLocalAdmin = localAdmin;

        let closing: Promise<void> | null = null;

        runtime = {
            close(): Promise<void> {
                if (closing) {
                    return closing;
                }

                closing = (async () => {
                    const errors: unknown[] = [];
                    try {
                        await activeLocalAdmin?.close();
                    } catch (error) {
                        errors.push(error);
                    }


                    try {
                        activeBridge.setPersistedChatHandler(null);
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
            console.log(
                "[HKC StreamConnect] Gateway v0.1.0 gestartet."
            );
        }
    } catch (error) {
        try {
            await localAdmin?.close();
        } catch (cleanupError) {
            console.error("[Gateway] Local admin cleanup failed:", cleanupError);
        }
        try {
            bridge?.setPersistedChatHandler(null);
            await hud?.close();
        } catch (cleanupError) {
            console.error(
                "[Gateway] HUD cleanup failed:",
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
