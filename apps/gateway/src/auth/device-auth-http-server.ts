import {
    createServer,
    type IncomingMessage,
    type ServerResponse
} from "node:http";

import { isIP, type AddressInfo } from "node:net";

import type { DeviceStore } from "./device-store.js";
import type { DevicePairingStore } from "./device-pairing-store.js";
import type { HudTicketStore } from "./hud-ticket-store.js";

const MAX_BODY_BYTES = 4096;
const RATE_WINDOW_MS = 60_000;

export interface DeviceAuthHttpOptions {
    betaAllowedDeviceIds?: Pick<ReadonlySet<string>, "has">;
    deviceStore: DeviceStore;
    devicePairing?: DevicePairingStore;
    ticketStore: HudTicketStore;
    port?: number;
}

class RequestError extends Error {
    constructor(
        public readonly status: number,
        public readonly code: string
    ) {
        super(code);
    }
}

class RateLimiter {
    private timestamps: number[] = [];

    constructor(
        private readonly limit: number
    ) {}

    allow(): boolean {
        const now = Date.now();

        this.timestamps = this.timestamps.filter(
            timestamp => now - timestamp < RATE_WINDOW_MS
        );

        if (this.timestamps.length >= this.limit) {
            return false;
        }

        this.timestamps.push(now);

        return true;
    }

    isExpired(): boolean {
        const now = Date.now();

        return this.timestamps.every(
            timestamp => now - timestamp >= RATE_WINDOW_MS
        );
    }
}

class KeyedRateLimiter {
    private readonly entries = new Map<string, RateLimiter>();

    constructor(
        private readonly limit: number,
        private readonly maxKeys = 10_000
    ) {}

    allow(key: string): boolean {
        let limiter = this.entries.get(key);

        if (!limiter) {
            if (this.entries.size >= this.maxKeys) {
                this.cleanup();
            }

            if (this.entries.size >= this.maxKeys) {
                return false;
            }

            limiter = new RateLimiter(this.limit);
            this.entries.set(key, limiter);
        }

        return limiter.allow();
    }

    cleanup(): void {
        for (const [key, limiter] of this.entries) {
            if (limiter.isExpired()) {
                this.entries.delete(key);
            }
        }
    }
}

function resolveClientIp(request: IncomingMessage): string {
    const remote = request.socket.remoteAddress ?? "unknown";

    if (
        process.env.NODE_ENV === "production" &&
        remote === "127.0.0.1"
    ) {
        const forwarded = request.headers["x-hkc-client-ip"];

        if (
            typeof forwarded !== "string" ||
            isIP(forwarded) === 0
        ) {
            throw new RequestError(400, "INVALID_PROXY_CLIENT_IP");
        }

        return forwarded;
    }

    return remote;
}

function rateLimited(response: ServerResponse): void {
    response.setHeader("Retry-After", "60");

    respond(response, 429, {
        error: "RATE_LIMITED"
    });
}

function respond(
    response: ServerResponse,
    status: number,
    payload: unknown
): void {
    if (
        response.destroyed ||
        response.writableEnded
    ) {
        return;
    }

    response.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
    });

    response.end(JSON.stringify(payload));
}

async function readBody(
    request: IncomingMessage
): Promise<Record<string, unknown>> {
    const contentType = request.headers["content-type"]
        ?.split(";")[0]
        ?.trim()
        .toLowerCase();

    if (contentType !== "application/json") {
        throw new RequestError(
            415,
            "UNSUPPORTED_CONTENT_TYPE"
        );
    }

    const contentLength = Number(
        request.headers["content-length"] ?? 0
    );

    if (contentLength > MAX_BODY_BYTES) {
        throw new RequestError(413, "BODY_TOO_LARGE");
    }

    const chunks: Buffer[] = [];
    let total = 0;

    for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk)
            ? chunk
            : Buffer.from(chunk);

        total += buffer.length;

        if (total > MAX_BODY_BYTES) {
            throw new RequestError(
                413,
                "BODY_TOO_LARGE"
            );
        }

        chunks.push(buffer);
    }

    let parsed: unknown;

    try {
        parsed = JSON.parse(
            Buffer.concat(chunks).toString("utf8")
        );
    } catch {
        throw new RequestError(400, "INVALID_JSON");
    }

    if (
        typeof parsed !== "object" ||
        parsed === null ||
        Array.isArray(parsed)
    ) {
        throw new RequestError(400, "INVALID_BODY");
    }

    return parsed as Record<string, unknown>;
}

