import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID, randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
    MessageStore
} from "../../apps/gateway/dist/messaging/message-store.js";

import {
    DeliveryStore
} from "../../apps/gateway/dist/messaging/delivery-store.js";

const runRoot = mkdtempSync(
    join(tmpdir(), "hkc-retention-lifecycle-")
);

const gatewayEntry = fileURLToPath(
    new URL(
        "../../apps/gateway/dist/index.js",
        import.meta.url
    )
);

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const wait = ms =>
    new Promise(resolve => setTimeout(resolve, ms));

let checks = 0;

const children = new Set();

function pass(label) {
    checks++;
    console.log(`PASS ${checks}: ${label}`);
}

async function allocatePorts(count) {
    const reservations = [];

    try {
        for (let i = 0; i < count; i++) {
            const server = createServer();

            await new Promise((resolve, reject) => {
                server.once("error", reject);
                server.listen(0, "127.0.0.1", resolve);
            });

            reservations.push(server);
        }

        return reservations.map(
            server => server.address().port
        );
    } finally {
        await Promise.all(
            reservations.map(server =>
                new Promise((resolve, reject) => {
                    server.close(error => {
                        if (error) reject(error);
                        else resolve();
                    });
                })
            )
        );
    }
}

async function assertPortsReleased(ports) {
    const servers = [];

    try {
        for (const port of ports) {
            const server = createServer();

            await new Promise((resolve, reject) => {
                server.once("error", reject);
                server.listen(port, "127.0.0.1", resolve);
            });

            servers.push(server);
        }
    } finally {
        await Promise.all(
            servers.map(server =>
                new Promise(resolve => server.close(resolve))
            )
        );
    }
}

function withDb(databasePath, action) {
    const db = new DatabaseSync(databasePath);

    try {
        db.exec(`
            PRAGMA foreign_keys = ON;
            PRAGMA busy_timeout = 5000;
        `);

        return action(db);
    } finally {
        db.close();
    }
}

function snapshot(databasePath) {
    return withDb(databasePath, db => {
        const count = table =>
            db.prepare(
                `SELECT COUNT(*) AS count FROM ${table}`
            ).get().count;

        return {
            messages: count("incoming_chat_messages"),
            deliveries: count("hud_message_deliveries"),
            deduplication: count("eventsub_deduplication")
        };
    });
}

function hasMessage(databasePath, id) {
    return withDb(databasePath, db =>
        Boolean(db.prepare(`
            SELECT eventsub_message_id
            FROM incoming_chat_messages
            WHERE eventsub_message_id = ?
        `).get(id))
    );
}

function hasDedup(databasePath, id) {
    return withDb(databasePath, db =>
        Boolean(db.prepare(`
            SELECT eventsub_message_id
            FROM eventsub_deduplication
            WHERE eventsub_message_id = ?
        `).get(id))
    );
}

function age(databasePath, id, milliseconds) {
    const timestamp = new Date(
        Date.now() - milliseconds
    ).toISOString();

    withDb(databasePath, db => {
        assert.equal(
            Number(db.prepare(`
                UPDATE incoming_chat_messages
                SET received_at = ?
                WHERE eventsub_message_id = ?
            `).run(timestamp, id).changes),
            1
        );

        assert.equal(
            Number(db.prepare(`
                UPDATE eventsub_deduplication
                SET first_seen_at = ?
                WHERE eventsub_message_id = ?
            `).run(timestamp, id).changes),
            1
        );
    });
}

function seed(databasePath, id, ageMs = 0) {
    const messages = new MessageStore(databasePath);
    let deliveries;

    try {
        deliveries = new DeliveryStore(databasePath);

        assert.deepEqual(
            messages.store({
                eventSubMessageId: id,
                protocolMessageId: randomUUID(),
                channelId: "lifecycle-channel",
                publicationGeneration: 1,
                payloadJson: JSON.stringify({
                    text: "Retention lifecycle fixture"
                })
            }),
            {
                stored: true,
                duplicate: false
            }
        );

        assert.equal(
            deliveries.createDelivery(
                "lifecycle-recipient",
                id
            ),
            true
        );
    } finally {
        deliveries?.close();
        messages.close();
    }

    if (ageMs > 0) {
        age(databasePath, id, ageMs);
    }
}

function assertIntegrity(databasePath) {
    withDb(databasePath, db => {
        assert.equal(
            Object.values(
                db.prepare("PRAGMA integrity_check").get()
            )[0],
            "ok"
        );

        assert.equal(
            db.prepare(
                "PRAGMA foreign_key_check"
            ).all().length,
            0
        );
    });
}

