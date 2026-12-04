import { APP_VERSION } from "../version.js";

import { randomUUID } from "node:crypto";
import WebSocket from "ws";

import {
    GatewayToBridgeSchema,
    BridgeToGatewaySchema
} from "@hkc/streamconnect-shared";

import type {
    ConvertedEventSubChat
} from "../twitch/chat-message-converter.js";

const GATEWAY_URL =
    process.env.BRIDGE_GATEWAY_URL ??
    "ws://127.0.0.1:3002";

const secret = process.env.BRIDGE_GATEWAY_SECRET;

if (
    !secret ||
    Buffer.byteLength(secret, "utf8") < 32
) {
    throw new Error(
        "BRIDGE_GATEWAY_SECRET must contain at least 32 UTF-8 bytes."
    );
}

const CONNECT_TIMEOUT_MS = 5000;
const RECONNECT_BASE_MS = 250;
const RECONNECT_MAX_MS = 10000;
const CLOSE_TIMEOUT_MS = 2000;
const DELIVERY_TIMEOUT_MS = 60000;
const MAX_PENDING_MESSAGES = 500;
const CHAT_AUTHORIZATION_REQUEST_MAX_AGE_MS = 15_000;

function handshakeTimeoutMs(): number {
    const fallback = 5000;

    if (
        process.env.NODE_ENV !== "test" ||
        process.env.BRIDGE_TEST_HANDSHAKE_TIMEOUT_MS === undefined
    ) {
        return fallback;
    }

    const value = Number(
        process.env.BRIDGE_TEST_HANDSHAKE_TIMEOUT_MS
    );

    if (
        !Number.isInteger(value) ||
        value < 100 ||
        value > 30000
    ) {
        throw new Error(
            "Invalid BRIDGE_TEST_HANDSHAKE_TIMEOUT_MS."
        );
    }

    return value;
}

const HANDSHAKE_TIMEOUT_MS =
    handshakeTimeoutMs();

interface PendingDelivery {
    messageId: string;
    eventSubMessageId: string;
    serialized: string;
    resolve(): void;
    reject(error: Error): void;
    timeout: ReturnType<typeof setTimeout>;
    sentOn: WebSocket | null;
}

export interface ChannelRegistration {
    channelId: string;
    channelLogin: string;
    displayName: string;
    ownerTwitchId: string;
}

interface RegistrationState {
    channel: ChannelRegistration;
    messageId: string | null;
    sentOn: WebSocket | null;
    status: "queued" | "inflight" | "accepted" | "rejected";
}

export type ChatAuthorizationHandler = (
    twitchUserId: string
) => Promise<string>;

export interface ChatConnectionStatus {
    authorized: boolean;
    eventSubConnected: boolean;
}

export type ChatConnectionStatusHandler = (
    twitchUserId: string
) => ChatConnectionStatus;

export type ChatAuthorizationDisconnectHandler = (
    twitchUserId: string
) => Promise<void>;

export type ChatAuthorizationSnapshotProvider = () => string[];

type PrivacyRequest = Extract<
    ReturnType<typeof GatewayToBridgeSchema.parse>,
    { type: "privacy.revocation.request" }
>["payload"];

type PrivacyResult = Extract<
    ReturnType<typeof BridgeToGatewaySchema.parse>,
    { type: "privacy.revocation.result" }
>["payload"];

export type PrivacyRevocationHandler = (
    request: PrivacyRequest
) => Promise<NonNullable<PrivacyResult["evidence"]>>;

let privacyRevocationHandler:
    PrivacyRevocationHandler | null = null;

const seenPrivacyExecutions =
    new Map<string, number>();

export function setPrivacyRevocationHandler(
    handler: PrivacyRevocationHandler | null
): void {

    privacyRevocationHandler = handler;
}

const registrations = new Map<string, RegistrationState>();
const registrationMessages = new Map<string, string>();
const authorizationRequests = new Map<
    string,
    {
        expiresAt: number;
        result: Promise<string | null>;
    }
