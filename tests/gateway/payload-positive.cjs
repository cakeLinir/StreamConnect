const WebSocket = require("ws");
const { randomUUID } = require("node:crypto");

const secret = process.env.BRIDGE_GATEWAY_SECRET;

if (!secret) {
    console.error("FAIL - BRIDGE_GATEWAY_SECRET fehlt.");
    process.exit(1);
}

const ws = new WebSocket("ws://127.0.0.1:3002", {
    headers: {
        Authorization: `Bearer ${secret}`
    },
    handshakeTimeout: 5000
});

let state = "connecting";
let sentMessageId;
let eventSubMessageId;
let finished = false;

const timeout = setTimeout(() => {
    finish(false, "Timeout");
}, 5000);

function envelope(type, payload) {
    return {
        protocolVersion: 1,
        messageId: randomUUID(),
        type,
        sentAt: new Date().toISOString(),
        payload
    };
}

function finish(passed, reason) {
    if (finished) return;

    finished = true;
    clearTimeout(timeout);

    console.log(`${passed ? "PASS" : "FAIL"} - ${reason}`);

    if (!passed) {
        process.exitCode = 1;
    }

    ws.close();
}

ws.on("open", () => {
    console.log("Authentifizierung erfolgreich.");

    state = "handshake";

    ws.send(JSON.stringify(envelope("bridge.hello", {
        bridgeVersion: "0.1.0",
        nodeVersion: process.version
    })));
});

ws.on("message", (raw) => {
    let message;

    try {
        message = JSON.parse(raw.toString());
    } catch {
        finish(false, "Ungültiges JSON vom Gateway");
        return;
    }

    if (state === "handshake") {
        if (message.type !== "bridge.ready") {
            finish(false, "Unerwartete Handshake-Antwort");
            return;
        }

        console.log("Handshake erfolgreich.");

        state = "ack";
        eventSubMessageId = randomUUID();

        const chatEnvelope = envelope("twitch.chat.message", {
            eventSubMessageId,
            message: {
                twitchMessageId: randomUUID(),
                channel: {
                    id: "123456",
                    login: "testchannel",
                    displayName: "TestChannel"
                },
                author: {
                    id: "654321",
                    login: "testuser",
                    displayName: "TestUser"
                },
                text: "HKC StreamConnect Integrationstest",
                fragments: [{
                    type: "text",
                    text: "HKC StreamConnect Integrationstest"
                }],
                badges: [],
                color: null,
                sentAt: new Date().toISOString()
            }
        });

        sentMessageId = chatEnvelope.messageId;

        ws.send(JSON.stringify(chatEnvelope));
        return;
    }

    if (state === "ack") {
        if (message.type !== "bridge.ack") {
            finish(false, "Keine ACK-Antwort erhalten");
            return;
        }

        const payload = message.payload;

        if (
            payload?.acknowledgedMessageId !== sentMessageId ||
            payload?.eventSubMessageId !== eventSubMessageId ||
            payload?.accepted !== true
        ) {
            finish(false, "ACK enthält falsche Daten");
            return;
        }

        finish(true, "Gültige Chatnachricht korrekt bestätigt");
    }
});

ws.on("close", () => {
    if (!finished) {
        finish(false, "Verbindung unerwartet geschlossen");
    }
});

ws.on("error", (error) => {
    finish(false, error.message);
});
