"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseEnv } = require("node:util");

const keys = [
    "GATEWAY_LOCAL_ADMIN_SECRET",
    "GATEWAY_LOCAL_ADMIN_PORT",
    "GATEWAY_PRIVACY_JOURNAL_PATH"
];

function fail(code) {
    const error = new Error(code);
    error.code = code;
    throw error;
}

function readPrivacyConfiguration(envPath) {

    const configFile = fs.realpathSync(envPath);

    if (!fs.statSync(configFile).isFile()) {
        fail("CONFIGURATION_FILE_REQUIRED");
    }

    const env = parseEnv(
        fs.readFileSync(configFile, "utf8")
    );

    const configuredKeys = keys.filter(
        key => Object.hasOwn(env, key)
    );

    if (configuredKeys.length === 0) {
        return {
            enabled: false,
            adminPort: null,
            journalPath: null
        };
    }

    const secret = env.GATEWAY_LOCAL_ADMIN_SECRET;
    const rawPort = env.GATEWAY_LOCAL_ADMIN_PORT;
    const journal = env.GATEWAY_PRIVACY_JOURNAL_PATH;

    if (
        typeof secret !== "string" ||
        Buffer.byteLength(secret, "utf8") < 32 ||
        !secret.trim()
    ) {
        fail("INVALID_ADMIN_SECRET");
    }

    const portText = rawPort === undefined
        ? "3005"
        : rawPort;

    if (!/^[1-9][0-9]{0,4}$/.test(portText)) {
        fail("INVALID_ADMIN_PORT");
    }

    const adminPort = Number(portText);

    if (adminPort !== 3005) {
        fail("UNSUPPORTED_OPERATOR_PORT");
    }

    if (
        typeof journal !== "string" ||
        !journal.trim() ||
        !path.isAbsolute(journal)
    ) {
        fail("INVALID_PRIVACY_JOURNAL_PATH");
    }

    if (
        !fs.existsSync(journal) ||
        !fs.statSync(journal).isFile()
    ) {
        fail("PRIVACY_JOURNAL_MISSING");
    }

    const journalPath = fs.realpathSync(journal);

    if (
        typeof env.GATEWAY_DATABASE_PATH !== "string" ||
        !path.isAbsolute(env.GATEWAY_DATABASE_PATH) ||
        !fs.existsSync(env.GATEWAY_DATABASE_PATH) ||
        !fs.statSync(env.GATEWAY_DATABASE_PATH).isFile()
    ) {
        fail("GATEWAY_DATABASE_REQUIRED");
    }

    const gatewayPath = fs.realpathSync(
        env.GATEWAY_DATABASE_PATH
    );

    const normalize = value =>
        process.platform === "win32"
            ? value.toLowerCase()
            : value;

    if (
        normalize(journalPath) ===
        normalize(gatewayPath)
    ) {
        fail("PRIVACY_JOURNAL_NOT_DEDICATED");
    }

    const journalStat = fs.statSync(journalPath, {
        bigint: true
    });

    const gatewayStat = fs.statSync(gatewayPath, {
        bigint: true
    });

    if (
        journalStat.dev === gatewayStat.dev &&
        journalStat.ino === gatewayStat.ino
    ) {
        fail("PRIVACY_JOURNAL_NOT_DEDICATED");
    }

    return {
        enabled: true,
        adminPort,
        journalPath
    };
}

module.exports = {
    readPrivacyConfiguration
};

if (require.main === module) {

    try {

        if (process.argv.length !== 3) {
            fail("CONFIGURATION_ARGUMENT_REQUIRED");
        }

        const result = readPrivacyConfiguration(
            process.argv[2]
        );

        process.stdout.write(
            JSON.stringify(result)
        );

    } catch (error) {

        const allowed = new Set([
            "CONFIGURATION_ARGUMENT_REQUIRED",
            "CONFIGURATION_FILE_REQUIRED",
            "INVALID_ADMIN_SECRET",
            "INVALID_ADMIN_PORT",
            "UNSUPPORTED_OPERATOR_PORT",
            "INVALID_PRIVACY_JOURNAL_PATH",
            "PRIVACY_JOURNAL_MISSING",
            "PRIVACY_JOURNAL_NOT_DEDICATED",
            "GATEWAY_DATABASE_REQUIRED"
        ]);

        process.stderr.write(
            allowed.has(error.code)
                ? error.code
                : "PRIVACY_CONFIGURATION_INSPECTION_FAILED"
        );

        process.exitCode = 1;
    }
}
