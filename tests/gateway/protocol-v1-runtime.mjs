import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import {
    ClientToGatewaySchema,
    GatewayToClientSchema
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

const authenticate = envelope("auth.authenticate", {
    ticket: "test-ticket"
});

assert.equal(
    ClientToGatewaySchema.safeParse(authenticate).success,
    true
);

console.log("PASS - auth.authenticate validiert.");

const hello = envelope("client.hello", {
    clientVersion: "0.1.0",
    gameVersion: "3.4",
    modVersion: "0.1.0"
});

assert.equal(
    ClientToGatewaySchema.safeParse(hello).success,
    true
);

console.log("PASS - client.hello validiert.");

const invalidVersion = {
    ...authenticate,
    protocolVersion: 2
};

assert.equal(
    ClientToGatewaySchema.safeParse(invalidVersion).success,
    false
);

console.log("PASS - Falsche Protokollversion abgelehnt.");

const invalidPayload = envelope("auth.authenticate", {
    ticket: "test-ticket",
    recipientId: "hud-admin"
});

assert.equal(
    ClientToGatewaySchema.safeParse(invalidPayload).success,
    false
);

console.log("PASS - Zusätzliche Payload-Felder abgelehnt.");

const authResult = envelope("auth.result", {
    authenticated: true
});

assert.equal(
    GatewayToClientSchema.safeParse(authResult).success,
    true
);

console.log("PASS - auth.result validiert.");

const ready = envelope("connection.ready", {
    serverTime: new Date().toISOString()
});

assert.equal(
    GatewayToClientSchema.safeParse(ready).success,
    true
);

console.log("PASS - connection.ready validiert.");

console.log("PASS - Protokoll-v1-Schematests bestanden.");