async function launch(databasePath, overrides = {}) {
    const ports = await allocatePorts(3);

    // Remove inherited application configuration.
    // No live Twitch credentials are passed to the child.
    const env = Object.fromEntries(
        Object.entries(process.env).filter(([name]) =>
            !/^(GATEWAY_|BRIDGE_|TWITCH_|NODE_OPTIONS$|NODE_ENV$)/i
                .test(name)
        )
    );

    Object.assign(env, {
        NODE_ENV: "test",
        GATEWAY_TEST_SHUTDOWN_STDIN: "true",

        BRIDGE_GATEWAY_SECRET:
            randomBytes(32).toString("hex"),

        GATEWAY_DATABASE_PATH: databasePath,
        GATEWAY_BRIDGE_PORT: String(ports[0]),
        GATEWAY_HUD_PORT: String(ports[1]),
        GATEWAY_DEVICE_AUTH_PORT: String(ports[2]),

        GATEWAY_CHAT_RETENTION_HOURS: "24",
        GATEWAY_DEDUP_RETENTION_DAYS: "7",
        GATEWAY_RETENTION_INTERVAL_MINUTES: "1",

        ...overrides
    });

    const child = spawn(
        process.execPath,
        [gatewayEntry],
        {
            cwd: runRoot,
            env,
            windowsHide: true,
            stdio: ["pipe", "pipe", "pipe"]
        }
    );

    children.add(child);

    const runtime = {
        child,
        ports,
        stdout: "",
        stderr: "",
        exited: false,
        result: null
    };

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    child.stdout.on("data", chunk => {
        runtime.stdout += chunk;
        process.stdout.write(chunk);
    });

    child.stderr.on("data", chunk => {
        runtime.stderr += chunk;
        process.stderr.write(chunk);
    });

    runtime.exit = new Promise((resolve, reject) => {
        child.once("error", reject);

        child.once("close", (code, signal) => {
            runtime.exited = true;
            runtime.result = { code, signal };

            children.delete(child);

            resolve(runtime.result);
        });
    });

    console.log(
        "TEST_GATEWAY:",
        JSON.stringify({
            pid: child.pid,
            ports
        })
    );

    return runtime;
}

async function until(
    predicate,
    runtime,
    timeoutMs,
    label
) {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
        if (predicate()) return;

        if (runtime.exited) {
            throw new Error(
                `${label}: gateway exited prematurely`
            );
        }

        await wait(100);
    }

    throw new Error(`${label}: timeout`);
}

async function exitWithin(runtime, timeoutMs) {
    let timer;

    try {
        return await Promise.race([
            runtime.exit,
            new Promise((_, reject) => {
                timer = setTimeout(
                    () => reject(
                        new Error("Gateway exit timeout")
                    ),
                    timeoutMs
                );
            })
        ]);
    } finally {
        clearTimeout(timer);
    }
}

function cleanupCount(runtime) {
    return (
        runtime.stdout.match(
            /\[Retention\] Cleanup completed:/g
        ) ?? []
    ).length;
}

