export const OWNER_LANDING_HTML = `<!doctype html>
<html lang="de">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#111114">
    <title>HKC StreamConnect – Twitch-Chat für deinen Stream</title>
    <link rel="stylesheet" href="/assets/portal.css">
    <script src="/assets/portal.js" defer></script>
</head>
<body data-page="landing">
    <header class="topbar">
        <a class="brand" href="/" aria-label="HKC StreamConnect Startseite">
            <span class="brand-mark" aria-hidden="true">HKC</span>
            <span>StreamConnect</span>
        </a>
        <a class="button button-twitch button-small" href="/auth/twitch/start">
            <span class="twitch-mark" aria-hidden="true">T</span>
            Mit Twitch anmelden
        </a>
    </header>
    <main>
        <section class="hero">
            <div class="hero-copy">
                <p class="eyebrow"><span class="live-dot"></span> DEIN STREAM. DEIN CHAT.</p>
                <h1>Dein Twitch-Chat.<br><span>Direkt im Spiel.</span></h1>
                <p class="lead">HKC StreamConnect verbindet deinen Twitch-Chat sicher mit dem HUD in 7 Days to Die. Melde dich an, autorisiere den Chat und verwalte deinen Kanal selbst.</p>
                <a class="button button-twitch" href="/auth/twitch/start">
                    <span class="twitch-mark" aria-hidden="true">T</span>
                    Mit Twitch anmelden
                    <span aria-hidden="true">→</span>
                </a>
                <p class="hint">Sicherer Login über Twitch. Dein Kanal bleibt zunächst privat.</p>
            </div>
            <div class="hero-card" aria-label="So funktioniert StreamConnect">
                <div class="card-top"><span class="signal"></span><span class="signal"></span><span class="signal"></span><span class="card-label">STREAMCONNECT / SO GEHT'S</span></div>
                <div class="chat-line chat-system"><span class="chat-icon">01</span><span><b>Twitch-Anmeldung</b><small>Deine Identität wird verifiziert</small></span></div>
                <div class="chat-line"><span class="chat-avatar avatar-red">02</span><span><b>Chat autorisieren</b><small>Du erteilst die Berechtigung bei Twitch</small></span></div>
                <div class="chat-line"><span class="chat-avatar avatar-purple">03</span><span><b>Verbindung verwalten</b><small>Status und Freigabe im Dashboard</small></span></div>
                <div class="card-footer"><span class="live-dot"></span> DU BEHÄLTST DIE KONTROLLE</div>
            </div>
        </section>
        <section class="features">
            <div><span class="feature-number">01</span><h2>Einmal anmelden</h2><p>Deine Twitch-Identität wird sicher verifiziert. Dein Kanal wird automatisch registriert.</p></div>
            <div><span class="feature-number">02</span><h2>Chat autorisieren</h2><p>Erteile die benötigte Chat-Berechtigung separat und bestätige sie direkt bei Twitch.</p></div>
            <div><span class="feature-number">03</span><h2>Selbst verwalten</h2><p>Prüfe den Verbindungsstatus, trenne den Chat oder ändere die öffentliche Freigabe jederzeit.</p></div>
        </section>
        <section class="privacy-note"><span class="privacy-icon" aria-hidden="true">◆</span><p><strong>Privat, bis du es änderst.</strong> Neue Kanäle sind nicht öffentlich. Zugangsdaten bleiben serverseitig und werden verschlüsselt gespeichert.</p></section>
    </main>
    <footer><span>HKC StreamConnect</span><span>Für Creator entwickelt. Von dir kontrolliert.</span></footer>
</body>
</html>`;

