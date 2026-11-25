import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";

import { HudTicketStore } from "../../apps/gateway/dist/auth/hud-ticket-store.js";
import { ChannelAuthorizationStore } from "../../apps/gateway/dist/auth/channel-authorization-store.js";
import { ChannelRegistryStore } from "../../apps/gateway/dist/auth/channel-registry-store.js";
import { startHudServer } from "../../apps/gateway/dist/connections/hud-server.js";
import { GatewayToClientSchema } from "../../packages/shared/dist/index.js";

const directory = mkdtempSync(join(tmpdir(), "hkc-hud-select-"));
const store = new ChannelAuthorizationStore(
    join(directory, "authorization.sqlite")
);
const tickets = new HudTicketStore();

let server;

function envelope(type, payload) {
    return {
        protocolVersion: 1,
        messageId: randomUUID(),
        type,
        sentAt: new Date().toISOString(),
        payload
    };
}

async function connect(recipientId) {
    const ticket = tickets.issue({
        recipientId,
        streamerId: `streamer-${recipientId}`
    });

    const ws = new WebSocket(
        `ws://127.0.0.1:${server.port}/hud`
    );

    await new Promise((resolve, reject) => {
        ws.once("open", resolve);
        ws.once("error", reject);
    });

    async function exchange(type, payload, expectedType) {
        const response = new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                reject(new Error(`Timeout: ${expectedType}`));
            }, 3000);

            ws.once("message", raw => {
                clearTimeout(timeout);
                try {
                    const data = JSON.parse(raw.toString());
                    assert.equal(
                        GatewayToClientSchema.safeParse(data).success,
                        true
                    );
                    assert.equal(data.type, expectedType);
                    resolve(data);
                } catch (error) {
                    reject(error);
                }
            });

            ws.once("close", code => {
                clearTimeout(timeout);
                reject(new Error(`Unexpected close: ${code}`));
            });
        });

        ws.send(JSON.stringify(envelope(type, payload)));
        return response;
    }

    await exchange(
        "auth.authenticate",
        { ticket },
        "auth.result"
    );

    await exchange(
        "client.hello",
        {
            clientVersion: "0.1.0",
            gameVersion: "3.4",
            modVersion: "0.1.0"
        },
        "connection.ready"
    );

    return { ws, exchange };
}

try {
    store.grant("hud-a", "channel-a");
    store.grant("hud-a", "channel-b");
    store.grant("hud-b", "channel-b");

    var registry = new ChannelRegistryStore(join(directory, "registry.sqlite"));
    registry.register("channel-a", "channel-a", "channel-a", "channel-a");
    registry.setPublic("channel-a", "channel-a", true);
    registry.register("channel-b", "channel-b", "channel-b", "channel-b");
    registry.setPublic("channel-b", "channel-b", true);

    server = await startHudServer({
        ticketStore: tickets,
        authorizationStore: store,
        channelRegistry: registry,
    });

    const a = await connect("hud-a");
    const b = await connect("hud-b");

    try {
        const selectedA = await a.exchange(
            "channel.selection.set",
            { channelIds: ["channel-a", "channel-b"] },
            "channel.selection.updated"
        );

        assert.deepEqual(
            selectedA.payload.channelIds,
            ["channel-a", "channel-b"]
        );

        console.log("PASS - Streamer A wählt zwei Kanäle.");

        const selectedB = await b.exchange(
            "channel.selection.set",
            { channelIds: ["channel-b"] },
            "channel.selection.updated"
        );

        assert.deepEqual(
            selectedB.payload.channelIds,
            ["channel-b"]
        );

        console.log("PASS - Streamer B wählt eigenen Kanal.");

        assert.deepEqual(
            server.getActiveChannels("hud-a"),
            ["channel-a", "channel-b"]
        );

        assert.deepEqual(
            server.getActiveChannels("hud-b"),
            ["channel-b"]
        );

        console.log("PASS - Kanalauswahl pro Verbindung getrennt.");

        store.revoke("hud-a", "channel-a");

        assert.deepEqual(
            server.getActiveChannels("hud-a"),
            ["channel-b"]
        );

        console.log("PASS - Berechtigungsentzug bei erneuter Prüfung wirksam.");

        const closePromise = new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                reject(new Error("Expected policy close timeout"));
            }, 3000);

            a.ws.once("close", code => {
                clearTimeout(timeout);
                try {
                    assert.equal(code, 1008);
                    resolve();
                } catch (error) {
                    reject(error);
                }
            });
        });

        a.ws.send(JSON.stringify(envelope(
            "channel.selection.set",
            { channelIds: ["channel-a"] }
        )));

        await closePromise;

        console.log("PASS - Entzogener Kanal nicht erneut auswählbar.");

        console.log("PASS - HUD-Kanalauswahl-Integration bestanden.");
    } finally {
        a.ws.terminate();
        b.ws.terminate();
    }
} catch (error) {
    console.error("FAIL -", error);
    process.exitCode = 1;
} finally {
    if (server) await server.close();
    registry.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
}