try {
    console.log("\n=== STARTUP RETENTION ===");

    const databasePath = join(
        runRoot,
        "normal.sqlite"
    );

    seed(databasePath, "startup-expired", 25 * HOUR);
    seed(databasePath, "startup-old-dedup", 8 * DAY);
    seed(databasePath, "startup-fresh");

    assert.deepEqual(snapshot(databasePath), {
        messages: 3,
        deliveries: 3,
        deduplication: 3
    });

    const runtime = await launch(databasePath);

    await until(
        () => runtime.stdout.includes(
            "[Retention] Policy active:"
        ),
        runtime,
        15000,
        "Gateway startup"
    );

    assert.equal(cleanupCount(runtime), 1);

    assert.deepEqual(snapshot(databasePath), {
        messages: 1,
        deliveries: 1,
        deduplication: 2
    });

    assert.equal(
        hasMessage(databasePath, "startup-expired"),
        false
    );

    assert.equal(
        hasDedup(databasePath, "startup-expired"),
        true
    );

    assert.equal(
        hasDedup(databasePath, "startup-old-dedup"),
        false
    );

    assert.equal(
        hasMessage(databasePath, "startup-fresh"),
        true
    );

    pass("AUTOMATIC_STARTUP_RETENTION");

    assert.ok(runtime.stdout.includes(
        '"intervalMinutes":1'
    ));

    pass("ACTUAL_TEST_RETENTION_POLICY");

    console.log("\n=== PERIODIC RETENTION ===");

    seed(databasePath, "timer-expired");
    seed(databasePath, "timer-fresh");

    age(
        databasePath,
        "timer-expired",
        25 * HOUR
    );

    assert.equal(
        hasMessage(databasePath, "timer-expired"),
        true
    );

    console.log(
        "Waiting for actual 60-second retention timer..."
    );

    await until(
        () => cleanupCount(runtime) >= 2,
        runtime,
        75000,
        "Periodic retention"
    );

    assert.equal(
        hasMessage(databasePath, "timer-expired"),
        false
    );

    assert.equal(
        hasDedup(databasePath, "timer-expired"),
        true
    );

    assert.equal(
        hasMessage(databasePath, "timer-fresh"),
        true
    );

    assert.deepEqual(snapshot(databasePath), {
        messages: 2,
        deliveries: 2,
        deduplication: 4
    });

    pass("AUTOMATIC_PERIODIC_RETENTION");

    pass("FRESH_MESSAGES_AND_DEDUP_PRESERVED");

    console.log("\n=== CONTROLLED SHUTDOWN ===");

    runtime.child.stdin.write("shutdown\n");

    const stopped = await exitWithin(runtime, 15000);

    assert.equal(stopped.code, 0);
    assert.equal(stopped.signal, null);

    assert.ok(runtime.stdout.includes(
        "[Gateway] Shutdown completed."
    ));

    pass("GRACEFUL_GATEWAY_SHUTDOWN");

    await assertPortsReleased(runtime.ports);

    pass("ALL_TEST_PORTS_RELEASED");

    assertIntegrity(databasePath);

    pass("SQLITE_INTEGRITY_AFTER_SHUTDOWN");

    console.log("\n=== INVALID POLICY STARTUP ===");

    const invalidPath = join(
        runRoot,
        "invalid-policy.sqlite"
    );

    const invalid = await launch(invalidPath, {
        GATEWAY_CHAT_RETENTION_HOURS: "0"
    });

    const invalidExit = await exitWithin(
        invalid,
        15000
    );

    assert.equal(invalidExit.code, 1);

    assert.ok(invalid.stderr.includes(
        "[Gateway] Startup failed:"
    ));

    assert.ok(invalid.stderr.includes(
        "Chat retention hours"
    ));

    await assertPortsReleased(invalid.ports);

    pass("INVALID_RETENTION_POLICY_REJECTED");

    console.log("\n=== INITIAL CLEANUP FAILURE ===");

    const failurePath = join(
        runRoot,
        "cleanup-failure.sqlite"
    );

    seed(
        failurePath,
        "rollback-message",
        25 * HOUR
    );

    const beforeFailure = snapshot(failurePath);

    withDb(failurePath, db => {
        db.exec(`
            CREATE TRIGGER lifecycle_cleanup_failure
            BEFORE DELETE ON incoming_chat_messages
            BEGIN
                SELECT RAISE(
                    ABORT,
                    'LIFECYCLE_CLEANUP_FAILURE'
                );
            END;
        `);
    });

    const failed = await launch(failurePath);

    const failedExit = await exitWithin(
        failed,
        15000
    );

    assert.equal(failedExit.code, 1);

    assert.ok(failed.stderr.includes(
        "LIFECYCLE_CLEANUP_FAILURE"
    ));

    assert.deepEqual(
        snapshot(failurePath),
        beforeFailure
    );

    pass("INITIAL_CLEANUP_FAILURE_ROLLED_BACK");

    await assertPortsReleased(failed.ports);

    pass("FAILED_STARTUP_RELEASES_PORTS");

    assertIntegrity(failurePath);

    pass("FAILED_STARTUP_DATABASE_INTEGRITY");

    console.log("\n=== FINAL RESULTS ===");

    console.log(
        "NORMAL_DATABASE_STATE:",
        JSON.stringify(snapshot(databasePath))
    );

    console.log(
        "FAILURE_DATABASE_STATE:",
        JSON.stringify(snapshot(failurePath))
    );

    console.log("TEST_DIRECTORY:", runRoot);
    console.log("ASSERTION_GROUPS_PASSED:", checks);

    console.log(
        "RETENTION_GATEWAY_LIFECYCLE_VERIFIED"
    );

} finally {
    // Emergency cleanup affects only child processes
    // created by this test.
    for (const child of children) {
        child.kill();
    }

    if (children.size === 0) {
        rmSync(runRoot, {
            recursive: true,
            force: true,
            maxRetries: 5,
            retryDelay: 200
        });
    } else {
        console.warn(
            "Temporary lifecycle directory preserved:",
            runRoot
        );
    }
}