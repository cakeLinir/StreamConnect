import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import WebSocket from "ws";

import {
    GatewayToClientSchema
} from "../../packages/shared/dist/index.js";

import {
    HudTicketStore
} from "../../apps/gateway/dist/auth/hud-ticket-store.js";

import {
    startHudServer
} from "../../apps/gateway/dist/connections/hud-server.js";

function envelope(type, payload) {
    return {
        protocolVersion: 1,
        messageId: randomUUID(),
        type,
        sentAt: new Date().toISOString(),
        payload
    };
}

const ticketStore = new HudTicketStore();
const server = await startHudServer({ ticketStore });

async function testHandshake() {
    const ticket = ticketStore.issue({
        recipientId: "hud-a",
        streamerId: "streamer-123"
    });

    return new Promise((resolve, reject) => {
        const ws = new WebSocket(
            `ws://127.0.0.1:${server.port}/hud`
        );

        let step = 0;
        let settled = false;

        const timeout = setTimeout(() => {
            fail(new Error("Handshake timeout"));
        }, 8000);

        function fail(error) {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            ws.terminate();
            reject(error);
        }

        ws.on("open", () => {
            ws.send(JSON.stringify(envelope(
                "auth.authenticate",
                { ticket }
            )));
        });

        ws.on("message", raw => {
            try {
                const response = JSON.parse(raw.toString());

                assert.equal(
                    GatewayToClientSchema.safeParse(response).success,
                    true
                );

                if (step === 0) {
                    assert.equal(response.type, "auth.result");
                    assert.deepEqual(response.payload, {
                        authenticated: true
                    });

                    step++;

                    ws.send(JSON.stringify(envelope(
                        "client.hello",
                        {
                            clientVersion: "0.1.0",
                            gameVersion: "3.4",
                            modVersion: "0.1.0"
                        }
                    )));

                    return;
                }

                if (step === 1) {
                    assert.equal(response.type, "connection.ready");
                    assert.equal(
                        typeof response.payload.serverTime,
                        "string"
                    );

                    step++;

                    ws.send(JSON.stringify(envelope(
                        "connection.ping",
                        { nonce: "hkc-test-123" }
                    )));

                    return;
                }

                if (step === 2) {
                    assert.equal(response.type, "connection.pong");
                    assert.deepEqual(response.payload, {
                        nonce: "hkc-test-123"
                    });

                    settled = true;
                    clearTimeout(timeout);
                    ws.close();
                    resolve();
                }
            } catch (error) {
                fail(error);
            }
        });

        ws.on("close", code => {
            if (!settled) {
                fail(new Error(`Unexpected close: ${code}`));
            }
        });

        ws.on("error", fail);
    });
}

try {
    await testHandshake();

    console.log("PASS - auth.authenticate.");
    console.log("PASS - auth.result nach Shared-Contract.");
    console.log("PASS - client.hello.");
    console.log("PASS - connection.ready.");
    console.log("PASS - connection.ping / connection.pong.");
    console.log("PASS - Protokoll-v1-WebSocket-Integration.");
} catch (error) {
    console.error("FAIL -", error);
    process.exitCode = 1;
} finally {
    await server.close();
}
