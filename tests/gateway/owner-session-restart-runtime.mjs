import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const root = process.cwd();

const releaseVersion = JSON.parse(
    readFileSync(
        resolve(root, "apps/gateway/package.json"),
        "utf8"
    )
).version;

const gatewayPath = resolve(
    root,
    "apps/gateway/dist/index.js"
);

const storePath = resolve(
    root,
    "apps/gateway/dist/auth/owner-session-store.js"
);

const { OwnerSessionStore } = await import(
    pathToFileURL(storePath).href
);

const directory = await mkdtemp(
    join(tmpdir(), "hkc-owner-restart-")
);

const databasePath = join(directory, "gateway.sqlite");

const identity = {
    twitchUserId: "987654321",
    login: "hkc_restart_test",
    displayName: "HKC Restart Test"
};

async function freePort() {
    return new Promise((resolvePort, reject) => {
        const server = createServer();

        server.once("error", reject);

        server.listen(0, "127.0.0.1", () => {
            const address = server.address();

            if (!address || typeof address === "string") {
                server.close();
                reject(new Error("Unable to allocate TCP port."));
                return;
            }

            server.close(error => {
                if (error) reject(error);
                else resolvePort(address.port);
            });
        });
    });
}

async function fourPorts() {
    const ports = new Set();

    while (ports.size < 4) {
        ports.add(await freePort());
    }

    return [...ports];
}

async function startGateway() {
    const [bridgePort, hudPort, ownerPort, deviceAuthPort] =
        await fourPorts();

    const env = Object.fromEntries(
        Object.entries(process.env).filter(([key]) =>
            !/^(GATEWAY_|BRIDGE_|TWITCH_|STREAMCONNECT_|NODE_ENV$|NODE_OPTIONS$)/i.test(key)
        )
    );

    for (const key of Object.keys(env)) {
        if (
            key.startsWith("GATEWAY_OWNER_") ||
            key === "GATEWAY_LOCAL_ADMIN_SECRET"
        ) {
            delete env[key];
        }
    }

    Object.assign(env, {
        NODE_ENV: "test",
        GATEWAY_TEST_SHUTDOWN_STDIN: "true",

        GATEWAY_DATABASE_PATH: databasePath,

        GATEWAY_BRIDGE_PORT: String(bridgePort),
        GATEWAY_HUD_PORT: String(hudPort),
        GATEWAY_DEVICE_AUTH_PORT: String(deviceAuthPort),

        BRIDGE_GATEWAY_SECRET:
            randomBytes(32).toString("hex"),

        GATEWAY_OWNER_PORT: String(ownerPort),

        GATEWAY_OWNER_PUBLIC_ORIGIN:
            "https://streamconnect.hundekuchenlive.de",

        GATEWAY_OWNER_REDIRECT_URI:
            "https://streamconnect.hundekuchenlive.de/auth/twitch/callback",

        GATEWAY_OWNER_TWITCH_CLIENT_ID:
            "local-restart-test",

        GATEWAY_OWNER_TWITCH_CLIENT_SECRET:
            "local-restart-secret"
    });

    const child = spawn(process.execPath, [gatewayPath], {
        cwd: root,
        env,
        stdio: ["pipe", "pipe", "pipe"]
    });

    const state = {
        child,
        exited: false,
        code: null,
        output: "",
        spawnError: null
    };

    active = state;

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    for (const stream of [child.stdout, child.stderr]) {
        stream.on("data", chunk => {
            state.output += chunk;
            process.stdout.write(chunk);
        });
    }

    child.on("exit", code => {
        state.exited = true;
        state.code = code;
    });

    child.on("error", error => {
        state.spawnError = error;
    });

    const deadline = Date.now() + 15000;

    while (Date.now() < deadline) {
        if (state.spawnError) {
            throw state.spawnError;
        }

        if (
            state.output.includes(`Gateway v${releaseVersion} gestartet.`) &&
            state.output.includes("Owner HTTP listening")
        ) {
            return { state, ownerPort };
        }

        if (state.exited) {
            throw new Error(
                `Gateway startup failed with code ${state.code}.`
            );
        }

        await delay(100);
    }

    throw new Error("Gateway startup timeout.");
}

