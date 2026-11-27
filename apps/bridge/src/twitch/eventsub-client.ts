import WebSocket from "ws";

import {
    EventSubMessageSchema,
    isWelcome,
    isReconnect,
    isNotification,
    isRevocation,
    type EventSubMessage,
    type EventSubNotification,
    type EventSubRevocation
} from "./eventsub-validation.js";

const DEFAULT_URL =
    "wss://eventsub.wss.twitch.tv/ws";

const CONNECT_TIMEOUT_MS = 10000;
const WELCOME_TIMEOUT_MS = 10000;
const HANDOVER_TIMEOUT_MS = 20000;

const RETRY_BASE_MS = 1000;
const RETRY_MAX_MS = 30000;
const MAX_RETRY_ATTEMPTS = 6;
const MAX_TIMER_DELAY_MS = 2_147_000_000;

export type EventSubClientState =
    | "connecting"
    | "connected"
    | "reconnecting"
    | "retry_exhausted"
    | "stopped";

export interface EventSubClientOptions {
    url?: string;

    onWelcome(
        sessionId: string,
        reconnect: boolean
    ): Promise<void> | void;

    onNotification(
        message: EventSubNotification
    ): Promise<void> | void;

    onRevocation(
        message: EventSubRevocation
    ): Promise<void> | void;

    onConnectionStateChange?(connected: boolean): void;

    onStateChange?(state: EventSubClientState): void;

    onError?(error: Error): void;
}

interface Connection {
    socket: WebSocket;

    sessionId: string | null;

    keepaliveSeconds: number;
    welcomeHandled: boolean;

    keepaliveTimer:
    ReturnType<typeof setTimeout> | null;

    welcomeTimer:
    ReturnType<typeof setTimeout> | null;

    queue: Promise<void>;
}

export class EventSubClient {
    private readonly options:
        EventSubClientOptions;

    private readonly initialUrl: string;

    private active: Connection | null = null;

    private candidate: Connection | null = null;

    private retryTimer:
        ReturnType<typeof setTimeout> | null = null;

    private handoverTimer:
        ReturnType<typeof setTimeout> | null = null;

    private stopped = true;

    private attempts = 0;
    private pendingRetryAfterMs = 0;
    private connected = false;
    private state: EventSubClientState = "stopped";

    constructor(options: EventSubClientOptions) {
        this.options = options;

        this.initialUrl =
            options.url ?? DEFAULT_URL;

        this.validateUrl(this.initialUrl);
    }

    private validateUrl(value: string): void {
        const url = new URL(value);

        if (
            url.username ||
            url.password ||
            url.hash
        ) {
            throw new Error(
                "Invalid EventSub WebSocket URL."
            );
        }

        if (
            url.protocol === "wss:" &&
            url.hostname ===
            "eventsub.wss.twitch.tv" &&
            url.port === "" &&
            url.pathname === "/ws"
        ) {
            return;
        }

        if (
            process.env.NODE_ENV === "test" &&
            url.protocol === "ws:" &&
            [
                "127.0.0.1",
                "localhost"
            ].includes(url.hostname)
        ) {
            return;
        }

        throw new Error(
            "Untrusted EventSub WebSocket URL."
        );
    }

    start(): void {
        if (!this.stopped) {
            throw new Error(
                "EventSub client already started."
            );
        }

        this.stopped = false;
        this.attempts = 0;
        this.setState("connecting");

        this.connect(
            this.initialUrl,
            false
        );
    }

    isConnected(): boolean {
        return this.connected;
    }

    private setConnected(connected: boolean): void {
        if (this.connected === connected) return;
        this.connected = connected;

        try {
            this.options.onConnectionStateChange?.(connected);
        } catch (error) {
            this.report(error);
        }
    }

    private setState(state: EventSubClientState): void {
        if (this.state === state) return;
        this.state = state;

        try {
            this.options.onStateChange?.(state);
        } catch (error) {
            this.report(error);
        }
    }

    private report(error: unknown): void {
        const normalized =
            error instanceof Error
                ? error
                : new Error(
                    "Unknown EventSub error."
                );

        try {
            this.options.onError?.(normalized);
        } catch {
            // Diagnostics must not crash transport.
        }
    }

