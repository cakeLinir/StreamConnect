import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
    ClientToGatewaySchema
} from "../../packages/shared/dist/index.js";

function envelope(type, payload) {
    return {
        protocolVersion: 1,
        messageId: randomUUID(),
        type,
        sentAt: new Date().toISOString(),
        payload
    };
}

const originalMessageId = randomUUID();

const validAck = envelope("chat.ack", {
    messageId: originalMessageId
});

assert.equal(
    ClientToGatewaySchema.safeParse(validAck).success,
    true
);
console.log("PASS - Gültiges chat.ack akzeptiert.");

assert.equal(
    ClientToGatewaySchema.safeParse(
        envelope("chat.ack", {
            messageId: "invalid"
        })
    ).success,
    false
);
console.log("PASS - Ungültige UUID abgelehnt.");

assert.equal(
    ClientToGatewaySchema.safeParse(
        envelope("chat.ack", {
            messageId: originalMessageId,
            recipientId: "manipulated"
        })
    ).success,
    false
);
console.log("PASS - Zusätzliche Payload-Felder abgelehnt.");

assert.equal(
    ClientToGatewaySchema.safeParse({
        ...validAck,
        protocolVersion: 2
    }).success,
    false
);
console.log("PASS - Falsche Protokollversion abgelehnt.");

assert.equal(
    ClientToGatewaySchema.safeParse(
        envelope("chat.ack", {})
    ).success,
    false
);
console.log("PASS - Fehlende Nachrichten-ID abgelehnt.");

console.log("PASS - ACK-Protokollvertrag bestanden.");
