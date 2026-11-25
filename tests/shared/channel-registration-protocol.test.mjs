import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
    BridgeToGatewaySchema,
    GatewayToBridgeSchema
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

const registration = {
    channelId: "12345",
    channelLogin: "example",
    displayName: "Example",
    ownerTwitchId: "12345"
};

test("valid private channel registration is accepted by schema", () => {
    assert.equal(BridgeToGatewaySchema.safeParse(
        envelope("channel.register", registration)
    ).success, true);
});

test("owner mismatch is rejected", () => {
    assert.equal(BridgeToGatewaySchema.safeParse(
        envelope("channel.register", { ...registration, ownerTwitchId: "999" })
    ).success, false);
});

test("missing fields, extra fields and blank IDs are rejected", () => {
    for (const payload of [
        { ...registration, channelId: "" },
        { ...registration, unexpected: true },
        { channelId: "12345" }
    ]) {
        assert.equal(BridgeToGatewaySchema.safeParse(
            envelope("channel.register", payload)
        ).success, false);
    }
});

test("registration result accepts correlation ID", () => {
    assert.equal(GatewayToBridgeSchema.safeParse(
        envelope("channel.register.result", {
            acknowledgedMessageId: randomUUID(),
            accepted: true,
            reason: null
        })
    ).success, true);
});

test("registration result rejects invalid correlation ID", () => {
    assert.equal(GatewayToBridgeSchema.safeParse(
        envelope("channel.register.result", {
            acknowledgedMessageId: "not-a-uuid",
            accepted: true,
            reason: null
        })
    ).success, false);
});

test("existing handshake message remains valid", () => {
    assert.equal(BridgeToGatewaySchema.safeParse(
        envelope("bridge.hello", { bridgeVersion: "0.1.0", nodeVersion: "v24" })
    ).success, true);
});
