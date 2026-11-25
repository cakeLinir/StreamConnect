import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import WebSocket from "ws";

import { HudTicketStore } from "../../apps/gateway/dist/auth/hud-ticket-store.js";
import { startHudServer } from "../../apps/gateway/dist/connections/hud-server.js";

const ticketStore = new HudTicketStore();

const server = await startHudServer({
    ticketStore
});

async function connectAndAuthenticate(ticket) {
    return await new Promise((resolve, reject) => {
        const ws = new WebSocket(
            `ws://127.0.0.1:${server.port}/hud`
        );

        const timeout = setTimeout(() => {
            ws.terminate();
            reject(new Error("Test timeout"));
        }, 3000);

        ws.on("open", () => {
            ws.send(JSON.stringify({
                protocolVersion: 1,
                messageId: randomUUID(),
                type: "auth.authenticate",
                sentAt: new Date().toISOString(),
                payload: { ticket }
            }));
        });

        ws.on("message", data => {
            clearTimeout(timeout);
            const response = JSON.parse(data.toString());
            ws.close();
            resolve(response);
        });

        ws.on("close", (code) => {
            clearTimeout(timeout);

            if (code === 1008) {
                resolve({ rejected: true });
            }
        });

        ws.on("error", error => {
            clearTimeout(timeout);
            reject(error);
        });
    });
}

try {
    const identity = {
        recipientId: "hud-a",
        streamerId: "streamer-123"
    };

    const ticket = ticketStore.issue(identity);

    const accepted = await connectAndAuthenticate(ticket);

    assert.equal(accepted.type, "auth.result");
    assert.equal(accepted.payload.authenticated, true);

    console.log("PASS - HUD-WebSocket authentifiziert.");

    const replay = await connectAndAuthenticate(ticket);

    assert.deepEqual(replay, {
        rejected: true
    });

    console.log("PASS - Wiederverwendetes Ticket abgelehnt.");

    const unknown = await connectAndAuthenticate("invalid-ticket");

    assert.deepEqual(unknown, {
        rejected: true
    });

    console.log("PASS - Ungültiges Ticket abgelehnt.");

    assert.equal(server.authenticated.size, 0);

    console.log("PASS - Geschlossene HUD-Verbindungen entfernt.");
    console.log("PASS - HUD-WebSocket-Integrationstest bestanden.");
} finally {
    await server.close();
}
