const { DatabaseSync } = require("node:sqlite");

const db = new DatabaseSync("./data/gateway.sqlite", {
    readOnly: true
});

try {
    const rows = db.prepare(`
        SELECT
            eventsub_message_id AS eventSubMessageId,
            protocol_message_id AS protocolMessageId,
            payload_json AS payloadJson,
            received_at AS receivedAt,
            delivery_status AS deliveryStatus
        FROM incoming_chat_messages
        WHERE delivery_status = 'pending'
        ORDER BY received_at ASC, eventsub_message_id ASC
        LIMIT ?
    `).all(100);

    console.log("Queue-Einträge:", rows.length);

    let valid = 0;

    for (const row of rows) {
        const message = JSON.parse(row.payloadJson);

        if (
            typeof message.twitchMessageId !== "string" ||
            typeof message.channel?.id !== "string" ||
            typeof message.author?.id !== "string" ||
            typeof message.text !== "string"
        ) {
            throw new Error(
                `Ungültiger Datensatz: ${row.eventSubMessageId}`
            );
        }

        console.log(
            `[QUEUE] ${row.eventSubMessageId} | ` +
            `${message.channel.login} | ` +
            `${message.author.displayName}: ${message.text}`
        );

        valid++;
    }

    const pending = db.prepare(`
        SELECT COUNT(*) AS count
        FROM incoming_chat_messages
        WHERE delivery_status = 'pending'
    `).get().count;

    if (valid !== rows.length || pending < valid) {
        throw new Error("Queue-Prüfung fehlgeschlagen.");
    }

    console.log(
        `PASS - ${valid} Nachrichten gelesen, ` +
        `${pending} weiterhin pending.`
    );
} catch (error) {
    console.error("FAIL -", error.message);
    process.exitCode = 1;
} finally {
    db.close();
}