>();
let chatAuthorizationHandler: ChatAuthorizationHandler | null = null;
let chatConnectionStatusHandler: ChatConnectionStatusHandler | null = null;
let chatAuthorizationDisconnectHandler:
    ChatAuthorizationDisconnectHandler | null = null;
let chatAuthorizationSnapshotProvider:
    ChatAuthorizationSnapshotProvider | null = null;

let socket: WebSocket | null = null;
let ready = false;
let stopping = false;
let reconnectAttempt = 0;

let reconnectTimer:
    ReturnType<typeof setTimeout> | null = null;

let handshakeTimer:
    ReturnType<typeof setTimeout> | null = null;

let shutdownPromise: Promise<void> | null = null;

const pending =
    new Map<string, PendingDelivery>();
const pendingRevocations = new Set<string>();
const inflightRevocations = new Set<string>();

function clearReconnectTimer(): void {
    if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }
}

function clearHandshakeTimer(): void {
    if (handshakeTimer !== null) {
        clearTimeout(handshakeTimer);
        handshakeTimer = null;
    }
}

function reconnectDelay(attempt: number): number {
    return Math.min(
        RECONNECT_MAX_MS,
        RECONNECT_BASE_MS *
        2 ** Math.min(attempt - 1, 6)
    );
}

function finishDelivery(
    delivery: PendingDelivery,
    error?: Error
): void {
    if (!pending.delete(delivery.messageId)) {
        return;
    }

    clearTimeout(delivery.timeout);

    if (error) {
        delivery.reject(error);
    } else {
        delivery.resolve();
    }
}

function flushRevocations(): void {
    const ws = socket;
    if (stopping || !ready || !ws || ws.readyState !== WebSocket.OPEN) {
        return;
    }

    for (const twitchUserId of pendingRevocations) {
        if (inflightRevocations.has(twitchUserId)) continue;
        inflightRevocations.add(twitchUserId);

        const message = BridgeToGatewaySchema.parse({
            protocolVersion: 1,
            messageId: randomUUID(),
            type: "chat.authorization.revoked",
            sentAt: new Date().toISOString(),
            payload: { twitchUserId }
        });

        ws.send(JSON.stringify(message), error => {
            if (!error || socket !== ws) return;
            inflightRevocations.delete(twitchUserId);
            if (!stopping) ws.terminate();
        });
    }
}

function sendAuthorizationSnapshot(): void {
    const ws = socket;
    if (
        stopping ||
        !ready ||
        !ws ||
        ws.readyState !== WebSocket.OPEN ||
        !chatAuthorizationSnapshotProvider
    ) {
        return;
    }

    let twitchUserIds: string[];
    try {
        twitchUserIds = chatAuthorizationSnapshotProvider();
    } catch {
        return;
    }

    let message: ReturnType<typeof BridgeToGatewaySchema.parse>;
    try {
        message = BridgeToGatewaySchema.parse({
            protocolVersion: 1,
            messageId: randomUUID(),
            type: "chat.authorization.snapshot",
            sentAt: new Date().toISOString(),
            payload: { twitchUserIds }
        });
    } catch {
        return;
    }

    ws.send(JSON.stringify(message));
}

function flushRegistrations(): void {
    const ws = socket;
    if (stopping || !ready || !ws || ws.readyState !== WebSocket.OPEN) {
        return;
    }

    for (const registration of registrations.values()) {
        if (registration.sentOn === ws) continue;

        const messageId = randomUUID();
        const envelope = BridgeToGatewaySchema.parse({
            protocolVersion: 1,
            messageId,
            type: "channel.register",
            sentAt: new Date().toISOString(),
            payload: registration.channel
        });

        registration.messageId = messageId;
        registration.sentOn = ws;
        registration.status = "inflight";
        registrationMessages.set(messageId, registration.channel.channelId);

        ws.send(JSON.stringify(envelope), error => {
            if (!error) return;
            if (registration.messageId === messageId) {
                registration.messageId = null;
                registration.sentOn = null;
                registration.status = "queued";
            }
            registrationMessages.delete(messageId);
            console.error("[Bridge] Channel registration send failed:", error.message);
            if (socket === ws && !stopping) ws.terminate();
        });
    }
}

