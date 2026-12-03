import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

import {
    previewPrivacyAction
} from "./privacy-preview.mjs";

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

async function request(
    path,
    body,
    secret
) {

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

    const result = await response.json();

    return {
        status: response.status,
        result
    };
}

function printResult(response, operationId) {

    const result = response.result;

    // Print selected fields only.
    // Never print raw server response bodies.
    console.log(JSON.stringify({
        operationId,
        httpStatus: response.status,
        state: result.state ?? null,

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
        args.length !== 3 ||
        !ACTIONS.has(args[1])
    ) {
        throw new Error(
            "Usage: privacy-operator.mjs DATABASE ACTION TWITCH_USER_ID or status OPERATION_ID"
        );
    }

    const [database, action, subject] = args;

    if (!stdin.isTTY || !stdout.isTTY) {
        throw new Error(
            "Interactive operator terminal required."
        );
    }

    const preview = previewPrivacyAction(
        database,
        action,
        subject
    );

    console.log(
        JSON.stringify(preview, null, 2)
    );

    if (
        Object.values(
            preview.availableTables
        ).some(value => value !== true)
    ) {
        throw new Error(
            "Required production stores are missing."
        );
    }

    const secret = getSecret();

    const operationId = randomUUID();

    const confirmation =
        `${action} ${subject} ${operationId}`;

    console.log(
        "\nIrreversible local privacy operation."
    );

    console.log(
        "Verify the subject's identity separately."
    );

    console.log(
        "Preview counts can change before execution."
    );

    console.log(
        "Logs, backups and remote data require separate verification."
    );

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

    console.log(
        "Operation ID: " + operationId
    );

    try {

        const response = await request(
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
            response,
            operationId
        );

        if (
            response.status === 200 &&
            response.result.operationId === operationId &&
            response.result.state === "completed"
        ) {

            console.log(
                "PRIVACY_OPERATION_COMPLETED"
            );

            return;
        }

        if (
            response.status === 202 &&
            response.result.operationId === operationId &&
            response.result.state === "verification-required"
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