import { statSync } from "node:fs";
import { resolve } from "node:path";

import {
    DeviceStore
} from "../apps/gateway/dist/auth/device-store.js";

let store;

try {

    const [database, command, reference, ...extra] =
        process.argv.slice(2);

    if (
        !database ||
        !["list", "approve", "revoke"].includes(command) ||
        extra.length !== 0 ||
        (command === "list" && reference !== undefined) ||
        (command !== "list" &&
            !/^[0-9a-f]{12}$/.test(reference ?? ""))
    ) {
        throw new Error(
            "Usage: beta-admission.mjs DATABASE list|approve|revoke [REFERENCE]"
        );
    }

    const absolutePath = resolve(database);

    if (!statSync(absolutePath).isFile()) {
        throw new Error(
            "Existing database file required."
        );
    }

    store = new DeviceStore(absolutePath);

    // The operator tool cannot initialize or reseed
    // a database. Migration belongs to Gateway startup.

    store.openBetaAdmission();

    if (command === "list") {

        const rows = store.listBetaDevices();

        const formatDate = value =>
            value == null
                ? "-"
                : new Date(Number(value)).toISOString();

        console.table(rows.map(row => ({
            Reference: row.reference,
            Status: Number(row.approved) === 1
                ? "APPROVED"
                : "PENDING",
            Registered: formatDate(row.registeredAt),
            LastActivity: formatDate(row.lastSeenAt),
            ApprovedAt: formatDate(row.approvedAt)
        })));

        console.log(
            "Approved active devices:",
            rows.filter(
                row => Number(row.approved) === 1
            ).length
        );

        console.log(
            "Pending active devices:",
            rows.filter(
                row => Number(row.approved) === 0
            ).length
        );

        console.log("BETA_ADMISSION_LIST_OK");

    } else {

        const result = store.setBetaAdmission(
            reference,
            command === "approve"
        );

        console.log(
            "BETA_ADMISSION_RESULT " +
            JSON.stringify(result)
        );
    }

} catch (error) {

    console.error(
        "Beta admission operation failed:",
        error instanceof Error
            ? error.message
            : "Unknown error"
    );

    process.exitCode = 1;

} finally {

    store?.close();
}