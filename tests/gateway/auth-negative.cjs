const WebSocket = require("ws");

async function test(name, authorization) {
    return new Promise((resolve) => {
        const options = {
            handshakeTimeout: 3000,
            ...(authorization
                ? { headers: { Authorization: authorization } }
                : {})
        };

        const ws = new WebSocket(
            "ws://127.0.0.1:3002",
            options
        );

        let finished = false;

        function finish(result) {
            if (finished) return;
            finished = true;
            ws.terminate();
            console.log(`${name}: ${result}`);
            resolve();
        }

        ws.on("unexpected-response", (_request, response) => {
            finish(
                response.statusCode === 401
                    ? "PASS - HTTP 401"
                    : `FAIL - HTTP ${response.statusCode}`
            );
        });

        ws.on("open", () => {
            finish("FAIL - Verbindung akzeptiert");
        });

        ws.on("error", (error) => {
            finish(`ERROR - ${error.message}`);
        });
    });
}

(async () => {
    await test("Ohne Authentifizierung", null);
    await test("Falsches Secret", "Bearer invalid-secret");
})();
