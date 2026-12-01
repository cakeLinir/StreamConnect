import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
    createServer,
    type IncomingMessage,
    type ServerResponse
} from "node:http";
import type { AddressInfo } from "node:net";

import { OwnerOAuthStateStore } from "./owner-oauth-state-store.js";
import { OwnerSessionStore } from "./owner-session-store.js";
import { OwnerTwitchClient } from "./owner-twitch-client.js";
import type { ChannelRegistryStore } from "./channel-registry-store.js";
import type { DevicePairingStore } from "./device-pairing-store.js";
import {
    OWNER_DASHBOARD_HTML,
    OWNER_PORTAL_CSS,
    OWNER_PORTAL_JS
} from "./owner-portal.js";
import {
    PRODUCT_PATH,
    PRODUCT_PORTAL_CSS,
    renderProductPage
} from "./product-portal.js";
import {
    DOWNLOAD_PATH,
    METADATA_PATH,
    loadReleasePreview
} from "./public-release.js";

const SESSION_AGE = 12 * 60 * 60;
const STATE_AGE = 10 * 60;
const PORTAL_CSP = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "connect-src 'self'",
    "img-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'"
].join("; ");

export interface OwnerChatAuthorizationStatus {
    authorized: boolean;
    eventSubConnected: boolean;
}

export interface OwnerHttpServerOptions {
    publicOrigin: string;
    redirectUri: string;
    port: number;
    oauth: OwnerTwitchClient;
    states: OwnerOAuthStateStore;
    sessions: OwnerSessionStore;
    registry: ChannelRegistryStore;
    devicePairing?: DevicePairingStore;
    requestChatAuthorization?: (
        twitchUserId: string
    ) => Promise<string>;
    getChatAuthorizationStatus?: (
        twitchUserId: string
    ) => Promise<OwnerChatAuthorizationStatus>;
    disconnectChatAuthorization?: (
        twitchUserId: string
    ) => Promise<void>;
    onPublicationChanged?: (channelId: string) => void;
    secureCookies?: boolean;
    localReleaseDirectory?: string;
}

function cookies(request: IncomingMessage): Map<string, string> {
    const result = new Map<string, string>();
    const raw = request.headers.cookie ?? "";

    if (raw.length > 8192) return result;

    for (const part of raw.split(";")) {
        const index = part.indexOf("=");
        if (index < 1) continue;

        const name = part.slice(0, index).trim();
        const value = part.slice(index + 1).trim();

        if (!result.has(name)) result.set(name, value);
    }

    return result;
}

function digest(value: string): Buffer {
    return createHash("sha256").update(value).digest();
}

function send(
    response: ServerResponse,
    status: number,
    body: unknown
): void {
    response.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": PORTAL_CSP,
        "Cross-Origin-Opener-Policy": "same-origin",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=()"
    });

    response.end(JSON.stringify(body));
}

function sendAsset(
    response: ServerResponse,
    status: number,
    contentType: string,
    body: string | Buffer | undefined,
    additionalHeaders: Record<string, string | number> = {}
): void {
    response.writeHead(status, {
        "Content-Type": contentType,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy": PORTAL_CSP,
        "Cross-Origin-Opener-Policy": "same-origin",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
        ...additionalHeaders
    });
    response.end(body);
}

function sessionCookieName(secure: boolean): string {
    return secure ? "__Host-hkc_owner" : "hkc_owner";
}

function bindingCookieName(state: string, secure: boolean): string {
    const prefix = secure
        ? "__Host-hkc_oauth_"
        : "hkc_oauth_";
    return `${prefix}${state}`;
}

function cookie(
    name: string,
    value: string,
    maxAge: number,
    secure: boolean
): string {
    return [
        `${name}=${value}`,
        "HttpOnly",
        "Path=/",
        "SameSite=Lax",
        ...(secure ? ["Secure"] : []),
        `Max-Age=${maxAge}`
    ].join("; ");
}

async function readJson(
    request: IncomingMessage
): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let size = 0;

    for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk)
            ? chunk
            : Buffer.from(chunk);

        size += buffer.length;

        if (size > 2048) {
            throw new Error("Request body too large.");
        }

        chunks.push(buffer);
    }

    const value: unknown = JSON.parse(
        Buffer.concat(chunks).toString("utf8")
    );

    if (
        !value ||
        typeof value !== "object" ||
        Array.isArray(value)
    ) {
        throw new Error("Invalid JSON object.");
    }

    return value as Record<string, unknown>;
}

