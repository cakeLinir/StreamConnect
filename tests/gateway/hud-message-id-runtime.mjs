import assert from "node:assert/strict";

import {
    createHudMessageId
} from "../../apps/gateway/dist/messaging/hud-message-id.js";

const first = createHudMessageId("hud-a", "event-001");

assert.match(
    first,
    /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
);

console.log("PASS - Gültige UUIDv8 erzeugt.");

assert.equal(
    first,
    createHudMessageId("hud-a", "event-001")
);

console.log("PASS - Nachrichten-ID bleibt stabil.");

assert.notEqual(
    first,
    createHudMessageId("hud-b", "event-001")
);

console.log("PASS - Empfänger erhalten unterschiedliche IDs.");

assert.notEqual(
    first,
    createHudMessageId("hud-a", "event-002")
);

console.log("PASS - Unterschiedliche Events bleiben getrennt.");

assert.throws(
    () => createHudMessageId("", "event-001")
);

console.log("PASS - Leerer Empfänger abgelehnt.");

console.log("PASS - HUD-Nachrichten-ID-Vertrag bestanden.");
