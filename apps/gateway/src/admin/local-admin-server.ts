import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import {
    PrivacyJournal,
    isOperationId
} from "./privacy-journal.js";
import type { AddressInfo } from "node:net";
import type { HudTicketStore } from "../auth/hud-ticket-store.js";
import type { ChannelAuthorizationStore } from "../auth/channel-authorization-store.js";

export interface LocalAdminOptions {
    tickets: HudTicketStore;
    authorizations: ChannelAuthorizationStore;
    secret: string;
    port: number;
    privacyJournalPath?: string;
    applyPrivacyAction?: (
        action: "erase-author" | "opt-out-author" | "remove-channel",
        twitchUserId: string
    ) => Promise<{ deletedMessages: number; remote?: string }>;
}

function reply(res: ServerResponse, status: number, body: object): void {
    if (res.destroyed || res.writableEnded) return;

    res.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff"
    });
    res.end(JSON.stringify(body));
}

function authorized(req: IncomingMessage, secret: Buffer): boolean {
    const header = req.headers.authorization;
    if (typeof header !== "string" || !header.startsWith("Bearer ")) return false;
    const candidate = Buffer.from(header.slice(7), "utf8");
    return candidate.length === secret.length && timingSafeEqual(candidate, secret);
}

function isId(value: unknown): value is string {
    return typeof value === "string" && value.length <= 128 && value.trim().length > 0;
}

export async function startLocalAdminServer(options: LocalAdminOptions) {
    if (Buffer.byteLength(options.secret, "utf8") < 32) {
        throw new Error("GATEWAY_LOCAL_ADMIN_SECRET must be at least 32 UTF-8 bytes.");
    }
    if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
        throw new Error("Invalid GATEWAY_LOCAL_ADMIN_PORT.");
    }
    const production =
        process.env.NODE_ENV === "production";

    if (
        production &&
        (
            !options.privacyJournalPath ||
            !options.applyPrivacyAction
        )
    ) {
        throw new Error(
            "Production admin requires a privacy journal and executor."
        );
    }

    const journal = options.privacyJournalPath

        ? new PrivacyJournal(
            options.privacyJournalPath
        )

        : undefined;

    const secret = Buffer.from(options.secret, "utf8");
    const server = createServer(async (req, res) => {
        if (!authorized(req, secret)) {
            reply(res, 401, { error: "Unauthorized" });
            return;
        }
        const allowedPaths = journal
            ? [
                "/admin/privacy",
                "/admin/privacy/status"
            ]
            : [
                "/admin/grant",
                "/admin/revoke",
                "/admin/ticket",
                "/admin/privacy"
            ];

        if (
            req.method !== "POST" ||
            !allowedPaths.includes(req.url ?? "")
        ) {
            reply(res, 404, { error: "Not found" });
            return;
        }
        try {
            let size = 0;
            const chunks: Buffer[] = [];
            for await (const chunk of req) {
                const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                size += bytes.length;
                if (size > 4096) {
                    reply(res, 413, { error: "Payload too large" });
                    return;
                }
                chunks.push(bytes);
            }
            const data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            if (!data || typeof data !== "object" || Array.isArray(data)) {
                reply(res, 400, { error: "Invalid request" });
                return;
            }
            const body = data as Record<string, unknown>;

            if (
                journal &&
                req.url === "/admin/privacy/status"
            ) {
                if (
                    Object.keys(body).length !== 1 ||
                    !isOperationId(body.operationId)
                ) {
                    reply(res, 400, {
                        error: "Invalid operation ID"
                    });
                    return;
                }

                const operation = journal.read(
                    body.operationId
                );

                if (!operation) {
                    reply(res, 404, {
                        error: "Operation not found"
                    });
                    return;
                }

                reply(res, 200, operation);

                return;
            }

            if (
                journal &&
                req.url === "/admin/privacy"
            ) {

                const action = body.action;
                const subject = body.twitchUserId;
                const operationId = body.operationId;

                if (
                    Object.keys(body).length !== 4 ||
                    (
                        action !== "erase-author" &&
                        action !== "opt-out-author" &&
                        action !== "remove-channel"
                    ) ||
                    typeof subject !== "string" ||
                    !/^[1-9][0-9]{0,31}$/.test(subject) ||
                    !isOperationId(operationId) ||
                    body.confirmation !==
                        `${action} ${subject} ${operationId}`
                ) {
                    reply(res, 400, {
                        error: "Explicit privacy confirmation required"
                    });
                    return;
                }

                if (!options.applyPrivacyAction) {
                    reply(res, 503, {
                        error: "Privacy executor unavailable"
                    });
                    return;
                }

                const result = await journal.execute(
                    operationId,
                    action,
                    subject,
                    options.applyPrivacyAction
                );

                reply(
                    res,
                    result.status,
                    result.body
                );

                return;
            }
            if (req.url === "/admin/privacy") {
                const action = body.action;
                const twitchUserId = body.twitchUserId;
                if (!options.applyPrivacyAction) {
                    reply(res, 404, { error: "Not found" });
                    return;
                }
                if (Object.keys(body).length !== 2 ||
                    (action !== "erase-author" && action !== "opt-out-author" && action !== "remove-channel") ||
                    typeof twitchUserId !== "string" || !/^[1-9][0-9]{0,31}$/.test(twitchUserId)) {
                    reply(res, 400, { error: "Invalid privacy action or Twitch user ID" });
                    return;
                }
                const result = await options.applyPrivacyAction(action, twitchUserId);
                reply(res, result.remote && result.remote !== "bridge-confirmed" ? 202 : 200, result);
                return;
            }
            if (!isId(body.recipientId)) {
                reply(res, 400, { error: "Invalid recipientId" });
                return;
            }
            if (req.url === "/admin/ticket") {
                if (!isId(body.streamerId)) {
                    reply(res, 400, { error: "Invalid streamerId" });
                    return;
                }
                const ticket = options.tickets.issue({
                    recipientId: body.recipientId,
                    streamerId: body.streamerId
                });
                reply(res, 200, { ticket, expiresInMs: 60000 });
                return;
            }
            if (!isId(body.channelId)) {
                reply(res, 400, { error: "Invalid channelId" });
                return;
            }
            const changed = req.url === "/admin/grant"
                ? options.authorizations.grant(body.recipientId, body.channelId)
                : options.authorizations.revoke(body.recipientId, body.channelId);
            reply(res, 200, { changed });
        } catch (error) {
            if (error instanceof SyntaxError) {
                reply(res, 400, { error: "Invalid JSON" });
            } else {
                console.error("[Gateway] Local admin request failed.");
                reply(res, 500, { error: "Internal error" });
            }
        }
    });

    server.requestTimeout = 10_000;
    server.headersTimeout = 5_000;
    server.keepAliveTimeout = 5_000;
    server.maxConnections = 32;

    try {
        await new Promise<void>((resolve, reject) => {
            server.once("error", reject);
            server.listen(options.port, "127.0.0.1", () => {
                server.off("error", reject);
                resolve();
            });
        });
    } catch (error) {
        server.close();
        journal?.close();
        throw error;
    }
    const address = server.address() as AddressInfo;
    return {
        port: address.port,
        close(): Promise<void> {
            return new Promise<void>((resolve, reject) => {
                server.close(error => {
                    if (error) {
                        reject(error);
                        return;
                    }

                    try {
                        journal?.close();
                        resolve();
                    } catch (closeError) {
                        reject(closeError);
                    }
                });
            });
        }
    };
}