export function registerChannel(channel: ChannelRegistration): void {
    if (stopping) throw new Error("Gateway client is shutting down.");
    const previous = registrations.get(channel.channelId);
    if (previous?.messageId) registrationMessages.delete(previous.messageId);

    registrations.set(channel.channelId, {
        channel: { ...channel },
        messageId: null,
        sentOn: null,
        status: "queued"
    });
    flushRegistrations();
}

export function setChatAuthorizationHandler(
    handler: ChatAuthorizationHandler | null
): void {
    chatAuthorizationHandler = handler;
}

export function setChatConnectionStatusHandler(
    handler: ChatConnectionStatusHandler | null
): void {
    chatConnectionStatusHandler = handler;
}

export function setChatAuthorizationDisconnectHandler(
    handler: ChatAuthorizationDisconnectHandler | null
): void {
    chatAuthorizationDisconnectHandler = handler;
}

export function setChatAuthorizationSnapshotProvider(
    provider: ChatAuthorizationSnapshotProvider | null
): void {
    chatAuthorizationSnapshotProvider = provider;
    sendAuthorizationSnapshot();
}

export function notifyChatAuthorizationRevoked(
    twitchUserId: string
): void {
    if (!/^[0-9]+$/.test(twitchUserId)) {
        throw new Error("Invalid Twitch user ID.");
    }
    pendingRevocations.add(twitchUserId);
    flushRevocations();
}

function flushPending(): void {
    const ws = socket;

    if (
        stopping ||
        !ready ||
        !ws ||
        ws.readyState !== WebSocket.OPEN
    ) {
        return;
    }

    for (const delivery of pending.values()) {
        if (delivery.sentOn === ws) {
            continue;
        }

        delivery.sentOn = ws;

        ws.send(
            delivery.serialized,
            error => {
                if (!error) {
                    return;
                }

                if (delivery.sentOn === ws) {
                    delivery.sentOn = null;
                }

                console.error(
                    "[Bridge] Gateway send failed:",
                    error.message
                );

                if (
                    socket === ws &&
                    !stopping
                ) {
                    ws.terminate();
                }
            }
        );
    }
}

function scheduleReconnect(): void {
    if (
        stopping ||
        reconnectTimer !== null
    ) {
        return;
    }

    reconnectAttempt++;

    const delay = reconnectDelay(
        reconnectAttempt
    );

    console.log(
        `[Bridge] Gateway reconnect in ${delay} ms (attempt ${reconnectAttempt}).`
    );

    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;

        if (!stopping) {
            connect();
        }
    }, delay);
}

function rejectConnection(
    ws: WebSocket,
    code: number,
    reason: string
): void {
    if (ws.readyState === WebSocket.OPEN) {
        ws.close(code, reason);
    } else if (
        ws.readyState === WebSocket.CONNECTING
    ) {
        ws.terminate();
    }
}

function sendChatAuthorizationResult(
    ws: WebSocket,
    acknowledgedMessageId: string,
    authorizationUrl: string | null
): void {
    if (
        stopping ||
        socket !== ws ||
        ws.readyState !== WebSocket.OPEN
    ) {
        return;
    }

    const accepted = authorizationUrl !== null;
    const response = BridgeToGatewaySchema.parse({
        protocolVersion: 1,
        messageId: randomUUID(),
        type: "chat.authorization.result",
        sentAt: new Date().toISOString(),
        payload: {
            acknowledgedMessageId,
            accepted,
            authorizationUrl,
            reason: accepted ? null : "AUTHORIZATION_UNAVAILABLE"
        }
    });

    ws.send(JSON.stringify(response), error => {
        if (error && socket === ws && !stopping) {
            console.error(
                "[Bridge] Authorization response send failed."
            );
            ws.terminate();
        }
    });
}

