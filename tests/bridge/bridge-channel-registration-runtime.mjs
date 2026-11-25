import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { WebSocketServer } from "ws";
import { BridgeToGatewaySchema, GatewayToBridgeSchema } from "@hkc/streamconnect-shared";

const SECRET = randomBytes(48).toString("hex");
const TIMEOUT = 10000;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function until(predicate, name) {
    const start = Date.now();
    while (Date.now() - start < TIMEOUT) {
        if (predicate()) return;
        await sleep(20);
    }
    throw new Error(`Timeout: ${name}`);
}

async function freePort() {
    const s = createServer();
    await new Promise((resolve, reject) => {
        s.once("error", reject);
        s.listen(0, "127.0.0.1", resolve);
    });
    const port = s.address().port;
    await new Promise(resolve => s.close(resolve));
    return port;
}

function envelope(type, payload) {
    const message = {
        protocolVersion: 1,
        messageId: randomUUID(),
        type,
        sentAt: new Date().toISOString(),
        payload
    };
    assert.equal(GatewayToBridgeSchema.safeParse(message).success, true);
    return JSON.stringify(message);
}

const port = await freePort();
const server = new WebSocketServer({ host: "127.0.0.1", port });
const sockets = new Set();
const received = [];
let handshakes = 0;
let autoAck = true;
let rejection = false;
let connectionError = null;

server.on("connection", (ws, request) => {
    sockets.add(ws);
    ws.on("close", () => sockets.delete(ws));
    try {
        assert.equal(request.headers.authorization, `Bearer ${SECRET}`);
    } catch (error) {
        connectionError = error;
        ws.terminate();
        return;
    }
    ws.on("message", raw => {
        try {
            const parsed = BridgeToGatewaySchema.parse(JSON.parse(raw.toString()));
            if (parsed.type === "bridge.hello") {
                handshakes++;
                ws.send(envelope("bridge.ready", { gatewayVersion: "0.1.0" }));
            } else if (parsed.type === "channel.register") {
                received.push({ ws, message: parsed });
                if (autoAck) {
                    ws.send(envelope("channel.register.result", {
                        acknowledgedMessageId: parsed.messageId,
                        accepted: !rejection,
                        reason: rejection ? "test rejection" : null
                    }));
                }
            } else {
                throw new Error(`Unexpected Bridge message: ${parsed.type}`);
            }
        } catch (error) {
            connectionError = error;
        }
    });
});

const childSource = `
import { registerChannel, closeGatewayClient } from "./apps/bridge/dist/services/gateway-client.js";
import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", line => {
  try {
    const command = JSON.parse(line);
    if (command.action === "register") {
      registerChannel(command.channel);
      console.log("COMMAND_OK:" + command.channel.channelId);
    } else if (command.action === "stop") {
      void closeGatewayClient().then(() => process.exit(0));
    }
  } catch (error) {
    console.error("COMMAND_ERROR:", error);
    process.exitCode = 1;
  }
});
`;
const child = spawn(process.execPath, ["--input-type=module", "-e", childSource], {
    cwd: process.cwd(),
    env: {
        ...process.env,
        BRIDGE_GATEWAY_URL: `ws://127.0.0.1:${port}`,
        BRIDGE_GATEWAY_SECRET: SECRET
    },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true
});
let output = "";
child.stdout.on("data", chunk => { output += chunk.toString(); });
child.stderr.on("data", chunk => { output += chunk.toString(); });
const exited = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({ code, signal }));
});
const channel = {
    channelId: "188605284",
    channelLogin: "hundekuchenlive",
    displayName: "hundekuchenlive",
    ownerTwitchId: "188605284"
};
const send = command => child.stdin.write(JSON.stringify(command) + "\n");

try {
    // Registration before handshake must be queued.
    send({ action: "register", channel });
    await until(() => handshakes >= 1, "initial handshake");
    await until(() => received.length >= 1, "initial registration");
    assert.deepEqual(received[0].message.payload, channel);
    await until(() => output.includes("Channel registered: 188605284"), "accepted ACK");
    console.log("PASS: Initial registration and accepted ACK");

    // A connection loss must cause a new handshake and re-registration.
    for (const ws of sockets) ws.terminate();
    await until(() => handshakes >= 2, "reconnect handshake");
    await until(() => received.length >= 2, "registration after reconnect");
    assert.notEqual(received[0].message.messageId, received[1].message.messageId);
    await until(() => output.split("Channel registered: 188605284").length >= 3, "reconnect ACK");
    console.log("PASS: Reconnect re-registers channel and receives ACK");

    // A changed registration must be sent again on the same connection.
    const changed = { ...channel, displayName: "HKC Test" };
    send({ action: "register", channel: changed });
    await until(() => received.length >= 3, "updated registration");
    assert.deepEqual(received[2].message.payload, changed);
    console.log("PASS: Updated channel registration sent");

    // A rejection must be reported, not treated as accepted.
    rejection = true;
    send({ action: "register", channel });
    await until(() => received.length >= 4, "rejected registration request");
    await until(() => output.includes("Channel registration rejected: 188605284 test rejection"), "rejected ACK log");
    console.log("PASS: Rejected ACK logged as rejection");

    // An explicit new registration can retry after rejection.
    rejection = false;
    send({ action: "register", channel });
    await until(() => received.length >= 5, "explicit registration retry");
    await until(() => output.split("Channel registered: 188605284").length >= 4, "retry ACK");
    console.log("PASS: Explicit retry after rejection");

    if (connectionError) throw connectionError;
    send({ action: "stop" });
    const result = await Promise.race([
        exited,
        sleep(5000).then(() => { throw new Error("Bridge shutdown timeout"); })
    ]);
    assert.equal(result.code, 0, `Child exit ${result.code}; output:\n${output}`);
    console.log("PASS: Graceful shutdown");
    console.log("HKC Bridge registration runtime: 6/6 PASS");
} catch (error) {
    console.error("FAIL:", error);
    console.error("Bridge output:\n" + output);
    process.exitCode = 1;
} finally {
    if (child.exitCode === null && child.signalCode === null) {
        child.kill();
        await exited;
    }
    for (const ws of sockets) ws.terminate();
    await new Promise(resolve => server.close(resolve));
}