export const OWNER_DASHBOARD_HTML = `<!doctype html>
<html lang="de">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#111114">
    <title>Creator-Dashboard – HKC StreamConnect</title>
    <link rel="stylesheet" href="/assets/portal.css">
    <script src="/assets/portal.js" defer></script>
</head>
<body data-page="dashboard">
    <header class="topbar">
        <a class="brand" href="/" aria-label="HKC StreamConnect Startseite">
            <span class="brand-mark" aria-hidden="true">HKC</span>
            <span>StreamConnect</span>
        </a>
        <button class="button button-quiet button-small" id="logout" type="button">Abmelden</button>
    </header>
    <main class="dashboard">
        <section class="dashboard-heading">
            <p class="eyebrow"><span class="live-dot"></span> CREATOR-DASHBOARD</p>
            <h1>Willkommen, <span id="creator-name">Creator</span></h1>
            <p class="lead">Dein Kanal und deine Chat-Verbindung an einem Ort.</p>
        </section>
        <p id="portal-message" class="notice" role="status" aria-live="polite" hidden></p>
        <section class="dashboard-grid" aria-label="Kanalverwaltung">
            <article class="panel channel-panel">
                <div class="panel-heading"><div><p class="eyebrow">DEIN TWITCH-KANAL</p><h2 id="channel-name">Wird geladen …</h2><p class="muted" id="channel-login"></p></div><span class="twitch-pill"><span class="twitch-mark" aria-hidden="true">T</span> TWITCH</span></div>
                <dl class="status-list">
                    <div><dt>Kanalregistrierung</dt><dd id="registration-status" class="status-value">Wird geprüft …</dd></div>
                    <div><dt>Chat-Autorisierung</dt><dd id="chat-status" class="status-value">Wird geprüft …</dd></div>
                    <div><dt>EventSub-Verbindung</dt><dd id="eventsub-status" class="status-value">Wird geprüft …</dd></div>
                </dl>
                <div class="button-row">
                    <button class="button button-twitch" id="authorize-chat" type="button">Chat mit Twitch autorisieren</button>
                    <button class="button button-danger-outline" id="disconnect-chat" type="button">Chat-Autorisierung trennen</button>
                </div>
            </article>
            <article class="panel publication-panel">
                <p class="eyebrow">KANALFREIGABE</p>
                <h2>Öffentliche Sichtbarkeit</h2>
                <p class="muted">Wenn aktiviert, kann dein Kanal im StreamConnect-Client ausgewählt werden. Eine gültige Chat-Autorisierung ist erforderlich.</p>
                <label class="toggle-row" for="publication-toggle">
                    <span><strong id="publication-label">Privat</strong><small id="publication-description">Dein Kanal ist nicht öffentlich gelistet.</small></span>
                    <input id="publication-toggle" type="checkbox" disabled>
                    <span class="toggle" aria-hidden="true"></span>
                </label>
            </article>
        </section>
        <section class="security-footnote"><span aria-hidden="true">◆</span><p>Deine Twitch-Tokens und internen Verbindungsdaten werden niemals an diese Seite ausgegeben.</p></section>
    </main>
    <footer><span>HKC StreamConnect</span><a href="/">Zur Startseite</a></footer>
</body>
</html>`;

