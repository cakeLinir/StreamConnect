import {
    CANDIDATE_VERSION,
    METADATA_PATH,
    RELEASE_VERSION,
    SUPPORTED_GAME_VERSION,
    type ReleasePreview
} from "./public-release.js";

export const PRODUCT_PATH = "/assets/product";

const CHANGELOG = [
    "Kostenlose Geräteanmeldung und Zugriff auf öffentlich freigegebene Twitch-Kanäle.",
    "Stabilere HUD-Zustellung und begrenzte Diagnosewarteschlange im Client.",
    "Produktseite mit Installationshinweisen und SHA-256-Prüfsumme für den Client-Download."
];

function escapeHtml(value: string): string {
    return value.replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

export function renderProductPage(
    release: ReleasePreview["metadata"] | undefined,
    signedIn: boolean
): string {
    const download = release ? `
            <a class="button button-download" href="${release.downloadPath}">Client-ZIP kostenlos herunterladen</a>
            <dl class="release-details">
                <div><dt>Datei</dt><dd>${release.fileName}</dd></div>
                <div><dt>Größe</dt><dd>${release.sizeBytes.toLocaleString("de-DE")} Bytes</dd></div>
                <div><dt>SHA-256</dt><dd><code>${release.sha256}</code></dd></div>
            </dl>
            <a href="${METADATA_PATH}">Release-Metadaten (JSON)</a>` : `
            <button class="button button-download" type="button" disabled aria-disabled="true">
    Client herunterladen
</button>
<p class="muted" role="note">
    Der öffentliche Download ist vorübergehend deaktiviert.
    HKC StreamConnect befindet sich aktuell in einer geschlossenen Beta.
    Ausgewählte Tester erhalten das Clientpaket direkt vom Entwickler.
    Der kostenlose Download wartet auf die Betreiberfreigabe.
</p>
<p class="muted">Private Beta: 0.1.0-beta.4 RC.3</p>`;
    const changelog = (release?.changelog ?? CHANGELOG)
        .map(entry => `<li>${escapeHtml(entry)}</li>`)
        .join("");

    return `<!doctype html>
<html lang="de">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#111114">
    <title>HKC StreamConnect – Twitch-Chat in 7 Days to Die</title>
    <link rel="stylesheet" href="/assets/portal.css">
</head>
<body class="product">
    <header class="topbar">
        <a class="brand" href="${PRODUCT_PATH}" aria-label="HKC StreamConnect Produktseite">
            <span class="brand-mark" aria-hidden="true">HKC</span>
            <span>StreamConnect</span>
        </a>
        <a class="button button-twitch button-small" href="${signedIn ? "/dashboard" : "/auth/twitch/start"}">Creator-Dashboard</a>
    </header>
    <main>
        <section class="hero">
            <div>
                <p class="eyebrow">KOSTENLOSE COMMUNITY EDITION</p>
                <h1>Twitch-Chat<br><span>direkt im Spiel.</span></h1>
                <p class="lead">Mit HKC StreamConnect liest du Twitch-Chat im HUD von 7 Days to Die. Wähle einen öffentlichen Kanal und passe die Anzeige und Filter an dein Spiel an.</p>
                <nav class="product-links" aria-label="Auf dieser Seite">
                    <a href="#installation">Installation</a>
                    <a href="#changelog">Changelog</a>
                    <a href="#support">Support</a>
                </nav>
            </div>
            <section class="panel product-download" aria-labelledby="download-heading">
                <h2 id="download-heading">Client für Windows</h2>
                <p class="release-status">${CANDIDATE_VERSION} · Release Candidate</p>
                <p class="muted">Zielrelease ${RELEASE_VERSION} · ${SUPPORTED_GAME_VERSION}<br>Easy Anti-Cheat (EAC) muss deaktiviert sein.</p>
                ${download}
            </section>
        </section>
        <div class="product-sections">
            <section class="panel" id="installation">
                <h2>Installation</h2>
                <ol>
                    <li>Beende das Spiel und entpacke das Client-ZIP.</li>
                    <li>Kopiere den Ordner <code>HKC_StreamConnect</code> in den Ordner <code>Mods</code> des Spiels.</li>
                    <li>Starte das Spiel mit deaktiviertem EAC. Der Client registriert das Gerät automatisch.</li>
                    <li>Öffne das StreamConnect-Menü mit <kbd>F8</kbd>, wähle einen öffentlichen Twitch-Kanal und passe HUD und Filter an.</li>
                </ol>
                <p>Für einen eigenen Kanal kannst du dich im Creator-Dashboard mit Twitch anmelden, den Chat autorisieren und die Sichtbarkeit freigeben.</p>
                <p>Für das Update von Beta.3 ersetzt du die Mod-Dateien. Behalte deine Geräte-Credentials und persönlichen Einstellungen. Die ausführlichen Anleitungen liegen dem ZIP bei.</p>
            </section>
            <section class="panel" id="changelog">
                <h2>Changelog für ${RELEASE_VERSION}</h2>
                <ul>${changelog}</ul>
                <h3>Bekannte Einschränkungen</h3>
                <p>Geprüfte Spielreferenzen sind auf die angegebene Version beschränkt. Die integrierte Abnahme des Release Candidate steht aus.</p>
            </section>
            <section class="panel" id="support">
                <h2>Support und Bezugsquelle</h2>
                <p>Autorisierte Bezugsquellen sind die StreamConnect-Website und freigegebene Dateianhänge im offiziellen <a href="https://discord.hundekuchenlive.de">Discord</a>. Support ist per <a href="mailto:business@hundekuchenlive.de">E-Mail</a> und im offiziellen Discord erreichbar.</p>
                <p>Halte bei einer Anfrage Client- und Spielversion sowie eine kurze Fehlerbeschreibung bereit. Geräte-Credentials und Twitch-Tokens gehören nicht in eine Support-Anfrage.</p>
            </section>
            <section class="panel" id="rechtliches">
                <h2>Rechtliche Informationen</h2>
                <p>HKC StreamConnect ist dauerhaft kostenlos und proprietär. Downloads sind über autorisierte Bezugsquellen vorgesehen.</p>
                <p>Betreiber ist Hundekuchenlive (Justin Barth). Für Datenschutzanfragen steht <a href="mailto:privacy@hundekuchenlive.de">privacy@hundekuchenlive.de</a> zur Verfügung. Die Entwürfe für Nutzungsbedingungen und Datenschutz liegen dem ZIP bei. Ihre rechtliche Freigabe steht aus.</p>
            </section>
        </div>
    </main>
    <footer><span>HKC StreamConnect</span><a href="#rechtliches">Rechtliche Informationen</a></footer>
</body>
</html>`;
}

export const PRODUCT_PORTAL_CSS = `
button.button-download:disabled {
    opacity: .48;
    cursor: not-allowed;
    pointer-events: none;
    filter: grayscale(.7);
}

.product .hero { gap: 48px; margin-bottom: 40px; }
.product-links, .topbar-actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.product-links { gap: 18px; }
.product-links a, .product-download > a:not(.button), .product footer a {
    text-decoration: underline;
    text-underline-offset: 4px;
}
.product a:focus-visible { outline: 3px solid #ff8990; outline-offset: 3px; }
.product .product-download { min-width: 0; }
.product-download h2, .product-sections h2 { margin-top: 0; }
.release-status { margin: 13px 0 0; color: #ff8990; font-weight: 700; }
.button-download { margin-top: 8px; background: #b3262d; color: white; }
.button-download:hover { background: #c12e35; }
.release-details { margin: 19px 0; font-size: 13px; }
.release-details div { border-top: 1px solid var(--line); padding: 8px 0; }
.release-details dt { color: var(--muted); }
.release-details dd { margin: 3px 0 0; overflow-wrap: anywhere; }
.product-download > a:not(.button) { font-size: 13px; }
.product-sections {
    width: min(1120px, calc(100% - 48px));
    margin: 0 auto 55px;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
    gap: 18px;
    color: #bbb8c0;
    line-height: 1.6;
}
.product-sections h2, .product-sections h3 { color: var(--text); }
.product-sections h3 { font-size: 1rem; }
.product-sections ol, .product-sections ul { padding-left: 23px; }
.product-sections li + li { margin-top: 5px; }
.product-sections p:last-child { margin-bottom: 0; }
@media (max-width: 800px) {
    .product .hero { gap: 30px; }
    .product-sections { grid-template-columns: 1fr; }
}
@media (max-width: 560px) {
    .product-sections { width: calc(100% - 32px); }
}
`;
