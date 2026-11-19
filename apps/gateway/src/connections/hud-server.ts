import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocket, WebSocketServer } from "ws";

import {
    ChatMessageSchema,
    ClientToGatewaySchema,
    PROTOCOL_VERSION,
    type GatewayToClientMessage
} from "@hkc/streamconnect-shared";

import {
    HudTicketStore,
    type HudTicketIdentity
} from "../auth/hud-ticket-store.js";

import type {
    ChannelAuthorizationStore
} from "../auth/channel-authorization-store.js";

import type {
    MessageStore
} from "../messaging/message-store.js";

import type {
    DeliveryStore
} from "../messaging/delivery-store.js";

import { HudAckTracker } from "../messaging/hud-ack-tracker.js";
import { createHudMessageId } from "../messaging/hud-message-id.js";

import type {
    HudFilterStore
} from "../filters/hud-filter-store.js";

export interface HudServerOptions {
    ticketStore: HudTicketStore;
    authorizationStore?: ChannelAuthorizationStore;
    messageStore?: MessageStore;
    deliveryStore?: DeliveryStore;
    port?: number;
    ackTimeoutMs?: number;
    maxSessionAttempts?: number;
    filterStore?: HudFilterStore;
}

type SessionState = "CONNECTED" | "AUTHENTICATED" | "READY";

interface RetryEntry {
    recipientId: string;
    eventSubMessageId: string;
    protocolMessageId: string;
    attempts: number;
    timer: ReturnType<typeof setTimeout> | null;
}

const DEFAULT_ACK_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_SESSION_ATTEMPTS = 3;
const MAX_SESSION_ACK_HISTORY = 1000;

