import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
    existsSync,
    mkdtempSync,
    rmSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import {
    setTimeout as sleep
} from "node:timers/promises";

export { sleep };

export const gatewayEntry = fileURLToPath(
    new URL(
        "../../../apps/gateway/dist/index.js",
        import.meta.url
    )
);

export async function assertPortsFree(ports) {
    const servers = [];

    try {
        for (const port of ports) {
            const server = createServer();
            servers.push(server);

            await new Promise((resolve, reject) => {
                server.once("error", reject);

                server.listen({
                    host: "127.0.0.1",
                    port,
                    exclusive: true
                }, resolve);
            });
        }
    } finally {
        await Promise.all(
            servers.map(server =>
                new Promise(resolve => {
                    if (!server.listening) {
                        resolve();
                        return;
                    }

                    server.close(resolve);
                })
            )
        );
    }
}

export function createSecurityRuntime() {
    assert.ok(
        existsSync(gatewayEntry),
        "Compiled gateway entry missing. Build first."
    );

    const root = mkdtempSync(
        join(tmpdir(), "hkc-http-security-")
    );

    const database = join(root, "gateway.sqlite");
    const children = [];

    const env = Object.fromEntries(
        Object.entries(process.env).filter(([key]) =>
            !/^(GATEWAY_|BRIDGE_|TWITCH_|STREAMCONNECT_|NODE_ENV$|NODE_OPTIONS$)/i.test(key)
        )
    );

    Object.assign(env, {
        NODE_ENV: "production",
        BRIDGE_GATEWAY_SECRET:
            randomBytes(32).toString("hex"),
        GATEWAY_BRIDGE_PORT: "13002",
        GATEWAY_HUD_PORT: "13004",
        GATEWAY_DEVICE_AUTH_PORT: "13006",
        GATEWAY_DATABASE_PATH: database
    });

    function start(command, args, options = {}) {
        const child = spawn(command, args, {
            cwd: root,
            env,
            stdio: ["ignore", "inherit", "inherit"],
            ...options
        });

        const record = {
            child,
            error: null,
            exited: false
        };

        record.closed = new Promise(resolve => {
            child.once("close", () => {
                record.exited = true;
                resolve();
            });
        });

        child.on("error", error => {
            record.error = error;
        });

        children.push(record);
        return record;
    }

    async function waitReady(url, record) {
        for (let i = 0; i < 60; i++) {
            if (record.error) {
                throw record.error;
            }

            if (
                record.exited ||
                record.child.exitCode !== null ||
                record.child.signalCode !== null
            ) {
                throw new Error(
                    "Test process exited during startup."
                );
            }

            try {
                const response = await fetch(url, {
                    signal: AbortSignal.timeout(1000)
                });

                await response.arrayBuffer();

                if (!record.exited && !record.error) {
                    return;
                }
            } catch {
                // Listener not ready.
            }

            await sleep(500);
        }

        throw new Error(`Startup timeout: ${url}`);
    }

    async function stopRecord(record) {
        if (record.exited) {
            return;
        }

        if (record.child.pid) {
            record.child.kill();
        }

        for (let i = 0; i < 50; i++) {
            if (record.exited) {
                return;
            }

            await sleep(100);
        }

        if (record.child.pid && !record.exited) {
            record.child.kill("SIGKILL");
        }

        for (let i = 0; i < 50; i++) {
            if (record.exited) {
                return;
            }

            await sleep(100);
        }

        throw new Error(
            "Unable to confirm test process shutdown."
        );
    }

    async function stop() {
        const errors = [];

        for (const record of [...children].reverse()) {
            try {
                await stopRecord(record);
            } catch (error) {
                errors.push(error);
            }
        }

        if (errors.length > 0) {
            console.error(
                "Temporary test directory preserved:",
                root
            );

            throw new AggregateError(
                errors,
                "Security test process cleanup failed."
            );
        }

        rmSync(root, {
            recursive: true,
            force: true,
            maxRetries: 5,
            retryDelay: 200
        });

        console.log("ISOLATED_TEST_PROCESSES_STOPPED");
        console.log("TEMPORARY_DATABASE_REMOVED");
    }

    return {
        root,
        database,
        env,
        start,
        waitReady,
        stop
    };
}