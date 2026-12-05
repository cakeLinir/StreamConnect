import { randomUUID as privacyRecoveryId } from "node:crypto";

import type {
    GatewayToBridgeSchema as PrivacyGatewaySchema,
    BridgeToGatewaySchema as PrivacyBridgeSchema
} from "@hkc/streamconnect-shared";

type RemotePrivacyRequest = Extract<
    ReturnType<typeof PrivacyGatewaySchema.parse>,
    { type: "privacy.revocation.request" }
>["payload"];

type RemotePrivacyEvidence = NonNullable<Extract<
    ReturnType<typeof PrivacyBridgeSchema.parse>,
    { type: "privacy.revocation.result" }
>["payload"]["evidence"]>;

type RemoteRecoveryMode = "start" | "resume" | "record";

interface RemoteRecoveryPreview {
    previewId: string;
    operationId: string;
    twitchUserId: string;
    authorizationId: string;
    mode: RemoteRecoveryMode;
    evidence: RemotePrivacyEvidence;
    expiresAt: number;
    confirmation: string;
}
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual, randomUUID } from "node:crypto";
import {
    PrivacyJournal,
    isOperationId,
    type OperatorPrivacyAction,
    type PrivacyReceiptReader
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

    privacyReceipt?: PrivacyReceiptReader;

    privacyRevocation?: (
        request: RemotePrivacyRequest
    ) => Promise<RemotePrivacyEvidence>;

    privacyLocalRemoval?: (
        twitchUserId: string
    ) => boolean;

    privacyRemoteStatus?: (
        twitchUserId: string
    ) => Promise<{
        localRemovalPresent: boolean;
        authorized: boolean | null;
        eventSubConnected: boolean | null;
        bridgeAvailable: boolean;
    }>;

    privacyPreview?: (
        action: OperatorPrivacyAction,
        twitchUserId: string
    ) => object;
    applyPrivacyAction?: (
        action: "erase-author" | "opt-out-author" | "remove-channel",
        twitchUserId: string,
        operationId?: string,
        bindAuthorization?: (authorizationId: string) => void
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
        (production || options.privacyJournalPath) &&
        (
            !options.privacyJournalPath ||
            !options.applyPrivacyAction ||
            !options.privacyPreview
        )
    ) {
        throw new Error(
            "Guarded admin requires a privacy journal, preview and executor."
        );
    }

    if (
        options.privacyJournalPath &&
        !options.privacyReceipt
    ) {
        throw new Error(
            "Guarded admin requires a privacy receipt reader."
        );
    }

    const remotePreviews =
        new Map<string, RemoteRecoveryPreview>();

    const remoteBusy = new Set<string>();

    const journal = options.privacyJournalPath

        ? new PrivacyJournal(
            options.privacyJournalPath
        )

        : undefined;

    const previewTtlMs = 300_000;

    const maxPendingPreviews = 64;

    const pendingPreviews = new Map<string, {
        action: OperatorPrivacyAction;
        subject: string;
        expiresAt: number;
    }>();

    function cleanExpiredPreviews(): void {
        const now = Date.now();

        for (const [id, preview] of pendingPreviews) {
            if (preview.expiresAt <= now) {
                pendingPreviews.delete(id);
            }
        }
    }

    const secret = Buffer.from(options.secret, "utf8");
    const server = createServer(async (req, res) => {
        if (!authorized(req, secret)) {
            reply(res, 401, { error: "Unauthorized" });
            return;
        }
        const allowedPaths = journal
            ? [
                "/admin/privacy",
                "/admin/privacy/status",
                "/admin/privacy/preview",
                "/admin/privacy/reconcile",
                "/admin/privacy/remote-status",
                "/admin/privacy/remote-preview",
                "/admin/privacy/remote-execute"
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
        if (journal) {
            const contentType = req.headers["content-type"];

            if (
                typeof contentType !== "string" ||
                contentType.split(";")[0].trim().toLowerCase() !==
                    "application/json"
            ) {
                reply(res, 415, {
                    error: "JSON content required"
                });
                return;
            }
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
                (
                    req.url === "/admin/privacy/remote-preview" ||
                    req.url === "/admin/privacy/remote-execute"
                )
            ) {

                const operationId = body.operationId;

                const execute =
                    req.url === "/admin/privacy/remote-execute";

                if (
                    !isOperationId(operationId) ||
                    Object.keys(body).length !== (execute ? 3 : 1) ||
                    (
                        execute &&
                        (
                            !isOperationId(body.previewId) ||
                            typeof body.confirmation !== "string"
                        )
                    )
                ) {
                    reply(res, 400, {
                        error: "INVALID_REMOTE_RECOVERY_REQUEST"
                    });
                    return;
                }

                const operation = journal.read(operationId);

                if (!operation) {
                    reply(res, 404, {
                        error: "OPERATION_NOT_FOUND"
                    });
                    return;
                }

                if (
                    operation.action !== "remove-channel" ||
                    operation.state !== "verification-required" ||
                    typeof operation.twitchUserId !== "string"
                ) {
                    reply(res, 409, {
                        error: "REMOTE_REVIEW_NOT_APPLICABLE"
                    });
                    return;
                }

                const binding =
                    journal.readRemoteBinding(operationId);

                if (
                    !binding ||
                    binding.twitchUserId !== operation.twitchUserId
                ) {
                    reply(res, 409, {
                        error: "ORIGINAL_AUTHORIZATION_NOT_BOUND"
                    });
                    return;
                }

                if (
                    !options.privacyReceipt ||
                    !options.privacyRevocation ||
                    !options.privacyLocalRemoval
                ) {
                    reply(res, 503, {
                        error: "REMOTE_RECOVERY_UNAVAILABLE"
                    });
                    return;
                }

                const twitchUserId = binding.twitchUserId;
                const authorizationId = binding.authorizationId;

                const verifyLocal = (): boolean => {

                    const receipt =
                        options.privacyReceipt!(operationId);

                    const current = journal.read(operationId);

                    return Boolean(

                        receipt &&
                        current &&

                        current.state === "verification-required" &&
                        current.action === "remove-channel" &&
                        current.twitchUserId === twitchUserId &&

                        receipt.operationId === operationId &&
                        receipt.action === "remove-channel" &&
                        receipt.twitchUserId === twitchUserId &&
                        receipt.deletedMessages === current.deletedMessages &&
                        Number.isSafeInteger(receipt.deletedMessages) &&
                        receipt.deletedMessages >= 0 &&

                        options.privacyLocalRemoval!(twitchUserId)
                    );
                };

                if (!verifyLocal()) {
                    reply(res, 409, {
                        error: "LOCAL_REMOVAL_NOT_VERIFIED"
                    });
                    return;
                }

                if (remoteBusy.has(operationId)) {
                    reply(res, 409, {
                        error: "REMOTE_OPERATION_IN_PROGRESS"
                    });
                    return;
                }

                if (binding.receiptCompletedAt !== null) {

                    reply(res, execute ? 409 : 200, {

                        operationId,
                        twitchUserId,
                        authorizationId,

                        mode: null,

                        evidence: {
                            kind: "known-access-tokens",
                            authorizationId,

                            completedAt:
                                binding.receiptCompletedAt,

                            knownAccessTokens:
                                binding.receiptKnownAccessTokens,

                            knownSubscriptionDeleted:
                                binding.receiptKnownSubscriptionDeleted === 1
                        },

                        receiptPersisted: true,

                        externalRevocationVerified: false
                    });

                    return;
                }

                remoteBusy.add(operationId);

                try {

                    const inspect = () =>
                        options.privacyRevocation!({

                            operationId,
                            twitchUserId,
                            authorizationId,

                            mode: "inspect",

                            confirmation: null
                        });

                    const determineMode = (
                        evidence: RemotePrivacyEvidence
                    ): RemoteRecoveryMode | null => {

                        if (
                            evidence.kind === "unknown" ||
                            evidence.authorizationId !== authorizationId
                        ) {
                            return null;
                        }

                        if (evidence.kind === "active") {
                            return "start";
                        }

                        if (evidence.kind === "quarantined") {
                            return "resume";
                        }

                        if (evidence.kind === "known-access-tokens") {
                            return "record";
                        }

                        return null;
                    };

                    if (!execute) {

                        const evidence = await inspect();

                        if (!verifyLocal()) {
                            reply(res, 409, {
                                error: "LOCAL_REMOVAL_NOT_VERIFIED"
                            });
                            return;
                        }

                        const mode = determineMode(evidence);

                        // A new preview invalidates the previous
                        // preview for the same operation.
                        remotePreviews.delete(operationId);

                        if (!mode) {
                            reply(res, 409, {
                                error: "ORIGINAL_AUTHORIZATION_UNVERIFIED"
                            });
                            return;
                        }

                        const now = Date.now();

                        for (const [id, preview] of remotePreviews) {

                            if (preview.expiresAt <= now) {
                                remotePreviews.delete(id);
                            }
                        }

                        if (remotePreviews.size >= 128) {
                            reply(res, 503, {
                                error: "REMOTE_PREVIEW_CAPACITY_REACHED"
                            });
                            return;
                        }

                        const previewId = privacyRecoveryId();

                        const preview: RemoteRecoveryPreview = {

                            previewId,
                            operationId,
                            twitchUserId,
                            authorizationId,

                            mode,

                            evidence,

                            expiresAt: now + 300_000,

                            confirmation:
                                `remote-${mode} ${operationId} ${twitchUserId} ${authorizationId} ${previewId}`
                        };

                        remotePreviews.set(
                            operationId,
                            preview
                        );

                        reply(res, 200, {

                            ...preview,

                            receiptPersisted: false,

                            externalRevocationVerified: false
                        });

                        return;
                    }

                    const preview =
                        remotePreviews.get(operationId);

                    if (
                        !preview ||
                        preview.expiresAt <= Date.now() ||
                        preview.previewId !== body.previewId ||
                        preview.confirmation !== body.confirmation ||
                        preview.twitchUserId !== twitchUserId ||
                        preview.authorizationId !== authorizationId
                    ) {
                        reply(res, 409, {
                            error: "REMOTE_PREVIEW_REQUIRED_OR_EXPIRED"
                        });
                        return;
                    }

                    // Consume before any external execution.
                    remotePreviews.delete(operationId);

                    const currentEvidence = await inspect();

                    if (
                        !verifyLocal() ||
                        preview.expiresAt <= Date.now() ||
                        determineMode(currentEvidence) !== preview.mode ||
                        JSON.stringify(currentEvidence) !==
                            JSON.stringify(preview.evidence)
                    ) {
                        reply(res, 409, {
                            error: "REMOTE_PREVIEW_STATE_CHANGED"
                        });
                        return;
                    }

                    // This intent is persisted before an external
                    // start or resume request is dispatched.
                    if (
                        !journal.beginRemoteAttempt(
                            operationId,
                            authorizationId,
                            preview.mode
                        )
                    ) {
                        reply(res, 409, {
                            error: "REMOTE_ATTEMPT_NOT_AUTHORIZED"
                        });
                        return;
                    }

                    const completed =
                        preview.mode === "record"

                            ? currentEvidence

                            : await options.privacyRevocation!({

                                operationId,
                                twitchUserId,
                                authorizationId,

                                mode: preview.mode,

                                confirmation:
                                    `${preview.mode} ${operationId} ${twitchUserId} ${authorizationId}`
                            });

                    if (
                        !verifyLocal() ||
                        completed.kind !== "known-access-tokens" ||
                        completed.authorizationId !== authorizationId
                    ) {
                        reply(res, 409, {
                            error: "MATCHING_REMOTE_RECEIPT_REQUIRED"
                        });
                        return;
                    }

                    if (
                        !journal.recordRemoteReceipt(
                            operationId,
                            completed
                        )
                    ) {
                        throw new Error(
                            "Limited remote receipt persistence failed."
                        );
                    }

                    // A known-token receipt does not prove a
                    // complete external application-grant revocation.
                    reply(res, 202, {

                        operationId,
                        twitchUserId,
                        authorizationId,

                        state: "verification-required",

                        evidence: completed,

                        receiptPersisted: true,

                        externalRevocationVerified: false
                    });

                } catch {

                    reply(res, 503, {

                        operationId,

                        error:
                            "REMOTE_OUTCOME_UNVERIFIED",

                        automaticRetryPerformed: false,

                        externalRevocationVerified: false
                    });

                } finally {

                    remoteBusy.delete(operationId);
                }

                return;
            }

            if (
                journal &&
                req.url === "/admin/privacy/remote-status"
            ) {

                const operationId = body.operationId;

                if (
                    Object.keys(body).length !== 1 ||
                    !isOperationId(operationId)
                ) {
                    reply(res, 400, {
                        error: "INVALID_OPERATION_ID"
                    });
                    return;
                }

                const operation = journal.read(operationId);

                if (!operation) {
                    reply(res, 404, {
                        error: "OPERATION_NOT_FOUND"
                    });
                    return;
                }

                if (
                    operation.action !== "remove-channel" ||
                    operation.state !== "verification-required" ||
                    typeof operation.twitchUserId !== "string"
                ) {
                    reply(res, 409, {
                        error: "REMOTE_REVIEW_NOT_APPLICABLE",
                        operationId
                    });
                    return;
                }

                if (
                    !options.privacyReceipt ||
                    !options.privacyRemoteStatus
                ) {
                    reply(res, 503, {
                        error: "REMOTE_STATUS_UNAVAILABLE",
                        operationId
                    });
                    return;
                }

                const receipt =
                    options.privacyReceipt(operationId);

                if (
                    !receipt ||
                    receipt.operationId !== operationId ||
                    receipt.action !== operation.action ||
                    receipt.twitchUserId !== operation.twitchUserId ||
                    !Number.isSafeInteger(receipt.deletedMessages) ||
                    receipt.deletedMessages < 0 ||
                    receipt.deletedMessages !== operation.deletedMessages
                ) {
                    reply(res, 409, {
                        error: "LOCAL_RECEIPT_NOT_VERIFIED",
                        operationId
                    });
                    return;
                }

                const status = await options.privacyRemoteStatus(
                    operation.twitchUserId
                );

                if (!status.localRemovalPresent) {
                    reply(res, 409, {
                        error: "LOCAL_REMOVAL_MARKER_MISSING",
                        operationId
                    });
                    return;
                }

                const current = journal.read(operationId);

                if (
                    !current ||
                    current.state !== operation.state ||
                    current.twitchUserId !== operation.twitchUserId
                ) {
                    reply(res, 409, {
                        error: "OPERATION_STATE_CHANGED",
                        operationId
                    });
                    return;
                }

                reply(res, 200, {
                    operationId,
                    action: operation.action,
                    twitchUserId: operation.twitchUserId,
                    state: operation.state,

                    localReceiptVerified: true,
                    localRemovalPresent: true,

                    bridgeAvailable: status.bridgeAvailable,
                    authorized: status.authorized,
                    eventSubConnected: status.eventSubConnected,

                    externalRevocationVerified: false,
                    retryPerformed: false,
                    journalModified: false,

                    observedAtUtc: new Date().toISOString()
                });

                return;
            }

            if (
                journal &&
                req.url === "/admin/privacy/reconcile"
            ) {

                const operationId = body.operationId;

                if (
                    Object.keys(body).length !== 2 ||
                    !isOperationId(operationId) ||
                    body.confirmation !==
                        `reconcile ${operationId}`
                ) {
                    reply(res, 400, {
                        error: "Explicit reconciliation confirmation required"
                    });
                    return;
                }

                if (!options.privacyReceipt) {
                    reply(res, 503, {
                        error: "Privacy receipt reader unavailable"
                    });
                    return;
                }

                const result = journal.reconcile(
                    operationId,
                    options.privacyReceipt
                );

                reply(
                    res,
                    result.status,
                    result.body
                );

                return;
            }

            if (
                journal &&
                req.url === "/admin/privacy/preview"
            ) {

                const action = body.action;
                const subject = body.twitchUserId;

                if (
                    Object.keys(body).length !== 2 ||
                    (
                        action !== "erase-author" &&
                        action !== "opt-out-author" &&
                        action !== "remove-channel"
                    ) ||
                    typeof subject !== "string" ||
                    !/^[1-9][0-9]{0,31}$/.test(subject)
                ) {
                    reply(res, 400, {
                        error: "Invalid privacy preview request"
                    });
                    return;
                }

                if (!options.privacyPreview) {
                    reply(res, 503, {
                        error: "Privacy preview unavailable"
                    });
                    return;
                }

                cleanExpiredPreviews();

                if (
                    pendingPreviews.size >=
                    maxPendingPreviews
                ) {
                    res.setHeader("Retry-After", "300");

                    reply(res, 429, {
                        error: "Too many pending previews"
                    });

                    return;
                }

                // The provider is bound to the Gateway's
                // actual database, not a CLI-supplied path.
                const preview = options.privacyPreview(
                    action,
                    subject
                );

                const operationId = randomUUID();

                const expiresAt =
                    Date.now() + previewTtlMs;

                pendingPreviews.set(operationId, {
                    action,
                    subject,
                    expiresAt
                });

                reply(res, 200, {
                    operationId,
                    expiresAt,
                    preview
                });

                return;
            }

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

                cleanExpiredPreviews();

                const preview =
                    pendingPreviews.get(operationId);

                if (
                    !preview ||
                    preview.action !== action ||
                    preview.subject !== subject
                ) {
                    reply(res, 409, {
                        error: "PREVIEW_REQUIRED_OR_EXPIRED",
                        operationId
                    });

                    return;
                }

                // Consume before executing or awaiting.
                // Concurrent requests cannot reuse it.
                pendingPreviews.delete(operationId);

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
                        pendingPreviews.clear();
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