export async function startHudServer(options: HudServerOptions) {
    const ackTimeoutMs =
        options.ackTimeoutMs ?? DEFAULT_ACK_TIMEOUT_MS;

    const maxSessionAttempts =
        options.maxSessionAttempts ?? DEFAULT_MAX_SESSION_ATTEMPTS;

    if (
        !Number.isSafeInteger(ackTimeoutMs) ||
        ackTimeoutMs < 1 ||
        ackTimeoutMs > 2_147_483_647
    ) {
        throw new RangeError(
            "ackTimeoutMs must be an integer between 1 and 2147483647."
        );
    }

    if (
        !Number.isSafeInteger(maxSessionAttempts) ||
        maxSessionAttempts < 1
    ) {
        throw new RangeError(
            "maxSessionAttempts must be a positive safe integer."
        );
    }

    const server = createServer((_request, response) => {
        response.writeHead(404);
        response.end();
    });

    const wss = new WebSocketServer({
        noServer: true,
        maxPayload: 4096
    });

    const authenticated = new Map<WebSocket, HudTicketIdentity>();
    const selections = new Map<WebSocket, readonly string[]>();
    const ackTrackers = new Map<WebSocket, HudAckTracker>();
    const readySessions = new Set<WebSocket>();

    const acknowledgedInSession = new Map<
        WebSocket,
        Set<string>
    >();

    const retries = new Map<
        WebSocket,
        Map<string, RetryEntry>
    >();

    // Persistiert nur innerhalb der WebSocket-Sitzung.
    // Ein Kanalwechsel darf diesen ZÃ¤hler nicht lÃ¶schen.
    const sessionAttemptCounts = new Map<
        WebSocket,
        Map<string, number>
    >();

    function send(
        ws: WebSocket,
        message: GatewayToClientMessage
    ): void {
        if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify(message));
        }
    }

    function envelope<
        T extends GatewayToClientMessage["type"]
    >(
        type: T,
        payload: Extract<
            GatewayToClientMessage,
            { type: T }
        >["payload"]
    ): Extract<
        GatewayToClientMessage,
        { type: T }
    > {
        return {
            protocolVersion: PROTOCOL_VERSION,
            messageId: randomUUID(),
            type,
            sentAt: new Date().toISOString(),
            payload
        } as Extract<
            GatewayToClientMessage,
            { type: T }
        >;
    }

    function getActiveChannels(recipientId: string): string[] {
        const store = options.authorizationStore;

        if (!store) {
            return [];
        }

        const activeChannels = new Set<string>();

        for (const [ws, identity] of authenticated) {
            if (
                identity.recipientId !== recipientId ||
                ws.readyState !== WebSocket.OPEN
            ) {
                continue;
            }

            const selected = selections.get(ws) ?? [];

            for (const channelId of selected) {
                if (store.isAuthorized(recipientId, channelId)) {
                    activeChannels.add(channelId);
                }
            }
        }

        return [...activeChannels];
    }

    function getSessionAttempts(
        ws: WebSocket,
        messageId: string
    ): number {
        return sessionAttemptCounts.get(ws)?.get(messageId) ?? 0;
    }

    function recordSessionAttempt(
        ws: WebSocket,
        messageId: string
    ): number {
        const counts = sessionAttemptCounts.get(ws);

        if (!counts) {
            throw new Error("HUD session attempt store unavailable.");
        }

        const next = (counts.get(messageId) ?? 0) + 1;

        counts.set(messageId, next);

        return next;
    }

    function clearRetry(
        ws: WebSocket,
        messageId: string
    ): void {
        const entries = retries.get(ws);
        const entry = entries?.get(messageId);

        if (!entry) {
            return;
        }

        if (entry.timer) {
            clearTimeout(entry.timer);
            entry.timer = null;
        }

        entries?.delete(messageId);
    }

    function clearSessionRetries(ws: WebSocket): void {
        const entries = retries.get(ws);

        if (entries) {
            for (const entry of entries.values()) {
                if (entry.timer) {
                    clearTimeout(entry.timer);
                    entry.timer = null;
                }
            }

            entries.clear();
            retries.delete(ws);
        }

        sessionAttemptCounts.delete(ws);
    }

    function removeTrackedDelivery(
        ws: WebSocket,
        entry: RetryEntry
    ): void {
        clearRetry(ws, entry.protocolMessageId);

        ackTrackers.get(ws)?.remove(
            entry.protocolMessageId,
            entry.recipientId
        );
    }

    function readChat(entry: RetryEntry) {
        const stored = options.messageStore?.getMessage(
            entry.eventSubMessageId
        );

        if (!stored) {
            return null;
        }

        try {
            const parsed = ChatMessageSchema.safeParse(
                JSON.parse(stored.payloadJson)
            );

            return parsed.success ? parsed.data : null;
        } catch {
            return null;
        }
    }

    function isChatExcluded(
        recipientId: string,
        channelId: string,
        authorId: string
    ): boolean {
        return options.filterStore?.isExcluded({
            recipientId,
            channelId,
            authorId
        }) ?? false;
    }

    function isDeliveryAllowed(
        ws: WebSocket,
        entry: RetryEntry
    ): boolean {
        const identity = authenticated.get(ws);
        const store = options.authorizationStore;

        if (
            !identity ||
            identity.recipientId !== entry.recipientId ||
            !readySessions.has(ws) ||
            ws.readyState !== WebSocket.OPEN ||
            !store
        ) {
            return false;
        }

        const chat = readChat(entry);

        if (!chat) {
            return false;
        }

        return (
            (selections.get(ws) ?? []).includes(chat.channel.id) &&
            store.isAuthorized(
                entry.recipientId,
                chat.channel.id
            ) &&
            !isChatExcluded(
                entry.recipientId,
                chat.channel.id,
                chat.author.id
            )
        );
    }

    function sendDelivery(
        ws: WebSocket,
        entry: RetryEntry
    ): boolean {
        const deliveryStore = options.deliveryStore;

        if (!deliveryStore) {
            removeTrackedDelivery(ws, entry);
            return false;
        }

        if (
            getSessionAttempts(ws, entry.protocolMessageId) >=
            maxSessionAttempts
        ) {
            return false;
        }

        const current = deliveryStore.getDelivery(
            entry.recipientId,
            entry.eventSubMessageId
        );

        if (!current || current.status !== "pending") {
            removeTrackedDelivery(ws, entry);
            return false;
        }

        if (!isDeliveryAllowed(ws, entry)) {
            removeTrackedDelivery(ws, entry);
            return false;
        }

        const chat = readChat(entry);

        if (!chat) {
            removeTrackedDelivery(ws, entry);
            return false;
        }

        if (
            !deliveryStore.recordAttempt(
                entry.recipientId,
                entry.eventSubMessageId
            )
        ) {
            removeTrackedDelivery(ws, entry);
            return false;
        }

        entry.attempts = recordSessionAttempt(
            ws,
            entry.protocolMessageId
        );

        const outgoing: GatewayToClientMessage = {
            protocolVersion: PROTOCOL_VERSION,
            messageId: entry.protocolMessageId,
            type: "chat.message",
            sentAt: new Date().toISOString(),
            payload: chat
        };

        try {
            ws.send(JSON.stringify(outgoing), error => {
                if (!error) {
                    return;
                }

                const latest = deliveryStore.getDelivery(
                    entry.recipientId,
                    entry.eventSubMessageId
                );

                if (latest?.status === "acknowledged") {
                    return;
                }

                removeTrackedDelivery(ws, entry);

                if (ws.readyState === WebSocket.OPEN) {
                    ws.terminate();
                }
            });
        } catch {
            removeTrackedDelivery(ws, entry);

            if (ws.readyState === WebSocket.OPEN) {
                ws.terminate();
            }

            return false;
        }

        entry.timer = setTimeout(() => {
            entry.timer = null;

            if (
                retries.get(ws)?.get(entry.protocolMessageId) !== entry
            ) {
                return;
            }

            const latest = deliveryStore.getDelivery(
                entry.recipientId,
                entry.eventSubMessageId
            );

            if (!latest) {
                removeTrackedDelivery(ws, entry);
                return;
            }

            if (latest.status === "acknowledged") {
                // Eine andere Sitzung hat bestÃ¤tigt.
                // Den Tracker fÃ¼r ein verspÃ¤tetes ACK behalten.
                return;
            }

            if (!isDeliveryAllowed(ws, entry)) {
                removeTrackedDelivery(ws, entry);
                return;
            }

            if (
                getSessionAttempts(ws, entry.protocolMessageId) >=
                maxSessionAttempts
            ) {
                // Kein weiterer Versand, aber ACK bleibt gÃ¼ltig.
                return;
            }

            sendDelivery(ws, entry);
        }, ackTimeoutMs);

        return true;
    }

    function deliverPending(recipientId: string): number {
        const messageStore = options.messageStore;
        const deliveryStore = options.deliveryStore;
        const authorizationStore = options.authorizationStore;

        if (
            !messageStore ||
            !deliveryStore ||
            !authorizationStore
        ) {
            return 0;
        }

        let delivered = 0;

        for (const [ws, identity] of authenticated) {
            if (
                identity.recipientId !== recipientId ||
                ws.readyState !== WebSocket.OPEN ||
                !readySessions.has(ws)
            ) {
                continue;
            }

            const selected = selections.get(ws) ?? [];
            const tracker = ackTrackers.get(ws);
            const sessionRetries = retries.get(ws);

            if (
                !tracker ||
                !sessionRetries ||
                selected.length === 0
            ) {
                continue;
            }

            const pending = deliveryStore.readPending(
                recipientId,
                100
            );

            for (const delivery of pending) {
                const stored = messageStore.getMessage(
                    delivery.eventSubMessageId
                );

                if (!stored) {
                    continue;
                }

                let payload: unknown;

                try {
                    payload = JSON.parse(stored.payloadJson);
                } catch {
                    continue;
                }

                const parsed = ChatMessageSchema.safeParse(payload);

                if (!parsed.success) {
                    continue;
                }

                const channelId = parsed.data.channel.id;

                if (
                    isChatExcluded(
                        recipientId,
                        channelId,
                        parsed.data.author.id
                    )
                ) {
                    continue;
                }

                if (
                    !selected.includes(channelId) ||
                    !authorizationStore.isAuthorized(
                        recipientId,
                        channelId
                    )
                ) {
                    continue;
                }

                const messageId = createHudMessageId(
                    recipientId,
                    delivery.eventSubMessageId
                );

                if (
                    sessionRetries.has(messageId) ||
                    tracker.get(messageId, recipientId)
                ) {
                    continue;
                }

                // Entscheidend: Auch nach Entfernung eines
                // Retry-Eintrags bleibt das Sitzungslimit erhalten.
                if (
                    getSessionAttempts(ws, messageId) >=
                    maxSessionAttempts
                ) {
                    continue;
                }

                if (!tracker.track({
                    recipientId,
                    eventSubMessageId:
                        delivery.eventSubMessageId,
                    protocolMessageId: messageId
                })) {
                    continue;
                }

                const entry: RetryEntry = {
                    recipientId,
                    eventSubMessageId:
                        delivery.eventSubMessageId,
                    protocolMessageId: messageId,
                    attempts: getSessionAttempts(ws, messageId),
                    timer: null
                };

                sessionRetries.set(messageId, entry);

                if (sendDelivery(ws, entry)) {
                    delivered++;
                }
            }
        }

        return delivered;
    }

    server.on("upgrade", (request, socket, head) => {
        if (request.url !== "/hud") {
            socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
            socket.destroy();
            return;
        }

        wss.handleUpgrade(request, socket, head, ws => {
            wss.emit("connection", ws, request);
        });
    });

    wss.on("connection", ws => {
        let state: SessionState = "CONNECTED";

        let timeout:
            | ReturnType<typeof setTimeout>
            | undefined;

        const tracker = new HudAckTracker();

        ackTrackers.set(ws, tracker);
        acknowledgedInSession.set(ws, new Set());
        retries.set(ws, new Map());
        sessionAttemptCounts.set(ws, new Map());

        function armTimeout(reason: string): void {
            if (timeout) {
                clearTimeout(timeout);
            }

            timeout = setTimeout(() => {
                ws.close(1008, reason);
            }, 5000);
        }

        armTimeout("Authentication timeout");

        ws.on("message", (raw, isBinary) => {
            if (isBinary) {
                ws.close(1008, "Binary messages forbidden");
                return;
            }

            let parsed: unknown;

            try {
                parsed = JSON.parse(raw.toString());
            } catch {
                ws.close(1008, "Invalid JSON");
                return;
            }

            const result =
                ClientToGatewaySchema.safeParse(parsed);

            if (!result.success) {
                ws.close(1008, "Invalid protocol message");
                return;
            }

            const message = result.data;

            if (state === "CONNECTED") {
                if (message.type !== "auth.authenticate") {
                    ws.close(1008, "Authentication required");
                    return;
                }

                const identity = options.ticketStore.consume(
                    message.payload.ticket
                );

                if (!identity) {
                    ws.close(1008, "Authentication failed");
                    return;
                }

                authenticated.set(ws, identity);
                state = "AUTHENTICATED";

                send(
                    ws,
                    envelope("auth.result", {
                        authenticated: true
                    })
                );

                armTimeout("Client hello timeout");
                return;
            }

            if (state === "AUTHENTICATED") {
                if (message.type !== "client.hello") {
                    ws.close(1008, "Client hello required");
                    return;
                }

                state = "READY";
                readySessions.add(ws);

                if (timeout) {
                    clearTimeout(timeout);
                    timeout = undefined;
                }

                send(
                    ws,
                    envelope("connection.ready", {
                        serverTime: new Date().toISOString()
                    })
                );

                return;
            }

            if (state !== "READY") {
                return;
            }

            if (
                message.type === "filter.list.get" ||
                message.type === "filter.user.add" ||
                message.type === "filter.user.remove"
            ) {
                const identity = authenticated.get(ws);
                const filterStore = options.filterStore;

                if (!identity || !filterStore) {
                    ws.close(1008, "Filter service unavailable");
                    return;
                }

                const recipientId = identity.recipientId;

                if (message.type !== "filter.list.get") {
                    const { scope, channelId } = message.payload;

                    if (
                        scope === "channel" &&
                        (
                            !options.authorizationStore ||
                            !options.authorizationStore.isAuthorized(
                                recipientId,
                                channelId!
                            )
                        )
                    ) {
                        send(
                            ws,
                            envelope("error", {
                                code: "CHANNEL_NOT_AUTHORIZED",
                                message: "Channel is not authorized.",
                                retryable: false
                            })
                        );
                        return;
                    }
                }

                try {
                    if (message.type === "filter.user.add") {
                        filterStore.add(
                            recipientId,
                            message.payload.scope,
                            message.payload.channelId,
                            message.payload.twitchUserId,
                            message.payload.twitchLogin
                        );
                    }

                    if (message.type === "filter.user.remove") {
                        filterStore.remove(
                            recipientId,
                            message.payload.scope,
                            message.payload.channelId,
                            message.payload.twitchUserId
                        );
                    }

                    const excludedUsers = filterStore.list(recipientId);

                    // Auch andere aktive HUD-Sitzungen desselben
                    // EmpfÃ¤ngers erhalten den aktuellen Filterstand.
                    for (const [client, clientIdentity] of authenticated) {
                        if (
                            clientIdentity.recipientId !== recipientId ||
                            !readySessions.has(client) ||
                            client.readyState !== WebSocket.OPEN
                        ) {
                            continue;
                        }

                        send(
                            client,
                            envelope("filter.list.updated", {
                                excludedUsers
                            })
                        );
                    }

                    // Bereits laufende Retries erneut gegen die
                    // aktuellen Ausschlussregeln prÃ¼fen.
                    for (const [client, clientIdentity] of authenticated) {
                        if (clientIdentity.recipientId !== recipientId) {
                            continue;
                        }

                        for (const entry of [
                            ...(retries.get(client)?.values() ?? [])
                        ]) {
                            if (!isDeliveryAllowed(client, entry)) {
                                removeTrackedDelivery(client, entry);
                            }
                        }
                    }

                    // Nach dem Entfernen eines Filters kÃ¶nnen
                    // weiterhin ausstehende Nachrichten zugestellt werden.
                    if (message.type === "filter.user.remove") {
                        deliverPending(recipientId);
                    }
                } catch (error) {
                    console.error(
                        "[Gateway] HUD filter operation failed:",
                        error
                    );

                    send(
                        ws,
                        envelope("error", {
                            code: "INTERNAL_ERROR",
                            message: "Filter operation failed.",
                            retryable: true
                        })
                    );
                }

                return;
            }

            if (message.type === "channel.selection.set") {
                const identity = authenticated.get(ws);
                const store = options.authorizationStore;

                if (!identity || !store) {
                    ws.close(
                        1008,
                        "Channel authorization unavailable"
                    );
                    return;
                }

                const requestedChannels = [
                    ...new Set(message.payload.channelIds)
                ];

                if (
                    !store.validateSelection(
                        identity.recipientId,
                        requestedChannels
                    )
                ) {
                    ws.close(1008, "Channel not authorized");
                    return;
                }

                selections.set(ws, requestedChannels);

                for (
                    const entry of
                    retries.get(ws)?.values() ?? []
                ) {
                    if (!isDeliveryAllowed(ws, entry)) {
                        removeTrackedDelivery(ws, entry);
                    }
                }

                send(
                    ws,
                    envelope(
                        "channel.selection.updated",
                        { channelIds: requestedChannels }
                    )
                );

                deliverPending(identity.recipientId);
                return;
            }

            if (message.type === "chat.ack") {
                const identity = authenticated.get(ws);
                const tracker = ackTrackers.get(ws);
                const deliveryStore = options.deliveryStore;

                if (!identity || !tracker || !deliveryStore) {
                    ws.close(1008, "ACK processing unavailable");
                    return;
                }

                const messageId = message.payload.messageId;

                const tracked = tracker.get(
                    messageId,
                    identity.recipientId
                );

                if (!tracked) {
                    if (
                        acknowledgedInSession
                            .get(ws)
                            ?.has(messageId)
                    ) {
                        return;
                    }

                    ws.close(1008, "Unknown delivery ACK");
                    return;
                }

                const acknowledged = deliveryStore.acknowledge(
                    identity.recipientId,
                    tracked.eventSubMessageId
                );

                if (!acknowledged) {
                    const existing = deliveryStore.getDelivery(
                        identity.recipientId,
                        tracked.eventSubMessageId
                    );

                    if (existing?.status !== "acknowledged") {
                        ws.close(1008, "Delivery ACK rejected");
                        return;
                    }
                }

                removeTrackedDelivery(ws, {
                    recipientId: identity.recipientId,
                    eventSubMessageId:
                        tracked.eventSubMessageId,
                    protocolMessageId: messageId,
                    attempts: 0,
                    timer: null
                });

                const history = acknowledgedInSession.get(ws);

                if (history) {
                    history.add(messageId);

                    if (history.size > MAX_SESSION_ACK_HISTORY) {
                        const oldest = history.values().next().value;

                        if (oldest !== undefined) {
                            history.delete(oldest);
                        }
                    }
                }

                return;
            }

            if (message.type === "connection.ping") {
                send(
                    ws,
                    envelope("connection.pong", {
                        nonce: message.payload.nonce
                    })
                );
                return;
            }

            ws.close(1008, "Message not permitted");
        });

        ws.on("close", () => {
            if (timeout) {
                clearTimeout(timeout);
            }

            authenticated.delete(ws);
            selections.delete(ws);
            readySessions.delete(ws);
            acknowledgedInSession.delete(ws);

            clearSessionRetries(ws);

            tracker.clear();
            ackTrackers.delete(ws);
        });
    });

    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);

        server.listen(options.port ?? 0, "127.0.0.1", () => {
            server.off("error", reject);
            resolve();
        });
    });

    const address = server.address() as AddressInfo;

    return {
        port: address.port,
        authenticated,
        getActiveChannels,
        deliverPending,

        async close(): Promise<void> {
            for (const client of wss.clients) {
                clearSessionRetries(client);
                client.terminate();
            }

            await new Promise<void>((resolve, reject) => {
                wss.close(error => {
                    if (error) reject(error);
                    else resolve();
                });
            });

            await new Promise<void>((resolve, reject) => {
                server.close(error => {
                    if (error) reject(error);
                    else resolve();
                });
            });
        }
    };
}
