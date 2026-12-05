import { DatabaseSync } from "node:sqlite";
import { realpathSync, statSync } from "node:fs";

export type OperatorPrivacyAction =
    | "erase-author"
    | "opt-out-author"
    | "remove-channel";

export interface PrivacyExecutionResult {
    deletedMessages: number;
    remote?: string;
}

export type PrivacyExecutor = (
    action: OperatorPrivacyAction,
    twitchUserId: string,
    operationId: string,
    bindAuthorization: (authorizationId: string) => void
) => Promise<PrivacyExecutionResult>;

export interface PrivacyExecutionReceipt {
    operationId: string;
    action: string;
    twitchUserId: string;
    deletedMessages: number;
    recordedAt: string;
}

export type PrivacyReceiptReader = (
    operationId: string
) => PrivacyExecutionReceipt | undefined;

export function isOperationId(
    value: unknown
): value is string {
    return typeof value === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

export class PrivacyJournal {

    private readonly db: DatabaseSync;

    private readonly activeOperations = new Set<string>();

    constructor(path: string) {

        // The operator must explicitly provision the file.
        // Never silently recreate a missing journal.
        const actualPath = realpathSync(path);

        if (!statSync(actualPath).isFile()) {
            throw new Error(
                "Existing privacy journal file required."
            );
        }

        this.db = new DatabaseSync(actualPath);

        try {

            this.db.exec(`
                PRAGMA busy_timeout = 5000;
                PRAGMA synchronous = FULL;
                PRAGMA foreign_keys = ON;
                PRAGMA trusted_schema = OFF;
            `);

            const foreignTables = this.db.prepare(`
                SELECT name
                FROM sqlite_master
                WHERE type = 'table'
                  AND name NOT GLOB 'sqlite_*'
                  AND name NOT IN ('privacy_operations', 'privacy_remote_bindings')
            `).all();

            if (foreignTables.length !== 0) {
                throw new Error(
                    "Privacy journal must be a dedicated database."
                );
            }

            this.db.exec(`
                CREATE TABLE IF NOT EXISTS privacy_operations (
                    operation_id TEXT PRIMARY KEY,

                    action TEXT NOT NULL CHECK (
                        action IN (
                            'erase-author',
                            'opt-out-author',
                            'remove-channel'
                        )
                    ),

                    twitch_user_id TEXT NOT NULL,

                    state TEXT NOT NULL CHECK (
                        state IN (
                            'started',
                            'completed',
                            'verification-required',
                            'uncertain'
                        )
                    ),

                    started_at TEXT NOT NULL,
                    finished_at TEXT,

                    deleted_messages INTEGER CHECK (
                        deleted_messages IS NULL
                        OR deleted_messages >= 0
                    ),

                    remote_state TEXT CHECK (
                        remote_state IS NULL
                        OR remote_state IN (
                            'bridge-confirmed',
                            'verification-required'
                        )
                    )
                );

                CREATE INDEX IF NOT EXISTS
                    idx_privacy_operations_subject
                ON privacy_operations (
                    twitch_user_id,
                    action,
                    state
                );
            `);

            const columns = this.db.prepare(
                "PRAGMA table_info(privacy_operations)"
            ).all();

            if (!columns.some(column =>
                column.name === "reconciled_at"
            )) {
                this.db.exec(`
                    ALTER TABLE privacy_operations
                    ADD COLUMN reconciled_at TEXT
                `);
            }

            if (!columns.some(column =>
                column.name === "reconciled_from"
            )) {
                this.db.exec(`
                    ALTER TABLE privacy_operations
                    ADD COLUMN reconciled_from TEXT
                `);
            }

            this.db.exec(`
                CREATE TABLE IF NOT EXISTS privacy_remote_bindings (
                    operation_id TEXT PRIMARY KEY
                        REFERENCES privacy_operations(operation_id),

                    twitch_user_id TEXT NOT NULL,

                    authorization_id TEXT NOT NULL,

                    bound_at TEXT NOT NULL,

                    attempt_count INTEGER NOT NULL DEFAULT 0
                        CHECK (attempt_count >= 0),

                    last_attempt_at TEXT,

                    last_attempt_mode TEXT CHECK (
                        last_attempt_mode IN (
                            'start',
                            'resume',
                            'record'
                        )
                    ),

                    receipt_completed_at TEXT,

                    receipt_known_access_tokens INTEGER CHECK (
                        receipt_known_access_tokens BETWEEN 1 AND 5
                    ),

                    receipt_known_subscription_deleted INTEGER CHECK (
                        receipt_known_subscription_deleted IN (0, 1)
                    ),

                    UNIQUE(twitch_user_id, authorization_id),

                    CHECK (
                        (
                            receipt_completed_at IS NULL AND
                            receipt_known_access_tokens IS NULL AND
                            receipt_known_subscription_deleted IS NULL
                        )
                        OR
                        (
                            receipt_completed_at IS NOT NULL AND
                            receipt_known_access_tokens IS NOT NULL AND
                            receipt_known_subscription_deleted IS NOT NULL
                        )
                    )
                );
            `);

            const integrity = this.db.prepare(
                "PRAGMA integrity_check"
            ).all();

            if (
                integrity.length !== 1 ||
                integrity[0].integrity_check !== "ok"
            ) {
                throw new Error(
                    "Privacy journal integrity check failed."
                );
            }

        } catch (error) {

            this.db.close();

            throw error;
        }
    }

    read(operationId: string) {

        return this.db.prepare(`
            SELECT
                operation_id AS operationId,
                action,
                twitch_user_id AS twitchUserId,
                state,
                started_at AS startedAt,
                finished_at AS finishedAt,
                deleted_messages AS deletedMessages,
                remote_state AS remote,
                reconciled_at AS reconciledAt,
                reconciled_from AS reconciledFrom
            FROM privacy_operations
            WHERE operation_id = ?
        `).get(operationId);
    }

    async execute(
        operationId: string,
        action: OperatorPrivacyAction,
        twitchUserId: string,
        apply: PrivacyExecutor
    ): Promise<{
        status: number;
        body: object;
    }> {

        const startedAt = new Date().toISOString();

        // A single atomic statement reserves the operation.
        // Duplicate IDs and unresolved matching operations
        // cannot reach the actual deletion callback.
        const inserted = this.db.prepare(`
            INSERT OR IGNORE INTO privacy_operations (
                operation_id,
                action,
                twitch_user_id,
                state,
                started_at
            )
            SELECT ?, ?, ?, 'started', ?
            WHERE NOT EXISTS (
                SELECT 1
                FROM privacy_operations
                WHERE twitch_user_id = ?
                  AND action = ?
                  AND state IN (
                      'started',
                      'uncertain',
                      'verification-required'
                  )
            )
        `).run(
            operationId,
            action,
            twitchUserId,
            startedAt,
            twitchUserId,
            action
        );

        if (inserted.changes !== 1) {

            return {
                status: 409,
                body: {
                    error: "OPERATION_ALREADY_EXISTS_OR_UNRESOLVED",
                    operationId
                }
            };
        }

        this.activeOperations.add(operationId);

        try {

            // The journal entry is committed before apply().
            const result = await apply(
                action,
                twitchUserId,
                operationId,

                authorizationId => {

                    if (action !== "remove-channel") {
                        throw new Error(
                            "Authorization binding requires channel removal."
                        );
                    }

                    this.bindRemoteAuthorization(
                        operationId,
                        twitchUserId,
                        authorizationId
                    );
                }
            );

            if (
                !Number.isSafeInteger(
                    result.deletedMessages
                ) ||
                result.deletedMessages < 0
            ) {
                throw new Error(
                    "Invalid deletion result."
                );
            }

            if (
                result.remote !== undefined &&
                result.remote !== "bridge-confirmed" &&
                result.remote !== "verification-required"
            ) {
                throw new Error(
                    "Invalid remote verification result."
                );
            }

            const remote = action === "remove-channel"

                ? result.remote === "bridge-confirmed"
                    ? "bridge-confirmed"
                    : "verification-required"

                : null;

            const pending =
                remote === "verification-required";

            const state = pending
                ? "verification-required"
                : "completed";

            const updated = this.db.prepare(`
                UPDATE privacy_operations
                SET state = ?,
                    finished_at = ?,
                    deleted_messages = ?,
                    remote_state = ?
                WHERE operation_id = ?
                  AND state = 'started'
            `).run(
                state,
                new Date().toISOString(),
                result.deletedMessages,
                remote,
                operationId
            );

            if (updated.changes !== 1) {
                throw new Error(
                    "Journal completion failed."
                );
            }

            return {
                status: pending ? 202 : 200,
                body: {
                    operationId,
                    state,
                    deletedMessages:
                        result.deletedMessages,
                    remote
                }
            };

        } catch {

            // The local operation may already have committed.
            // Never claim that it did not happen.
            try {

                this.db.prepare(`
                    UPDATE privacy_operations
                    SET state = 'uncertain',
                        finished_at = ?
                    WHERE operation_id = ?
                      AND state = 'started'
                `).run(
                    new Date().toISOString(),
                    operationId
                );

            } catch {

                // If this write fails, the original committed
                // started entry remains an unresolved intent.
                console.error(
                    "[Gateway] Privacy journal completion unavailable."
                );
            }

            return {
                status: 500,
                body: {
                    operationId,
                    state: "uncertain",
                    error: "VERIFICATION_REQUIRED"
                }
            };

        } finally {

            this.activeOperations.delete(operationId);
        }
    }

    reconcile(
        operationId: string,
        readReceipt: PrivacyReceiptReader
    ): {
        status: number;
        body: object;
    } {

        if (!isOperationId(operationId)) {
            return {
                status: 400,
                body: { error: "INVALID_OPERATION_ID" }
            };
        }

        if (this.activeOperations.has(operationId)) {
            return {
                status: 409,
                body: {
                    operationId,
                    error: "OPERATION_IN_PROGRESS"
                }
            };
        }

        const operation = this.read(operationId);

        if (!operation) {
            return {
                status: 404,
                body: {
                    operationId,
                    error: "OPERATION_NOT_FOUND"
                }
            };
        }

        if (
            operation.state !== "started" &&
            operation.state !== "uncertain"
        ) {
            return {
                status: 409,
                body: {
                    operationId,
                    state: operation.state,
                    error: "OPERATION_NOT_RECONCILABLE"
                }
            };
        }

        const receipt = readReceipt(operationId);

        if (!receipt) {
            return {
                status: 409,
                body: {
                    operationId,
                    state: operation.state,
                    error: "NO_TRANSACTION_RECEIPT"
                }
            };
        }

        if (
            receipt.operationId !== operationId ||
            receipt.action !== operation.action ||
            receipt.twitchUserId !== operation.twitchUserId ||
            !Number.isSafeInteger(receipt.deletedMessages) ||
            receipt.deletedMessages < 0 ||
            !Number.isFinite(Date.parse(receipt.recordedAt))
        ) {
            return {
                status: 409,
                body: {
                    operationId,
                    state: operation.state,
                    error: "TRANSACTION_RECEIPT_MISMATCH"
                }
            };
        }

        // A local receipt is NOT proof of a remote
        // Twitch authorization revocation.

        const pending =
            receipt.action === "remove-channel";

        const state = pending
            ? "verification-required"
            : "completed";

        const remote = pending
            ? "verification-required"
            : null;

        const reconciledAt =
            new Date().toISOString();

        const result = this.db.prepare(`
            UPDATE privacy_operations
            SET state = ?,
                finished_at = COALESCE(finished_at, ?),
                deleted_messages = ?,
                remote_state = ?,
                reconciled_at = ?,
                reconciled_from = ?
            WHERE operation_id = ?
              AND state = ?
        `).run(
            state,
            reconciledAt,
            receipt.deletedMessages,
            remote,
            reconciledAt,
            operation.state,
            operationId,
            operation.state
        );

        if (result.changes !== 1) {
            return {
                status: 409,
                body: {
                    operationId,
                    error: "OPERATION_STATE_CHANGED"
                }
            };
        }

        return {
            status: pending ? 202 : 200,
            body: {
                operationId,
                state,
                deletedMessages: receipt.deletedMessages,
                remote,
                reconciledAt,
                reconciledFrom: operation.state
            }
        };
    }

    private bindRemoteAuthorization(
        operationId: string,
        twitchUserId: string,
        authorizationId: string
    ): void {

        if (
            !isOperationId(operationId) ||
            !/^[1-9][0-9]{0,31}$/.test(twitchUserId) ||
            !/^[A-Za-z0-9_-]{1,128}$/.test(authorizationId)
        ) {
            throw new Error(
                "Invalid remote authorization binding."
            );
        }

        const result = this.db.prepare(`
            INSERT INTO privacy_remote_bindings (
                operation_id,
                twitch_user_id,
                authorization_id,
                bound_at
            )
            SELECT
                operation_id,
                twitch_user_id,
                ?,
                ?
            FROM privacy_operations
            WHERE operation_id = ?
              AND twitch_user_id = ?
              AND action = 'remove-channel'
              AND state = 'started'
        `).run(
            authorizationId,
            new Date().toISOString(),
            operationId,
            twitchUserId
        );

        if (result.changes !== 1) {
            throw new Error(
                "Remote authorization binding could not be persisted."
            );
        }
    }

    readRemoteBinding(operationId: string): {

        operationId: string;
        twitchUserId: string;
        authorizationId: string;
        boundAt: string;
        attemptCount: number;
        lastAttemptAt: string | null;
        lastAttemptMode: string | null;
        receiptCompletedAt: string | null;
        receiptKnownAccessTokens: number | null;
        receiptKnownSubscriptionDeleted: number | null;

    } | undefined {

        if (!isOperationId(operationId)) {
            return undefined;
        }

        return this.db.prepare(`
            SELECT
                operation_id AS operationId,
                twitch_user_id AS twitchUserId,
                authorization_id AS authorizationId,
                bound_at AS boundAt,
                attempt_count AS attemptCount,
                last_attempt_at AS lastAttemptAt,
                last_attempt_mode AS lastAttemptMode,
                receipt_completed_at AS receiptCompletedAt,
                receipt_known_access_tokens AS receiptKnownAccessTokens,
                receipt_known_subscription_deleted AS receiptKnownSubscriptionDeleted
            FROM privacy_remote_bindings
            WHERE operation_id = ?
        `).get(operationId) as unknown as {

            operationId: string;
            twitchUserId: string;
            authorizationId: string;
            boundAt: string;
            attemptCount: number;
            lastAttemptAt: string | null;
            lastAttemptMode: string | null;
            receiptCompletedAt: string | null;
            receiptKnownAccessTokens: number | null;
            receiptKnownSubscriptionDeleted: number | null;

        } | undefined;
    }

    beginRemoteAttempt(
        operationId: string,
        authorizationId: string,
        mode: "start" | "resume" | "record"
    ): boolean {

        const result = this.db.prepare(`
            UPDATE privacy_remote_bindings
            SET attempt_count = attempt_count + 1,
                last_attempt_at = ?,
                last_attempt_mode = ?
            WHERE operation_id = ?
              AND authorization_id = ?
              AND receipt_completed_at IS NULL
              AND EXISTS (
                  SELECT 1
                  FROM privacy_operations
                  WHERE operation_id = ?
                    AND action = 'remove-channel'
                    AND state = 'verification-required'
              )
        `).run(
            new Date().toISOString(),
            mode,
            operationId,
            authorizationId,
            operationId
        );

        return result.changes === 1;
    }

    recordRemoteReceipt(
        operationId: string,
        evidence: {
            kind: "known-access-tokens";
            authorizationId: string;
            completedAt: string;
            knownAccessTokens: number;
            knownSubscriptionDeleted: boolean;
        }
    ): boolean {

        if (
            evidence.kind !== "known-access-tokens" ||
            !Number.isFinite(
                Date.parse(evidence.completedAt)
            ) ||
            !Number.isSafeInteger(
                evidence.knownAccessTokens
            ) ||
            evidence.knownAccessTokens < 1 ||
            evidence.knownAccessTokens > 5 ||
            typeof evidence.knownSubscriptionDeleted !== "boolean"
        ) {
            throw new Error("Invalid limited remote receipt.");
        }

        const result = this.db.prepare(`
            UPDATE privacy_remote_bindings
            SET receipt_completed_at = ?,
                receipt_known_access_tokens = ?,
                receipt_known_subscription_deleted = ?
            WHERE operation_id = ?
              AND authorization_id = ?
              AND receipt_completed_at IS NULL
              AND attempt_count > 0
              AND EXISTS (
                  SELECT 1
                  FROM privacy_operations
                  WHERE operation_id = ?
                    AND action = 'remove-channel'
                    AND state = 'verification-required'
              )
        `).run(
            evidence.completedAt,
            evidence.knownAccessTokens,
            evidence.knownSubscriptionDeleted ? 1 : 0,
            operationId,
            evidence.authorizationId,
            operationId
        );

        return result.changes === 1;
    }

    close(): void {
        this.db.close();
    }
}