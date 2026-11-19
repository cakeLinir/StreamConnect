import assert from "node:assert/strict";
import WebSocket from "ws";

import { HudTicketStore } from "../../apps/gateway/dist/auth/hud-ticket-store.js";
import { startHudServer } from "../../apps/gateway/dist/connections/hud-server.js";

const ticketStore = new HudTicketStore();
const server = await startHudServer({ ticketStore });

async function expectPolicyClose(sendMessage) {
    return await new Promise((resolve, reject) => {
        const ws = new WebSocket(
            `ws://127.0.0.1:${server.port}/hud`
        );

        const timeout = setTimeout(() => {
            ws.terminate();
            reject(new Error("WebSocket test timeout"));
        }, 8000);

        ws.on("open", () => {
            if (sendMessage !== null) {
                ws.send(sendMessage);
            }
        });

        ws.on("close", code => {
            clearTimeout(timeout);

            try {
                assert.equal(code, 1008);
                resolve();
            } catch (error) {
                reject(error);
            }
        });

        ws.on("error", error => {
            clearTimeout(timeout);
            reject(error);
        });
    });
}

try {
    await expectPolicyClose("not-json");
    console.log("PASS - Ungültiges JSON abgelehnt.");

    await expectPolicyClose(
        JSON.stringify({ invalid: true })
    );
    console.log("PASS - Ungültige Authentifizierungsstruktur abgelehnt.");

    await expectPolicyClose(
        Buffer.from([0x01, 0x02, 0x03])
    );
    console.log("PASS - Binärnachricht abgelehnt.");

    await expectPolicyClose(null);
    console.log("PASS - Authentifizierungs-Timeout greift.");

    console.log("PASS - Negative HUD-WebSocket-Tests bestanden.");
} catch (error) {
    console.error("FAIL -", error);
    process.exitCode = 1;
} finally {
    await server.close();
}
