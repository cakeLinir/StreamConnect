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

const SESSION_COOKIE = "__Host-hkc_owner";
const BINDING_COOKIE = "__Host-hkc_oauth";
const SESSION_AGE = 12 * 60 * 60;
const STATE_AGE = 10 * 60;

export interface OwnerHttpServerOptions {
    publicOrigin: string;
    redirectUri: string;
    port: number;
    oauth: OwnerTwitchClient;
    states: OwnerOAuthStateStore;
    sessions: OwnerSessionStore;
    registry: ChannelRegistryStore;
    onPublicationChanged?: (channelId: string) => void;
    secureCookies?: boolean;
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

function equalSecret(a: string, b: string): boolean {
    if (
        !/^[A-Za-z0-9_-]{43}$/.test(a) ||
        !/^[A-Za-z0-9_-]{43}$/.test(b)
    ) {
        return false;
    }

    return timingSafeEqual(digest(a), digest(b));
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
        "Content-Security-Policy": "default-src 'none'"
    });

    response.end(JSON.stringify(body));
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

    const pendingBindings = new Map<string, string>();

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
        const url = new URL(
            request.url ?? "/",
            "http://127.0.0.1"
        );

        const method = request.method ?? "";
        const jar = cookies(request);

        if (
            method === "GET" &&
            url.pathname === "/auth/twitch/start"
        ) {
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
            pendingBindings.set(state, digest(binding).toString("hex"));

            const authorizationUrl =
                options.oauth.authorizationUrl(state);

            response.writeHead(302, {
                Location: authorizationUrl,
                "Set-Cookie": cookie(
                    BINDING_COOKIE,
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
            const binding = jar.get(BINDING_COOKIE) ?? "";

            response.setHeader(
                "Set-Cookie",
                cookie(BINDING_COOKIE, "", 0, secure)
            );

            const expectedBinding = pendingBindings.get(state);
            pendingBindings.delete(state);

            const pending = options.states.consume(state);

            if (
                !pending ||
                pending.redirectUri !== options.redirectUri ||
                !expectedBinding ||
                !equalSecret(binding, binding) ||
                !timingSafeEqual(
                    Buffer.from(expectedBinding, "hex"),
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
                    cookie(BINDING_COOKIE, "", 0, secure),
                    cookie(
                        SESSION_COOKIE,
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

        const token = jar.get(SESSION_COOKIE) ?? "";
        const identity = options.sessions.get(token);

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

            const channel = options.registry.get(
                identity.twitchUserId
            );

            send(response, 200, {
                identity,
                channel
            });
            return;
        }

        const mutation =
            method === "POST" &&
            (
                url.pathname === "/api/owner/logout" ||
                url.pathname === "/api/owner/channel/publication"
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
                    cookie(SESSION_COOKIE, "", 0, secure)
                );

                send(response, 200, { loggedOut: true });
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

    return {
        port: (address as AddressInfo).port,
        async close(): Promise<void> {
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