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

let handshakeComplete = false;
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

    console.log(
        `${passed ? "PASS" : "FAIL"} - ${reason}`
    );

    if (!passed) process.exitCode = 1;

    ws.terminate();
}

ws.on("open", () => {
    console.log("Authentifizierung erfolgreich.");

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
        finish(false, "Gateway sendet ungültiges JSON");
        return;
    }

    if (!handshakeComplete) {
        if (message.type !== "bridge.ready") {
            finish(false, "Unerwartete Handshake-Antwort");
            return;
        }

        handshakeComplete = true;
        console.log("Handshake erfolgreich.");

        ws.send(JSON.stringify(envelope(
            "twitch.chat.message",
            {
                eventSubMessageId: randomUUID(),

                // Absichtlich unvollständige Chatnachricht.
                message: {
                    twitchMessageId: randomUUID(),
                    text: "Invalid payload test"
                }
            }
        )));

        return;
    }

    finish(false, "Gateway hat auf ungültige Payload geantwortet");
});

ws.on("close", (code) => {
    if (finished) return;

    finish(
        handshakeComplete && code === 1008,
        `Gateway-Verbindung geschlossen (Code ${code})`
    );
});

ws.on("error", (error) => {
    finish(false, error.message);
});
