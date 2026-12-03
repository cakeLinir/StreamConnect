import {
    readHudResourcePolicy,
    validateHudResourcePolicy,
    type HudResourcePolicy
} from "../resource-policy.js";

import { randomUUID } from "node:crypto";
import type { DeviceStore } from "../auth/device-store.js";
import { HudAccessPolicy } from "../auth/hud-access-policy.js";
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
    DeliveryStore,
    ReplayCursor
} from "../messaging/delivery-store.js";

import type {
    ChannelRegistryStore
} from "../auth/channel-registry-store.js";

import { HudAckTracker } from "../messaging/hud-ack-tracker.js";
import { createHudMessageId } from "../messaging/hud-message-id.js";

import {
    HudFilterCapacityError,
    type HudFilterStore
} from "../filters/hud-filter-store.js";

export interface HudServerOptions {
    betaAllowedDeviceIds?: Pick<ReadonlySet<string>, "has">;
    resourcePolicy?: Readonly<HudResourcePolicy>;
    ticketStore: HudTicketStore;
    deviceStore?: DeviceStore;
    authorizationStore?: ChannelAuthorizationStore;
    messageStore?: MessageStore;
    deliveryStore?: DeliveryStore;
    port?: number;
    ackTimeoutMs?: number;
    maxSessionAttempts?: number;
    filterStore?: HudFilterStore;
    channelRegistry?: ChannelRegistryStore;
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

// Hard per-session limits for delivery bookkeeping.
const MAX_SESSION_TRACKED_DELIVERIES = 1000;
const MAX_SESSION_ATTEMPT_ENTRIES = 1000;
const MAX_SESSION_RETRY_ENTRIES = 1000;

// Allow a controlled WebSocket close before forced termination.
const SESSION_CAPACITY_CLOSE_GRACE_MS = 5_000;

export async function startHudServer(options: HudServerOptions) {
    const resourcePolicy = options.resourcePolicy
        ? validateHudResourcePolicy(options.resourcePolicy)
        : readHudResourcePolicy();

    const maxSessionMs =
        resourcePolicy.maxSessionHours * 60 * 60 * 1000;

    let closing = false;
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

    const accessPolicy = new HudAccessPolicy(
        options.deviceStore,
        options.authorizationStore,
        options.channelRegistry,
        options.betaAllowedDeviceIds
    );
    const selections = new Map<WebSocket, readonly string[]>();
    const ackTrackers = new Map<WebSocket, HudAckTracker>();
    const readySessions = new Set<WebSocket>();
    const deliveryTotals = {
        chatFramesQueued: 0,
        acknowledgementsPersisted: 0,
        ackTimeouts: 0,
        rejectedAcks: 0
    };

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
    interface SessionAttemptEntry {
        eventSubMessageId: string;
        attempts: number;
    }

    const sessionAttemptCounts = new Map<
        WebSocket,
        Map<string, SessionAttemptEntry>
    >();

    interface ReplayState {
        cursor: ReplayCursor | null;
        requested: boolean;
        scanning: boolean;
        immediate: ReturnType<typeof setImmediate> | null;
    }

    const replayStates = new Map<WebSocket, ReplayState>();

    function closeForSessionCapacity(ws: WebSocket): void {
        if (ws.readyState !== WebSocket.OPEN) {
            return;
        }

        clearReplayState(ws);

        const trackerSize = ackTrackers.get(ws)?.size() ?? 0;
        const attemptSize = sessionAttemptCounts.get(ws)?.size ?? 0;
        const retrySize = retries.get(ws)?.size ?? 0;

        console.warn(
            "[Gateway] HUD session delivery capacity reached:",
            JSON.stringify({
                trackedDeliveries: trackerSize,
                attemptEntries: attemptSize,
                retryEntries: retrySize,
                trackedLimit: MAX_SESSION_TRACKED_DELIVERIES,
                attemptLimit: MAX_SESSION_ATTEMPT_ENTRIES,
                retryLimit: MAX_SESSION_RETRY_ENTRIES
            })
        );

        const forceCloseTimer = setTimeout(() => {
            if (ws.readyState !== WebSocket.CLOSED) {
                ws.terminate();
            }
        }, SESSION_CAPACITY_CLOSE_GRACE_MS);

        forceCloseTimer.unref();

        ws.once("close", () => {
            clearTimeout(forceCloseTimer);
        });

        try {
            ws.close(1013, "Session delivery capacity reached");
        } catch {
            clearTimeout(forceCloseTimer);
            ws.terminate();
        }
    }

    function hasSessionDeliveryCapacity(
        ws: WebSocket,
        messageId: string
    ): boolean {
        const tracker = ackTrackers.get(ws);
        const counts = sessionAttemptCounts.get(ws);
        const entries = retries.get(ws);

        if (!tracker || !counts || !entries) {
            return false;
        }

        const trackerFull =
            tracker.size() >= MAX_SESSION_TRACKED_DELIVERIES;

        const attemptsFull =
            !counts.has(messageId) &&
            counts.size >= MAX_SESSION_ATTEMPT_ENTRIES;

        const retriesFull =
            !entries.has(messageId) &&
            entries.size >= MAX_SESSION_RETRY_ENTRIES;

        if (trackerFull || attemptsFull || retriesFull) {
            closeForSessionCapacity(ws);
            return false;
        }

        return true;
    }

    function activeDeliveryCount(ws: WebSocket): number {
        let count = 0;

        for (const entry of retries.get(ws)?.values() ?? []) {
            if (entry.timer !== null) {
                count++;
            }
        }

        return count;
    }

    function clearReplayState(ws: WebSocket): void {
        const state = replayStates.get(ws);

        if (state?.immediate) {
            clearImmediate(state.immediate);
        }

        replayStates.delete(ws);
    }

    function canQueueOutput(
        ws: WebSocket,
        serialized: string
    ): boolean {
        if (ws.readyState !== WebSocket.OPEN) {
            return false;
        }

        // Maximum unmasked server WebSocket frame header.
        const frameOverhead = 10;

        const messageBytes =
            Buffer.byteLength(serialized, "utf8");

        const projectedBytes =
            ws.bufferedAmount +
            messageBytes +
            frameOverhead;

        if (
            projectedBytes >
            resourcePolicy.maxBufferedBytes
        ) {
            console.warn(
                "[Gateway] HUD output buffer limit exceeded:",
                JSON.stringify({
                    bufferedBytes: ws.bufferedAmount,
                    messageBytes,
                    projectedBytes,
                    limitBytes:
                        resourcePolicy.maxBufferedBytes
                })
            );

            // Do not enqueue another frame on a
            // connection that cannot drain its output.
            ws.terminate();

            return false;
        }

        return true;
    }

    function send(
        ws: WebSocket,
        message: GatewayToClientMessage
    ): void {
        if (ws.readyState !== WebSocket.OPEN) {
            return;
        }

        const serialized = JSON.stringify(message);

        if (!canQueueOutput(ws, serialized)) {
            return;
        }

        try {
            ws.send(serialized, error => {
                if (
                    error &&
                    ws.readyState !== WebSocket.CLOSED
                ) {
                    ws.terminate();
                }
            });
        } catch {
            ws.terminate();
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

    function isChannelPublic(channelId: string): boolean {
        return options.channelRegistry?.isPublic(channelId) === true;
    }

    function isStoredMessageCurrent(
        channelId: string,
        stored: {
            channelId: string | null;
            publicationGeneration: number | null;
        }
    ): boolean {
        const current = options.channelRegistry?.get(channelId);

        return (
            current?.isPublic === true &&
            stored.channelId === channelId &&
            Number.isSafeInteger(stored.publicationGeneration) &&
            stored.publicationGeneration !== null &&
            stored.publicationGeneration >= 1 &&
            stored.publicationGeneration ===
                current.publicationGeneration
        );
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
                if (
                    accessPolicy.canAccessChannel(identity, channelId)
                ) {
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
        return sessionAttemptCounts
            .get(ws)
            ?.get(messageId)
            ?.attempts ?? 0;
    }

    function recordSessionAttempt(
        ws: WebSocket,
        messageId: string,
        eventSubMessageId: string
    ): number {
        const counts = sessionAttemptCounts.get(ws);

        if (!counts) {
            throw new Error("HUD session attempt store unavailable.");
        }

        if (
            !counts.has(messageId) &&
            counts.size >= MAX_SESSION_ATTEMPT_ENTRIES
        ) {
            throw new Error(
                "HUD session attempt capacity exceeded."
            );
        }

        const existing = counts.get(messageId);

        if (
            existing &&
            existing.eventSubMessageId !== eventSubMessageId
        ) {
            throw new Error("HUD session delivery identity mismatch.");
        }

        const next = (existing?.attempts ?? 0) + 1;

        counts.set(messageId, {
            eventSubMessageId,
            attempts: next
        });

        return next;
    }

    function rememberHandledAck(
        ws: WebSocket,
        messageId: string
    ): void {
        const history = acknowledgedInSession.get(ws);

        if (!history) {
            return;
        }

        history.add(messageId);

        while (history.size > MAX_SESSION_ACK_HISTORY) {
            const oldest = history.values().next().value;

            if (oldest === undefined) {
                break;
            }

            history.delete(oldest);
        }
    }

    function retireExpiredDelivery(
        ws: WebSocket,
        entry: RetryEntry
    ): void {
        if (getSessionAttempts(ws, entry.protocolMessageId) > 0) {
            rememberHandledAck(ws, entry.protocolMessageId);
        }

        removeTrackedDelivery(ws, entry);

        sessionAttemptCounts
            .get(ws)
            ?.delete(entry.protocolMessageId);
    }

    function retireTerminalSessionAttempt(
        ws: WebSocket,
        recipientId: string,
        messageId: string,
        attempt: SessionAttemptEntry
    ): void {
        retireExpiredDelivery(ws, {
            recipientId,
            eventSubMessageId: attempt.eventSubMessageId,
            protocolMessageId: messageId,
            attempts: attempt.attempts,
            timer: null
        });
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

        scheduleReplay(ws);
    }

    function clearSessionRetries(ws: WebSocket): void {
        clearReplayState(ws);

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

            if (!parsed.success) {
                return null;
            }

            if (!isStoredMessageCurrent(
                parsed.data.channel.id,
                stored
            )) {
                return null;
            }

            return parsed.data;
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
            accessPolicy.canAccessChannel(
                identity,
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

        const outgoing: GatewayToClientMessage = {
            protocolVersion: PROTOCOL_VERSION,
            messageId: entry.protocolMessageId,
            type: "chat.message",
            sentAt: new Date().toISOString(),
            payload: chat
        };

        const serialized = JSON.stringify(outgoing);

        if (!canQueueOutput(ws, serialized)) {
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
            entry.protocolMessageId,
            entry.eventSubMessageId
        );



        try {
            ws.send(serialized, error => {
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

        deliveryTotals.chatFramesQueued++;
        entry.timer = setTimeout(() => {
            entry.timer = null;

            try {

            if (
                retries.get(ws)?.get(entry.protocolMessageId) !== entry
            ) {
                return;
            }

            const latest = deliveryStore.getDelivery(
                entry.recipientId,
                entry.eventSubMessageId
            );

            if (
                options.messageStore &&
                !options.messageStore.getMessage(
                    entry.eventSubMessageId
                )
            ) {
                retireExpiredDelivery(ws, entry);
                return;
            }

            if (!latest) {
                removeTrackedDelivery(ws, entry);
                return;
            }

            if (latest.status === "acknowledged") {
                // Preserve late ACK recognition without retaining
                // the completed delivery in active session state.
                retireExpiredDelivery(ws, entry);
                return;
            }

            if (!isDeliveryAllowed(ws, entry)) {
                removeTrackedDelivery(ws, entry);
                return;
            }

            deliveryTotals.ackTimeouts++;
            if (
                getSessionAttempts(ws, entry.protocolMessageId) >=
                maxSessionAttempts
            ) {
                // Kein weiterer Versand, aber ACK bleibt gÃ¼ltig.
                return;
            }

                sendDelivery(ws, entry);
            } catch (error) {
                console.error(
                    "[Gateway] HUD retry processing failed:",
                    error instanceof Error
                        ? error.name
                        : "UnknownError"
                );

                clearReplayState(ws);

                if (ws.readyState !== WebSocket.CLOSED) {
                    ws.terminate();
                }
            } finally {
                scheduleReplay(ws);
            }
        }, ackTimeoutMs);

        return true;
    }

    function scheduleReplay(
        ws: WebSocket,
        restart = false
    ): void {
        if (
            closing ||
            ws.readyState !== WebSocket.OPEN ||
            !readySessions.has(ws)
        ) {
            return;
        }

        let state = replayStates.get(ws);

        if (!state) {
            state = {
                cursor: null,
                requested: false,
                scanning: false,
                immediate: null
            };

            replayStates.set(ws, state);
        }

        if (restart) {
            state.requested = true;
        }

        if (
            state.immediate ||
            (!state.scanning && !state.requested) ||
            activeDeliveryCount(ws) >= resourcePolicy.maxInflight
        ) {
            return;
        }

        const scheduledState = state;

        scheduledState.immediate = setImmediate(() => {
            scheduledState.immediate = null;

            if (replayStates.get(ws) !== scheduledState) {
                return;
            }

            try {
                processReplayBatch(ws, scheduledState);
            } catch (error) {
                console.error(
                    "[Gateway] HUD replay scheduler failed:",
                    error
                );

                clearReplayState(ws);
                ws.terminate();
            }
        });
    }

    function processReplayBatch(
        ws: WebSocket,
        state: ReplayState
    ): void {
        const identity = authenticated.get(ws);
        const messageStore = options.messageStore;
        const deliveryStore = options.deliveryStore;
        const authorizationStore = options.authorizationStore;

        const tracker = ackTrackers.get(ws);
        const sessionRetries = retries.get(ws);
        const selected = selections.get(ws) ?? [];

        if (
            closing ||
            ws.readyState !== WebSocket.OPEN ||
            !readySessions.has(ws) ||
            !identity ||
            !accessPolicy.isIdentityActive(identity) ||
            !messageStore ||
            !deliveryStore ||
            !authorizationStore ||
            !tracker ||
            !sessionRetries ||
            selected.length === 0
        ) {
            clearReplayState(ws);
            return;
        }

        if (!state.scanning) {
            if (!state.requested) {
                return;
            }

            state.requested = false;
            state.cursor = null;
            state.scanning = true;
        }

        let active = activeDeliveryCount(ws);

        if (active >= resourcePolicy.maxInflight) {
            return;
        }

        const recipientId = identity.recipientId;

        const pending = deliveryStore.readReplayPage(
            recipientId,
            selected,
            state.cursor,
            resourcePolicy.replayBatchSize
        );

        let processed = 0;

        for (const delivery of pending) {
            if (
                closing ||
                ws.readyState !== WebSocket.OPEN ||
                active >= resourcePolicy.maxInflight
            ) {
                break;
            }

            // Advance only after selecting an actual row for processing.
            state.cursor = {
                createdAt: delivery.createdAt,
                eventSubMessageId: delivery.eventSubMessageId
            };

            processed++;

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

        if (!isStoredMessageCurrent(channelId, stored)) {
            continue;
        }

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
            !accessPolicy.canAccessChannel(
                identity,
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

        // Existing delivery and retry checks have already passed.
        // Never allocate additional session state beyond capacity.
        if (!hasSessionDeliveryCapacity(ws, messageId)) {
            return;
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
                active++;
            }
        }

        if (
            processed === pending.length &&
            pending.length < resourcePolicy.replayBatchSize
        ) {
            state.scanning = false;
            state.cursor = null;
        }

        scheduleReplay(ws);
    }

    function deliverPending(recipientId: string): void {
        for (const [ws, identity] of authenticated) {
            if (identity.recipientId === recipientId) {
                scheduleReplay(ws, true);
            }
        }
    }

    function refreshChannelPublication(channelId: string): void {
        if (isChannelPublic(channelId)) {
            return;
        }

        for (const [ws, selected] of selections) {
            if (!selected.includes(channelId)) {
                continue;
            }

            const remaining = selected.filter(
                id => id !== channelId
            );

            clearReplayState(ws);
            selections.set(ws, remaining);

            for (const entry of [
                ...(retries.get(ws)?.values() ?? [])
            ]) {
                if (!isDeliveryAllowed(ws, entry)) {
                    removeTrackedDelivery(ws, entry);
                }
            }

            send(
                ws,
                envelope("channel.selection.updated", {
                    channelIds: remaining
                })
            );

            scheduleReplay(ws, true);
        }
    }

    function retireDeletedChat(): void {
        if (!options.messageStore) return;
        for (const [ws, attempts] of sessionAttemptCounts) {
            const identity = authenticated.get(ws);
            if (!identity) continue;
            for (const [messageId, attempt] of attempts) {
                if (!options.messageStore.getMessage(attempt.eventSubMessageId)) {
                    retireTerminalSessionAttempt(ws, identity.recipientId, messageId, attempt);
                }
            }
        }
    }

    server.on("upgrade", (request, socket, head) => {
        if (request.url !== "/hud") {
            socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
            socket.destroy();
            return;
        }

        if (
            closing ||
            wss.clients.size >= resourcePolicy.maxConnections
        ) {
            socket.end(
                "HTTP/1.1 503 Service Unavailable\r\n" +
                "Connection: close\r\n" +
                "Retry-After: 5\r\n" +
                "Content-Length: 0\r\n\r\n"
            );

            return;
        }

        wss.handleUpgrade(request, socket, head, ws => {
            wss.emit("connection", ws, request);
        });
    });

    wss.on("connection", ws => {
        let state: SessionState = "CONNECTED";

        const sessionStartedAt = Date.now();
        let sessionCloseTimer:
            ReturnType<typeof setTimeout> | undefined;

        function expireSession(): void {
            if (ws.readyState !== WebSocket.OPEN) {
                return;
            }

            ws.close(1000, "Maximum session lifetime reached");

            // Ensure that an unresponsive peer cannot
            // retain connection capacity indefinitely.
            sessionCloseTimer = setTimeout(() => {
                if (ws.readyState !== WebSocket.CLOSED) {
                    ws.terminate();
                }
            }, 5000);

            sessionCloseTimer.unref();
        }

        const sessionLifetimeTimer = setTimeout(
            expireSession,
            maxSessionMs
        );

        sessionLifetimeTimer.unref();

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
            if (ws.readyState !== WebSocket.OPEN) {
                return;
            }

            if (
                Date.now() - sessionStartedAt >= maxSessionMs
            ) {
                expireSession();
                return;
            }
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

            if (state !== "CONNECTED") {
                const currentIdentity = authenticated.get(ws);

                if (
                    !currentIdentity ||
                    !accessPolicy.isIdentityActive(currentIdentity)
                ) {
                    ws.close(1008, "Device authorization expired");
                    return;
                }
                if (
                    currentIdentity.kind === "device" &&
                    (
                        (state === "AUTHENTICATED" && message.type === "client.hello") ||
                        (state === "READY" && message.type !== "auth.authenticate" &&
                            message.type !== "client.hello")
                    )
                ) {
                    options.deviceStore?.recordActivity(currentIdentity.recipientId);
                }
            }

            if (state === "CONNECTED") {
                if (message.type !== "auth.authenticate") {
                    ws.close(1008, "Authentication required");
                    return;
                }

                const identity = options.ticketStore.consume(
                    message.payload.ticket
                );

                if (!identity || !accessPolicy.isIdentityActive(identity)) {
                    ws.close(1008, "Authentication failed");
                    return;
                }

                let deviceConnections = 0;

                for (const existing of authenticated.values()) {
                    if (
                        existing.recipientId === identity.recipientId
                    ) {
                        deviceConnections++;
                    }
                }

                if (
                    deviceConnections >=
                    resourcePolicy.maxConnectionsPerDevice
                ) {
                    ws.close(1008, "Device connection limit reached");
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
                            !accessPolicy.canAccessChannel(
                                identity,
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
                    if (message.type !== "filter.list.get") {
                        for (const [client, clientIdentity] of authenticated) {
                            if (clientIdentity.recipientId === recipientId) {
                                clearReplayState(client);
                                scheduleReplay(client, true);
                            }
                        }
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
                } catch (error) {
                    if (error instanceof HudFilterCapacityError) {
                        send(
                            ws,
                            envelope("error", {
                                code: "RATE_LIMITED",
                                message: error.message,
                                retryable: false
                            })
                        );
                        return;
                    }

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

            if (message.type === "channel.list.get") {
                const identity = authenticated.get(ws);

                if (
                    !identity ||
                    !accessPolicy.isIdentityActive(identity)
                ) {
                    ws.close(1008, "Authentication required");
                    return;
                }

                const channels = (
                    options.channelRegistry?.listPublic() ?? []
                )
                    .filter(channel =>
                        accessPolicy.canAccessChannel(
                            identity,
                            channel.channelId
                        )
                    )
                    .map(channel => ({
                        channelId: channel.channelId,
                        channelLogin: channel.channelLogin,
                        displayName: channel.displayName
                    }));

                send(
                    ws,
                    envelope(
                        "channel.list.updated",
                        { channels }
                    )
                );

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
                    identity.kind === "device"
                        ? !accessPolicy.validateSelection(
                            identity,
                            requestedChannels
                        )
                        : !store.validateSelection(
                            identity.recipientId,
                            requestedChannels
                        )
                ) {
                    ws.close(1008, "Channel not authorized");
                    return;
                }

                if (
                    requestedChannels.some(
                        channelId => !isChannelPublic(channelId)
                    )
                ) {
                    send(
                        ws,
                        envelope("error", {
                            code: "CHANNEL_NOT_AUTHORIZED",
                            message: "Channel is not publicly available.",
                            retryable: false
                        })
                    );
                    return;
                }

                clearReplayState(ws);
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
                    deliveryTotals.rejectedAcks++;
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

                    deliveryTotals.rejectedAcks++;
                    ws.close(1008, "Unknown delivery ACK");
                    return;
                }

                if (
                    options.messageStore &&
                    !options.messageStore.getMessage(
                        tracked.eventSubMessageId
                    ) &&
                    getSessionAttempts(ws, messageId) > 0
                ) {
                    retireExpiredDelivery(ws, {
                        recipientId: identity.recipientId,
                        eventSubMessageId:
                            tracked.eventSubMessageId,
                        protocolMessageId: messageId,
                        attempts: 0,
                        timer: null
                    });

                    return;
                }

                const acknowledged = deliveryStore.acknowledge(
                    identity.recipientId,
                    tracked.eventSubMessageId
                );

                if (acknowledged) {
                    deliveryTotals.acknowledgementsPersisted++;
                } else {
                    const existing = deliveryStore.getDelivery(
                        identity.recipientId,
                        tracked.eventSubMessageId
                    );

                    if (existing?.status !== "acknowledged") {
                        deliveryTotals.rejectedAcks++;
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

                rememberHandledAck(ws, messageId);

                // The recipient delivery is acknowledged in SQLite.
                // It can no longer be replayed as a pending delivery.
                sessionAttemptCounts
                    .get(ws)
                    ?.delete(messageId);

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
            clearTimeout(sessionLifetimeTimer);

            if (sessionCloseTimer) {
                clearTimeout(sessionCloseTimer);
            }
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

    let lastTerminalAttemptCleanup = 0;
    let lastActivityFlush = Date.now();

    const identityCheckTimer = setInterval(() => {
        const now = Date.now();
        if (options.deviceStore && now - lastActivityFlush >= 60_000) {
            lastActivityFlush = now;
            try {
                options.deviceStore.flushActivity();
            } catch {
                console.error("[HUD] Device activity flush failed.");
            }
        }

        if (
            options.messageStore &&
            now - lastTerminalAttemptCleanup >= 60_000
        ) {
            lastTerminalAttemptCleanup = now;

            try {
                for (const [ws, counts] of sessionAttemptCounts) {
                    const identity = authenticated.get(ws);

                    if (!identity) {
                        continue;
                    }

                    for (const [messageId, attempt] of counts) {
                        const stored =
                            options.messageStore.getMessage(
                                attempt.eventSubMessageId
                            );

                        if (!stored) {
                            retireTerminalSessionAttempt(
                                ws,
                                identity.recipientId,
                                messageId,
                                attempt
                            );

                            continue;
                        }

                        const delivery =
                            options.deliveryStore?.getDelivery(
                                identity.recipientId,
                                attempt.eventSubMessageId
                            );

                        if (delivery?.status === "acknowledged") {
                            retireTerminalSessionAttempt(
                                ws,
                                identity.recipientId,
                                messageId,
                                attempt
                            );
                        }

                        // Pending attempts must survive selection
                        // changes, filtering and exhausted retries.
                    }
                }
            } catch {
                console.error(
                    "[HUD] Terminal session attempt cleanup failed."
                );
            }
        }

        for (const [ws, identity] of authenticated) {
            if (!accessPolicy.isIdentityActive(identity)) {
                ws.terminate();
            }
        }
    }, 1000);

    identityCheckTimer.unref();

    const address = server.address() as AddressInfo;

    return {
        port: address.port,
        authenticated,
        getActiveChannels,
        deliverPending,
        refreshChannelPublication,
        retireDeletedChat,
        getOperationalCounts() {
            const devices = new Set<string>();
            let authenticatedOpen = 0;
            let readyOpen = 0;

            for (const [ws, identity] of authenticated) {
                if (ws.readyState !== WebSocket.OPEN) continue;
                authenticatedOpen++;
                if (!readySessions.has(ws)) continue;
                readyOpen++;
                if (identity.kind === "device") devices.add(identity.recipientId);
            }

            return {
                authenticatedOpen,
                readyOpen,
                connectedDevices: devices.size,
                ...deliveryTotals
            };
        },

        async close(): Promise<void> {
            closing = true;
            clearInterval(identityCheckTimer);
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