function connect(): void {
    if (stopping) {
        return;
    }

    if (
        socket !== null &&
        socket.readyState !== WebSocket.CLOSED
    ) {
        return;
    }

    ready = false;

    let ws: WebSocket;

    try {
        ws = new WebSocket(
            GATEWAY_URL,
            {
                headers: {
                    Authorization: `Bearer ${secret}`
                },
                handshakeTimeout:
                    CONNECT_TIMEOUT_MS,
                perMessageDeflate: false
            }
        );
    } catch (error) {
        console.error(
            "[Bridge] Gateway connection creation failed:",
            error instanceof Error
                ? error.message
                : "Unknown error"
        );

        scheduleReconnect();
        return;
    }

    socket = ws;

    ws.on("open", () => {
        if (stopping || socket !== ws) {
            rejectConnection(
                ws,
                1000,
                "Bridge shutdown"
            );
            return;
        }

        console.log(
            "[Bridge] Connected to Gateway."
        );

        handshakeTimer = setTimeout(() => {
            if (
                stopping ||
                socket !== ws ||
                ready
            ) {
                return;
            }

            console.warn(
                "[Bridge] Gateway handshake timeout."
            );

            ws.terminate();
        }, HANDSHAKE_TIMEOUT_MS);

        ws.send(JSON.stringify({
            protocolVersion: 1,
            messageId: randomUUID(),
            type: "bridge.hello",
            sentAt: new Date().toISOString(),
            payload: {
                bridgeVersion: APP_VERSION,
                nodeVersion: process.version
            }
        }));
    });

    ws.on("message", (raw, isBinary) => {
        if (stopping || socket !== ws) {
            return;
        }

        if (isBinary) {
            rejectConnection(
                ws,
                1003,
                "Binary messages not supported"
            );
            return;
        }

        let parsedJson: unknown;

        try {
            parsedJson = JSON.parse(
                raw.toString()
            );
        } catch {
            rejectConnection(
                ws,
                1007,
                "Invalid JSON"
            );
            return;
        }

        const result =
            GatewayToBridgeSchema.safeParse(
                parsedJson
            );

        if (!result.success) {
            console.warn(
                "[Bridge] Invalid Gateway response."
            );

            rejectConnection(
                ws,
                1008,
                "Invalid Gateway response"
            );
            return;
        }

        const message = result.data;

        if (message.type === "bridge.ready") {
            if (ready) {
                rejectConnection(
                    ws,
                    1008,
                    "Duplicate handshake"
                );
                return;
            }

            ready = true;
            reconnectAttempt = 0;
            clearHandshakeTimer();

            console.log(
                "[Bridge] Gateway handshake completed."
            );

            flushRegistrations();
            flushPending();
            flushRevocations();
            sendAuthorizationSnapshot();
            return;
        }

        if (!ready) {
            rejectConnection(
                ws,
                1008,
                "Handshake required"
            );
            return;
        }

        if (message.type === "channel.register.result") {
            const acknowledgedId = message.payload.acknowledgedMessageId;
            const channelId = registrationMessages.get(acknowledgedId);
            if (!channelId) return;
            registrationMessages.delete(acknowledgedId);

            const registration = registrations.get(channelId);
            if (!registration || registration.messageId !== acknowledgedId ||
                registration.sentOn !== ws) return;

            registration.messageId = null;
            registration.status = message.payload.accepted ? "accepted" : "rejected";
            if (message.payload.accepted) {
                console.log("[Bridge] Channel registered:", channelId);
            } else {
                console.error("[Bridge] Channel registration rejected:",
                    channelId, message.payload.reason ?? "Unknown reason");
            }
            return;
        }

        if (message.type === "privacy.revocation.request") {

            const request = message.payload;

            const handler = privacyRevocationHandler;

            const now = Date.now();

            const createdAt =
                Date.parse(message.sentAt);

            function sendPrivacyResult(
                evidence: PrivacyResult["evidence"]
            ): void {

                if (
                    stopping ||
                    !ready ||
                    socket !== ws ||
                    ws.readyState !== WebSocket.OPEN
                ) {
                    return;
                }

                const response =
                    BridgeToGatewaySchema.safeParse({

                        protocolVersion: 1,

                        messageId: randomUUID(),

                        type:
                            "privacy.revocation.result",

                        sentAt:
                            new Date().toISOString(),

                        payload: {

                            acknowledgedMessageId:
                                message.messageId,

                            operationId:
                                request.operationId,

                            twitchUserId:
                                request.twitchUserId,

                            authorizationId:
                                request.authorizationId,

                            mode:
                                request.mode,

                            accepted:
                                evidence !== null,

                            evidence
                        }
                    });

                if (!response.success) {
                    ws.close(
                        1008,
                        "Invalid privacy response"
                    );
                    return;
                }

                ws.send(
                    JSON.stringify(response.data)
                );
            }

            if (
                !handler ||
                !Number.isFinite(createdAt) ||
                createdAt > now + 5000 ||
                now - createdAt >
                    CHAT_AUTHORIZATION_REQUEST_MAX_AGE_MS
            ) {
                sendPrivacyResult(null);
                return;
            }

            if (request.mode !== "inspect") {

                for (
                    const [id, expiresAt] of
                        seenPrivacyExecutions
                ) {
                    if (expiresAt <= now) {
                        seenPrivacyExecutions.delete(id);
                    }
                }

                if (
                    seenPrivacyExecutions.has(
                        message.messageId
                    ) ||
                    seenPrivacyExecutions.size >= 1024
                ) {
                    sendPrivacyResult(null);
                    return;
                }

                seenPrivacyExecutions.set(
                    message.messageId,
                    createdAt +
                        CHAT_AUTHORIZATION_REQUEST_MAX_AGE_MS +
                        5000
                );
            }

            void Promise.resolve()
                .then(() => handler(request))
                .then(
                    evidence =>
                        sendPrivacyResult(evidence),

                    () =>
                        sendPrivacyResult(null)
                )
                .catch(() => {
                    // Do not emit upstream details or
                    // credentials in protocol errors.
                    if (
                        socket === ws &&
                        ws.readyState === WebSocket.OPEN
                    ) {
                        ws.terminate();
                    }
                });

            return;
        }

        if (message.type === "chat.connection.status.request") {
            const requestCreatedAt = Date.parse(message.sentAt);
            const now = Date.now();
            const handler = chatConnectionStatusHandler;
            let status: ReturnType<ChatConnectionStatusHandler> | null = null;
            if (
                handler &&
                requestCreatedAt <= now + 5000 &&
                now - requestCreatedAt <=
                    CHAT_AUTHORIZATION_REQUEST_MAX_AGE_MS
            ) {
                try {
                    status = handler(message.payload.twitchUserId);
                } catch {
                    status = null;
                }
            }
            const response = BridgeToGatewaySchema.parse({
                protocolVersion: 1,
                messageId: randomUUID(),
                type: "chat.connection.status.result",
                sentAt: new Date().toISOString(),
                payload: {
                    acknowledgedMessageId: message.messageId,
                    accepted: status !== null,
                    authorized: status?.authorized ?? null,
                    eventSubConnected: status?.eventSubConnected ?? null,
                    reason: status ? null : "STATUS_UNAVAILABLE"
                }
            });
            ws.send(JSON.stringify(response));
            return;
        }

        if (message.type === "chat.authorization.disconnect.request") {
            const requestCreatedAt = Date.parse(message.sentAt);
            const now = Date.now();
            const handler = chatAuthorizationDisconnectHandler;

            if (
                !handler ||
                requestCreatedAt > now + 5000 ||
                now - requestCreatedAt >
                    CHAT_AUTHORIZATION_REQUEST_MAX_AGE_MS
            ) {
                const rejected = BridgeToGatewaySchema.parse({
                    protocolVersion: 1,
                    messageId: randomUUID(),
                    type: "chat.authorization.disconnect.result",
                    sentAt: new Date().toISOString(),
                    payload: {
                        acknowledgedMessageId: message.messageId,
                        accepted: false,
                        reason: "DISCONNECT_UNAVAILABLE"
                    }
                });
                ws.send(JSON.stringify(rejected));
                return;
            }

            void handler(message.payload.twitchUserId).then(
                () => {
                    if (socket !== ws || ws.readyState !== WebSocket.OPEN) {
                        return;
                    }
                    const response = BridgeToGatewaySchema.parse({
                        protocolVersion: 1,
                        messageId: randomUUID(),
                        type: "chat.authorization.disconnect.result",
                        sentAt: new Date().toISOString(),
                        payload: {
                            acknowledgedMessageId: message.messageId,
                            accepted: true,
                            reason: null
                        }
                    });
                    ws.send(JSON.stringify(response));
                },
                () => {
                    if (socket !== ws || ws.readyState !== WebSocket.OPEN) {
                        return;
                    }
                    const response = BridgeToGatewaySchema.parse({
                        protocolVersion: 1,
                        messageId: randomUUID(),
                        type: "chat.authorization.disconnect.result",
                        sentAt: new Date().toISOString(),
                        payload: {
                            acknowledgedMessageId: message.messageId,
                            accepted: false,
                            reason: "DISCONNECT_FAILED"
                        }
                    });
                    ws.send(JSON.stringify(response));
                }
            );
            return;
        }

        if (message.type === "chat.authorization.revoked.ack") {
            inflightRevocations.delete(message.payload.twitchUserId);
            if (message.payload.accepted) {
                pendingRevocations.delete(message.payload.twitchUserId);
            } else {
                setTimeout(flushRevocations, 1000).unref();
            }
            return;
        }

        if (message.type === "chat.authorization.request") {
            const now = Date.now();
            const requestCreatedAt = Date.parse(message.sentAt);
            if (
                requestCreatedAt > now + 5000 ||
                now - requestCreatedAt >
                    CHAT_AUTHORIZATION_REQUEST_MAX_AGE_MS
            ) {
                sendChatAuthorizationResult(
                    ws,
                    message.messageId,
                    null
                );
                return;
            }

            for (const [requestId, cached] of authorizationRequests) {
                if (cached.expiresAt <= now) {
                    authorizationRequests.delete(requestId);
                }
            }

            let cached = authorizationRequests.get(message.messageId);
            if (!cached) {
                if (authorizationRequests.size >= 1000) {
                    sendChatAuthorizationResult(
                        ws,
                        message.messageId,
                        null
                    );
                    return;
                }

                const handler = chatAuthorizationHandler;
                const result = handler
                    ? handler(message.payload.twitchUserId).catch(() => null)
                    : Promise.resolve(null);
                cached = {
                    expiresAt: now + 20 * 60_000,
                    result
                };
                authorizationRequests.set(message.messageId, cached);
            }

            cached.result.then(authorizationUrl => {
                sendChatAuthorizationResult(
                    ws,
                    message.messageId,
                    authorizationUrl
                );
            });
            return;
        }

        if (message.type === "bridge.ack") {
            const delivery = pending.get(
                message.payload.acknowledgedMessageId
            );

            if (!delivery) {
                return;
            }

            if (
                message.payload.eventSubMessageId !==
                delivery.eventSubMessageId
            ) {
                console.warn(
                    "[Bridge] Gateway ACK event ID mismatch."
                );

                rejectConnection(
                    ws,
                    1008,
                    "Invalid acknowledgement"
                );
                return;
            }

            if (message.payload.accepted) {
                console.log(
                    "[Bridge] Gateway persisted:",
                    delivery.eventSubMessageId
                );

                finishDelivery(delivery);
            } else {
                finishDelivery(
                    delivery,
                    new Error(
                        `Gateway rejected message: ${message.payload.reason ??
                        "Unknown reason"
                        }`
                    )
                );
            }
        }
    });

    ws.on("error", error => {
        if (!stopping) {
            console.error(
                "[Bridge] Gateway error:",
                error.message
            );
        }
    });

    ws.on("close", code => {
        if (socket !== ws) {
            return;
        }

        clearHandshakeTimer();
        ready = false;
        socket = null;
        inflightRevocations.clear();

        for (const delivery of pending.values()) {
            if (delivery.sentOn === ws) {
                delivery.sentOn = null;
            }
        }

        for (const registration of registrations.values()) {
            if (registration.sentOn === ws) {
                if (registration.messageId) {
                    registrationMessages.delete(registration.messageId);
                }
                registration.messageId = null;
                registration.sentOn = null;
                registration.status = "queued";
            }
        }

        console.log(
            "[Bridge] Gateway connection closed:",
            code
        );

        if (!stopping) {
            scheduleReconnect();
        }
    });
}

