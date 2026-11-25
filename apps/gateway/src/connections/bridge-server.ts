import { APP_VERSION } from "../version.js";

import { createServer, type Server } from "node:http";
import { timingSafeEqual, randomUUID } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";

import {
    BridgeToGatewaySchema
} from "@hkc/streamconnect-shared";

import { MessageStore } from "../messaging/message-store.js";

const HOST = "127.0.0.1";
const PROTOCOL_VERSION = 1;

function gatewayPort(): number {
    const value = process.env.GATEWAY_BRIDGE_PORT ?? "3002";

    if (!/^\d+$/.test(value)) {
        throw new Error("Invalid GATEWAY_BRIDGE_PORT.");
    }

    const port = Number(value);

    if (
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535
    ) {
        throw new Error("Invalid GATEWAY_BRIDGE_PORT.");
    }

    return port;
}

function gatewaySecret(): string {
    const value = process.env.BRIDGE_GATEWAY_SECRET;

    if (
        !value ||
        Buffer.byteLength(value, "utf8") < 32
    ) {
        throw new Error(
            "BRIDGE_GATEWAY_SECRET must contain at least 32 UTF-8 bytes."
        );
    }

    return value;
}

function envelope(type: string, payload: object): string {
    return JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        messageId: randomUUID(),
        type,
        sentAt: new Date().toISOString(),
        payload
    });
}

/** Called after the incoming message has been persisted. Must be idempotent. */
export type PersistedChatHandler = (
    eventSubMessageId: string,
    channelId: string
) => void;

export type PublicationResolver = (
    channelId: string
) => number | null;

export type ChannelRegistrationHandler = (
    channelId: string,
    channelLogin: string,
    displayName: string,
    ownerTwitchId: string
) => void;



export interface GatewayRuntime {
    setPersistedChatHandler(
        handler: PersistedChatHandler | null
    ): void;

    setChannelRegistrationHandler(
        handler: ChannelRegistrationHandler | null
    ): void;

    setPublicationResolver(
        resolver: PublicationResolver | null
    ): void;

    readonly messageStore: MessageStore;
    close(): Promise<void>;
}

