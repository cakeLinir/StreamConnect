"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { parseEnv } = require("node:util");
const { DatabaseSync } = require("node:sqlite");

const {
    readPrivacyConfiguration
} = require("./privacy-configuration.cjs");

function fail(code) {
    const error = new Error(code);
    error.code = code;
    throw error;
}

async function inspectAdmin(envPath) {

    const config = readPrivacyConfiguration(envPath);

    if (!config.enabled) {
        return {
            enabled: false,
            status: "NOT_CONFIGURED",
            credentialsIncluded: false,
            executionRequestSent: false
        };
    }

    const env = parseEnv(
        fs.readFileSync(envPath, "utf8")
    );

    const secret = env.GATEWAY_LOCAL_ADMIN_SECRET;

    const operationId = randomUUID();

    const url =
        "http://127.0.0.1:" +
        config.adminPort +
        "/admin/privacy/status";

    async function request(token) {

        const headers = {
            "Content-Type": "application/json",
            "Connection": "close"
        };

        if (token !== undefined) {
            headers.Authorization =
                "Bearer " + token;
        }

        const response = await fetch(url, {
            method: "POST",
            redirect: "error",
            headers,
            body: JSON.stringify({ operationId }),
            signal: AbortSignal.timeout(5000)
        });

        const body = await response.json();

        return {
            status: response.status,
            error: body?.error,
            cacheControl: response.headers.get(
                "cache-control"
            ),
            contentTypeOptions: response.headers.get(
                "x-content-type-options"
            )
        };
    }

    const missing = await request();

    if (
        missing.status !== 401 ||
        missing.error !== "Unauthorized"
    ) {
        fail("UNAUTHENTICATED_REQUEST_NOT_REJECTED");
    }

    const wrongSecret =
        (secret[0] === "a" ? "b" : "a") +
        secret.slice(1);

    const wrong = await request(wrongSecret);

    if (
        wrong.status !== 401 ||
        wrong.error !== "Unauthorized"
    ) {
        fail("INVALID_SECRET_NOT_REJECTED");
    }

    const authenticated = await request(secret);

    if (
        authenticated.status !== 404 ||
        authenticated.error !== "Operation not found"
    ) {
        fail("AUTHENTICATED_STATUS_NOT_VERIFIED");
    }

    if (
        authenticated.cacheControl !== "no-store" ||
        authenticated.contentTypeOptions !== "nosniff"
    ) {
        fail("SECURITY_HEADERS_NOT_VERIFIED");
    }

    return {
        enabled: true,
        status: "HEALTHY",
        missingSecretStatus: 401,
        wrongSecretStatus: 401,
        authenticatedStatus: 404,
        securityHeadersVerified: true,
        credentialsIncluded: false,
        executionRequestSent: false
    };
}

function inspectJournal(envPath) {

    const config = readPrivacyConfiguration(envPath);

    if (!config.enabled) {
        return {
            enabled: false,
            status: "NOT_CONFIGURED",
            automaticRepairPerformed: false
        };
    }

    if (!fs.statSync(config.journalPath).isFile()) {
        fail("PRIVACY_JOURNAL_MISSING");
    }

    let db;
    let transaction = false;

    try {

        db = new DatabaseSync(
            config.journalPath,
            { readOnly: true }
        );

        db.exec("PRAGMA query_only = ON");
        db.exec("PRAGMA busy_timeout = 5000");
        db.exec("PRAGMA trusted_schema = OFF");

        if (
            db.prepare(
                "PRAGMA query_only"
            ).get().query_only !== 1
        ) {
            fail("QUERY_ONLY_NOT_VERIFIED");
        }

        db.exec("BEGIN");

        transaction = true;

        const tables = db.prepare(`
            SELECT name
            FROM sqlite_master
            WHERE type = 'table'
              AND name NOT GLOB 'sqlite_*'
            ORDER BY name
        `).all().map(row => row.name);

        const schemaVerified =
            tables.length === 2 &&
            tables[0] === "privacy_operations" &&
            tables[1] === "privacy_remote_bindings";

        const integrity = db.prepare(
            "PRAGMA integrity_check"
        ).all();

        const violations = db.prepare(
            "PRAGMA foreign_key_check"
        ).all();

        const integrityOk =
            integrity.length === 1 &&
            Object.values(integrity[0])[0] === "ok";

        const status =
            schemaVerified &&
            integrityOk &&
            violations.length === 0
                ? "HEALTHY"
                : "CRITICAL";

        db.exec("ROLLBACK");

        transaction = false;

        return {
            enabled: true,
            status,
            journalPath: config.journalPath,
            readOnly: true,
            queryOnly: true,
            schemaVerified,
            integrityOk,
            foreignKeyViolations: violations.length,
            automaticRepairPerformed: false,
            operationRowsIncluded: false,
            credentialsIncluded: false
        };

    } finally {

        if (db) {

            try {

                if (transaction) {
                    db.exec("ROLLBACK");
                }

            } finally {
                db.close();
            }
        }
    }
}

async function main() {

    const args = process.argv.slice(2);

    if (args.length !== 2) {
        fail("INVALID_ARGUMENTS");
    }

    const [mode, envPath] = args;

    let result;

    if (mode === "configuration") {

        result = readPrivacyConfiguration(envPath);

    } else if (mode === "admin") {

        result = await inspectAdmin(envPath);

    } else if (mode === "journal") {

        result = inspectJournal(envPath);

    } else {

        fail("INVALID_ARGUMENTS");
    }

    process.stdout.write(
        JSON.stringify(result)
    );
}

module.exports = {
    inspectAdmin,
    inspectJournal
};

if (require.main === module) {

    main().catch(() => {

        // Do not emit exception messages, database rows,
        // HTTP bodies, configuration values or credentials.

        process.stderr.write(
            "PRIVACY_HEALTH_INSPECTION_FAILED"
        );

        process.exitCode = 1;
    });
}