export const OWNER_PORTAL_CSS = `:root{color-scheme:dark;--bg:#111114;--panel:#19191e;--panel-soft:#202026;--text:#f7f5f5;--muted:#a5a2aa;--red:#ed3038;--red-bright:#ff454d;--line:#303037;--purple:#9147ff;font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(ellipse at 75% 4%,rgba(237,48,56,.12),transparent 34%),var(--bg);color:var(--text)}a{color:inherit;text-decoration:none}.topbar,footer{width:min(1120px,calc(100% - 48px));margin:auto;display:flex;align-items:center;justify-content:space-between}.topbar{height:82px;border-bottom:1px solid rgba(255,255,255,.07)}.brand{display:flex;align-items:center;gap:12px;font-weight:760;letter-spacing:-.03em}.brand-mark{display:grid;place-items:center;width:40px;height:34px;background:var(--red);clip-path:polygon(0 0,100% 0,87% 100%,0 100%);font-size:12px;font-weight:900;letter-spacing:.04em}.button{min-height:48px;padding:0 20px;display:inline-flex;align-items:center;justify-content:center;gap:11px;border:1px solid transparent;border-radius:9px;font:inherit;font-weight:720;cursor:pointer;transition:background .16s ease,border-color .16s ease,transform .16s ease}.button:hover:not(:disabled){transform:translateY(-1px)}.button:focus-visible,input:focus-visible{outline:3px solid #ff8990;outline-offset:3px}.button-small{min-height:40px;padding:0 15px;font-size:13px}.button-twitch{background:var(--purple);color:white}.button-twitch:hover:not(:disabled){background:#a568ff}.twitch-mark{width:21px;height:21px;display:grid;place-items:center;background:#fff;color:var(--purple);border-radius:5px;font-weight:950;font-size:14px}.button-quiet{background:transparent;color:var(--muted);border-color:var(--line)}.button-quiet:hover:not(:disabled){color:white;border-color:#62616a}.button-danger-outline{background:transparent;color:#ff868b;border-color:#74383d}.button-danger-outline:hover:not(:disabled){background:#321d20}.button:disabled{opacity:.52;cursor:not-allowed}.hero{width:min(1120px,calc(100% - 48px));margin:70px auto 80px;display:grid;grid-template-columns:1.04fr .96fr;align-items:center;gap:70px}.eyebrow{margin:0 0 17px;color:#ff646b;font-size:11px;font-weight:800;letter-spacing:.17em}.live-dot,.signal{display:inline-block;width:8px;height:8px;margin-right:8px;border-radius:50%;background:var(--red);box-shadow:0 0 14px rgba(237,48,56,.8)}h1{margin:0;font-size:clamp(42px,5.6vw,67px);line-height:1.02;letter-spacing:-.055em}h1 span{color:var(--red-bright)}.lead{max-width:570px;margin:22px 0 27px;color:#bbb8c0;font-size:17px;line-height:1.65}.hint{margin-top:14px;color:var(--muted);font-size:12px}.hero-card{padding:21px 23px 17px;border:1px solid #38373e;border-radius:16px;background:linear-gradient(145deg,#222127,#17171b 72%);box-shadow:0 25px 80px #0007;transform:rotate(1deg)}.card-top{display:flex;align-items:center;height:23px;margin-bottom:24px}.signal{width:7px;height:7px;margin:0 5px 0 0;background:#55525a;box-shadow:none}.signal:first-child{background:var(--red)}.card-label{margin-left:auto;color:#77747c;font-size:9px;letter-spacing:.16em}.chat-line{display:flex;align-items:center;gap:13px;padding:16px 3px;border-bottom:1px solid #303037;font-size:13px}.chat-line b,.chat-line small{display:block}.chat-line b{font-size:13px}.chat-line small{margin-top:5px;color:var(--muted);font-size:11px}.chat-system{color:#d8d5dc}.chat-icon,.chat-avatar{display:grid;place-items:center;flex:none;width:34px;height:34px;border-radius:10px;font-size:10px;font-weight:900}.chat-icon{background:#332124;color:#ff6269}.avatar-red{background:#49272a}.avatar-purple{background:#382b4b}.chat-time{margin-left:auto;color:#77747c;font-size:9px;letter-spacing:.12em}.chat-check{margin-left:auto;color:#70db9a;font-size:18px}.card-footer{padding-top:18px;color:#a6a2aa;font-size:9px;letter-spacing:.13em}.features{width:min(1120px,calc(100% - 48px));margin:0 auto 55px;display:grid;grid-template-columns:repeat(3,1fr);gap:30px}.features>div{padding:24px 23px;border-top:1px solid var(--line);background:linear-gradient(180deg,#ffffff06,transparent)}.feature-number{color:var(--red-bright);font-size:11px;font-weight:800;letter-spacing:.13em}.features h2,.panel h2{margin:12px 0 8px;font-size:18px;letter-spacing:-.02em}.features p,.privacy-note p{margin:0;color:var(--muted);font-size:13px;line-height:1.65}.privacy-note{width:min(1120px,calc(100% - 48px));margin:0 auto 60px;padding:17px 20px;display:flex;align-items:center;gap:14px;border:1px solid #3c3033;border-radius:10px;background:#1a171a}.privacy-icon{color:#ff646b}.privacy-note strong{color:#eee}.privacy-note p{font-size:12px}footer{min-height:70px;border-top:1px solid rgba(255,255,255,.07);color:#77747c;font-size:11px}.dashboard{width:min(1120px,calc(100% - 48px));margin:58px auto 74px}.dashboard-heading{margin-bottom:31px}.dashboard-heading h1{font-size:clamp(34px,4.7vw,50px)}.dashboard-heading h1 span{color:var(--red-bright)}.dashboard-heading .lead{margin:13px 0 0;font-size:15px}.dashboard-grid{display:grid;grid-template-columns:1.25fr .75fr;gap:18px}.panel{padding:25px;border:1px solid var(--line);border-radius:13px;background:linear-gradient(145deg,#1d1d23,#17171b)}.panel-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:15px}.panel-heading .eyebrow,.publication-panel .eyebrow{margin-bottom:9px}.panel h2{font-size:21px}.panel-heading h2{margin-top:0;font-size:24px}.muted{color:var(--muted);font-size:13px;line-height:1.6}.panel-heading .muted{margin:7px 0 0}.twitch-pill{display:flex;align-items:center;gap:7px;padding:7px 10px;border:1px solid #4a3a61;border-radius:99px;color:#d9c7ff;font-size:9px;font-weight:800;letter-spacing:.12em}.twitch-pill .twitch-mark{width:17px;height:17px;font-size:11px}.status-list{margin:26px 0 23px;border-top:1px solid var(--line)}.status-list>div{display:flex;justify-content:space-between;gap:15px;padding:13px 0;border-bottom:1px solid var(--line)}.status-list dt{color:#c6c2ca;font-size:12px}.status-value{margin:0;color:#a6a2aa;font-size:12px;font-weight:700;text-align:right}.status-value.is-good{color:#75d99b}.status-value.is-bad{color:#ff858a}.status-value.is-waiting{color:#f2c56c}.button-row{display:flex;flex-wrap:wrap;gap:10px}.button-row .button{font-size:12px}.publication-panel h2{margin-top:0}.publication-panel>.muted{margin:0 0 25px}.toggle-row{position:relative;display:flex;align-items:center;justify-content:space-between;gap:15px;padding:16px;border:1px solid var(--line);border-radius:10px;background:#ffffff04;cursor:pointer}.toggle-row strong,.toggle-row small{display:block}.toggle-row strong{font-size:13px}.toggle-row small{max-width:210px;margin-top:5px;color:var(--muted);font-size:11px;line-height:1.5}.toggle-row input{position:absolute;right:15px;width:42px;height:24px;opacity:0;cursor:pointer}.toggle{position:relative;flex:none;width:42px;height:24px;border-radius:99px;background:#45434a;transition:background .18s ease}.toggle:after{position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;content:"";transition:transform .18s ease}.toggle-row input:checked+.toggle{background:var(--red)}.toggle-row input:checked+.toggle:after{transform:translateX(18px)}.toggle-row input:disabled{cursor:not-allowed}.toggle-row:has(input:disabled){cursor:not-allowed;opacity:.65}.notice{margin:0 0 18px;padding:12px 15px;border:1px solid #684448;border-radius:8px;background:#281a1c;color:#ffd9db;font-size:13px;line-height:1.5}.notice[hidden]{display:none}.notice.success{border-color:#31583d;background:#17231b;color:#b9f1c7}.security-footnote{display:flex;gap:11px;margin-top:23px;color:#77747c;font-size:11px;line-height:1.5}.security-footnote span{color:var(--red)}.security-footnote p{margin:0}@media(max-width:800px){.hero{grid-template-columns:1fr;gap:36px;margin-top:52px}.hero-card{max-width:580px}.dashboard-grid{grid-template-columns:1fr}.features{gap:12px}.features>div{padding:18px 14px}}@media(max-width:560px){.topbar,footer,.hero,.features,.privacy-note,.dashboard{width:calc(100% - 32px)}.topbar{height:68px}.brand{gap:8px;font-size:13px}.brand-mark{width:34px;height:29px;font-size:10px}.topbar .button{padding:0 11px;font-size:11px}.hero{margin-top:43px;margin-bottom:55px}.hero h1{font-size:43px}.lead{font-size:15px}.hero .button{width:100%}.hero-card{padding:16px}.features{grid-template-columns:1fr;margin-bottom:35px}.features>div{padding:17px 14px}.privacy-note{margin-bottom:40px}.dashboard{margin-top:39px}.dashboard-heading h1{font-size:35px}.panel{padding:19px 16px}.panel-heading h2{font-size:20px}.panel-heading{gap:8px}.twitch-pill{padding:6px 7px;font-size:8px}.button-row{flex-direction:column}.button-row .button{width:100%}.status-list>div{gap:8px}.status-list dt,.status-value{font-size:11px}footer{min-height:62px;font-size:10px}}@media(prefers-reduced-motion:reduce){*,*::before,*::after{scroll-behavior:auto!important;transition:none!important}}`;

