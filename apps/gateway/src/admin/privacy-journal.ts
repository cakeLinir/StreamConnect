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
    operationId: string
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
                  AND name NOT LIKE 'sqlite_%'
                  AND name <> 'privacy_operations'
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
                operationId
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

    close(): void {
        this.db.close();
    }
}