import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

import {
    assertPortsFree,
    createSecurityRuntime,
    gatewayEntry,
    sleep
} from "./helpers/device-auth-security-helpers.js";

const configPath = fileURLToPath(
    new URL(
        "./Caddyfile.device-auth-test",
        import.meta.url
    )
);

assert.ok(
    existsSync(configPath),
    "Isolated Caddy configuration missing."
);

await assertPortsFree([
    13002, 13004, 13006, 18443
]);

const runtime = createSecurityRuntime();

async function request(endpoint, body, headers = {}) {
    const response = await fetch(
        "http://127.0.0.1:18443" + endpoint,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...headers
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(5000)
        }
    );

    return {
        status: response.status,
        retryAfter: response.headers.get("retry-after"),
        body: await response.json()
    };
}

let passed = 0;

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

    await runtime.waitReady(
        "http://127.0.0.1:13006",
        gateway
    );

    const caddy = runtime.start("caddy", [
        "run",
        "--config",
        configPath,
        "--adapter",
        "caddyfile"
    ]);

    await runtime.waitReady(
        "http://127.0.0.1:18443",
        caddy
    );

    const register = "/api/v1/devices/register";

    console.log("\n=== PROXY HEADER SECURITY ===");

    const first = await request(register, {});

    check(
        "Registration without supplied proxy header",
        first,
        201
    );

    const device = first.body;

    for (let i = 2; i <= 5; i++) {
        const result = await request(register, {}, {
            "X-HKC-Client-IP": `192.0.2.${i}`
        });

        check(
            `Registration with forged IP ${i}`,
            result,
            201
        );
    }

    check(
        "Forged IP cannot bypass registration limit",
        await request(register, {}, {
            "X-HKC-Client-IP": "198.51.100.100"
        }),
        429
    );

    check(
        "Forged forwarding headers cannot bypass limit",
        await request(register, {}, {
            "X-HKC-Client-IP": "203.0.113.100",
            "X-Forwarded-For": "203.0.113.101",
            "X-Real-IP": "203.0.113.102"
        }),
        429
    );

    check(
        "Invalid supplied IP overwritten by Caddy",
        await request(register, {}, {
            "X-HKC-Client-IP": "invalid-ip"
        }),
        429
    );

    const ticket = await request(
        "/api/v1/hud/ticket",
        {
            deviceId: device.deviceId,
            credential: device.credential
        }
    );

    check(
        "Authenticated ticket through reverse proxy",
        ticket,
        200
    );

    assert.ok(ticket.body.ticket);

    const blocked = await fetch(
        "http://127.0.0.1:18443/api/v1/internal-test",
        {
            signal: AbortSignal.timeout(5000)
        }
    );

    check("Unconfigured route rejected", blocked, 404);

    console.log("\n=== RATE LIMIT EXPIRATION ===");
    console.log("Waiting 61 seconds...");

    await sleep(61_000);

    check(
        "Registration quota restored",
        await request(register, {}),
        201
    );

    console.log("\n=== RESULT ===");
    console.log(`Named assertions passed: ${passed}`);
    assert.equal(passed, 11);


} finally {
    await runtime.stop();
}

await assertPortsFree([
    13002, 13004, 13006, 18443
]);

console.log("ISOLATED_TEST_LISTENERS_CLOSED");
console.log("PHASE_3_3_7E11J_PROXY_SECURITY_VERIFIED");
