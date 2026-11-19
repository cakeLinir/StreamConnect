import assert from "node:assert/strict";

import {
    HudAckTracker
} from "../../apps/gateway/dist/messaging/hud-ack-tracker.js";

const sessionA = new HudAckTracker();
const sessionB = new HudAckTracker();

const message = {
    recipientId: "hud-a",
    eventSubMessageId: "event-001",
    protocolMessageId: "protocol-001"
};

assert.equal(sessionA.track(message), true);
console.log("PASS - Nachricht für Sitzung A registriert.");

assert.equal(sessionA.track(message), false);
console.log("PASS - Doppelte Registrierung verhindert.");

assert.equal(
    sessionA.get("protocol-001", "hud-a")
        ?.eventSubMessageId,
    "event-001"
);
console.log("PASS - Gültige ACK-Zuordnung gefunden.");

assert.equal(
    sessionA.get("protocol-001", "hud-b"),
    null
);
console.log("PASS - Fremder Empfänger abgelehnt.");

assert.equal(
    sessionB.get("protocol-001", "hud-a"),
    null
);
console.log("PASS - Sitzungen voneinander isoliert.");

assert.equal(
    sessionA.remove("protocol-001", "hud-a"),
    true
);

assert.equal(
    sessionA.remove("protocol-001", "hud-a"),
    false
);
console.log("PASS - Doppelte Entfernung verhindert.");

sessionA.track(message);
sessionA.clear();

assert.equal(sessionA.size(), 0);
console.log("PASS - Sitzungsspeicher bereinigt.");

console.log("PASS - HUD-ACK-Tracker bestanden.");
