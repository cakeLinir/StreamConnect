import assert from "node:assert/strict";

import {
    HudTicketStore
} from "../../apps/gateway/dist/auth/hud-ticket-store.js";

let currentTime = 1_000_000;

const store = new HudTicketStore(
    60_000,
    () => currentTime
);

const identity = {
    recipientId: "hud-a",
    streamerId: "streamer-123"
};

// Gültiges Ticket
const ticket = store.issue(identity);

assert.equal(typeof ticket, "string");
assert.ok(ticket.length >= 40);

assert.deepEqual(store.consume(ticket), identity);

console.log("PASS - Gültiges Ticket akzeptiert.");

// Wiederverwendung
assert.equal(store.consume(ticket), null);

console.log("PASS - Ticket-Replay verhindert.");

// Unbekanntes Ticket
assert.equal(store.consume("unknown-ticket"), null);

console.log("PASS - Unbekanntes Ticket abgelehnt.");

// Abgelaufenes Ticket
const expiringTicket = store.issue(identity);

currentTime += 60_000;

assert.equal(store.consume(expiringTicket), null);

console.log("PASS - Abgelaufenes Ticket abgelehnt.");

// Identität wird serverseitig gebunden
const identityTicket = store.issue({
    recipientId: "hud-b",
    streamerId: "streamer-456"
});

assert.deepEqual(store.consume(identityTicket), {
    recipientId: "hud-b",
    streamerId: "streamer-456"
});

console.log("PASS - Serverseitige Identitätsbindung.");

// Tickets müssen unterschiedlich sein
const first = store.issue(identity);
const second = store.issue(identity);

assert.notEqual(first, second);

console.log("PASS - Kryptografisch unterschiedliche Tickets.");

// Cleanup
currentTime += 60_000;

assert.equal(store.cleanupExpired(), 2);
assert.equal(store.consume(first), null);
assert.equal(store.consume(second), null);

console.log("PASS - Abgelaufene Tickets bereinigt.");

console.log("PASS - HUD-Ticketverwaltung vollständig getestet.");