    private connect(
        url: string,
        handover: boolean
    ): void {
        if (this.stopped) {
            return;
        }

        let socket: WebSocket;

        try {
            this.validateUrl(url);

            socket = new WebSocket(url, {
                handshakeTimeout:
                    CONNECT_TIMEOUT_MS,

                maxPayload:
                    1024 * 1024,

                perMessageDeflate: false
            });
        } catch (error) {
            this.report(error);

            if (handover) {
                this.cancelHandover();
            } else {
                this.scheduleRetry();
            }

            return;
        }

        const connection: Connection = {
            socket,

            sessionId: null,

            keepaliveSeconds: 0,

            welcomeHandled: false,

            keepaliveTimer: null,

            welcomeTimer: null,

            queue: Promise.resolve()
        };

        if (handover) {
            this.candidate = connection;
            this.setState("reconnecting");
        } else {
            this.active = connection;
            this.setState(
                this.attempts === 0
                    ? "connecting"
                    : "reconnecting"
            );
        }

        connection.welcomeTimer = setTimeout(
            () => {
                if (!connection.welcomeHandled) {
                    this.report(
                        new Error(
                            "EventSub welcome or subscription deadline exceeded."
                        )
                    );

                    socket.terminate();
                }
            },
            WELCOME_TIMEOUT_MS
        );

        socket.on(
            "message",
            (raw, isBinary) => {
                if (this.stopped) {
                    return;
                }

                if (isBinary) {
                    this.report(
                        new Error(
                            "Binary EventSub message."
                        )
                    );

                    socket.terminate();
                    return;
                }

                let message: EventSubMessage;

                try {
                    const decoded: unknown =
                        JSON.parse(raw.toString());

                    message =
                        EventSubMessageSchema.parse(
                            decoded
                        );
                } catch (error) {
                    this.report(error);
                    socket.terminate();
                    return;
                }

                if (
                    connection.sessionId &&
                    connection === this.active
                ) {
                    this.resetKeepalive(
                        connection
                    );
                }

                connection.queue =
                    connection.queue
                        .then(async () => {
                            if (
                                this.stopped ||
                                socket.readyState !==
                                WebSocket.OPEN
                            ) {
                                return;
                            }

                            await this.handleMessage(
                                connection,
                                message
                            );
                        })
                        .catch(error => {
                            const retryAfterMs =
                                this.getRetryAfterMs(error);
                            if (retryAfterMs !== null) {
                                this.pendingRetryAfterMs = Math.max(
                                    this.pendingRetryAfterMs,
                                    retryAfterMs
                                );
                            }
                            this.report(error);
                            socket.terminate();
                        });
            }
        );

        socket.on("error", error => {
            if (!this.stopped) {
                this.report(error);
            }
        });

        socket.on("close", () => {
            this.clearTimers(connection);

            if (this.stopped) {
                return;
            }

            if (
                this.candidate === connection
            ) {
                this.candidate = null;

                this.cancelHandover();
                if (
                    this.active?.socket.readyState ===
                    WebSocket.OPEN
                ) {
                    this.setState("connected");
                }
            } else if (
                this.active === connection
            ) {
                this.active = null;
                this.setConnected(false);
                this.setState("reconnecting");

                this.cancelHandover();

                const retryAfterMs =
                    this.pendingRetryAfterMs;
                this.pendingRetryAfterMs = 0;
                this.scheduleRetry(retryAfterMs);
            }
        });
    }

    private getRetryAfterMs(error: unknown): number | null {
        if (
            typeof error !== "object" ||
            error === null ||
            !("retryAfterMs" in error) ||
            typeof error.retryAfterMs !== "number" ||
            !Number.isFinite(error.retryAfterMs) ||
            error.retryAfterMs < 0
        ) {
            return null;
        }

        return Math.min(
            error.retryAfterMs,
            MAX_TIMER_DELAY_MS
        );
    }

