import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

import {
    assertPortsFree,
    createSecurityRuntime,
    gatewayEntry
} from "./helpers/device-auth-security-helpers.js";

await assertPortsFree([13002, 13004, 13006]);

const runtime = createSecurityRuntime();
const base = "http://127.0.0.1:13006";

let passed = 0;

async function request(endpoint, ip, body) {
    const headers = {
        "Content-Type": "application/json"
    };

    if (ip !== null) {
        headers["X-HKC-Client-IP"] = ip;
    }

    const response = await fetch(base + endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000)
    });

    return {
        status: response.status,
        retryAfter: response.headers.get("retry-after"),
        body: await response.json()
    };
}

const register = ip =>
    request("/api/v1/devices/register", ip, {});

const ticket = (ip, device) =>
    request("/api/v1/hud/ticket", ip, {
        deviceId: device.deviceId,
        credential: device.credential
    });

function check(label, result, expected) {
    assert.equal(result.status, expected, label);

    if (expected === 429) {
        assert.equal(result.retryAfter, "60", label);
    }

    passed++;
    console.log(`PASS: ${label} (${expected})`);
}

try {
    const gateway = runtime.start(
        process.execPath,
        [gatewayEntry]
    );

    await runtime.waitReady(base, gateway);

    console.log("\n=== PROXY HEADER VALIDATION ===");

    check(
        "Missing proxy header",
        await register(null),
        400
    );

    check(
        "Invalid proxy header",
        await register("invalid-ip"),
        400
    );

    console.log("\n=== REGISTRATION IP ISOLATION ===");

    const devices = [];

    for (let i = 1; i <= 5; i++) {
        const result = await register("192.0.2.10");
        check(`Registration ${i}`, result, 201);
        devices.push(result.body);
    }

    check(
        "Sixth registration blocked",
        await register("192.0.2.10"),
        429
    );

    const other = await register("192.0.2.20");
    check("Different IP allowed", other, 201);
    devices.push(other.body);

    console.log("\n=== DEVICE TICKET ISOLATION ===");

    for (let i = 1; i <= 10; i++) {
        const result = await ticket(
            "192.0.2.10",
            devices[0]
        );

        check(`Device ticket ${i}`, result, 200);
        assert.ok(result.body.ticket);
    }

    check(
        "Eleventh device ticket blocked",
        await ticket("192.0.2.10", devices[0]),
        429
    );

    check(
        "Changing IP does not bypass device limit",
        await ticket("192.0.2.30", devices[0]),
        429
    );

    check(
        "Different device allowed",
        await ticket("192.0.2.10", devices[1]),
        200
    );

    check(
        "Invalid credential rejected",
        await ticket("192.0.2.40", {
            deviceId: devices[1].deviceId,
            credential:
                randomBytes(32).toString("base64url")
        }),
        401
    );

    console.log("\n=== TICKET IP LIMIT ===");

    const invalidDevice = {
        deviceId: devices[1].deviceId,
        credential:
            randomBytes(32).toString("base64url")
    };

    for (let i = 1; i <= 60; i++) {
        const result = await ticket(
            "192.0.2.50",
            invalidDevice
        );

        assert.equal(result.status, 401);
    }

    check(
        "Sixty-first IP ticket request blocked",
        await ticket("192.0.2.50", devices[2]),
        429
    );

    check(
        "Other IP remains available",
        await ticket("192.0.2.51", devices[2]),
        200
    );

    console.log("\n=== GLOBAL REGISTRATION LIMIT ===");

    // Six successful registrations already consumed.

    for (let i = 0; i < 54; i++) {
        const result = await register(
            `198.51.100.${i + 1}`
        );

        assert.equal(result.status, 201);
    }

    check(
        "Global registration limit reached",
        await register("203.0.113.100"),
        429
    );

    console.log("\n=== GLOBAL TICKET LIMIT ===");

    let globalBlocked = false;

    for (let i = 0; i < 601; i++) {
        const ip =
            `198.18.${Math.floor(i / 200)}.${(i % 200) + 1}`;

        const result = await ticket(ip, invalidDevice);

        if (result.status === 429) {
            check(
                "Global ticket limit reached",
                result,
                429
            );

            globalBlocked = true;
            break;
        }

        assert.equal(result.status, 401);
    }

    assert.ok(
        globalBlocked,
        "Global ticket limit not enforced"
    );

    assert.equal(passed, 27);

} finally {
    await runtime.stop();
}

await assertPortsFree([13002, 13004, 13006]);

console.log("ISOLATED_TEST_LISTENERS_CLOSED");
console.log(`Named assertions passed: ${passed}`);
console.log("PHASE_3_3_7E11I_HTTP_RATE_LIMITING_VERIFIED");