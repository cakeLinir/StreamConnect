const WebSocket = require("ws");
const { randomUUID } = require("node:crypto");

const secret = process.env.BRIDGE_GATEWAY_SECRET;

if (!secret) {
    console.error("FEHLER: BRIDGE_GATEWAY_SECRET fehlt.");
    process.exit(1);
}

const ws = new WebSocket("ws://127.0.0.1:3002", {
    headers: {
        Authorization: `Bearer ${secret}`
    },
    handshakeTimeout: 5000
});

const timeout = setTimeout(() => {
    console.error("FAIL - Gateway hat die Verbindung nicht geschlossen.");
    ws.terminate();
    process.exitCode = 1;
}, 5000);

ws.on("open", () => {
    console.log("Authentifizierung erfolgreich.");

    ws.send(JSON.stringify({
        protocolVersion: 1,
        messageId: randomUUID(),
        type: "twitch.chat.message",
        sentAt: new Date().toISOString(),
        payload: {
            eventSubMessageId: randomUUID(),
            message: {
                twitchMessageId: randomUUID(),
                channel: {
                    id: "test-channel",
                    login: "test",
                    displayName: "Test"
                },
                author: {
                    id: "test-user",
                    login: "tester",
                    displayName: "Tester"
                },
                text: "Handshake security test",
                fragments: [],
                badges: [],
                color: null,
                sentAt: new Date().toISOString()
            }
        }
    }));
});

ws.on("message", () => {
    clearTimeout(timeout);
    console.error("FAIL - Gateway hat vor dem Handshake geantwortet.");
    ws.terminate();
    process.exitCode = 1;
});

ws.on("close", (code) => {
    clearTimeout(timeout);

    if (code === 1008) {
        console.log("PASS - Gateway verweigert Nachricht ohne Handshake (1008).");
    } else {
        console.error(`FAIL - Unerwarteter Close-Code: ${code}`);
        process.exitCode = 1;
    }
});

ws.on("error", (error) => {
    clearTimeout(timeout);
    console.error("ERROR -", error.message);
    process.exitCode = 1;
});