export async function startDeviceAuthHttpServer(
    options: DeviceAuthHttpOptions
) {
    const registrationLimiter = new KeyedRateLimiter(5);
    const ticketLimiter = new KeyedRateLimiter(60);
    const deviceTicketLimiter = new KeyedRateLimiter(10);

    const pairingIpLimiter = new KeyedRateLimiter(10);
    const pairingDeviceLimiter = new KeyedRateLimiter(3);
    const globalPairingLimiter = new RateLimiter(120);

    const pairingStatusIpLimiter =
        new KeyedRateLimiter(60);

    const pairingStatusDeviceLimiter =
        new KeyedRateLimiter(6);

    const globalPairingStatusLimiter =
        new RateLimiter(600);

    const globalRegistrationLimiter = new RateLimiter(60);
    const globalTicketLimiter = new RateLimiter(600);
    const rateLimitRejections = {
        registrationIp: 0,
        registrationGlobal: 0,
        ticketIp: 0,
        ticketGlobal: 0,
        ticketDevice: 0
    };

    async function handle(
        request: IncomingMessage,
        response: ServerResponse
    ): Promise<void> {
        try {
            const path = request.url;

            const isPairingStatus =
                path === "/api/v1/devices/pairing?operation=status";

            if (
                path === "/api/v1/devices/pairing" ||
                isPairingStatus
            ) {

                const pairing = options.devicePairing;

                if (!pairing) {
                    respond(response, 404, {
                        error: "NOT_FOUND"
                    });
                    return;
                }

                if (request.method !== "POST") {
                    response.setHeader("Allow", "POST");

                    respond(response, 405, {
                        error: "METHOD_NOT_ALLOWED"
                    });
                    return;
                }

                const clientIp = resolveClientIp(request);

                const pairingRequestIpLimiter =
                    isPairingStatus
                        ? pairingStatusIpLimiter
                        : pairingIpLimiter;

                const pairingRequestGlobalLimiter =
                    isPairingStatus
                        ? globalPairingStatusLimiter
                        : globalPairingLimiter;

                if (
                    !pairingRequestIpLimiter.allow(clientIp) ||
                    !pairingRequestGlobalLimiter.allow()
                ) {
                    rateLimited(response);
                    return;
                }

                const body = await readBody(request);

                const allowedKeys = isPairingStatus
                    ? ["deviceId", "credential", "codeFingerprint"]
                    : ["deviceId", "credential"];

                const fingerprint = body.codeFingerprint;

                if (
                    Object.keys(body).some(
                        key => !allowedKeys.includes(key)
                    ) ||
                    typeof body.deviceId !== "string" ||
                    typeof body.credential !== "string" ||
                    (
                        fingerprint !== undefined &&
                        (
                            !isPairingStatus ||
                            typeof fingerprint !== "string" ||
                            !/^[0-9a-f]{64}$/.test(fingerprint)
                        )
                    )
                ) {
                    throw new RequestError(
                        400,
                        "INVALID_AUTH_BODY"
                    );
                }

                const identity =
                    options.deviceStore.authenticate(
                        body.deviceId,
                        body.credential
                    );

                if (!identity) {
                    respond(response, 401, {
                        error: "DEVICE_AUTH_INVALID"
                    });
                    return;
                }

                const pairingRequestDeviceLimiter =
                    isPairingStatus
                        ? pairingStatusDeviceLimiter
                        : pairingDeviceLimiter;

                if (!pairingRequestDeviceLimiter.allow(identity.deviceId)) {
                    rateLimited(response);
                    return;
                }

                if (isPairingStatus) {

                    respond(
                        response,
                        200,
                        pairing.getStatus(
                            identity.deviceId,
                            typeof fingerprint === "string"
                                ? fingerprint
                                : undefined
                        )
                    );

                    return;
                }

                const issued = pairing.issue(
                    body.deviceId,
                    body.credential
                );

                if (!issued) {
                    respond(response, 409, {
                        error: "PAIRING_UNAVAILABLE"
                    });
                    return;
                }

                respond(response, 201, {
                    code: issued.code,
                    expiresAt: issued.expiresAt
                });

                return;
            }

            if (
                path !== "/api/v1/devices/register" &&
                path !== "/api/v1/hud/ticket"
            ) {
                respond(response, 404, {
                    error: "NOT_FOUND"
                });

                return;
            }

            if (request.method !== "POST") {
                response.setHeader("Allow", "POST");

                respond(response, 405, {
                    error: "METHOD_NOT_ALLOWED"
                });

                return;
            }

            const clientIp = resolveClientIp(request);

            const isRegistration =
                path === "/api/v1/devices/register";

            const limiter = isRegistration
                ? registrationLimiter
                : ticketLimiter;

            const globalLimiter = isRegistration
                ? globalRegistrationLimiter
                : globalTicketLimiter;

            if (!limiter.allow(clientIp)) {
                rateLimitRejections[isRegistration ? "registrationIp" : "ticketIp"]++;
                rateLimited(response);
                return;
            }

            if (!globalLimiter.allow()) {
                rateLimitRejections[isRegistration ? "registrationGlobal" : "ticketGlobal"]++;
                rateLimited(response);
                return;
            }

            const body = await readBody(request);

            if (path === "/api/v1/devices/register") {
                if (Object.keys(body).length !== 0) {
                    throw new RequestError(
                        400,
                        "INVALID_REGISTRATION_BODY"
                    );
                }

                const device =
                    options.deviceStore.register();

                respond(response, 201, {
                    deviceId: device.deviceId,
                    credential: device.credential,
                    expiresAt: device.expiresAt
                });

                return;
            }

            if (
                Object.keys(body).length !== 2 ||
                typeof body.deviceId !== "string" ||
                typeof body.credential !== "string"
            ) {
                throw new RequestError(
                    400,
                    "INVALID_AUTH_BODY"
                );
            }

            const identity =
                options.deviceStore.authenticate(
                    body.deviceId,
                    body.credential
                );

            if (!identity) {
                respond(response, 401, {
                    error: "DEVICE_AUTH_INVALID"
                });

                return;
            }

            if (
                options.betaAllowedDeviceIds !== undefined &&
                !options.betaAllowedDeviceIds.has(identity.deviceId)
            ) {
                respond(response, 403, {
                    error: "BETA_ACCESS_DENIED"
                });
                return;
            }

            if (!deviceTicketLimiter.allow(identity.deviceId)) {
                rateLimitRejections.ticketDevice++;
                rateLimited(response);
                return;
            }

            options.ticketStore.cleanupExpired();

            const ticket = options.ticketStore.issue({
                recipientId: identity.deviceId,
                streamerId: identity.deviceId,
                kind: "device"
            });

            respond(response, 200, {
                ticket
            });

        } catch (error) {
            if (error instanceof RequestError) {
                respond(response, error.status, {
                    error: error.code
                });

                return;
            }

            console.error(
                "[Gateway] Device auth request failed."
            );

            respond(response, 500, {
                error: "INTERNAL_ERROR"
            });
        }
    }

    const server = createServer(
        (request, response) => {
            void handle(request, response);
        }
    );

    server.requestTimeout = 10_000;
    server.headersTimeout = 5_000;
    server.keepAliveTimeout = 5_000;
    server.maxConnections = 100;

    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);

        server.listen(
            options.port ?? 3006,
            "127.0.0.1",
            () => {
                server.off("error", reject);
                resolve();
            }
        );
    });

    const cleanupTimer = setInterval(() => {
        options.ticketStore.cleanupExpired();

        registrationLimiter.cleanup();
        ticketLimiter.cleanup();
        deviceTicketLimiter.cleanup();
        pairingIpLimiter.cleanup();
        pairingDeviceLimiter.cleanup();
        pairingStatusIpLimiter.cleanup();
        pairingStatusDeviceLimiter.cleanup();
    }, 60_000);

    cleanupTimer.unref();

    const address = server.address() as AddressInfo;

    return {
        port: address.port,
        getRateLimitRejections: () => ({ ...rateLimitRejections }),

        async close(): Promise<void> {
            clearInterval(cleanupTimer);

            await new Promise<void>((resolve, reject) => {
                server.close(error => {
                    if (error) reject(error);
                    else resolve();
                });

                server.closeAllConnections();
            });
        }
    };
}
