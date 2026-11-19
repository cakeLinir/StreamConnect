const WebSocket = require("ws");
const { randomUUID } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

const secret = process.env.BRIDGE_GATEWAY_SECRET;

if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    console.error("FAIL - Gültiges BRIDGE_GATEWAY_SECRET fehlt.");
    process.exit(1);
}

const eventSubMessageId = randomUUID();
const chatMessageId = randomUUID();

const db = new DatabaseSync("./data/gateway.sqlite", {
    readOnly: true
});

const ws = new WebSocket("ws://127.0.0.1:3002", {
    headers: {
        Authorization: `Bearer ${secret}`
    },
    handshakeTimeout: 5000
});

let state = "handshake";
let acknowledgements = 0;
let expectedMessageId = null;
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

function sendChat() {
    const message = envelope("twitch.chat.message", {
        eventSubMessageId,
        message: {
            twitchMessageId: chatMessageId,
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
            text: "HKC duplicate integration test",
            fragments: [{
                type: "text",
                text: "HKC duplicate integration test"
            }],
            badges: [],
            color: null,
            sentAt: new Date().toISOString()
        }
    });

    expectedMessageId = message.messageId;
    ws.send(JSON.stringify(message));
}

function finish(passed, reason) {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);

    console.log(`${passed ? "PASS" : "FAIL"} - ${reason}`);

    if (!passed) process.exitCode = 1;

    ws.close();
    db.close();
}

ws.on("open", () => {
    ws.send(JSON.stringify(envelope("bridge.hello", {
        bridgeVersion: "0.1.0",
        nodeVersion: process.version
    })));
});

ws.on("message", raw => {
    let message;

    try {
        message = JSON.parse(raw.toString());
    } catch {
        finish(false, "Ungültiges Gateway-JSON");
        return;
    }

    if (state === "handshake") {
        if (message.type !== "bridge.ready") {
            finish(false, "Handshake fehlgeschlagen");
            return;
        }

        state = "chat";
        console.log("Handshake erfolgreich.");
        sendChat();
        return;
    }

    if (message.type !== "bridge.ack") {
        finish(false, "Unerwartete Gateway-Antwort");
        return;
    }

    const payload = message.payload;

    if (
        payload?.accepted !== true ||
        payload?.acknowledgedMessageId !== expectedMessageId ||
        payload?.eventSubMessageId !== eventSubMessageId
    ) {
        finish(false, "Ungültige ACK-Daten");
        return;
    }

    acknowledgements++;

    if (acknowledgements === 1) {
        console.log("Erste Nachricht bestätigt.");
        sendChat();
        return;
    }

    if (acknowledgements === 2) {
        console.log("Doppelte Nachricht bestätigt.");

        const result = db.prepare(`
            SELECT COUNT(*) AS count
            FROM incoming_chat_messages
            WHERE eventsub_message_id = ?
        `).get(eventSubMessageId);

        finish(
            result.count === 1,
            `Datensätze für identische EventSub-ID: ${result.count}`
        );
    }
});

ws.on("close", () => {
    if (!finished) {
        finish(false, "Verbindung unerwartet geschlossen");
    }
});

ws.on("error", error => {
    finish(false, error.message);
});