export const OWNER_PORTAL_JS = `(() => {
    const page = document.body.dataset.page;
    if (page !== "dashboard") return;

    const message = document.getElementById("portal-message");
    const logout = document.getElementById("logout");
    const authorize = document.getElementById("authorize-chat");
    const disconnect = document.getElementById("disconnect-chat");
    const publication = document.getElementById("publication-toggle");
    let current = null;
    let busy = false;

    function showMessage(text, success = false) {
        message.textContent = text;
        message.classList.toggle("success", success);
        message.hidden = false;
    }

    async function api(path, options = {}) {
        const headers = new Headers(options.headers || {});
        if (options.method === "POST") {
            headers.set("Content-Type", "application/json");
            headers.set("X-HKC-Owner-Action", "1");
        }
        const response = await fetch(path, {
            ...options,
            headers,
            credentials: "same-origin",
            cache: "no-store",
            redirect: "error"
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
            const error = new Error(body.error || "Die Anfrage ist fehlgeschlagen.");
            error.status = response.status;
            throw error;
        }
        return body;
    }

    function updateStatus(element, text, state) {
        element.textContent = text;
        element.classList.remove("is-good", "is-bad", "is-waiting");
        if (state) element.classList.add("is-" + state);
    }

    function render(data) {
        current = data;
        document.getElementById("creator-name").textContent =
            data.identity.displayName || data.identity.login;
        document.getElementById("channel-name").textContent =
            data.channel ? data.channel.displayName : "Kanal nicht registriert";
        document.getElementById("channel-login").textContent =
            data.channel ? "@" + data.channel.channelLogin : "";

        updateStatus(
            document.getElementById("registration-status"),
            data.channel ? "Registriert" : "Nicht registriert",
            data.channel ? "good" : "bad"
        );

        const authorized = data.chatAuthorization.authorized;
        updateStatus(
            document.getElementById("chat-status"),
            authorized === true ? "Autorisiert" :
                authorized === false ? "Nicht autorisiert, abgelaufen oder widerrufen" :
                    "Status nicht verfügbar",
            authorized === true ? "good" :
                authorized === false ? "bad" : "waiting"
        );

        const connected = data.chatAuthorization.eventSubConnected;
        updateStatus(
            document.getElementById("eventsub-status"),
            connected === true ? "Verbunden" :
                connected === false ? "Nicht verbunden" :
                    "Status nicht verfügbar",
            connected === true ? "good" :
                connected === false ? "bad" : "waiting"
        );

        const isPublic = data.channel?.isPublic === true;
        document.getElementById("publication-label").textContent =
            isPublic ? "Öffentlich" : "Privat";
        document.getElementById("publication-description").textContent =
            isPublic ? "Dein Kanal ist öffentlich gelistet." :
                "Dein Kanal ist nicht öffentlich gelistet.";
        publication.checked = isPublic;
        publication.disabled =
            !data.channel ||
            (!isPublic && authorized !== true) ||
            busy;
        authorize.disabled = busy || !data.channel;
        authorize.textContent = authorized === true ?
            "Twitch-Autorisierung erneuern" :
            "Chat mit Twitch autorisieren";
        disconnect.disabled = busy || authorized !== true;
        logout.disabled = busy;
    }

    async function refresh() {
        try {
            render(await api("/api/owner/me"));
        } catch (error) {
            if (error.status === 401) {
                window.location.replace("/");
                return;
            }
            showMessage("Der Kanalstatus konnte nicht sicher vom Server abgerufen werden.");
        }
    }

    async function action(work, successText) {
        if (busy) return;
        busy = true;
        if (current) render(current);
        message.hidden = true;
        try {
            await work();
            if (successText) showMessage(successText, true);
        } catch (error) {
            showMessage(error.message || "Die Aktion ist fehlgeschlagen.");
        } finally {
            busy = false;
            await refresh();
        }
    }

    authorize.addEventListener("click", () => action(async () => {
        const result = await api("/api/owner/chat-authorization", {
            method: "POST",
            body: "{}"
        });
        const target = new URL(result.authorizationUrl);
        if (target.origin !== "https://id.twitch.tv" ||
            target.pathname !== "/oauth2/authorize") {
            throw new Error("Ungültiges Twitch-Autorisierungsziel.");
        }
        window.location.assign(target.toString());
    }));

    disconnect.addEventListener("click", () => {
        if (!window.confirm("Chat-Autorisierung wirklich trennen?")) return;
        return action(async () => {
            await api("/api/owner/chat-authorization/disconnect", {
                method: "POST",
                body: "{}"
            });
        }, "Chat-Autorisierung wurde serverseitig getrennt.");
    });

    publication.addEventListener("change", () => {
        const requested = publication.checked;
        return action(async () => {
            await api("/api/owner/channel/publication", {
                method: "POST",
                body: JSON.stringify({ isPublic: requested })
            });
        }, requested ? "Kanal wurde öffentlich freigegeben." :
            "Kanal wurde auf privat gesetzt.");
    });

    logout.addEventListener("click", () => action(async () => {
        await api("/api/owner/logout", {
            method: "POST",
            body: "{}"
        });
        window.location.replace("/");
    }));

    void refresh();
    window.setInterval(() => {
        if (!busy && document.visibilityState === "visible") void refresh();
    }, 30000);
})();`;