    private async handleMessage(
        connection: Connection,
        message: EventSubMessage
    ): Promise<void> {
        if (isWelcome(message)) {
            if (
                connection.sessionId !== null
            ) {
                connection.socket.terminate();
                return;
            }

            const session =
                message.payload.session;

            if (
                session.keepalive_timeout_seconds ===
                null
            ) {
                throw new Error(
                    "EventSub welcome has no keepalive timeout."
                );
            }

            connection.sessionId = session.id;

            connection.keepaliveSeconds =
                session.keepalive_timeout_seconds;

            if (connection.welcomeTimer) {
                clearTimeout(
                    connection.welcomeTimer
                );
            }
            connection.welcomeTimer = setTimeout(
                () => {
                    if (!connection.welcomeHandled) {
                        this.report(
                            new Error(
                                "EventSub subscription deadline exceeded."
                            )
                        );
                        connection.socket.terminate();
                    }
                },
                WELCOME_TIMEOUT_MS
            );

            const handover =
                this.candidate === connection;

            if (
                !handover &&
                this.active !== connection
            ) {
                return;
            }

            await this.options.onWelcome(
                session.id,
                handover
            );

            connection.welcomeHandled = true;
            if (connection.welcomeTimer) {
                clearTimeout(connection.welcomeTimer);
                connection.welcomeTimer = null;
            }

            if (
                this.stopped ||
                connection.socket.readyState !==
                WebSocket.OPEN
            ) {
                return;
            }

            if (handover) {
                if (
                    this.candidate !== connection
                ) {
                    return;
                }

                const previous = this.active;

                this.active = connection;
                this.candidate = null;

                this.clearHandoverTimer();

                this.attempts = 0;

                this.resetKeepalive(
                    connection
                );
                this.setConnected(true);
                this.setState("connected");

                if (previous) {
                    this.clearTimers(previous);

                    previous.socket.close(
                        1000,
                        "EventSub handover"
                    );
                }
            } else if (
                this.active === connection
            ) {
                this.attempts = 0;

                this.resetKeepalive(
                    connection
                );
                this.setConnected(true);
                this.setState("connected");
            }

            return;
        }

        if (
            connection.sessionId === null ||
            connection !== this.active
        ) {
            return;
        }

        if (isNotification(message)) {
            await this.options.onNotification(
                message
            );
        } else if (
            isRevocation(message)
        ) {
            await this.options.onRevocation(
                message
            );
        } else if (
            isReconnect(message)
        ) {
            if (this.candidate) {
                return;
            }

            const url =
                message.payload.session.reconnect_url;

            if (!url) {
                this.report(
                    new Error(
                        "Missing EventSub reconnect URL."
                    )
                );

                return;
            }

            try {
                this.validateUrl(url);
            } catch (error) {
                this.report(error);
                return;
            }

            this.setState("reconnecting");

            this.handoverTimer = setTimeout(
                () => {
                    this.report(
                        new Error(
                            "EventSub handover timeout."
                        )
                    );

                    this.cancelHandover();
                },
                HANDOVER_TIMEOUT_MS
            );

            this.connect(
                url,
                true
            );
        }
    }

    private resetKeepalive(
        connection: Connection
    ): void {
        if (connection.keepaliveTimer) {
            clearTimeout(
                connection.keepaliveTimer
            );
        }

        connection.keepaliveTimer = setTimeout(
            () => {
                this.report(
                    new Error(
                        "EventSub keepalive timeout."
                    )
                );

                connection.socket.terminate();
            },
            connection.keepaliveSeconds *
            1000 +
            5000
        );
    }

    private clearTimers(
        connection: Connection
    ): void {
        if (connection.keepaliveTimer) {
            clearTimeout(
                connection.keepaliveTimer
            );
        }

        if (connection.welcomeTimer) {
            clearTimeout(
                connection.welcomeTimer
            );
        }

        connection.keepaliveTimer = null;
        connection.welcomeTimer = null;
    }

    private clearHandoverTimer(): void {
        if (this.handoverTimer) {
            clearTimeout(
                this.handoverTimer
            );
        }

        this.handoverTimer = null;
    }

    private cancelHandover(): void {
        this.clearHandoverTimer();

        if (this.candidate) {
            const candidate =
                this.candidate;

            this.candidate = null;

            this.clearTimers(candidate);

            candidate.socket.terminate();
        }

        if (
            !this.stopped &&
            this.active?.socket.readyState === WebSocket.OPEN
        ) {
            this.setState("connected");
        }
    }

    private scheduleRetry(
        retryAfterMs = 0
    ): void {
        if (
            this.stopped ||
            this.retryTimer ||
            this.active
        ) {
            return;
        }

        if (this.attempts >= MAX_RETRY_ATTEMPTS) {
            this.stopped = true;
            this.setState("retry_exhausted");
            return;
        }

        const backoffDelay = Math.min(
            RETRY_MAX_MS,

            RETRY_BASE_MS *
            2 **
            Math.min(
                this.attempts++,
                5
            )
        );
        const delay = Math.min(
            Math.max(backoffDelay, retryAfterMs),
            MAX_TIMER_DELAY_MS
        );

        this.retryTimer = setTimeout(
            () => {
                this.retryTimer = null;

                if (
                    !this.stopped &&
                    !this.active
                ) {
                    this.connect(
                        this.initialUrl,
                        false
                    );
                }
            },
            delay
        );
    }

    stop(): void {
        if (this.stopped) {
            return;
        }

        this.stopped = true;
        this.setConnected(false);
        this.setState("stopped");

        if (this.retryTimer) {
            clearTimeout(
                this.retryTimer
            );
        }

        this.retryTimer = null;

        this.cancelHandover();

        if (this.active) {
            this.clearTimers(
                this.active
            );

            this.active.socket.terminate();

            this.active = null;
        }
    }
}