export async function startOwnerHttpServer(
    options: OwnerHttpServerOptions
) {
    const origin = new URL(options.publicOrigin);

    if (
        origin.pathname !== "/" ||
        origin.search ||
        origin.hash ||
        origin.username ||
        origin.password ||
        !["http:", "https:"].includes(origin.protocol)
    ) {
        throw new Error("Invalid owner portal origin.");
    }

    const publicOrigin = origin.origin;
    const redirect = new URL(options.redirectUri);

    if (
        redirect.origin !== publicOrigin ||
        redirect.pathname !== "/auth/twitch/callback" ||
        redirect.search ||
        redirect.hash
    ) {
        throw new Error("Invalid owner OAuth callback.");
    }

    const secure = options.secureCookies ??
        origin.protocol === "https:";

    if (origin.protocol === "https:" && !secure) {
        throw new Error("HTTPS portal requires secure cookies.");
    }

    if (
        origin.protocol === "http:" &&
        !["localhost", "127.0.0.1"].includes(origin.hostname)
    ) {
        throw new Error("Public owner portal requires HTTPS.");
    }

    if (
        !Number.isInteger(options.port) ||
        options.port < 0 ||
        options.port > 65535
    ) {
        throw new Error("Invalid owner HTTP port.");
    }

    const releasePreview =
        options.localReleaseDirectory &&
        origin.protocol === "http:" &&
        process.env.NODE_ENV !== "production"
            ? await loadReleasePreview(options.localReleaseDirectory)
            : undefined;

    const deviceOwnerRoutes = new Set([
        "/api/owner/devices",
        "/api/owner/devices/claim",
        "/api/owner/devices/rename",
        "/api/owner/devices/unlink"
    ]);

    let pairingWindowStartedAt = Date.now();

    let pairingGlobalReads = 0;
    let pairingGlobalWrites = 0;

    const pairingOwnerReads = new Map<string, number>();
    const pairingOwnerWrites = new Map<string, number>();

    function allowDeviceOwnerRequest(
        ownerId: string,
        write: boolean
    ): boolean {
        const now = Date.now();

        if (
            now < pairingWindowStartedAt ||
            now - pairingWindowStartedAt >= 60_000
        ) {
            pairingWindowStartedAt = now;

            pairingGlobalReads = 0;
            pairingGlobalWrites = 0;

            pairingOwnerReads.clear();
            pairingOwnerWrites.clear();
        }

        const counters = write
            ? pairingOwnerWrites
            : pairingOwnerReads;

        const ownerLimit = write ? 10 : 30;
        const globalLimit = write ? 120 : 600;

        const globalCount = write
            ? pairingGlobalWrites
            : pairingGlobalReads;

        const ownerCount = counters.get(ownerId) ?? 0;

        if (
            globalCount >= globalLimit ||
            ownerCount >= ownerLimit
        ) {
            return false;
        }

        counters.set(ownerId, ownerCount + 1);

        if (write) {
            pairingGlobalWrites++;
        } else {
            pairingGlobalReads++;
        }

        return true;
    }

    const pendingBindings = new Map<
        string,
        { digest: Buffer; expiresAt: number }
    >();

    function prunePendingBindings(): void {
        const now = Date.now();
        for (const [state, binding] of pendingBindings) {
            if (binding.expiresAt <= now) {
                pendingBindings.delete(state);
            }
        }
        options.states.cleanup();
    }

    const server = createServer((request, response) => {
        void handle(request, response).catch(error => {
            console.error(
                "[Gateway Owner] Request failed:",
                error instanceof Error ? error.message : "Unknown error"
            );

            if (!response.headersSent) {
                send(response, 500, {
                    error: "Internal server error."
                });
            } else {
                response.destroy();
            }
        });
    });

    async function handle(
        request: IncomingMessage,
        response: ServerResponse
    ): Promise<void> {
        const preview =
            request.headers.host === origin.host ||
            request.headers.host === `${origin.hostname}:${request.socket.localPort}`
                ? releasePreview
                : undefined;

        const method = request.method ?? "";
        if (preview && (method === "GET" || method === "HEAD")) {
            if (request.url === DOWNLOAD_PATH) {
                sendAsset(
                    response,
                    200,
                    "application/zip",
                    method === "GET" ? preview.zip : undefined,
                    {
                        "Content-Disposition": `attachment; filename="${preview.metadata.fileName}"`,
                        "Content-Length": preview.metadata.sizeBytes
                    }
                );
                return;
            }

            if (request.url === METADATA_PATH) {
                const metadata = JSON.stringify(preview.metadata);
                sendAsset(
                    response,
                    200,
                    "application/json; charset=utf-8",
                    method === "GET" ? metadata : undefined,
                    { "Content-Length": Buffer.byteLength(metadata) }
                );
                return;
            }
        }

        const url = new URL(
            request.url ?? "/",
            "http://127.0.0.1"
        );

        const jar = cookies(request);

        if (
            method === "GET" &&
            url.pathname === "/auth/twitch/start"
        ) {
            prunePendingBindings();
            const now = Date.now();

            if (pendingBindings.size >= 1000) {
                send(response, 429, {
                    error: "Too many pending authorizations."
                });
                return;
            }

            const state = options.states.issue(
                options.redirectUri
            );

            const binding = randomBytes(32).toString("base64url");
            const bindingCookie = bindingCookieName(state, secure);
            pendingBindings.set(state, {
                digest: digest(binding),
                expiresAt: now + STATE_AGE * 1000
            });

            const authorizationUrl =
                options.oauth.authorizationUrl(state);

            response.writeHead(302, {
                Location: authorizationUrl,
                "Set-Cookie": cookie(
                    bindingCookie,
                    binding,
                    STATE_AGE,
                    secure
                ),
                "Cache-Control": "no-store",
                "Referrer-Policy": "no-referrer"
            });
            response.end();
            return;
        }

        if (
            method === "GET" &&
            url.pathname === "/auth/twitch/callback"
        ) {
            const state = url.searchParams.get("state") ?? "";
            const cookieState =
                /^[A-Za-z0-9_-]{43}$/.test(state)
                    ? state
                    : "invalid";
            const bindingCookie = bindingCookieName(
                cookieState,
                secure
            );
            const binding = jar.get(bindingCookie) ?? "";

            response.setHeader(
                "Set-Cookie",
                cookie(bindingCookie, "", 0, secure)
            );

            const expectedBinding = pendingBindings.get(state);
            pendingBindings.delete(state);

            const pending = options.states.consume(state);

            if (
                !pending ||
                pending.redirectUri !== options.redirectUri ||
                !expectedBinding ||
                expectedBinding.expiresAt <= Date.now() ||
                !/^[A-Za-z0-9_-]{43}$/.test(binding) ||
                !timingSafeEqual(
                    expectedBinding.digest,
                    digest(binding)
                )
            ) {
                send(response, 400, {
                    error: "Invalid OAuth state or browser binding."
                });
                return;
            }

            const code = url.searchParams.get("code");

            if (
                url.searchParams.has("error") ||
                !code ||
                code.length > 2048
            ) {
                send(response, 400, {
                    error: "Twitch authorization denied or invalid."
                });
                return;
            }

            let identity;

            try {
                identity = await options.oauth.authenticate(code);
            } catch {
                send(response, 400, {
                    error: "Twitch authentication failed."
                });
                return;
            }

            try {
                options.registry.register(
                    identity.twitchUserId,
                    identity.login,
                    identity.login,
                    identity.twitchUserId
                );
            } catch {
                send(response, 503, {
                    error: "Unable to register Twitch channel."
                });
                return;
            }

            let session;

            try {
                session = options.sessions.issue({
                    twitchUserId: identity.twitchUserId,
                    login: identity.login,
                    displayName: identity.login
                });
            } catch {
                send(response, 503, {
                    error: "Unable to create owner session."
                });
                return;
            }

            response.writeHead(302, {
                Location: `${publicOrigin}/`,
                "Set-Cookie": [
                    cookie(bindingCookie, "", 0, secure),
                    cookie(
                        sessionCookieName(secure),
                        session,
                        SESSION_AGE,
                        secure
                    )
                ],
                "Cache-Control": "no-store",
                "Referrer-Policy": "no-referrer"
            });
            response.end();
            return;
        }

        if (method === "GET" && url.pathname === "/assets/portal.css") {
            sendAsset(
                response,
                200,
                "text/css; charset=utf-8",
                OWNER_PORTAL_CSS + PRODUCT_PORTAL_CSS
            );
            return;
        }

        if (method === "GET" && url.pathname === "/assets/portal.js") {
            sendAsset(
                response,
                200,
                "text/javascript; charset=utf-8",
                OWNER_PORTAL_JS
            );
            return;
        }

        const token = jar.get(sessionCookieName(secure)) ?? "";
        const identity = options.sessions.get(token);

        if (deviceOwnerRoutes.has(url.pathname)) {

            const pairing = options.devicePairing;

            if (!pairing) {
                send(response, 404, {
                    error: "Device management is unavailable."
                });
                return;
            }

            if (url.search) {
                send(response, 400, {
                    error: "Query parameters are not accepted."
                });
                return;
            }

            const isList =
                url.pathname === "/api/owner/devices";

            const expectedMethod = isList ? "GET" : "POST";

            if (method !== expectedMethod) {
                response.setHeader("Allow", expectedMethod);

                send(response, 405, {
                    error: "Method not allowed."
                });
                return;
            }

            if (!identity) {
                send(response, 401, {
                    error: "Not authenticated."
                });
                return;
            }

            if (
                !isList &&
                (
                    request.headers.origin !== publicOrigin ||
                    request.headers["x-hkc-owner-action"] !== "1"
                )
            ) {
                send(response, 403, {
                    error: "Cross-origin action rejected."
                });
                return;
            }

            if (
                !allowDeviceOwnerRequest(
                    identity.twitchUserId,
                    !isList
                )
            ) {
                response.setHeader("Retry-After", "60");

                send(response, 429, {
                    error: "Rate limit exceeded."
                });
                return;
            }

            if (isList) {
                send(response, 200, {
                    devices: pairing.list(
                        identity.twitchUserId
                    )
                });

                return;
            }

            if (
                request.headers["content-type"]
                    ?.split(";")[0]
                    ?.trim()
                    .toLowerCase() !== "application/json"
            ) {
                send(response, 415, {
                    error: "JSON content type required."
                });
                return;
            }

            let body: Record<string, unknown>;

            try {
                body = await readJson(request);
            } catch {
                send(response, 400, {
                    error: "Invalid request body."
                });
                return;
            }

            // The session could have expired or been revoked
            // while the request body was being received.
            const verifiedIdentity = options.sessions.get(token);

            if (
                !verifiedIdentity ||
                verifiedIdentity.twitchUserId !==
                    identity.twitchUserId
            ) {
                send(response, 401, {
                    error: "Not authenticated."
                });
                return;
            }

            const ownerId = verifiedIdentity.twitchUserId;

            try {

                if (
                    url.pathname ===
                    "/api/owner/devices/claim"
                ) {
                    if (
                        Object.keys(body).length !== 2 ||
                        typeof body.code !== "string" ||
                        typeof body.name !== "string"
                    ) {
                        send(response, 400, {
                            error: "Code and device name required."
                        });
                        return;
                    }

                    if (!pairing.claim(
                        ownerId,
                        body.code,
                        body.name
                    )) {
                        send(response, 409, {
                            error: "Pairing code invalid or pairing unavailable."
                        });
                        return;
                    }

                    send(response, 201, {
                        linked: true
                    });

                    return;
                }

                if (
                    url.pathname ===
                    "/api/owner/devices/rename"
                ) {
                    if (
                        Object.keys(body).length !== 2 ||
                        typeof body.deviceId !== "string" ||
                        typeof body.name !== "string"
                    ) {
                        send(response, 400, {
                            error: "Device ID and name required."
                        });
                        return;
                    }

                    if (!pairing.rename(
                        ownerId,
                        body.deviceId,
                        body.name
                    )) {
                        send(response, 404, {
                            error: "Device not found."
                        });
                        return;
                    }

                    send(response, 200, {
                        renamed: true
                    });

                    return;
                }

                if (
                    Object.keys(body).length !== 1 ||
                    typeof body.deviceId !== "string"
                ) {
                    send(response, 400, {
                        error: "Device ID required."
                    });
                    return;
                }

                if (!pairing.unlink(
                    ownerId,
                    body.deviceId
                )) {
                    send(response, 404, {
                        error: "Device not found."
                    });
                    return;
                }

                send(response, 200, {
                    unlinked: true
                });

            } catch (error) {

                if (error instanceof TypeError) {
                    send(response, 400, {
                        error: "Invalid device management parameters."
                    });
                    return;
                }

                console.error(
                    "[Gateway Owner] Device management action failed."
                );

                send(response, 500, {
                    error: "Device management action failed."
                });
            }

            return;
        }

        if (method === "GET" && url.pathname === PRODUCT_PATH) {
            sendAsset(
                response,
                200,
                "text/html; charset=utf-8",
                renderProductPage(preview?.metadata, Boolean(identity))
            );
            return;
        }

        if (method === "GET" && url.pathname === "/") {
            if (identity) {
                response.writeHead(302, {
                    Location: "/dashboard",
                    "Cache-Control": "no-store",
                    "Referrer-Policy": "no-referrer"
                });
                response.end();
            } else {
                sendAsset(
                    response,
                    200,
                    "text/html; charset=utf-8",
                    renderProductPage(preview?.metadata, false)
                );
            }
            return;
        }

        if (method === "GET" && url.pathname === "/dashboard") {
            if (!identity) {
                response.writeHead(302, {
                    Location: "/",
                    "Cache-Control": "no-store",
                    "Referrer-Policy": "no-referrer"
                });
                response.end();
            } else {
                sendAsset(
                    response,
                    200,
                    "text/html; charset=utf-8",
                    OWNER_DASHBOARD_HTML
                );
            }
            return;
        }

        if (
            method === "GET" &&
            url.pathname === "/api/owner/me"
        ) {
            if (!identity) {
                send(response, 401, {
                    error: "Not authenticated."
                });
                return;
            }

            let chatAuthorization:
                OwnerChatAuthorizationStatus | null = null;

            if (options.getChatAuthorizationStatus) {
                try {
                    chatAuthorization =
                        await options.getChatAuthorizationStatus(
                            identity.twitchUserId
                        );
                } catch {
                    chatAuthorization = null;
                }
            }

            let channel = options.registry.get(
                identity.twitchUserId
            );

            if (
                channel?.isPublic &&
                chatAuthorization?.authorized === false
            ) {
                const changed = options.registry.setPublic(
                    channel.channelId,
                    identity.twitchUserId,
                    false
                );
                if (changed) {
                    options.onPublicationChanged?.(channel.channelId);
                }
                channel = options.registry.get(
                    identity.twitchUserId
                );
            }

            send(response, 200, {
                identity,
                channel,
                chatAuthorization: {
                    authorized:
                        chatAuthorization?.authorized ?? null,
                    eventSubConnected:
                        chatAuthorization?.eventSubConnected ?? null
                }
            });
            return;
        }

        const mutation =
            method === "POST" &&
            (
                url.pathname === "/api/owner/logout" ||
                url.pathname === "/api/owner/channel/publication" ||
                url.pathname === "/api/owner/chat-authorization" ||
                url.pathname === "/api/owner/chat-authorization/disconnect"
            );

        if (mutation) {
            if (
                request.headers.origin !== publicOrigin ||
                request.headers["x-hkc-owner-action"] !== "1"
            ) {
                send(response, 403, {
                    error: "Cross-origin action rejected."
                });
                return;
            }

            if (!identity) {
                send(response, 401, {
                    error: "Not authenticated."
                });
                return;
            }

            if (url.pathname === "/api/owner/logout") {
                options.sessions.revoke(token);

                response.setHeader(
                    "Set-Cookie",
                    cookie(
                        sessionCookieName(secure),
                        "",
                        0,
                        secure
                    )
                );

                send(response, 200, { loggedOut: true });
                return;
            }

            if (
                url.pathname ===
                "/api/owner/chat-authorization/disconnect"
            ) {
                if (!options.disconnectChatAuthorization) {
                    send(response, 503, {
                        error: "Chat disconnection is unavailable."
                    });
                    return;
                }

                if (
                    request.headers["content-type"]?.split(";")[0]
                        ?.trim().toLowerCase() !== "application/json"
                ) {
                    send(response, 415, {
                        error: "JSON content type required."
                    });
                    return;
                }

                let body: Record<string, unknown>;
                try {
                    body = await readJson(request);
                } catch {
                    send(response, 400, {
                        error: "Invalid request body."
                    });
                    return;
                }
                if (Object.keys(body).length !== 0) {
                    send(response, 400, {
                        error: "Chat disconnection does not accept an identity override."
                    });
                    return;
                }

                try {
                    await options.disconnectChatAuthorization(
                        identity.twitchUserId
                    );
                    const channel = options.registry.get(
                        identity.twitchUserId
                    );
                    if (channel?.isPublic) {
                        const changed = options.registry.setPublic(
                            channel.channelId,
                            identity.twitchUserId,
                            false
                        );
                        if (changed) {
                            options.onPublicationChanged?.(
                                channel.channelId
                            );
                        }
                    }
                    send(response, 200, {
                        disconnected: true
                    });
                } catch {
                    send(response, 503, {
                        error: "Unable to fully revoke Twitch chat authorization."
                    });
                }
                return;
            }

            if (url.pathname === "/api/owner/chat-authorization") {
                if (!options.requestChatAuthorization) {
                    send(response, 503, {
                        error: "Chat authorization is unavailable."
                    });
                    return;
                }

                if (
                    request.headers["content-type"]?.split(";")[0]
                        ?.trim().toLowerCase() !== "application/json"
                ) {
                    send(response, 415, {
                        error: "JSON content type required."
                    });
                    return;
                }

                let body: Record<string, unknown>;
                try {
                    body = await readJson(request);
                } catch {
                    send(response, 400, {
                        error: "Invalid request body."
                    });
                    return;
                }

                if (Object.keys(body).length !== 0) {
                    send(response, 400, {
                        error: "Chat authorization does not accept an identity override."
                    });
                    return;
                }

                try {
                    const authorizationUrl =
                        await options.requestChatAuthorization(
                            identity.twitchUserId
                        );
                    const parsed = new URL(authorizationUrl);

                    if (
                        parsed.origin !== "https://id.twitch.tv" ||
                        parsed.pathname !== "/oauth2/authorize"
                    ) {
                        throw new Error("Invalid authorization URL.");
                    }

                    send(response, 200, {
                        authorizationUrl: parsed.toString()
                    });
                } catch {
                    send(response, 503, {
                        error: "Unable to start chat authorization."
                    });
                }

                return;
            }

            if (
                request.headers["content-type"]?.split(";")[0]
                    ?.trim().toLowerCase() !== "application/json"
            ) {
                send(response, 415, {
                    error: "JSON content type required."
                });
                return;
            }

            let body: Record<string, unknown>;

            try {
                body = await readJson(request);
            } catch {
                send(response, 400, {
                    error: "Invalid request body."
                });
                return;
            }

            if (typeof body.isPublic !== "boolean") {
                send(response, 400, {
                    error: "Boolean isPublic required."
                });
                return;
            }

            const channelId = identity.twitchUserId;
            const existing = options.registry.get(channelId);

            if (!existing) {
                send(response, 404, {
                    error: "Channel is not registered."
                });
                return;
            }

            if (body.isPublic) {
                if (!options.getChatAuthorizationStatus) {
                    send(response, 503, {
                        error: "Chat authorization status is unavailable."
                    });
                    return;
                }

                let status: OwnerChatAuthorizationStatus;
                try {
                    status =
                        await options.getChatAuthorizationStatus(
                            identity.twitchUserId
                        );
                } catch {
                    send(response, 503, {
                        error: "Chat authorization status is unavailable."
                    });
                    return;
                }

                if (!status.authorized) {
                    send(response, 409, {
                        error: "A valid Twitch chat authorization is required."
                    });
                    return;
                }
            }

            try {
                const changed = options.registry.setPublic(
                    channelId,
                    identity.twitchUserId,
                    body.isPublic
                );

                if (changed) {
                    options.onPublicationChanged?.(channelId);
                }

                send(response, 200, {
                    changed,
                    channel: options.registry.get(channelId)
                });
            } catch {
                send(response, 500, {
                    error: "Unable to update channel publication."
                });
            }

            return;
        }

        send(response, 404, {
            error: "Not found."
        });
    }

    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);

        server.listen(options.port, "127.0.0.1", () => {
            server.off("error", reject);
            resolve();
        });
    });

    const address = server.address();

    if (!address || typeof address === "string") {
        throw new Error("Unable to determine owner HTTP port.");
    }

    const bindingCleanupTimer = setInterval(
        prunePendingBindings,
        60_000
    );
    bindingCleanupTimer.unref();

    return {
        port: (address as AddressInfo).port,
        async close(): Promise<void> {
            clearInterval(bindingCleanupTimer);
            if (!server.listening) return;

            await new Promise<void>((resolve, reject) => {
                server.close(error => {
                    if (error) reject(error);
                    else resolve();
                });
            });
        }
    };
}
