const { DatabaseSync } = require("node:sqlite");

const db = new DatabaseSync("./data/gateway.sqlite", {
    readOnly: true
});

try {
    const result = db.prepare(`
        SELECT
            COUNT(*) AS total,
            COUNT(*) FILTER (
                WHERE delivery_status = 'pending'
            ) AS pending
        FROM incoming_chat_messages
    `).get();

    console.log("Gespeicherte Nachrichten:", result.total);
    console.log("Ausstehende Nachrichten:", result.pending);
} finally {
    db.close();
}
