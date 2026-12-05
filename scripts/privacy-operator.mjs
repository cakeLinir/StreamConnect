import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

const ACTIONS = new Set([
    "erase-author",
    "opt-out-author",
    "remove-channel"
]);

const baseUrl = "http://127.0.0.1:3005";

function validOperationId(value) {
    return typeof value === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

function getSecret() {

    const secret =
        process.env.GATEWAY_LOCAL_ADMIN_SECRET;

    if (
        typeof secret !== "string" ||
        Buffer.byteLength(secret, "utf8") < 32
    ) {
        throw new Error(
            "Local admin secret unavailable."
        );
    }

    return secret;
}

async function request(path, body, secret) {

    const response = await fetch(
        baseUrl + path,
        {
            method: "POST",
            redirect: "error",

            headers: {
                "Content-Type": "application/json",
                "Authorization": "Bearer " + secret
            },

            body: JSON.stringify(body),

            signal: AbortSignal.timeout(
                30_000
            )
        }
    );

    return {
        status: response.status,
        result: await response.json()
    };
}

function printResult(response, operationId) {

    const result = response.result;

    console.log(JSON.stringify({
        operationId,
        httpStatus: response.status,
        state: result.state ?? null,

        action: ACTIONS.has(result.action)
            ? result.action
            : null,

        twitchUserId:
            typeof result.twitchUserId === "string" &&
            /^[1-9][0-9]{0,31}$/.test(result.twitchUserId)
                ? result.twitchUserId
                : null,

        reconciledAt:
            typeof result.reconciledAt === "string"
                ? result.reconciledAt
                : null,

        reconciledFrom:
            result.reconciledFrom === "started" ||
            result.reconciledFrom === "uncertain"
                ? result.reconciledFrom
                : null,

        deletedMessages:
            Number.isSafeInteger(
                result.deletedMessages
            )
                ? result.deletedMessages
                : null,

        remote:
            result.remote === "bridge-confirmed" ||
            result.remote === "verification-required"
                ? result.remote
                : null
    }, null, 2));
}

async function main() {

    const args = process.argv.slice(2);

    if (
        args.length === 2 &&
        args[0] === "remote-recover" &&
        validOperationId(args[1])
    ) {

        if (!stdin.isTTY || !stdout.isTTY) {
            throw new Error(
                "Interactive operator terminal required."
            );
        }

        const operationId = args[1];
        const secret = getSecret();

        async function remoteRequest(path, body) {

            const response = await fetch(
                "http://127.0.0.1:3005" + path,
                {

                    method: "POST",

                    headers: {
                        "Authorization": "Bearer " + secret,
                        "Content-Type": "application/json",
                        "Connection": "close"
                    },

                    body: JSON.stringify(body),

                    redirect: "error",

                    signal: AbortSignal.timeout(120_000)
                }
            );

            return {
                status: response.status,
                result: await response.json()
            };
        }

        const response = await remoteRequest(
            "/admin/privacy/remote-preview",
            { operationId }
        );

        const preview = response.result;

        if (
            response.status !== 200 ||
            preview.operationId !== operationId ||
            preview.externalRevocationVerified !== false
        ) {
            console.error(
                "Remote recovery preview unavailable. Inspect the operation separately."
            );
            process.exitCode = 2;
            return;
        }

        if (preview.receiptPersisted === true) {

            console.log(JSON.stringify({

                operationId,

                evidence: preview.evidence,

                receiptPersisted: true,

                externalRevocationVerified: false

            }, null, 2));

            console.log(
                "LIMITED_REMOTE_RECEIPT_ALREADY_RECORDED"
            );

            process.exitCode = 2;
            return;
        }

        if (
            !["start", "resume", "record"].includes(preview.mode) ||
            !validOperationId(preview.previewId) ||
            !/^[1-9][0-9]{0,31}$/.test(preview.twitchUserId) ||
            !/^[A-Za-z0-9_-]{1,128}$/.test(preview.authorizationId) ||
            !Number.isFinite(preview.expiresAt) ||
            preview.expiresAt <= Date.now() ||
            preview.confirmation !==
                `remote-${preview.mode} ${operationId} ${preview.twitchUserId} ${preview.authorizationId} ${preview.previewId}`
        ) {
            throw new Error("Invalid remote recovery preview.");
        }

        console.log(JSON.stringify({

            operationId,

            twitchUserId: preview.twitchUserId,

            authorizationId: preview.authorizationId,

            mode: preview.mode,

            evidence: preview.evidence,

            expiresAt:
                new Date(preview.expiresAt).toISOString()

        }, null, 2));

        console.log(
            "\nOnly the bound original authorization may be processed."
        );

        console.log(
            "Uncheckpointed external requests may have uncertain prior outcomes."
        );

        console.log(
            "A limited receipt does not prove complete application revocation."
        );

        console.log(
            "\nType the following complete confirmation:"
        );

        console.log(preview.confirmation);

        const reader = createInterface({
            input: stdin,
            output: stdout
        });

        let entered;

        try {

            entered = await reader.question(
                "Confirmation: "
            );

        } finally {

            reader.close();
        }

        if (entered !== preview.confirmation) {
            console.log(
                "Remote recovery cancelled. No execution request sent."
            );
            return;
        }

        try {

            const completed = await remoteRequest(

                "/admin/privacy/remote-execute",

                {
                    operationId,
                    previewId: preview.previewId,
                    confirmation: entered
                }
            );

            if (
                completed.status !== 202 ||
                completed.result.operationId !== operationId ||
                completed.result.authorizationId !== preview.authorizationId ||
                completed.result.twitchUserId !== preview.twitchUserId ||
                completed.result.receiptPersisted !== true ||
                completed.result.evidence?.kind !== "known-access-tokens" ||
                completed.result.externalRevocationVerified !== false
            ) {
                throw new Error("Remote outcome unverified.");
            }

            console.log(JSON.stringify({

                operationId,

                state: completed.result.state,

                evidence: completed.result.evidence,

                receiptPersisted: true,

                externalRevocationVerified: false

            }, null, 2));

            console.log(
                "PRIVACY_KNOWN_ACCESS_RECEIPT_RECORDED"
            );

        } catch {

            console.error(
                "External outcome not confirmed. Obtain a new preview before any further action."
            );
        }

        // Even a persisted limited receipt leaves complete
        // external authorization verification outstanding.
        process.exitCode = 2;

        return;
    }

    if (
        args.length === 2 &&
        args[0] === "remote-status" &&
        validOperationId(args[1])
    ) {

        const operationId = args[1];

        const response = await request(
            "/admin/privacy/remote-status",
            { operationId },
            getSecret()
        );

        const result = response.result;

        if (
            response.status !== 200 ||
            result.operationId !== operationId ||
            result.state !== "verification-required" ||
            result.localReceiptVerified !== true ||
            result.localRemovalPresent !== true ||
            typeof result.bridgeAvailable !== "boolean" ||
            result.externalRevocationVerified !== false
        ) {
            throw new Error(
                "Remote status could not be verified."
            );
        }

        const validStatus = result.bridgeAvailable
            ? (
                typeof result.authorized === "boolean" &&
                typeof result.eventSubConnected === "boolean"
            )
            : (
                result.authorized === null &&
                result.eventSubConnected === null
            );

        if (!validStatus) {
            throw new Error("Invalid Bridge status response.");
        }

        console.log(JSON.stringify({
            operationId,
            state: result.state,
            localReceiptVerified: true,
            localRemovalPresent: true,

            bridgeAvailable: result.bridgeAvailable,
            authorized: result.authorized,
            eventSubConnected: result.eventSubConnected,

            externalRevocationVerified: false,
            retryPerformed: false,
            journalModified: false
        }, null, 2));

        if (!result.bridgeAvailable) {

            console.log("PRIVACY_BRIDGE_STATUS_UNAVAILABLE");

        } else {

            console.log("PRIVACY_BRIDGE_STATUS_OBSERVED");
        }

        console.log("EXTERNAL_REVOCATION_NOT_VERIFIED");

        // Exit code 2 means the requested privacy operation
        // still needs external verification.
        process.exitCode = 2;

        return;
    }

    if (
        args.length === 2 &&
        args[0] === "reconcile" &&
        validOperationId(args[1])
    ) {

        if (!stdin.isTTY || !stdout.isTTY) {
            throw new Error(
                "Interactive operator terminal required."
            );
        }

        const operationId = args[1];
        const secret = getSecret();

        const existing = await request(
            "/admin/privacy/status",
            { operationId },
            secret
        );

        if (
            existing.status !== 200 ||
            existing.result.operationId !== operationId ||
            ![
                "started",
                "uncertain"
            ].includes(existing.result.state)
        ) {
            throw new Error(
                "Operation cannot be reconciled."
            );
        }

        printResult(existing, operationId);

        const confirmation =
            `reconcile ${operationId}`;

        console.log(
            "\nReconciliation does not execute another deletion."
        );

        console.log(
            "A matching transaction receipt is required."
        );

        console.log(
            "Remote authorization is not verified by this operation."
        );

        console.log(
            "\nType the following confirmation:"
        );

        console.log(confirmation);

        const reader = createInterface({
            input: stdin,
            output: stdout
        });

        let entered;

        try {
            entered = await reader.question(
                "Confirmation: "
            );
        } finally {
            reader.close();
        }

        if (entered !== confirmation) {
            console.log("Reconciliation cancelled.");
            return;
        }

        try {

            const result = await request(
                "/admin/privacy/reconcile",
                {
                    operationId,
                    confirmation
                },
                secret
            );

            printResult(result, operationId);

            if (
                result.result.operationId === operationId &&
                result.status === 200 &&
                result.result.state === "completed"
            ) {
                console.log(
                    "PRIVACY_RECONCILIATION_COMPLETED"
                );
                return;
            }

            if (
                result.result.operationId === operationId &&
                result.status === 202 &&
                result.result.state ===
                    "verification-required"
            ) {
                console.log(
                    "PRIVACY_LOCAL_RECONCILIATION_COMPLETED_REMOTE_PENDING"
                );
                process.exitCode = 2;
                return;
            }

            const knownErrors = [
                "OPERATION_IN_PROGRESS",
                "NO_TRANSACTION_RECEIPT",
                "TRANSACTION_RECEIPT_MISMATCH",
                "OPERATION_NOT_RECONCILABLE",
                "OPERATION_STATE_CHANGED"
            ];

            if (knownErrors.includes(result.result.error)) {
                console.error(result.result.error);
            }

            console.error(
                "Reconciliation not confirmed. Inspect operation status."
            );

            process.exitCode = 2;

        } catch {

            console.error(
                "Reconciliation outcome unknown. Inspect operation status."
            );

            process.exitCode = 2;
        }

        return;
    }

    if (
        args.length === 2 &&
        args[0] === "status" &&
        validOperationId(args[1])
    ) {

        const operationId = args[1];

        const response = await request(
            "/admin/privacy/status",
            { operationId },
            getSecret()
        );

        if (
            response.status !== 200 ||
            response.result.operationId !== operationId
        ) {
            throw new Error(
                "Operation status unavailable."
            );
        }

        printResult(response, operationId);

        return;
    }

    if (
        args.length !== 2 ||
        !ACTIONS.has(args[0]) ||
        !/^[1-9][0-9]{0,31}$/.test(args[1])
    ) {
        throw new Error(
            "Usage: privacy-operator.mjs ACTION TWITCH_USER_ID or status OPERATION_ID or reconcile OPERATION_ID or remote-status OPERATION_ID or remote-recover OPERATION_ID"
        );
    }

    const [action, subject] = args;

    if (!stdin.isTTY || !stdout.isTTY) {
        throw new Error(
            "Interactive operator terminal required."
        );
    }

    const secret = getSecret();

    // The operator cannot select a different database.
    // Preview and execution use the same live Gateway.
    const response = await request(
        "/admin/privacy/preview",
        {
            action,
            twitchUserId: subject
        },
        secret
    );

    const result = response.result;

    if (
        response.status !== 200 ||
        !validOperationId(result.operationId) ||
        !Number.isSafeInteger(result.expiresAt) ||
        result.expiresAt <= Date.now() ||
        result.preview?.mode !== "READ_ONLY_PREVIEW" ||
        result.preview?.action !== action ||
        result.preview?.twitchUserId !== subject
    ) {
        throw new Error(
            "Authoritative server preview unavailable."
        );
    }

    const operationId = result.operationId;
    const preview = result.preview;

    if (
        !preview.availableTables ||
        Object.keys(preview.availableTables).length === 0 ||
        Object.values(
            preview.availableTables
        ).some(value => value !== true)
    ) {
        throw new Error(
            "Required privacy stores unavailable."
        );
    }

    console.log(
        JSON.stringify(preview, null, 2)
    );

    console.log(
        "\nServer-issued operation ID: " + operationId
    );

    console.log(
        "Preview expires: " +
        new Date(result.expiresAt).toISOString()
    );

    console.log(
        "\nIrreversible local privacy operation."
    );

    console.log(
        "Verify the subject's identity separately."
    );

    console.log(
        "New messages may arrive after the preview."
    );

    console.log(
        "Logs, backups and remote authorization require separate verification."
    );

    const confirmation =
        `${action} ${subject} ${operationId}`;

    console.log(
        "\nType the following complete confirmation:"
    );

    console.log(confirmation);

    const reader = createInterface({
        input: stdin,
        output: stdout
    });

    let entered;

    try {

        entered = await reader.question(
            "Confirmation: "
        );

    } finally {

        reader.close();
    }

    if (entered !== confirmation) {

        console.log(
            "Cancelled. No deletion request sent."
        );

        return;
    }

    if (Date.now() >= result.expiresAt) {

        console.error(
            "Preview expired. No deletion request sent."
        );

        process.exitCode = 1;

        return;
    }

    console.log(
        "Operation ID: " + operationId
    );

    try {

        const executed = await request(
            "/admin/privacy",
            {
                action,
                twitchUserId: subject,
                operationId,
                confirmation
            },
            secret
        );

        printResult(
            executed,
            operationId
        );

        if (
            executed.status === 200 &&
            executed.result.operationId === operationId &&
            executed.result.state === "completed"
        ) {

            console.log(
                "PRIVACY_OPERATION_COMPLETED"
            );

            return;
        }

        if (
            executed.status === 202 &&
            executed.result.operationId === operationId &&
            executed.result.state ===
                "verification-required"
        ) {

            console.log(
                "PRIVACY_REMOTE_VERIFICATION_REQUIRED"
            );

            process.exitCode = 2;

            return;
        }

        console.error(
            "Operation not confirmed. Inspect journal before retrying."
        );

        process.exitCode = 2;

    } catch {

        console.error(
            "Operation outcome unknown. Inspect operation ID before any retry."
        );

        process.exitCode = 2;
    }
}

main().catch(() => {

    console.error(
        "Privacy operator request stopped. No automatic retry performed."
    );

    process.exitCode = 1;
});