
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const modulePath = resolve(
    "apps/bridge/dist/services/oauth-runtime.js"
);

const { startOAuthRuntime } = await import(
    pathToFileURL(modulePath).href
);

const directory = await mkdtemp(
    join(tmpdir(), "hkc-oauth-lifecycle-")
);

let passed = 0;

async function test(name, callback) {
    await callback();
    passed++;
    console.log(`PASS: ${name}`);
}

function config(overrides = {}) {
    return {
        enabled: true,
        clientId: "local-test-client",
        clientSecret: "local-test-secret",
        redirectUri:
            "https://streamconnect.hundekuchenlive.de/bridge/auth/twitch/callback",
        scopes: ["user:read:chat"],
        encryptionKey:
            randomBytes(32).toString("hex"),
        tokenFile: join(
            directory,
            `tokens-${randomBytes(8).toString("hex")}.enc`
        ),
        host: "127.0.0.1",
        port: 0,
        callbackPath: "/bridge/auth/twitch/callback",
        ...overrides
    };
}

async function reservePort() {
    const server = createServer();

    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });

    const address = server.address();

    assert.ok(address);
    assert.notEqual(typeof address, "string");

    return {
        server,
        port: address.port
    };
}

async function closeNetServer(server) {
    await new Promise((resolve, reject) => {
        server.close(error => {
            if (error) {
                reject(error);
            } else {
                resolve();
            }
        });
    });
}

async function getFreePort() {
    const reservation = await reservePort();

    try {
        return reservation.port;
    } finally {
        await closeNetServer(reservation.server);
    }
}

async function assertPortClosed(port) {
    await assert.rejects(
        fetch(
            `http://127.0.0.1:${port}/bridge/auth/twitch/callback`
        )
    );
}

try {
    await test(
        "OAuth runtime starts without a static bootstrap streamer ID",
        async () => {
            const runtime = await startOAuthRuntime(
                config({ port: await getFreePort() })
            );
            assert.ok(runtime);

            const authorization = new URL(
                runtime.createChatAuthorization("123456789")
            );
            const secondAuthorization = new URL(
                runtime.createChatAuthorization("987654321")
            );
            assert.equal(
                authorization.origin,
                "https://id.twitch.tv"
            );
            assert.equal(
                authorization.pathname,
                "/oauth2/authorize"
            );
            assert.notEqual(
                authorization.searchParams.get("state"),
                secondAuthorization.searchParams.get("state")
            );
            await runtime.close();
        }
    );

    await test(
        "Disabled OAuth runtime does not start",
        async () => {
            const runtime = await startOAuthRuntime(
                config({ enabled: false })
            );

            assert.equal(runtime, null);
        }
    );

    await test(
        "Incomplete configuration is rejected",
        async () => {
            await assert.rejects(
                startOAuthRuntime(
                    config({ clientId: undefined })
                ),
                /Incomplete OAuth runtime configuration/
            );
        }
    );

    await test(
        "OAuth HTTP server starts locally",
        async () => {
            const port = await getFreePort();

            const runtime = await startOAuthRuntime(
                config({ port })
            );

            assert.ok(runtime);

            try {
                const response = await fetch(
                    `http://127.0.0.1:${port}/unknown`
                );

                assert.equal(response.status, 404);
                const bootstrap = await fetch(
                    `http://127.0.0.1:${port}/auth/twitch/start?key=secret`
                );
                assert.equal(bootstrap.status, 404);
            } finally {
                await runtime.close();
            }

            await assertPortClosed(port);
        }
    );

    await test(
        "OAuth callback rejects missing parameters",
        async () => {
            const port = await getFreePort();

            const runtime = await startOAuthRuntime(
                config({ port })
            );

            assert.ok(runtime);

            try {
                const response = await fetch(
                    `http://127.0.0.1:${port}/bridge/auth/twitch/callback`
                );

                assert.equal(response.status, 400);
            } finally {
                await runtime.close();
            }
        }
    );

    await test(
        "OAuth runtime shutdown is idempotent",
        async () => {
            const port = await getFreePort();

            const runtime = await startOAuthRuntime(
                config({ port })
            );

            assert.ok(runtime);

            await Promise.all([
                runtime.close(),
                runtime.close(),
                runtime.close()
            ]);

            await runtime.close();

            await assertPortClosed(port);
        }
    );

    await test(
        "Occupied HTTP port rejects startup",
        async () => {
            const reservation = await reservePort();

            try {
                await assert.rejects(
                    startOAuthRuntime(
                        config({
                            port: reservation.port
                        })
                    ),
                    error => {
                        assert.equal(
                            error.code,
                            "EADDRINUSE"
                        );

                        return true;
                    }
                );
            } finally {
                await closeNetServer(
                    reservation.server
                );
            }
        }
    );

    await test(
        "Runtime can restart after shutdown",
        async () => {
            const port = await getFreePort();

            const runtimeConfig = config({
                port
            });

            const first = await startOAuthRuntime(
                runtimeConfig
            );

            assert.ok(first);

            await first.close();

            await assertPortClosed(port);

            const second = await startOAuthRuntime(
                runtimeConfig
            );

            assert.ok(second);

            try {
                const response = await fetch(
                    `http://127.0.0.1:${port}/unknown`
                );

                assert.equal(response.status, 404);
            } finally {
                await second.close();
            }

            await assertPortClosed(port);
        }
    );

    assert.equal(passed, 8);

    console.log(
        `\nHKC OAuth lifecycle tests: ${passed} PASS`
    );
} finally {
    await rm(directory, {
        recursive: true,
        force: true
    });
}
