import { DatabaseSync } from "node:sqlite";
import { realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";

function main() {

    const args = process.argv.slice(2);

    if (args.length < 1 || args.length > 3) {
        throw new Error(
            "Usage: privacy-pending.mjs JOURNAL [all|local|remote] [OFFSET]"
        );
    }

    const path = realpathSync(
        resolve(args[0])
    );

    const mode = args[1] ?? "all";

    const offsetRaw = args[2] ?? "0";

    if (!["all", "local", "remote"].includes(mode)) {
        throw new Error("Invalid inventory mode.");
    }

    if (!/^(0|[1-9][0-9]{0,8})$/.test(offsetRaw)) {
        throw new Error("Invalid inventory offset.");
    }

    const offset = Number(offsetRaw);
    const limit = 100;

    if (!statSync(path).isFile()) {
        throw new Error("Existing journal required.");
    }

    const db = new DatabaseSync(
        path,
        { readOnly: true }
    );

    let transaction = false;

    try {

        db.exec(`
            PRAGMA query_only = ON;
            PRAGMA busy_timeout = 5000;
            PRAGMA trusted_schema = OFF;
        `);

        if (
            Number(
                db.prepare(
                    "PRAGMA query_only"
                ).get().query_only
            ) !== 1
        ) {
            throw new Error(
                "Read-only verification failed."
            );
        }

        db.exec("BEGIN");

        transaction = true;

        const table = db.prepare(`
            SELECT 1
            FROM sqlite_master
            WHERE type = 'table'
              AND name = 'privacy_operations'
        `).get();

        if (!table) {
            throw new Error(
                "Privacy journal schema missing."
            );
        }

        const states = {

            all: [
                "started",
                "uncertain",
                "verification-required"
            ],

            local: [
                "started",
                "uncertain"
            ],

            remote: [
                "verification-required"
            ]

        }[mode];

        const placeholders =
            states.map(() => "?").join(", ");

        const stateCounts = {

            started: 0,

            uncertain: 0,

            "verification-required": 0,

            completed: 0
        };

        const counts = db.prepare(`
            SELECT state, COUNT(*) AS total
            FROM privacy_operations
            GROUP BY state
        `).all();

        for (const row of counts) {

            if (
                !Object.hasOwn(
                    stateCounts,
                    row.state
                )
            ) {
                throw new Error(
                    "Unexpected journal state."
                );
            }

            const total = Number(row.total);

            if (
                !Number.isSafeInteger(total) ||
                total < 0
            ) {
                throw new Error(
                    "Invalid journal count."
                );
            }

            stateCounts[row.state] = total;
        }

        const total = states.reduce(
            (sum, state) =>
                sum + stateCounts[state],
            0
        );

        const operations = db.prepare(`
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

            WHERE state IN (${placeholders})

            ORDER BY started_at, operation_id

            LIMIT ? OFFSET ?
        `).all(
            ...states,
            limit,
            offset
        );

        for (const operation of operations) {

            if (
                !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
                    .test(operation.operationId) ||

                !/^[1-9][0-9]{0,31}$/
                    .test(operation.twitchUserId) ||

                ![
                    "erase-author",
                    "opt-out-author",
                    "remove-channel"
                ].includes(operation.action)
            ) {
                throw new Error(
                    "Invalid journal operation."
                );
            }

            operation.requiredReview =

                operation.state ===
                    "verification-required"

                    ? "REMOTE_AUTHORIZATION_VERIFICATION"

                    : "LOCAL_TRANSACTION_RECONCILIATION";

        }

        const result = {

            mode: "READ_ONLY_PENDING_INVENTORY",

            observedAtUtc:
                new Date().toISOString(),

            filter: mode,

            stateCounts,

            totalMatching: total,

            offset,

            returned: operations.length,

            nextOffset:
                offset + operations.length < total
                    ? offset + operations.length
                    : null,

            operations,

            scope: {

                journalOnly: true,

                gatewayReceiptsVerified: false,

                runningOperationStateVerified: false,

                remoteAuthorizationVerified: false,

                credentialsIncluded: false,

                deletionPerformed: false,

                automaticRetryPerformed: false
            }
        };

        db.exec("COMMIT");

        transaction = false;

        console.log(
            JSON.stringify(result, null, 2)
        );

    } catch (error) {

        if (transaction) {
            db.exec("ROLLBACK");
        }

        throw error;

    } finally {

        db.close();
    }
}

try {

    main();

} catch {

    console.error(
        "Privacy inventory failed. No operation executed."
    );

    process.exitCode = 1;
}