async function stopGateway(state) {
    if (state.exited) {
        assert.equal(state.code, 0);
        return;
    }

    state.child.stdin.write("shutdown\n");

    const deadline = Date.now() + 15000;

    while (!state.exited && Date.now() < deadline) {
        await delay(100);
    }

    assert.equal(
        state.exited,
        true,
        "Gateway shutdown timeout."
    );

    assert.equal(state.code, 0);

    assert.match(
        state.output,
        /Shutdown requested: test stdin command/
    );

    assert.match(
        state.output,
        /Shutdown completed\./
    );
}

async function requestOwner(port, token) {
    const response = await fetch(
        `http://127.0.0.1:${port}/api/owner/me`,
        {
            headers: {
                Cookie: `__Host-hkc_owner=${token}`
            },
            signal: AbortSignal.timeout(3000)
        }
    );

    return {
        status: response.status,
        body: await response.json()
    };
}

let active = null;
let store = null;

try {
    console.log("\n=== GATEWAY START 1 ===");

    const first = await startGateway();
    active = first.state;

    store = new OwnerSessionStore(
        43_200_000,
        1000,
        databasePath
    );

    const token = store.issue(identity);

    const firstResponse = await requestOwner(
        first.ownerPort,
        token
    );

    assert.equal(firstResponse.status, 200);

    console.log(
        "OK: Gateway A authentifiziert die persistierte Session."
    );

    store.close();
    store = null;

    await stopGateway(active);
    active = null;

    console.log("\n=== GATEWAY START 2 ===");

    const second = await startGateway();
    active = second.state;

    const restored = await requestOwner(
        second.ownerPort,
        token
    );

    assert.equal(restored.status, 200);

    console.log(
        "OK: Session nach Gateway-Neustart weiterhin gueltig."
    );

    console.log("\n=== HTTP LOGOUT ===");

    const logoutResponse = await fetch(
        `http://127.0.0.1:${second.ownerPort}/api/owner/logout`,
        {
            method: "POST",
            headers: {
                Cookie: `__Host-hkc_owner=${token}`,
                Origin: "https://streamconnect.hundekuchenlive.de",
                "X-HKC-Owner-Action": "1"
            },
            signal: AbortSignal.timeout(3000)
        }
    );

    assert.equal(logoutResponse.status, 200);

    const logoutBody = await logoutResponse.json();

    assert.equal(logoutBody.loggedOut, true);

    const revoked = await requestOwner(
        second.ownerPort,
        token
    );

    assert.equal(revoked.status, 401);

    console.log(
        "OK: HTTP-Logout widerruft die Session unmittelbar."
    );

    await stopGateway(active);
    active = null;

    console.log("\n=== GATEWAY START 3 ===");

    const third = await startGateway();
    active = third.state;

    const afterRestart = await requestOwner(
        third.ownerPort,
        token
    );

    assert.equal(afterRestart.status, 401);

    console.log(
        "OK: HTTP-Logout bleibt nach Gateway-Neustart wirksam."
    );

    await stopGateway(active);
    active = null;

    console.log("\n=== GESAMTERGEBNIS ===");
    console.log(
        "Gateway-Neustarts, Session-Persistenz und HTTP-Logout bestanden."
    );
} finally {
    if (store) {
        try {
            store.close();
        } catch {}
    }

    if (active && !active.exited) {
        active.child.kill();

        for (let i = 0; i < 50 && !active.exited; i++) {
            await delay(100);
        }
    }

    if (!active || active.exited) {
        await rm(directory, {
            recursive: true,
            force: true
        });
    } else {
        console.error(
            "Testprozess noch aktiv. Temporaere DB:",
            directory
        );
    }
}