export async function startBridgeServer():
    Promise<GatewayRuntime> {
    const port = gatewayPort();
    const secret = gatewaySecret();

    const databasePath =
        process.env.GATEWAY_DATABASE_PATH ??
        "./data/gateway.sqlite";

    const messageStore = new MessageStore(databasePath);
    let publicationResolver: PublicationResolver | null = null;
    let persistedChatHandler: PersistedChatHandler | null = null;
    let channelRegistrationHandler: ChannelRegistrationHandler | null = null;

    console.log(
        "[Gateway] SQLite message store initialized."
    );

    console.log(
        "[Gateway] Stored chat messages:",
        messageStore.countStored()
    );

    const expectedSecret = Buffer.from(secret, "utf8");

    function verifySecret(candidate: string): boolean {
        const provided = Buffer.from(candidate, "utf8");

        if (expectedSecret.length !== provided.length) {
            return false;
        }

        return timingSafeEqual(expectedSecret, provided);
    }

    const server: Server = createServer(
        (_request, response) => {
            response.writeHead(404);
            response.end();
        }
    );

    const wss = new WebSocketServer({
        noServer: true,
        maxPayload: 64 * 1024
    });

    let stopping = false;
    let closePromise: Promise<void> | null = null;

    server.on("upgrade", (request, socket, head) => {
        if (stopping) {
            socket.destroy();
            return;
        }

        const authorization =
            request.headers.authorization;

        if (
            typeof authorization !== "string" ||
            !authorization.startsWith("Bearer ") ||
            !verifySecret(authorization.slice(7))
        ) {
            socket.write(
                "HTTP/1.1 401 Unauthorized\r\n" +
                "Connection: close\r\n" +
                "\r\n"
            );

            socket.destroy();
            return;
        }

        wss.handleUpgrade(request, socket, head, ws => {
            wss.emit("connection", ws, request);
        });
    });

    wss.on("connection", (ws: WebSocket) => {
        let initialized = false;

        console.log(
            "[Gateway] Authenticated Bridge connected."
        );

        ws.on("message", (raw, isBinary) => {
            if (stopping) {
                return;
            }

            if (isBinary) {
                ws.close(
                    1003,
                    "Binary messages not supported"
                );
                return;
            }

            let parsedJson: unknown;

            try {
                parsedJson = JSON.parse(raw.toString());
            } catch {
                ws.close(1007, "Invalid JSON");
                return;
            }

            const result =
                BridgeToGatewaySchema.safeParse(parsedJson);

            if (!result.success) {
                console.warn(
                    "[Gateway] Invalid protocol message."
                );

                ws.close(
                    1008,
                    "Invalid protocol message"
                );
                return;
            }

            const message = result.data;

            if (message.type === "bridge.hello") {
                if (initialized) {
                    ws.close(
                        1008,
                        "Duplicate handshake"
                    );
                    return;
                }

                initialized = true;

                ws.send(envelope("bridge.ready", {
                    gatewayVersion: APP_VERSION
                }));

                console.log(
                    "[Gateway] Bridge handshake completed."
                );
                return;
            }

            if (!initialized) {
                ws.close(
                    1008,
                    "Handshake required"
                );
                return;
            }

            if (message.type === "channel.register") {
                if (!channelRegistrationHandler) {
                    ws.send(envelope("channel.register.result", {
                        acknowledgedMessageId: message.messageId,
                        accepted: false,
                        reason: "REGISTRATION_UNAVAILABLE"
                    }));
                    return;
                }

                try {
                    const {
                        channelId,
                        channelLogin,
                        displayName,
                        ownerTwitchId
                    } = message.payload;

                    channelRegistrationHandler(
                        channelId,
                        channelLogin,
                        displayName,
                        ownerTwitchId
                    );

                    ws.send(envelope("channel.register.result", {
                        acknowledgedMessageId: message.messageId,
                        accepted: true,
                        reason: null
                    }));
                } catch (error) {
                    console.error(
                        "[Gateway] Channel registration failed:",
                        error instanceof Error
                            ? error.message
                            : "Unknown error"
                    );

                    ws.send(envelope("channel.register.result", {
                        acknowledgedMessageId: message.messageId,
                        accepted: false,
                        reason: "REGISTRATION_FAILED"
                    }));
                }

                return;
            }


            if (message.type === "twitch.chat.message") {
                const eventSubMessageId =
                    message.payload.eventSubMessageId;

                try {
                    const channelId =
                        message.payload.message.channel.id;

                    const generation =
                        publicationResolver?.(channelId) ?? null;

                    const storeResult = messageStore.store({
                        channelId,
                        publicationGeneration: generation,
                        eventSubMessageId,
                        protocolMessageId: message.messageId,
                        payloadJson: JSON.stringify(
                            message.payload.message
                        )
                    });

                    // Recover failed fan-out only while the original
                    // persisted chat message is still available.
                    // A retained deduplication ID alone is not enough.
                    const persisted =
                        messageStore.getMessage(eventSubMessageId);

                    if (persisted?.channelId) {
                        persistedChatHandler?.(
                            eventSubMessageId,
                            persisted.channelId
                        );
                    }

                    console.log(
                        "[Gateway] Chat message:",
                        storeResult.duplicate
                            ? "duplicate"
                            : "persisted",
                        eventSubMessageId
                    );

                    ws.send(envelope("bridge.ack", {
                        acknowledgedMessageId:
                            message.messageId,
                        eventSubMessageId,
                        accepted: true,
                        reason: null
                    }));
                } catch (error) {
                    console.error(
                        "[Gateway] Database write failed:",
                        error instanceof Error
                            ? error.message
                            : "Unknown error"
                    );

                    ws.send(envelope("bridge.ack", {
                        acknowledgedMessageId:
                            message.messageId,
                        eventSubMessageId,
                        accepted: false,
                        reason: "DATABASE_WRITE_FAILED"
                    }));
                }

                return;
            }

            ws.close(
                1008,
                "Unsupported message type"
            );
        });

        ws.on("close", () => {
            console.log(
                "[Gateway] Bridge disconnected."
            );
        });

        ws.on("error", error => {
            console.error(
                "[Gateway] Connection error:",
                error.message
            );
        });
    });

    async function close(): Promise<void> {
        if (closePromise) {
            return closePromise;
        }

        stopping = true;

        closePromise = (async () => {
            let failure: unknown = null;

            const httpClosed = new Promise<void>(
                (resolve, reject) => {
                    server.close(error => {
                        if (error) {
                            reject(error);
                        } else {
                            resolve();
                        }
                    });
                }
            );

            const websocketClosed = new Promise<void>(
                (resolve, reject) => {
                    wss.close(error => {
                        if (error) {
                            reject(error);
                        } else {
                            resolve();
                        }
                    });
                }
            );

            for (const client of wss.clients) {
                if (client.readyState === WebSocket.OPEN) {
                    client.close(
                        1001,
                        "Gateway shutdown"
                    );
                } else if (
                    client.readyState === WebSocket.CONNECTING
                ) {
                    client.terminate();
                }
            }

            const terminationTimer = setTimeout(() => {
                for (const client of wss.clients) {
                    client.terminate();
                }
            }, 2000);

            try {
                await Promise.all([
                    httpClosed,
                    websocketClosed
                ]);
            } catch (error) {
                failure = error;
            } finally {
                clearTimeout(terminationTimer);

                try {
                    messageStore.close();

                    console.log(
                        "[Gateway] SQLite message store closed."
                    );
                } catch (error) {
                    failure ??= error;
                }
            }

            if (failure) {
                throw failure;
            }

            console.log(
                "[Gateway] Bridge server stopped."
            );
        })();

        return closePromise;
    }

    try {
        await new Promise<void>((resolve, reject) => {
            const onError = (error: Error): void => {
                server.off("listening", onListening);
                reject(error);
            };

            const onListening = (): void => {
                server.off("error", onError);
                resolve();
            };

            server.once("error", onError);
            server.once("listening", onListening);

            server.listen(port, HOST);
        });
    } catch (error) {
        try {
            wss.close();
        } finally {
            messageStore.close();
        }

        throw error;
    }

    console.log(
        `[Gateway] Internal Bridge WebSocket listening on ws://${HOST}:${port}`
    );


    return {
        messageStore,
        setPersistedChatHandler(handler) {
            persistedChatHandler = handler;
        },

        setChannelRegistrationHandler(handler) {
            channelRegistrationHandler = handler;
        },

        setPublicationResolver(resolver) {
            publicationResolver = resolver;
        },

        close
    };

}