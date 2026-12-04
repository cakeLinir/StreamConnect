import { APP_VERSION } from "../version.js";

import { createServer, type Server } from "node:http";
import { timingSafeEqual, randomUUID } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";

import {
    BridgeToGatewaySchema,
    GatewayToBridgeSchema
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

export interface ChatConnectionStatus {
    authorized: boolean;
    eventSubConnected: boolean;
}

export type ChatAuthorizationRevokedHandler = (
    twitchUserId: string
) => void;

export type ChatAuthorizationSnapshotHandler = (
    twitchUserIds: readonly string[]
) => void;

interface PendingChatAuthorization {
    socket: WebSocket;
    resolve(authorizationUrl: string): void;
    reject(error: Error): void;
    timeout: ReturnType<typeof setTimeout>;
}

interface PendingControlRequest {
    socket: WebSocket;
    type: "status" | "disconnect";
    resolveStatus?(
        status: ChatConnectionStatus
    ): void;
    resolveDisconnect?(): void;
    reject(error: Error): void;
    timeout: ReturnType<typeof setTimeout>;
}


type PrivacyRequest = Extract<
    ReturnType<typeof GatewayToBridgeSchema.parse>,
    { type: "privacy.revocation.request" }
>["payload"];

type PrivacyResult = Extract<
    ReturnType<typeof BridgeToGatewaySchema.parse>,
    { type: "privacy.revocation.result" }
>["payload"];

type PrivacyEvidence =
    NonNullable<PrivacyResult["evidence"]>;

interface PendingPrivacyRequest {
    socket: WebSocket;
    request: PrivacyRequest;
    resolve(evidence: PrivacyEvidence): void;
    reject(error: Error): void;
    timeout: ReturnType<typeof setTimeout>;
}

export interface GatewayRuntime {

    requestPrivacyRevocation(
        request: PrivacyRequest
    ): Promise<PrivacyEvidence>;
    setPersistedChatHandler(
        handler: PersistedChatHandler | null
    ): void;

    setChannelRegistrationHandler(
        handler: ChannelRegistrationHandler | null
    ): void;

    setPublicationResolver(
        resolver: PublicationResolver | null
    ): void;

    requestChatAuthorization(
        twitchUserId: string
    ): Promise<string>;

    getChatConnectionStatus(
        twitchUserId: string
    ): Promise<ChatConnectionStatus>;

    disconnectChatAuthorization(
        twitchUserId: string
    ): Promise<void>;

    setChatAuthorizationRevokedHandler(
        handler: ChatAuthorizationRevokedHandler | null
    ): void;

    setChatAuthorizationSnapshotHandler(
        handler: ChatAuthorizationSnapshotHandler | null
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
    let chatAuthorizationRevokedHandler:
        ChatAuthorizationRevokedHandler | null = null;
    let chatAuthorizationSnapshotHandler:
        ChatAuthorizationSnapshotHandler | null = null;
    let pendingAuthorizationSnapshot: string[] | null = null;
    let activeBridge: WebSocket | null = null;
    const pendingChatAuthorizations =
        new Map<string, PendingChatAuthorization>();
    const pendingControlRequests =
        new Map<string, PendingControlRequest>();

    const pendingPrivacyRequests =
        new Map<string, PendingPrivacyRequest>();

    function settlePrivacyRequest(
        id: string,
        error?: Error,
        evidence?: PrivacyEvidence
    ): void {

        const pending =
            pendingPrivacyRequests.get(id);

        if (!pending) return;

        pendingPrivacyRequests.delete(id);

        clearTimeout(pending.timeout);

        if (error || !evidence) {

            pending.reject(
                error ??
                new Error("Privacy evidence unavailable.")
            );

        } else {

            pending.resolve(evidence);
        }
    }

    function rejectPrivacyRequests(
        socket: WebSocket
    ): void {

        for (
            const [id, pending] of
                pendingPrivacyRequests
        ) {

            if (pending.socket === socket) {

                settlePrivacyRequest(
                    id,
                    new Error(
                        "Bridge disconnected during privacy request."
                    )
                );
            }
        }
    }

    function settleChatAuthorization(
        messageId: string,
        error?: Error,
        authorizationUrl?: string
    ): void {
        const pending = pendingChatAuthorizations.get(messageId);
        if (!pending) return;

        pendingChatAuthorizations.delete(messageId);
        clearTimeout(pending.timeout);

        if (error) pending.reject(error);
        else pending.resolve(authorizationUrl!);
    }

    function rejectBridgeAuthorizations(
        ws: WebSocket,
        message: string
    ): void {
        for (const [messageId, pending] of pendingChatAuthorizations) {
            if (pending.socket === ws) {
                settleChatAuthorization(
                    messageId,
                    new Error(message)
                );
            }
        }
    }

    function settleControlRequest(
        messageId: string,
        error?: Error,
        status?: ChatConnectionStatus
    ): void {
        const pending = pendingControlRequests.get(messageId);
        if (!pending) return;

        pendingControlRequests.delete(messageId);
        clearTimeout(pending.timeout);

        if (error) {
            pending.reject(error);
        } else if (pending.type === "status" && status) {
            pending.resolveStatus?.(status);
        } else if (pending.type === "disconnect") {
            pending.resolveDisconnect?.();
        } else {
            pending.reject(new Error("Bridge returned an invalid status."));
        }
    }

    function rejectBridgeControlRequests(
        ws: WebSocket,
        message: string
    ): void {
        for (const [messageId, pending] of pendingControlRequests) {
            if (pending.socket === ws) {
                settleControlRequest(
                    messageId,
                    new Error(message)
                );
            }
        }
    }

    function applyAuthorizationSnapshot(
        twitchUserIds: readonly string[]
    ): void {
        if (!chatAuthorizationSnapshotHandler) {
            pendingAuthorizationSnapshot = [...twitchUserIds];
            return;
        }

        chatAuthorizationSnapshotHandler(twitchUserIds);
        pendingAuthorizationSnapshot = null;
    }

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

                if (
                    activeBridge &&
                    activeBridge !== ws
                ) {

                    rejectPrivacyRequests(activeBridge);
                }

                activeBridge = ws;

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

            if (message.type === "chat.authorization.result") {
                const pending = pendingChatAuthorizations.get(
                    message.payload.acknowledgedMessageId
                );

                if (!pending || pending.socket !== ws) return;

                if (
                    !message.payload.accepted ||
                    !message.payload.authorizationUrl
                ) {
                    settleChatAuthorization(
                        message.payload.acknowledgedMessageId,
                        new Error("Bridge could not start chat authorization.")
                    );
                    return;
                }

                let authorizationUrl: URL;
                try {
                    authorizationUrl = new URL(
                        message.payload.authorizationUrl
                    );
                } catch {
                    settleChatAuthorization(
                        message.payload.acknowledgedMessageId,
                        new Error("Bridge returned an invalid authorization URL.")
                    );
                    return;
                }

                if (
                    authorizationUrl.origin !== "https://id.twitch.tv" ||
                    authorizationUrl.pathname !== "/oauth2/authorize"
                ) {
                    settleChatAuthorization(
                        message.payload.acknowledgedMessageId,
                        new Error("Bridge returned an invalid authorization URL.")
                    );
                    return;
                }

                settleChatAuthorization(
                    message.payload.acknowledgedMessageId,
                    undefined,
                    authorizationUrl.toString()
                );
                return;
            }

            if (message.type === "privacy.revocation.result") {

                const response = message.payload;

                const id =
                    response.acknowledgedMessageId;

                const pending =
                    pendingPrivacyRequests.get(id);

                if (
                    !pending ||
                    pending.socket !== ws ||
                    activeBridge !== ws
                ) {
                    return;
                }

                const expected = pending.request;

                const evidence = response.evidence;

                if (
                    response.operationId !==
                        expected.operationId ||

                    response.twitchUserId !==
                        expected.twitchUserId ||

                    response.authorizationId !==
                        expected.authorizationId ||

                    response.mode !== expected.mode ||

                    !response.accepted ||
                    !evidence ||

                    (
                        expected.authorizationId !== null &&
                        evidence.kind !== "unknown" &&
                        evidence.authorizationId !==
                            expected.authorizationId
                    ) ||

                    (
                        expected.mode !== "inspect" &&
                        evidence.kind !== "known-access-tokens"
                    ) ||

                    (
                        expected.authorizationId === null &&
                        evidence.kind === "known-access-tokens"
                    )
                ) {

                    settlePrivacyRequest(
                        id,
                        new Error(
                            "Bridge privacy evidence rejected."
                        )
                    );

                    return;
                }

                settlePrivacyRequest(
                    id,
                    undefined,
                    evidence
                );

                return;
            }

            if (message.type === "chat.connection.status.result") {
                const pending = pendingControlRequests.get(
                    message.payload.acknowledgedMessageId
                );
                if (
                    !pending ||
                    pending.socket !== ws ||
                    pending.type !== "status"
                ) {
                    return;
                }

                if (
                    !message.payload.accepted ||
                    message.payload.authorized === null ||
                    message.payload.eventSubConnected === null
                ) {
                    settleControlRequest(
                        message.payload.acknowledgedMessageId,
                        new Error("Bridge status is unavailable.")
                    );
                    return;
                }

                settleControlRequest(
                    message.payload.acknowledgedMessageId,
                    undefined,
                    {
                        authorized: message.payload.authorized,
                        eventSubConnected:
                            message.payload.eventSubConnected
                    }
                );
                return;
            }

            if (message.type === "chat.authorization.disconnect.result") {
                const pending = pendingControlRequests.get(
                    message.payload.acknowledgedMessageId
                );
                if (
                    !pending ||
                    pending.socket !== ws ||
                    pending.type !== "disconnect"
                ) {
                    return;
                }

                settleControlRequest(
                    message.payload.acknowledgedMessageId,
                    message.payload.accepted
                        ? undefined
                        : new Error("Bridge could not revoke chat authorization.")
                );
                return;
            }

            if (message.type === "chat.authorization.revoked") {
                try {
                    chatAuthorizationRevokedHandler?.(
                        message.payload.twitchUserId
                    );
                    ws.send(envelope(
                        "chat.authorization.revoked.ack",
                        {
                            twitchUserId:
                                message.payload.twitchUserId,
                            accepted: true
                        }
                    ));
                } catch (error) {
                    console.error(
                        "[Gateway] Failed to apply Twitch authorization revocation:",
                        error instanceof Error ? error.message : "Unknown error"
                    );
                    ws.send(envelope(
                        "chat.authorization.revoked.ack",
                        {
                            twitchUserId:
                                message.payload.twitchUserId,
                            accepted: false
                        }
                    ));
                }
                return;
            }

            if (message.type === "chat.authorization.snapshot") {
                try {
                    applyAuthorizationSnapshot(
                        message.payload.twitchUserIds
                    );
                } catch (error) {
                    console.error(
                        "[Gateway] Failed to reconcile Twitch authorization snapshot:",
                        error instanceof Error ? error.message : "Unknown error"
                    );
                    pendingAuthorizationSnapshot = [
                        ...message.payload.twitchUserIds
                    ];
                }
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

                    if (storeResult.suppressed) {
                        ws.send(envelope("bridge.ack", {
                            acknowledgedMessageId: message.messageId,
                            eventSubMessageId,
                            accepted: true,
                            reason: null
                        }));
                        return;
                    }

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

            rejectPrivacyRequests(ws);

            if (activeBridge === ws) activeBridge = null;
            rejectBridgeAuthorizations(
                ws,
                "Bridge disconnected during chat authorization."
            );
            rejectBridgeControlRequests(
                ws,
                "Bridge disconnected during owner request."
            );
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

        for (const id of pendingPrivacyRequests.keys()) {

            settlePrivacyRequest(
                id,
                new Error("Gateway is shutting down.")
            );
        }

        for (const messageId of pendingChatAuthorizations.keys()) {
            settleChatAuthorization(
                messageId,
                new Error("Gateway is shutting down.")
            );
        }
        for (const messageId of pendingControlRequests.keys()) {
            settleControlRequest(
                messageId,
                new Error("Gateway is shutting down.")
            );
        }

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

        async requestPrivacyRevocation(request) {

            const ws = activeBridge;

            if (
                stopping ||
                !ws ||
                ws.readyState !== WebSocket.OPEN
            ) {
                throw new Error(
                    "Bridge is not connected."
                );
            }

            if (pendingPrivacyRequests.size >= 32) {
                throw new Error(
                    "Too many pending privacy requests."
                );
            }

            const id = randomUUID();

            const message =
                GatewayToBridgeSchema.parse({

                    protocolVersion:
                        PROTOCOL_VERSION,

                    messageId: id,

                    type:
                        "privacy.revocation.request",

                    sentAt:
                        new Date().toISOString(),

                    payload: request
                });

            if (
                message.type !==
                    "privacy.revocation.request"
            ) {
                throw new Error(
                    "Invalid privacy request."
                );
            }

            return new Promise<PrivacyEvidence>(
                (resolve, reject) => {

                    const timeout = setTimeout(
                        () => {

                            settlePrivacyRequest(
                                id,
                                new Error(
                                    "Bridge privacy request timed out."
                                )
                            );
                        },

                        request.mode === "inspect"
                            ? 5000
                            : 90000
                    );

                    pendingPrivacyRequests.set(id, {

                        socket: ws,

                        request: {
                            ...message.payload
                        },

                        resolve,
                        reject,
                        timeout
                    });

                    try {

                        ws.send(
                            JSON.stringify(message),

                            error => {

                                if (error) {

                                    settlePrivacyRequest(
                                        id,
                                        new Error(
                                            "Bridge privacy request failed."
                                        )
                                    );
                                }
                            }
                        );

                    } catch {

                        settlePrivacyRequest(
                            id,
                            new Error(
                                "Bridge privacy request failed."
                            )
                        );
                    }
                }
            );
        },

        requestChatAuthorization(twitchUserId) {
            if (!/^[0-9]+$/.test(twitchUserId)) {
                return Promise.reject(
                    new Error("Verified Twitch user ID is required.")
                );
            }

            const ws = activeBridge;
            if (
                !ws ||
                ws.readyState !== WebSocket.OPEN
            ) {
                return Promise.reject(
                    new Error("Bridge is not connected.")
                );
            }

            const messageId = randomUUID();
            const serialized = JSON.stringify({
                protocolVersion: PROTOCOL_VERSION,
                messageId,
                type: "chat.authorization.request",
                sentAt: new Date().toISOString(),
                payload: { twitchUserId }
            });

            return new Promise<string>((resolve, reject) => {
                const timeout = setTimeout(() => {
                    settleChatAuthorization(
                        messageId,
                        new Error("Bridge authorization handoff timed out.")
                    );
                }, 15_000);

                pendingChatAuthorizations.set(messageId, {
                    socket: ws,
                    resolve,
                    reject,
                    timeout
                });

                ws.send(serialized, error => {
                    if (error) {
                        settleChatAuthorization(
                            messageId,
                            new Error("Bridge authorization handoff failed.")
                        );
                    }
                });
            });
        },
        getChatConnectionStatus(twitchUserId) {
            return new Promise<ChatConnectionStatus>(
                (resolve, reject) => {
                    sendControlRequest(
                        "status",
                        "chat.connection.status.request",
                        twitchUserId,
                        resolve,
                        undefined,
                        reject
                    );
                }
            );
        },
        disconnectChatAuthorization(twitchUserId) {
            return new Promise<void>((resolve, reject) => {
                sendControlRequest(
                    "disconnect",
                    "chat.authorization.disconnect.request",
                    twitchUserId,
                    undefined,
                    resolve,
                    reject
                );
            });
        },
        setChatAuthorizationRevokedHandler(handler) {
            chatAuthorizationRevokedHandler = handler;
        },
        setChatAuthorizationSnapshotHandler(handler) {
            chatAuthorizationSnapshotHandler = handler;
            if (handler && pendingAuthorizationSnapshot) {
                try {
                    applyAuthorizationSnapshot(
                        pendingAuthorizationSnapshot
                    );
                } catch (error) {
                    console.error(
                        "[Gateway] Failed to apply pending Twitch authorization snapshot:",
                        error instanceof Error ? error.message : "Unknown error"
                    );
                }
            }
        },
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

    function sendControlRequest(
        type: "status" | "disconnect",
        messageType:
            | "chat.connection.status.request"
            | "chat.authorization.disconnect.request",
        twitchUserId: string,
        resolveStatus:
            | ((status: ChatConnectionStatus) => void)
            | undefined,
        resolveDisconnect: (() => void) | undefined,
        reject: (error: Error) => void
    ): void {
        if (!/^[0-9]+$/.test(twitchUserId)) {
            reject(new Error("Verified Twitch user ID is required."));
            return;
        }

        const ws = activeBridge;
        if (!ws || ws.readyState !== WebSocket.OPEN) {
            reject(new Error("Bridge is not connected."));
            return;
        }

        const messageId = randomUUID();
        const serialized = JSON.stringify({
            protocolVersion: PROTOCOL_VERSION,
            messageId,
            type: messageType,
            sentAt: new Date().toISOString(),
            payload: { twitchUserId }
        });

        const timeout = setTimeout(() => {
            settleControlRequest(
                messageId,
                new Error("Bridge owner request timed out.")
            );
        }, type === "status" ? 5000 : 35_000);

        const pending: PendingControlRequest = type === "status"
            ? {
                socket: ws,
                type,
                reject,
                timeout,
                resolveStatus
            }
            : {
                socket: ws,
                type,
                reject,
                timeout,
                resolveDisconnect
            };

        pendingControlRequests.set(messageId, pending);

        ws.send(serialized, error => {
            if (error) {
                settleControlRequest(
                    messageId,
                    new Error("Bridge owner request failed.")
                );
            }
        });
    }

}
