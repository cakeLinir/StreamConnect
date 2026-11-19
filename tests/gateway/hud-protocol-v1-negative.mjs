import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import WebSocket from "ws";

import { HudTicketStore } from "../../apps/gateway/dist/auth/hud-ticket-store.js";
import { startHudServer } from "../../apps/gateway/dist/connections/hud-server.js";

const ticketStore = new HudTicketStore();
const server = await startHudServer({ ticketStore });

const url = `ws://127.0.0.1:${server.port}/hud`;

function envelope(type, payload) {
    return {
        protocolVersion: 1,
        messageId: randomUUID(),
        type,
        sentAt: new Date().toISOString(),
        payload
    };
}

function issueTicket() {
    return ticketStore.issue({
        recipientId: "hud-negative-test",
        streamerId: "streamer-negative-test"
    });
}

function connect() {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(url);

        ws.once("open", () => resolve(ws));
        ws.once("error", reject);
    });
}

function receive(ws) {
    return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
            reject(new Error("Message timeout"));
        }, 3000);

        ws.once("message", raw => {
            clearTimeout(timeout);

            try {
                resolve(JSON.parse(raw.toString()));
            } catch (error) {
                reject(error);
            }
        });

        ws.once("close", code => {
            clearTimeout(timeout);
            reject(new Error(`Closed before response: ${code}`));
        });
    });
}

function expectClose(ws, expectedCode = 1008) {
    return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
            ws.terminate();
            reject(new Error("Close timeout"));
        }, 8000);

        ws.once("close", code => {
            clearTimeout(timeout);

            try {
                assert.equal(code, expectedCode);
                resolve();
            } catch (error) {
                reject(error);
            }
        });
    });
}

async function authenticate(ws, ticket) {
    const response = receive(ws);

    ws.send(JSON.stringify(envelope(
        "auth.authenticate",
        { ticket }
    )));

    const message = await response;
    assert.equal(message.type, "auth.result");
    assert.equal(message.payload.authenticated, true);
}

async function ready(ws, ticket) {
    await authenticate(ws, ticket);

    const response = receive(ws);

    ws.send(JSON.stringify(envelope(
        "client.hello",
        {
            clientVersion: "0.1.0",
            gameVersion: "3.4",
            modVersion: "0.1.0"
        }
    )));

    const message = await response;
    assert.equal(message.type, "connection.ready");
}

async function run(name, action) {
    const ws = await connect();

    try {
        await action(ws);
        console.log(`PASS - ${name}`);
    } finally {
        if (
            ws.readyState === WebSocket.OPEN ||
            ws.readyState === WebSocket.CONNECTING
        ) {
            ws.terminate();
        }
    }
}

try {
    await run("client.hello vor Authentifizierung", async ws => {
        const closed = expectClose(ws);

        ws.send(JSON.stringify(envelope(
            "client.hello",
            {
                clientVersion: "0.1.0",
                gameVersion: "3.4",
                modVersion: "0.1.0"
            }
        )));

        await closed;
    });

    await run("Ungültige Protokollversion", async ws => {
        const closed = expectClose(ws);

        ws.send(JSON.stringify({
            ...envelope("auth.authenticate", {
                ticket: issueTicket()
            }),
            protocolVersion: 2
        }));

        await closed;
    });

    await run("Ungültiges Ticket", async ws => {
        const closed = expectClose(ws);

        ws.send(JSON.stringify(envelope(
            "auth.authenticate",
            { ticket: "invalid-ticket" }
        )));

        await closed;
    });

    await run("Doppelte Authentifizierung", async ws => {
        await authenticate(ws, issueTicket());

        const closed = expectClose(ws);

        ws.send(JSON.stringify(envelope(
            "auth.authenticate",
            { ticket: issueTicket() }
        )));

        await closed;
    });

    await run("Kanalwechsel vor client.hello", async ws => {
        await authenticate(ws, issueTicket());

        const closed = expectClose(ws);

        ws.send(JSON.stringify(envelope(
            "channel.selection.set",
            { channelIds: ["123456"] }
        )));

        await closed;
    });

    await run("Kanalwechsel ohne Autorisierung", async ws => {
        await ready(ws, issueTicket());

        const closed = expectClose(ws);

        ws.send(JSON.stringify(envelope(
            "channel.selection.set",
            { channelIds: ["123456"] }
        )));

        await closed;
    });

    await run("Ungültige JSON-Nachricht", async ws => {
        const closed = expectClose(ws);
        ws.send("not-json");
        await closed;
    });

    console.log("PASS - Negative Protokoll-v1-Tests bestanden.");
} catch (error) {
    console.error("FAIL -", error);
    process.exitCode = 1;
} finally {
    await server.close();
}