export function sendChatMessage(
    chat: ConvertedEventSubChat
): Promise<void> {
    if (stopping) {
        return Promise.reject(
            new Error(
                "Gateway client is shutting down."
            )
        );
    }

    if (
        pending.size >= MAX_PENDING_MESSAGES
    ) {
        return Promise.reject(
            new Error(
                "Gateway pending message limit reached."
            )
        );
    }

    const messageId = randomUUID();

    const envelope =
        BridgeToGatewaySchema.parse({
            protocolVersion: 1,
            messageId,
            type: "twitch.chat.message",
            sentAt: new Date().toISOString(),
            payload: chat
        });

    const serialized = JSON.stringify(
        envelope
    );

    return new Promise<void>(
        (resolve, reject) => {
            const timeout = setTimeout(() => {
                const delivery =
                    pending.get(messageId);

                if (delivery) {
                    finishDelivery(
                        delivery,
                        new Error(
                            "Gateway delivery timed out after 60 seconds."
                        )
                    );
                }
            }, DELIVERY_TIMEOUT_MS);

            const delivery: PendingDelivery = {
                messageId,
                eventSubMessageId:
                    chat.eventSubMessageId,
                serialized,
                resolve,
                reject,
                timeout,
                sentOn: null
            };

            pending.set(
                messageId,
                delivery
            );

            flushPending();
        }
    );
}

export function closeGatewayClient():
    Promise<void> {
    if (shutdownPromise) {
        return shutdownPromise;
    }

    stopping = true;
    ready = false;

    privacyRevocationHandler = null;

    seenPrivacyExecutions.clear();

    clearReconnectTimer();
    clearHandshakeTimer();
    registrations.clear();
    registrationMessages.clear();
    authorizationRequests.clear();
    pendingRevocations.clear();
    inflightRevocations.clear();
    chatAuthorizationSnapshotProvider = null;

    for (const delivery of pending.values()) {
        finishDelivery(
            delivery,
            new Error(
                "Gateway client shutdown."
            )
        );
    }

    shutdownPromise = new Promise<void>(
        resolve => {
            const ws = socket;

            if (
                ws === null ||
                ws.readyState === WebSocket.CLOSED
            ) {
                resolve();
                return;
            }

            let settled = false;

            const finish = (): void => {
                if (settled) {
                    return;
                }

                settled = true;
                clearTimeout(timeout);
                resolve();
            };

            const timeout = setTimeout(() => {
                if (
                    ws.readyState !== WebSocket.CLOSED
                ) {
                    ws.terminate();
                }

                finish();
            }, CLOSE_TIMEOUT_MS);

            ws.once("close", finish);

            if (
                ws.readyState === WebSocket.OPEN
            ) {
                ws.close(
                    1000,
                    "Bridge shutdown"
                );
            } else if (
                ws.readyState === WebSocket.CONNECTING
            ) {
                ws.terminate();
            }
        }
    );

    return shutdownPromise;
}

connect();
