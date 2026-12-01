import { PRODUCT_PATH } from "./product-portal.js";

export const OWNER_DASHBOARD_HTML = `<!doctype html>
<html lang="de">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="theme-color" content="#151311">
    <title>Creator-Dashboard – HKC StreamConnect</title>
    <link rel="stylesheet" href="/assets/portal.css">
    <script src="/assets/portal.js" defer></script>
</head>
<body data-page="dashboard">

<div class="cc-background" aria-hidden="true"></div>

<div class="cc-shell">

    <aside class="cc-sidebar">
        <a class="cc-brand" href="#overview">
            <span class="cc-brand-mark">HKC</span>
            <strong>STREAMCONNECT</strong>
            <small>SURVIVOR CONTROL</small>
        </a>

        <div class="cc-divider"></div>

        <p class="cc-nav-caption">KOMMANDOZENTRALE</p>

        <nav class="cc-navigation" aria-label="Hauptnavigation">
            <a href="#overview" data-nav="overview" aria-current="page">
                <span class="cc-nav-icon" aria-hidden="true">01</span>
                Übersicht
            </a>
            <a href="#channel" data-nav="channel">
                <span class="cc-nav-icon" aria-hidden="true">02</span>
                Twitch-Kanal
            </a>
            <a href="#devices" data-nav="devices">
                <span class="cc-nav-icon" aria-hidden="true">03</span>
                Meine Geräte
            </a>
            <a href="#privacy" data-nav="privacy">
                <span class="cc-nav-icon" aria-hidden="true">04</span>
                Datenschutz
            </a>
            <a href="#downloads" data-nav="downloads">
                <span class="cc-nav-icon" aria-hidden="true">05</span>
                Downloads
            </a>
            <a href="#support" data-nav="support">
                <span class="cc-nav-icon" aria-hidden="true">06</span>
                Hilfe &amp; Support
            </a>
        </nav>

        <div class="cc-sidebar-bottom">

            <div class="cc-account">
                <span class="cc-avatar" id="account-avatar" aria-hidden="true">HKC</span>
                <div>
                    <small>ANGEMELDETER CREATOR</small>
                    <strong id="creator-name">Wird geladen …</strong>
                </div>
            </div>

            <button class="cc-button cc-secondary" id="logout" type="button" disabled>
                Abmelden
            </button>

            <a class="cc-product-link" href="${PRODUCT_PATH}">
                Zur Produktseite
            </a>

            <div class="cc-warning-stripe" aria-hidden="true"></div>
        </div>
    </aside>

    <main class="cc-main">

        <header class="cc-topbar">
            <div>
                <p class="cc-eyebrow">CREATOR-DASHBOARD</p>
                <p class="cc-breadcrumb">POST-APOKALYPTISCHE KONTROLLE</p>
            </div>
            <button class="cc-button cc-secondary" id="refresh-status" type="button" disabled>
                Status aktualisieren
            </button>
        </header>

        <p id="portal-message" class="cc-notice" role="status" aria-live="polite" hidden></p>
        <p id="connection-warning" class="cc-notice" role="status" aria-live="polite" hidden></p>

        <section class="cc-page" data-view="overview">

            <div class="cc-heading">
                <p class="cc-eyebrow">SURVIVOR CONTROL CENTER</p>
                <h1>Einsatzübersicht</h1>
                <p>Dein Kanal. Deine Verbindung. Deine Kontrolle.</p>
            </div>

            <div class="cc-status-grid">

                <article class="cc-stat" id="registration-card">
                    <span>KANALREGISTRIERUNG</span>
                    <strong id="registration-status">Wird geprüft …</strong>
                </article>

                <article class="cc-stat" id="authorization-card">
                    <span>CHAT-AUTORISIERUNG</span>
                    <strong id="chat-status">Wird geprüft …</strong>
                </article>

                <article class="cc-stat" id="eventsub-card">
                    <span>EVENTSUB</span>
                    <strong id="eventsub-status">Wird geprüft …</strong>
                </article>

                <article class="cc-stat" id="visibility-card">
                    <span>SICHTBARKEIT</span>
                    <strong id="visibility-status">Wird geprüft …</strong>
                </article>

            </div>

            <article class="cc-panel cc-mission" id="mission-panel">

                <p class="cc-eyebrow">KANALSTATUS</p>

                <h2 id="status-headline">Verbindung wird geprüft …</h2>

                <p id="status-subline">
                    Der aktuelle Status wird vom Gateway abgerufen.
                </p>

                <p class="cc-timestamp" id="last-refresh">
                    Noch keine erfolgreiche Statusabfrage.
                </p>

            </article>

            <div class="cc-grid">

                <article class="cc-panel">
                    <p class="cc-eyebrow">EINSATZSTEUERUNG</p>
                    <h2>Dein Twitch-Kanal</h2>
                    <p>
                        Verwalte deine Chat-Autorisierung, Verbindung
                        und öffentliche Sichtbarkeit.
                    </p>
                    <a class="cc-button cc-primary" href="#channel">
                        Kanal verwalten
                    </a>
                </article>

                <article class="cc-panel">
                    <p class="cc-eyebrow">AUSRÜSTUNG</p>
                    <h2>Client &amp; Installation</h2>
                    <p>
                        Installationsanleitung, unterstützte Spielversion
                        und aktueller Release-Stand.
                    </p>
                    <a class="cc-button cc-secondary" href="#downloads">
                        Downloads und Anleitung
                    </a>
                </article>

            </div>

        </section>

        <section class="cc-page" data-view="channel" hidden>

            <div class="cc-heading">
                <p class="cc-eyebrow">EINSATZSTEUERUNG</p>
                <h1>Twitch-Kanal</h1>
                <p>Verwalte die Verbindung deines eigenen Kanals.</p>
            </div>

            <div class="cc-grid">

                <article class="cc-panel">

                    <p class="cc-eyebrow">KANALIDENTITÄT</p>

                    <h2 id="channel-name">Wird geladen …</h2>

                    <p id="channel-login"></p>

                    <a class="cc-button cc-secondary cc-twitch-link"
                        id="channel-twitch-link"
                        target="_blank"
                        rel="noopener noreferrer"
                        hidden>
                        Twitch-Kanal öffnen
                    </a>

                    <dl class="cc-channel-facts">

                        <div>
                            <dt>Kanalregistrierung</dt>
                            <dd id="channel-registration-detail">
                                Wird geprüft …
                            </dd>
                        </div>

                        <div>
                            <dt>Chat-Autorisierung</dt>
                            <dd id="channel-authorization-detail">
                                Wird geprüft …
                            </dd>
                        </div>

                        <div>
                            <dt>EventSub-Verbindung</dt>
                            <dd id="channel-eventsub-detail">
                                Wird geprüft …
                            </dd>
                        </div>

                        <div>
                            <dt>Öffentliche Sichtbarkeit</dt>
                            <dd id="channel-visibility-detail">
                                Wird geprüft …
                            </dd>
                        </div>

                        <div>
                            <dt>Registriert seit</dt>
                            <dd id="channel-registered-at">
                                Nicht verfügbar
                            </dd>
                        </div>

                        <div>
                            <dt>Kanaleintrag aktualisiert</dt>
                            <dd id="channel-updated-at">
                                Nicht verfügbar
                            </dd>
                        </div>

                    </dl>

                    <p class="cc-small" id="channel-refresh-at">
                        Noch keine erfolgreiche Statusabfrage.
                    </p>

                    <div class="cc-info" id="channel-summary">
                        Kanalinformationen werden geladen.
                    </div>

                    <div class="cc-button-stack">

                        <button class="cc-button cc-twitch"
                            id="authorize-chat" type="button" disabled>
                            Chat mit Twitch autorisieren
                        </button>

                        <button class="cc-button cc-danger"
                            id="disconnect-chat" type="button" disabled>
                            Chat-Autorisierung trennen
                        </button>

                    </div>

                    <p class="cc-small">
                        Eine Trennung widerruft die Chat-Autorisierung
                        und entfernt die öffentliche Freigabe.
                    </p>

                </article>

                <article class="cc-panel">

                    <p class="cc-eyebrow">KANALFREIGABE</p>

                    <h2>Öffentliche Sichtbarkeit</h2>

                    <p>
                        Ein öffentlich gelisteter Kanal kann im
                        StreamConnect-Client ausgewählt werden.
                    </p>

                    <label class="cc-toggle-row" for="publication-toggle">

                        <span>
                            <strong id="publication-label">
                                Wird geprüft …
                            </strong>

                            <small id="publication-description">
                                Der aktuelle Freigabestatus wird geladen.
                            </small>
                        </span>

                        <input id="publication-toggle"
                            type="checkbox" disabled>

                        <span class="cc-switch" aria-hidden="true"></span>

                    </label>

                    <div class="cc-info" id="publication-note">
                        Lade Freigabestatus …
                    </div>

                    <p class="cc-small">
                        Eine öffentliche Freigabe allein garantiert
                        keine erfolgreiche Chat-Zustellung. Der
                        EventSub-Status ist außerdem kein Nachweis
                        dafür, dass dein Twitch-Stream gerade live ist.
                    </p>

                </article>

            </div>

        </section>

        <section class="cc-page" data-view="devices" hidden>

            <div class="cc-heading">

                <p class="cc-eyebrow">AUSRÜSTUNGSVERWALTUNG</p>

                <h1>Meine Geräte</h1>

                <p>
                    Verwalte die freiwillig mit deinem
                    Creator-Konto verbundenen Spielinstallationen.
                </p>

            </div>

            <div class="cc-device-toolbar">

                <div>
                    <strong id="device-count">
                        Geräte werden geprüft …
                    </strong>

                    <small id="device-last-refresh">
                        Noch keine erfolgreiche Abfrage.
                    </small>
                </div>

                <button class="cc-button cc-secondary"
                    id="device-refresh"
                    type="button"
                    disabled>
                    Geräte aktualisieren
                </button>

            </div>

            <p id="device-feedback"
                class="cc-notice"
                role="status"
                aria-live="polite"
                hidden></p>

            <p id="device-state"
                class="cc-info"
                role="status"
                aria-live="polite">
                Geräteinformationen werden beim Öffnen geladen.
            </p>

            <div id="device-list"
                class="cc-device-list"
                aria-label="Verknüpfte Spielinstallationen"></div>

            <article class="cc-panel cc-pairing-panel">

                <p class="cc-eyebrow">NEUE AUSRÜSTUNG</p>

                <h2>Spielinstallation verbinden</h2>

                <p>
                    Verwende einen einmaligen Kopplungscode
                    deiner eigenen StreamConnect-Installation.
                    Der Code ist maximal fünf Minuten gültig.
                </p>

                <form id="device-claim-form"
                    autocomplete="off">

                    <div class="cc-field">

                        <label for="device-pairing-code">
                            Kopplungscode
                        </label>

                        <input
                            id="device-pairing-code"
                            type="password"
                            class="cc-input"
                            maxlength="22"
                            minlength="22"
                            autocomplete="off"
                            autocapitalize="off"
                            spellcheck="false"
                            required
                            disabled>

                        <small>
                            Kopplungscodes sind vertraulich.
                            Zeige sie nicht im Livestream.
                        </small>

                    </div>

                    <div class="cc-field">

                        <label for="device-pairing-name">
                            Gerätename
                        </label>

                        <input
                            id="device-pairing-name"
                            type="text"
                            class="cc-input"
                            value="Spielinstallation"
                            maxlength="40"
                            required
                            disabled>

                    </div>

                    <button class="cc-button cc-primary"
                        id="device-claim-button"
                        type="submit"
                        disabled>
                        Gerät verbinden
                    </button>

                </form>

                <div class="cc-info">

                    Die Zuordnung ist freiwillig und kostenlos.
                    Sie ermöglicht keine zusätzlichen Zugriffe
                    auf private Twitch-Kanäle.

                    Das Entfernen einer Zuordnung beendet
                    nicht die unabhängige HUD-Nutzung.

                </div>

                <p class="cc-small">
                    Die Kopplung über das F8-Menü befindet sich
                    noch in Entwicklung. Die lokale Vorschau
                    unterstützt bereits serverseitig erzeugte
                    Test-Kopplungscodes.
                </p>

            </article>

        </section>

        <section class="cc-page" data-view="privacy" hidden>

            <div class="cc-heading">
                <p class="cc-eyebrow">SICHERHEITSPROTOKOLL</p>
                <h1>Datenschutz</h1>
                <p>Kontrolle über Autorisierungen und personenbezogene Daten.</p>
            </div>

            <div class="cc-grid">

                <article class="cc-panel">

                    <h2>Twitch-Autorisierung</h2>

                    <p>
                        Deine Chat-Autorisierung kann über die
                        Kanalverwaltung getrennt werden.
                        Interne Tokens werden hier nicht angezeigt.
                    </p>

                    <a class="cc-button cc-secondary" href="#channel">
                        Autorisierung verwalten
                    </a>

                </article>

                <article class="cc-panel">

                    <h2>Datenschutzanfragen</h2>

                    <p>
                        Für Auskunft, Löschung und weitere
                        Datenschutzanfragen steht der Betreiber
                        per E-Mail zur Verfügung.
                    </p>

                    <a class="cc-button cc-secondary"
                        href="mailto:privacy@hundekuchenlive.de">
                        Datenschutz kontaktieren
                    </a>

                </article>

                <article class="cc-panel">

                    <h2>Rechtliche Informationen</h2>

                    <p>
                        Informationen zum Betreiber und zum
                        rechtlichen Status findest du auf der Produktseite.
                    </p>

                    <a class="cc-button cc-secondary"
                        href="${PRODUCT_PATH}#rechtliches">
                        Rechtliche Informationen
                    </a>

                </article>

            </div>

        </section>

        <section class="cc-page" data-view="downloads" hidden>
<div class="card" role="note">
    <strong>Geschlossene Beta</strong>
    <p>
        Der öffentliche Download ist derzeit deaktiviert.
        Ausgewählte Tester erhalten das Clientpaket
        direkt vom Entwickler.
    </p>
</div>


            <div class="cc-heading">
                <p class="cc-eyebrow">AUSRÜSTUNGSLAGER</p>
                <h1>Downloads</h1>
                <p>Client, Installation und Versionsinformationen.</p>
            </div>

            <div class="cc-grid">

                <article class="cc-panel">

                    <h2>StreamConnect-Client</h2>

                    <p>
                        Der Downloadbereich befindet sich auf der
                        offiziellen Produktseite. Die dort angezeigte
                        Betreiberfreigabe ist maßgeblich.
                    </p>

                    <a class="cc-button cc-primary" href="${PRODUCT_PATH}">
                        Zum Downloadbereich
                    </a>

                </article>

                <article class="cc-panel">

                    <h2>Installation</h2>

                    <p>
                        Anleitung zur Einrichtung des Clients,
                        Spielkompatibilität und EAC-Hinweise.
                    </p>

                    <a class="cc-button cc-secondary"
                        href="${PRODUCT_PATH}#installation">
                        Installationsanleitung
                    </a>

                </article>

                <article class="cc-panel">

                    <h2>Changelog</h2>

                    <p>
                        Änderungen und bekannte Einschränkungen
                        der auf der Produktseite angegebenen Version.
                    </p>

                    <a class="cc-button cc-secondary"
                        href="${PRODUCT_PATH}#changelog">
                        Changelog öffnen
                    </a>

                </article>

            </div>

        </section>

        <section class="cc-page" data-view="support" hidden>

            <div class="cc-heading">
                <p class="cc-eyebrow">NOTFALLFREQUENZ</p>
                <h1>Hilfe &amp; Support</h1>
                <p>Unterstützung bei Installation und Verbindungsproblemen.</p>
            </div>

            <div class="cc-grid">

                <article class="cc-panel">

                    <h2>Discord</h2>

                    <p>
                        Erreiche die Community über den offiziellen
                        Hundekuchenlive-Discord.
                    </p>

                    <a class="cc-button cc-secondary"
                        href="https://discord.hundekuchenlive.de"
                        target="_blank" rel="noopener noreferrer">
                        Discord öffnen
                    </a>

                </article>

                <article class="cc-panel">

                    <h2>E-Mail-Support</h2>

                    <p>
                        Gib bei deiner Anfrage die Client-Version,
                        Spielversion und eine Fehlerbeschreibung an.
                    </p>

                    <a class="cc-button cc-secondary"
                        href="mailto:business@hundekuchenlive.de">
                        Support kontaktieren
                    </a>

                </article>

                <article class="cc-panel cc-support-warning">

                    <h2>Verbindungsdiagnose</h2>

                    <p>
                        Erstelle eine Übersicht des zuletzt
                        ermittelten Kanal- und Verbindungsstatus
                        für deine Support-Anfrage.
                    </p>

                    <textarea
                        id="channel-diagnostic"
                        class="cc-diagnostic"
                        aria-label="Verbindungsdiagnose"
                        rows="9"
                        readonly></textarea>

                    <button class="cc-button cc-secondary"
                        id="copy-diagnostic"
                        type="button">
                        Diagnose kopieren
                    </button>

                    <p class="cc-small">
                        Enthält keine Tokens, Credentials,
                        IP-Adressen oder Sitzungskennungen.
                        Prüfe die Angaben vor dem Weitergeben.
                    </p>

                    <hr class="cc-diagnostic-divider">

                    <h2>Sicherheitshinweis</h2>

                    <p>
                        Übermittle niemals Twitch-Tokens,
                        Geräte-Credentials, Passwörter oder
                        andere Zugangsdaten an den Support.
                    </p>

                </article>

            </div>

        </section>

        <footer class="cc-footer">
            <span>HKC StreamConnect · Community Edition</span>
            <span>Survivor Control Center</span>
        </footer>

    </main>

</div>

</body>
</html>`;

export const OWNER_PORTAL_CSS = `:root{color-scheme:dark;--bg:#111114;--panel:#19191e;--panel-soft:#202026;--text:#f7f5f5;--muted:#a5a2aa;--red:#ed3038;--red-bright:#ff454d;--line:#303037;--purple:#9147ff;font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}*{box-sizing:border-box}body{margin:0;min-height:100vh;background:radial-gradient(ellipse at 75% 4%,rgba(237,48,56,.12),transparent 34%),var(--bg);color:var(--text)}a{color:inherit;text-decoration:none}.topbar,footer{width:min(1120px,calc(100% - 48px));margin:auto;display:flex;align-items:center;justify-content:space-between}.topbar{height:82px;border-bottom:1px solid rgba(255,255,255,.07)}.brand{display:flex;align-items:center;gap:12px;font-weight:760;letter-spacing:-.03em}.brand-mark{display:grid;place-items:center;width:40px;height:34px;background:var(--red);clip-path:polygon(0 0,100% 0,87% 100%,0 100%);font-size:12px;font-weight:900;letter-spacing:.04em}.button{min-height:48px;padding:0 20px;display:inline-flex;align-items:center;justify-content:center;gap:11px;border:1px solid transparent;border-radius:9px;font:inherit;font-weight:720;cursor:pointer;transition:background .16s ease,border-color .16s ease,transform .16s ease}.button:hover:not(:disabled){transform:translateY(-1px)}.button:focus-visible,input:focus-visible{outline:3px solid #ff8990;outline-offset:3px}.button-small{min-height:40px;padding:0 15px;font-size:13px}.button-twitch{background:var(--purple);color:white}.button-twitch:hover:not(:disabled){background:#a568ff}.twitch-mark{width:21px;height:21px;display:grid;place-items:center;background:#fff;color:var(--purple);border-radius:5px;font-weight:950;font-size:14px}.button-quiet{background:transparent;color:var(--muted);border-color:var(--line)}.button-quiet:hover:not(:disabled){color:white;border-color:#62616a}.button-danger-outline{background:transparent;color:#ff868b;border-color:#74383d}.button-danger-outline:hover:not(:disabled){background:#321d20}.button:disabled{opacity:.52;cursor:not-allowed}.hero{width:min(1120px,calc(100% - 48px));margin:70px auto 80px;display:grid;grid-template-columns:1.04fr .96fr;align-items:center;gap:70px}.eyebrow{margin:0 0 17px;color:#ff646b;font-size:11px;font-weight:800;letter-spacing:.17em}.live-dot,.signal{display:inline-block;width:8px;height:8px;margin-right:8px;border-radius:50%;background:var(--red);box-shadow:0 0 14px rgba(237,48,56,.8)}h1{margin:0;font-size:clamp(42px,5.6vw,67px);line-height:1.02;letter-spacing:-.055em}h1 span{color:var(--red-bright)}.lead{max-width:570px;margin:22px 0 27px;color:#bbb8c0;font-size:17px;line-height:1.65}.hint{margin-top:14px;color:var(--muted);font-size:12px}.hero-card{padding:21px 23px 17px;border:1px solid #38373e;border-radius:16px;background:linear-gradient(145deg,#222127,#17171b 72%);box-shadow:0 25px 80px #0007;transform:rotate(1deg)}.card-top{display:flex;align-items:center;height:23px;margin-bottom:24px}.signal{width:7px;height:7px;margin:0 5px 0 0;background:#55525a;box-shadow:none}.signal:first-child{background:var(--red)}.card-label{margin-left:auto;color:#77747c;font-size:9px;letter-spacing:.16em}.chat-line{display:flex;align-items:center;gap:13px;padding:16px 3px;border-bottom:1px solid #303037;font-size:13px}.chat-line b,.chat-line small{display:block}.chat-line b{font-size:13px}.chat-line small{margin-top:5px;color:var(--muted);font-size:11px}.chat-system{color:#d8d5dc}.chat-icon,.chat-avatar{display:grid;place-items:center;flex:none;width:34px;height:34px;border-radius:10px;font-size:10px;font-weight:900}.chat-icon{background:#332124;color:#ff6269}.avatar-red{background:#49272a}.avatar-purple{background:#382b4b}.chat-time{margin-left:auto;color:#77747c;font-size:9px;letter-spacing:.12em}.chat-check{margin-left:auto;color:#70db9a;font-size:18px}.card-footer{padding-top:18px;color:#a6a2aa;font-size:9px;letter-spacing:.13em}.features{width:min(1120px,calc(100% - 48px));margin:0 auto 55px;display:grid;grid-template-columns:repeat(3,1fr);gap:30px}.features>div{padding:24px 23px;border-top:1px solid var(--line);background:linear-gradient(180deg,#ffffff06,transparent)}.feature-number{color:var(--red-bright);font-size:11px;font-weight:800;letter-spacing:.13em}.features h2,.panel h2{margin:12px 0 8px;font-size:18px;letter-spacing:-.02em}.features p,.privacy-note p{margin:0;color:var(--muted);font-size:13px;line-height:1.65}.privacy-note{width:min(1120px,calc(100% - 48px));margin:0 auto 60px;padding:17px 20px;display:flex;align-items:center;gap:14px;border:1px solid #3c3033;border-radius:10px;background:#1a171a}.privacy-icon{color:#ff646b}.privacy-note strong{color:#eee}.privacy-note p{font-size:12px}footer{min-height:70px;border-top:1px solid rgba(255,255,255,.07);color:#77747c;font-size:11px}.dashboard{width:min(1120px,calc(100% - 48px));margin:58px auto 74px}.dashboard-heading{margin-bottom:31px}.dashboard-heading h1{font-size:clamp(34px,4.7vw,50px)}.dashboard-heading h1 span{color:var(--red-bright)}.dashboard-heading .lead{margin:13px 0 0;font-size:15px}.dashboard-grid{display:grid;grid-template-columns:1.25fr .75fr;gap:18px}.panel{padding:25px;border:1px solid var(--line);border-radius:13px;background:linear-gradient(145deg,#1d1d23,#17171b)}.panel-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:15px}.panel-heading .eyebrow,.publication-panel .eyebrow{margin-bottom:9px}.panel h2{font-size:21px}.panel-heading h2{margin-top:0;font-size:24px}.muted{color:var(--muted);font-size:13px;line-height:1.6}.panel-heading .muted{margin:7px 0 0}.twitch-pill{display:flex;align-items:center;gap:7px;padding:7px 10px;border:1px solid #4a3a61;border-radius:99px;color:#d9c7ff;font-size:9px;font-weight:800;letter-spacing:.12em}.twitch-pill .twitch-mark{width:17px;height:17px;font-size:11px}.status-list{margin:26px 0 23px;border-top:1px solid var(--line)}.status-list>div{display:flex;justify-content:space-between;gap:15px;padding:13px 0;border-bottom:1px solid var(--line)}.status-list dt{color:#c6c2ca;font-size:12px}.status-value{margin:0;color:#a6a2aa;font-size:12px;font-weight:700;text-align:right}.status-value.is-good{color:#75d99b}.status-value.is-bad{color:#ff858a}.status-value.is-waiting{color:#f2c56c}.button-row{display:flex;flex-wrap:wrap;gap:10px}.button-row .button{font-size:12px}.publication-panel h2{margin-top:0}.publication-panel>.muted{margin:0 0 25px}.toggle-row{position:relative;display:flex;align-items:center;justify-content:space-between;gap:15px;padding:16px;border:1px solid var(--line);border-radius:10px;background:#ffffff04;cursor:pointer}.toggle-row strong,.toggle-row small{display:block}.toggle-row strong{font-size:13px}.toggle-row small{max-width:210px;margin-top:5px;color:var(--muted);font-size:11px;line-height:1.5}.toggle-row input{position:absolute;right:15px;width:42px;height:24px;opacity:0;cursor:pointer}.toggle{position:relative;flex:none;width:42px;height:24px;border-radius:99px;background:#45434a;transition:background .18s ease}.toggle:after{position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;content:"";transition:transform .18s ease}.toggle-row input:checked+.toggle{background:var(--red)}.toggle-row input:checked+.toggle:after{transform:translateX(18px)}.toggle-row input:disabled{cursor:not-allowed}.toggle-row:has(input:disabled){cursor:not-allowed;opacity:.65}.notice{margin:0 0 18px;padding:12px 15px;border:1px solid #684448;border-radius:8px;background:#281a1c;color:#ffd9db;font-size:13px;line-height:1.5}.notice[hidden]{display:none}.notice.success{border-color:#31583d;background:#17231b;color:#b9f1c7}.security-footnote{display:flex;gap:11px;margin-top:23px;color:#77747c;font-size:11px;line-height:1.5}.security-footnote span{color:var(--red)}.security-footnote p{margin:0}@media(max-width:800px){.hero{grid-template-columns:1fr;gap:36px;margin-top:52px}.hero-card{max-width:580px}.dashboard-grid{grid-template-columns:1fr}.features{gap:12px}.features>div{padding:18px 14px}}@media(max-width:560px){.topbar,footer,.hero,.features,.privacy-note,.dashboard{width:calc(100% - 32px)}.topbar{height:68px}.brand{gap:8px;font-size:13px}.brand-mark{width:34px;height:29px;font-size:10px}.topbar .button{padding:0 11px;font-size:11px}.hero{margin-top:43px;margin-bottom:55px}.hero h1{font-size:43px}.lead{font-size:15px}.hero .button{width:100%}.hero-card{padding:16px}.features{grid-template-columns:1fr;margin-bottom:35px}.features>div{padding:17px 14px}.privacy-note{margin-bottom:40px}.dashboard{margin-top:39px}.dashboard-heading h1{font-size:35px}.panel{padding:19px 16px}.panel-heading h2{font-size:20px}.panel-heading{gap:8px}.twitch-pill{padding:6px 7px;font-size:8px}.button-row{flex-direction:column}.button-row .button{width:100%}.status-list>div{gap:8px}.status-list dt,.status-value{font-size:11px}footer{min-height:62px;font-size:10px}}@media(prefers-reduced-motion:reduce){*,*::before,*::after{scroll-behavior:auto!important;transition:none!important}}

body[data-page="dashboard"] {

    --cc-bg:#121110;
    --cc-metal:#252320;
    --cc-border:#484139;
    --cc-text:#e9e1d5;
    --cc-muted:#b2a69a;
    --cc-red:#b52f29;
    --cc-blood:#68100e;
    --cc-green:#9bc58e;
    --cc-yellow:#e5ba77;
    --cc-danger:#ff9288;

    margin:0;
    min-height:100vh;
    background:var(--cc-bg);
    color:var(--cc-text);
    font-family:system-ui,-apple-system,"Segoe UI",sans-serif;
    overflow-x:hidden;

    & [hidden] {
        display:none !important;
    }

    & a:focus-visible,
    & button:focus-visible,
    & input:focus-visible {
        outline:3px solid #e8ba79;
        outline-offset:4px;
    }

    .cc-background {
        position:fixed;
        inset:0;
        z-index:0;
        pointer-events:none;

        background:
            radial-gradient(ellipse at 92% 0%, #57131188, transparent 30%),
            radial-gradient(ellipse at 0% 85%, #49130f55, transparent 30%),
            repeating-linear-gradient(
                113deg,
                transparent 0 57px,
                #ffffff03 58px,
                transparent 59px 110px
            ),
            repeating-linear-gradient(
                0deg,
                #ffffff02 0 1px,
                transparent 1px 5px
            ),
            linear-gradient(145deg,#191714,#100f0f);
    }

    .cc-shell {
        position:relative;
        z-index:1;
        display:grid;
        grid-template-columns:256px minmax(0,1fr);
        min-height:100vh;
    }

    .cc-sidebar {
        position:sticky;
        top:0;
        height:100dvh;
        overflow:auto;
        display:flex;
        flex-direction:column;
        padding:24px 16px 14px;
        border-right:2px solid #63332a;

        background:
            radial-gradient(circle at 5% 3%, #7d1716aa, transparent 13%),
            radial-gradient(circle at 42% 2%, #991f1c99 0 5px, transparent 6px),
            radial-gradient(circle at 63% 5%, #76121088 0 3px, transparent 4px),
            radial-gradient(circle at 13% 12%, #991f1c77 0 6px, transparent 7px),
            radial-gradient(circle at 70% 8%, #59141277 0 2px, transparent 3px),
            repeating-linear-gradient(
                167deg,
                transparent 0 67px,
                #ffffff06 68px,
                transparent 69px 130px
            ),
            linear-gradient(155deg,#292622,#161513 70%);
    }

    .cc-brand {
        display:flex;
        flex-direction:column;
        align-items:flex-start;
        padding:4px 10px 12px;
        text-decoration:none;
    }

    .cc-brand-mark {
        font-family:Impact,"Arial Black",sans-serif;
        font-size:46px;
        letter-spacing:3px;
        line-height:1;
        color:#d9483e;
        text-shadow:3px 4px 0 #46100f;
    }

    .cc-brand strong {
        margin-top:12px;
        font-family:"Arial Narrow","Segoe UI",sans-serif;
        font-size:16px;
        font-weight:900;
        letter-spacing:1.5px;
    }

    .cc-brand small {
        margin-top:5px;
        font-size:10px;
        color:var(--cc-muted);
        letter-spacing:2px;
    }

    .cc-divider {
        margin:12px 0 22px;
        height:2px;
        background:linear-gradient(90deg,#9b3029,transparent);
    }

    .cc-nav-caption {
        margin:0 10px 12px;
        font-size:10px;
        font-weight:800;
        letter-spacing:2px;
        color:#918477;
    }

    .cc-navigation {
        display:flex;
        flex-direction:column;
        gap:7px;
    }

    .cc-navigation a {
        position:relative;
        display:flex;
        align-items:center;
        gap:12px;
        min-height:46px;
        padding:10px 12px;
        border:1px solid transparent;
        border-left:3px solid transparent;
        color:#c2b6aa;
        font-size:13px;
        font-weight:700;
        text-decoration:none;
    }

    .cc-navigation a:hover {
        background:#ffffff06;
        border-color:#4b4037;
    }

    .cc-navigation a[aria-current="page"] {
        color:#ffb1a5;
        border-color:#77342d;
        border-left-color:#e23d32;
        background:
            linear-gradient(90deg,#6e211b77,#37211b55);
    }

    .cc-nav-icon {
        color:#b57866;
        font-size:10px;
        font-weight:900;
        font-variant-numeric:tabular-nums;
    }

    .cc-sidebar-bottom {
        margin-top:auto;
        padding-top:36px;
    }

    .cc-account {
        display:flex;
        align-items:center;
        gap:10px;
        padding:14px 0;
        border-top:1px solid var(--cc-border);
        min-width:0;
    }

    .cc-avatar {
        flex:none;
        display:grid;
        place-items:center;
        width:38px;
        height:38px;
        border:1px solid #825045;
        background:#401f1a;
        color:#e7ad9c;
        font-size:13px;
        font-weight:900;
    }

    .cc-account div {
        min-width:0;
    }

    .cc-account small {
        display:block;
        margin-bottom:5px;
        color:#a09284;
        font-size:9px;
        letter-spacing:1px;
    }

    .cc-account strong {
        display:block;
        font-size:13px;
        overflow-wrap:anywhere;
    }

    .cc-sidebar-bottom .cc-button {
        width:100%;
    }

    .cc-product-link {
        display:block;
        padding:14px 0;
        text-align:center;
        color:var(--cc-muted);
        font-size:12px;
        text-decoration:underline;
        text-underline-offset:3px;
    }

    .cc-warning-stripe {
        height:12px;
        margin-top:6px;
        border:1px solid #53452e;
        background:
            repeating-linear-gradient(
                -45deg,
                #74603b 0 10px,
                #1b1a17 10px 20px
            );
        opacity:.7;
    }

    .cc-main {
        min-width:0;
        width:100%;
        max-width:1640px;
        margin:0 auto;
        padding:24px 34px 0;
    }

    .cc-topbar {
        display:flex;
        align-items:center;
        justify-content:space-between;
        gap:18px;
        padding-bottom:18px;
        border-bottom:1px solid var(--cc-border);
    }

    .cc-eyebrow {
        margin:0 0 10px;
        color:#dc8978;
        font-size:10px;
        font-weight:900;
        letter-spacing:2.2px;
        text-transform:uppercase;
    }

    .cc-topbar .cc-eyebrow {
        margin:0 0 5px;
    }

    .cc-breadcrumb {
        margin:0;
        color:#a19385;
        font-size:10px;
        letter-spacing:1px;
    }

    .cc-page {
        padding:30px 0;
    }

    .cc-heading {
        margin-bottom:26px;
    }

    .cc-heading h1 {
        margin:0;
        font-family:"Arial Narrow","Segoe UI",sans-serif;
        font-size:clamp(28px,3vw,42px);
        font-weight:900;
        letter-spacing:1px;
        text-transform:uppercase;
        line-height:1.15;
        color:#ede5da;
        text-shadow:2px 3px 0 #0008;
    }

    .cc-heading > p:last-child {
        margin:12px 0 0;
        font-size:14px;
        color:var(--cc-muted);
        line-height:1.6;
    }

    .cc-status-grid {
        display:grid;
        grid-template-columns:repeat(4,minmax(0,1fr));
        gap:14px;
        margin-bottom:20px;
    }

    .cc-stat,
    .cc-panel {
        position:relative;
        min-width:0;
        border:1px solid var(--cc-border);
        background:
            repeating-linear-gradient(
                165deg,
                transparent 0 79px,
                #ffffff05 80px,
                transparent 81px 140px
            ),
            linear-gradient(145deg,#2c2823,#1b1917);
        box-shadow:0 8px 26px #0005;
    }

    .cc-stat {
        display:flex;
        flex-direction:column;
        justify-content:center;
        min-height:106px;
        padding:18px 16px;
        border-top:3px solid #706459;
    }

    .cc-stat > span {
        font-size:10px;
        color:var(--cc-muted);
        font-weight:800;
        letter-spacing:1px;
        overflow-wrap:anywhere;
    }

    .cc-stat > strong {
        margin-top:12px;
        font-size:19px;
        font-weight:850;
        color:var(--cc-text);
        overflow-wrap:anywhere;
    }

    .cc-stat[data-state="good"] {
        border-top-color:#8eb982;
    }

    .cc-stat[data-state="good"] strong {
        color:var(--cc-green);
    }

    .cc-stat[data-state="warning"] {
        border-top-color:#c49b58;
    }

    .cc-stat[data-state="warning"] strong {
        color:var(--cc-yellow);
    }

    .cc-stat[data-state="bad"] {
        border-top-color:#ca4036;
    }

    .cc-stat[data-state="bad"] strong {
        color:var(--cc-danger);
    }

    .cc-panel {
        padding:24px;
        border-radius:3px;
    }

    .cc-panel::before,
    .cc-panel::after {
        content:"";
        position:absolute;
        top:7px;
        width:5px;
        height:5px;
        border-radius:50%;
        background:#7b7063;
        box-shadow:inset 1px 1px 2px #000c;
        pointer-events:none;
    }

    .cc-panel::before {
        left:7px;
    }

    .cc-panel::after {
        right:7px;
    }

    .cc-panel h2 {
        margin:0 0 14px;
        font-size:22px;
        font-weight:850;
        line-height:1.3;
        overflow-wrap:anywhere;
    }

    .cc-panel > p:not(.cc-eyebrow) {
        margin:0 0 18px;
        font-size:14px;
        line-height:1.7;
        color:var(--cc-muted);
    }

    .cc-mission {
        margin-bottom:20px;
        border-left:4px solid #867363;
        padding:26px;
    }

    .cc-mission[data-state="good"] {
        border-left-color:#8eb982;
    }

    .cc-mission[data-state="warning"] {
        border-left-color:#c49b58;
    }

    .cc-mission[data-state="bad"] {
        border-left-color:#ca4036;
    }

    .cc-mission .cc-timestamp {
        margin:14px 0 0 !important;
        padding-top:14px;
        border-top:1px solid var(--cc-border);
        font-size:11px !important;
    }

    .cc-grid {
        display:grid;
        grid-template-columns:repeat(2,minmax(0,1fr));
        align-items:start;
        gap:20px;
    }

    .cc-button {
        min-height:44px;
        padding:11px 18px;
        display:inline-flex;
        justify-content:center;
        align-items:center;
        gap:8px;
        border:1px solid #655448;
        border-radius:2px;
        background:#28221e;
        color:#e9dfd4;
        font:inherit;
        font-size:13px;
        font-weight:750;
        line-height:1.4;
        text-align:center;
        text-decoration:none;
        cursor:pointer;
        transition:background .15s,border-color .15s;
    }

    .cc-button:hover:not(:disabled) {
        background:#3a3129;
        border-color:#9c8069;
    }

    .cc-button:disabled {
        opacity:.45;
        cursor:not-allowed;
    }

    .cc-primary {
        border-color:#a34b3c;
        background:linear-gradient(180deg,#7c2d23,#4d211a);
    }

    .cc-primary:hover:not(:disabled) {
        background:#90382a;
        border-color:#d25e4b;
    }

    .cc-secondary {
        background:#25221f;
    }

    .cc-twitch {
        color:white;
        background:#7136bb;
        border-color:#9e67e0;
    }

    .cc-twitch:hover:not(:disabled) {
        background:#8647d3;
        border-color:#b282ef;
    }

    .cc-danger {
        color:#ff9a8f;
        background:#3b201b;
        border-color:#87443a;
    }

    .cc-danger:hover:not(:disabled) {
        background:#612820;
        border-color:#b45b4e;
    }

    .cc-channel-facts {
        display:flex;
        flex-direction:column;
        margin:24px 0 16px;
        border-top:1px solid var(--cc-border);
    }

    .cc-channel-facts > div {
        display:flex;
        align-items:center;
        justify-content:space-between;
        gap:18px;
        padding:13px 0;
        border-bottom:1px solid var(--cc-border);
    }

    .cc-channel-facts dt {
        color:var(--cc-muted);
        font-size:12px;
        line-height:1.5;
    }

    .cc-channel-facts dd {
        margin:0;
        color:var(--cc-text);
        font-size:12px;
        font-weight:750;
        text-align:right;
        overflow-wrap:anywhere;
    }

    .cc-channel-facts dd[data-state="good"] {
        color:var(--cc-green);
    }

    .cc-channel-facts dd[data-state="warning"] {
        color:var(--cc-yellow);
    }

    .cc-channel-facts dd[data-state="bad"] {
        color:var(--cc-danger);
    }

    .cc-twitch-link {
        margin:0 0 8px;
        border-color:#7950aa;
    }

    .cc-diagnostic {
        display:block;
        width:100%;
        min-height:200px;
        margin:12px 0 16px;
        padding:14px;
        resize:vertical;
        border:1px solid var(--cc-border);
        border-radius:2px;
        background:#151311;
        color:var(--cc-text);
        font-family:Consolas,monospace;
        font-size:12px;
        line-height:1.6;
    }

    .cc-diagnostic:focus-visible {
        outline:3px solid #e8ba79;
        outline-offset:3px;
    }

    .cc-diagnostic-divider {
        margin:24px 0;
        border:0;
        border-top:1px solid var(--cc-border);
    }

    @media(max-width:480px) {

        .cc-channel-facts > div {
            align-items:flex-start;
            flex-direction:column;
            gap:5px;
        }

        .cc-channel-facts dd {
            text-align:left;
        }
    }

    .cc-device-toolbar {
        display:flex;
        align-items:center;
        justify-content:space-between;
        gap:18px;
        padding:18px;
        border:1px solid var(--cc-border);
        border-left:3px solid var(--cc-red);
        background:
            linear-gradient(145deg,#2c2823,#1b1917);
    }

    .cc-device-toolbar strong,
    .cc-device-toolbar small {
        display:block;
    }

    .cc-device-toolbar strong {
        color:var(--cc-text);
        font-size:15px;
        font-weight:850;
    }

    .cc-device-toolbar small {
        margin-top:7px;
        color:var(--cc-muted);
        font-size:11px;
    }

    .cc-device-list {
        display:grid;
        grid-template-columns:repeat(2,minmax(0,1fr));
        gap:18px;
        margin:20px 0;
    }

    .cc-device-card {
        border-top:3px solid #85766b;
    }

    .cc-device-card[data-state="good"] {
        border-top-color:#8eb982;
    }

    .cc-device-card[data-state="warning"] {
        border-top-color:#c49b58;
    }

    .cc-device-card[data-state="bad"] {
        border-top-color:#ca4036;
    }

    .cc-device-heading {
        display:flex;
        flex-direction:column;
        gap:8px;
        padding-bottom:14px;
        border-bottom:1px solid var(--cc-border);
    }

    .cc-device-heading h2 {
        margin:0;
        overflow-wrap:anywhere;
    }

    .cc-device-status {
        font-size:12px;
        font-weight:750;
        color:var(--cc-muted);
    }

    .cc-device-card[data-state="good"]
    .cc-device-status {
        color:var(--cc-green);
    }

    .cc-device-card[data-state="warning"]
    .cc-device-status {
        color:var(--cc-yellow);
    }

    .cc-device-card[data-state="bad"]
    .cc-device-status {
        color:var(--cc-danger);
    }

    .cc-device-facts {
        display:flex;
        flex-direction:column;
        margin:14px 0;
    }

    .cc-device-facts > div {
        display:flex;
        justify-content:space-between;
        align-items:center;
        gap:14px;
        padding:12px 0;
        border-bottom:1px solid var(--cc-border);
    }

    .cc-device-facts dt {
        color:var(--cc-muted);
        font-size:12px;
    }

    .cc-device-facts dd {
        margin:0;
        text-align:right;
        font-size:12px;
        font-weight:700;
        overflow-wrap:anywhere;
    }

    .cc-device-actions {
        display:flex;
        gap:10px;
        flex-wrap:wrap;
        margin-top:12px;
    }

    .cc-device-actions .cc-button {
        flex:1;
    }

    .cc-pairing-panel {
        margin-top:24px;
        border-left:4px solid var(--cc-red);
    }

    .cc-field {
        display:flex;
        flex-direction:column;
        gap:8px;
        margin:18px 0;
    }

    .cc-field label {
        font-size:12px;
        font-weight:750;
        color:var(--cc-text);
    }

    .cc-field small {
        font-size:11px;
        line-height:1.6;
        color:var(--cc-muted);
    }

    .cc-input {
        width:100%;
        min-width:0;
        min-height:44px;
        padding:11px 13px;
        background:#151311;
        border:1px solid #655448;
        border-radius:2px;
        color:var(--cc-text);
        font:inherit;
        font-size:14px;
    }

    .cc-input:disabled {
        opacity:.6;
        cursor:not-allowed;
    }

    .cc-input:focus {
        border-color:#c26b54;
    }

    #device-pairing-code {
        font-family:Consolas,monospace;
        letter-spacing:1px;
    }

    @media(max-width:1050px) {

        .cc-device-list {
            grid-template-columns:1fr;
        }
    }

    @media(max-width:480px) {

        .cc-device-toolbar {
            align-items:stretch;
            flex-direction:column;
        }

        .cc-device-facts > div {
            flex-direction:column;
            align-items:flex-start;
            gap:5px;
        }

        .cc-device-facts dd {
            text-align:left;
        }
    }

    .cc-button-stack {
        display:flex;
        flex-direction:column;
        gap:12px;
        margin:20px 0;
    }

    .cc-info {
        margin:16px 0;
        padding:14px;
        border:1px solid #51463c;
        background:#15131188;
        color:#cdbeb0;
        font-size:13px;
        line-height:1.7;
    }

    .cc-panel .cc-small {
        font-size:12px !important;
        margin:18px 0 0 !important;
    }

    .cc-toggle-row {
        position:relative;
        display:flex;
        align-items:center;
        justify-content:space-between;
        gap:16px;
        min-height:84px;
        padding:16px;
        border:1px solid #5b4c3f;
        background:#191613;
        cursor:pointer;
    }

    .cc-toggle-row strong,
    .cc-toggle-row small {
        display:block;
    }

    .cc-toggle-row strong {
        font-size:15px;
        color:var(--cc-text);
    }

    .cc-toggle-row small {
        margin-top:7px;
        color:var(--cc-muted);
        font-size:12px;
        line-height:1.5;
    }

    .cc-toggle-row input {
        position:absolute;
        right:16px;
        width:48px;
        height:28px;
        opacity:0;
        cursor:pointer;
    }

    .cc-switch {
        flex:none;
        width:48px;
        height:28px;
        position:relative;
        border:1px solid #85766b;
        border-radius:3px;
        background:#514b44;
    }

    .cc-switch::after {
        content:"";
        position:absolute;
        width:20px;
        height:20px;
        left:3px;
        top:3px;
        background:#e9e0d2;
        transition:transform .15s;
    }

    .cc-toggle-row input:checked + .cc-switch {
        background:#8b2e23;
        border-color:#ba6250;
    }

    .cc-toggle-row input:checked + .cc-switch::after {
        transform:translateX(20px);
    }

    .cc-toggle-row input:focus-visible + .cc-switch {
        outline:3px solid #e5ba77;
        outline-offset:4px;
    }

    .cc-toggle-row:has(input:disabled) {
        opacity:.65;
        cursor:not-allowed;
    }

    .cc-notice {
        margin:18px 0 0;
        padding:15px;
        color:#ffb9ab;
        border:1px solid #8d4439;
        border-left:4px solid #c84a3e;
        background:#391d18;
        font-size:13px;
        line-height:1.6;
    }

    .cc-notice.success {
        border-color:#536b46;
        border-left-color:#92bb80;
        color:#cae2bc;
        background:#222d1d;
    }

    .cc-support-warning {
        border-left:4px solid #b38948;
    }

    .cc-footer {
        display:flex;
        justify-content:space-between;
        flex-wrap:wrap;
        gap:12px;
        margin:10px 0 0;
        padding:18px 0;
        width:100%;
        min-height:0;
        border-top:1px solid var(--cc-border);
        color:#a09284;
        font-size:11px;
    }

    @media(max-width:1180px) {

        .cc-shell {
            grid-template-columns:226px minmax(0,1fr);
        }

        .cc-main {
            padding:24px 24px 0;
        }

        .cc-status-grid {
            grid-template-columns:repeat(2,minmax(0,1fr));
        }
    }

    @media(max-width:800px) {

        .cc-shell {
            grid-template-columns:1fr;
        }

        .cc-sidebar {
            position:relative;
            height:auto;
            overflow:visible;
            border-right:0;
            border-bottom:2px solid #63332a;
            padding:18px;
        }

        .cc-brand {
            padding:0;
        }

        .cc-brand-mark {
            font-size:34px;
        }

        .cc-navigation {
            display:grid;
            grid-template-columns:repeat(2,minmax(0,1fr));
        }

        .cc-sidebar-bottom {
            margin-top:14px;
            padding-top:0;
        }

        .cc-account {
            padding:12px 0;
        }

        .cc-grid {
            grid-template-columns:1fr;
        }

        .cc-main {
            padding:20px 18px 0;
        }

        .cc-warning-stripe {
            height:7px;
        }
    }

    @media(max-width:480px) {

        .cc-topbar {
            align-items:stretch;
            flex-direction:column;
        }

        .cc-status-grid {
            gap:10px;
        }

        .cc-stat {
            padding:14px 11px;
            min-height:92px;
        }

        .cc-stat strong {
            font-size:16px;
        }

        .cc-stat > span {
            font-size:9px;
        }

        .cc-panel {
            padding:20px 16px;
        }

        .cc-panel .cc-button {
            width:100%;
        }

        .cc-heading h1 {
            font-size:27px;
        }
    }

    @media(prefers-reduced-motion:reduce) {
        *,
        *::before,
        *::after {
            transition:none !important;
            scroll-behavior:auto !important;
        }
    }
}
`;

export const OWNER_PORTAL_JS = `(() => {
    "use strict";

    if (document.body.dataset.page !== "dashboard") return;

    const get = id => document.getElementById(id);

    const message = get("portal-message");
    const warning = get("connection-warning");

    const logout = get("logout");
    const refreshButton = get("refresh-status");
    const authorize = get("authorize-chat");
    const disconnect = get("disconnect-chat");
    const publication = get("publication-toggle");

    const pages = new Set([
        "overview",
        "channel",
        "devices",
        "privacy",
        "downloads",
        "support"
    ]);

    let current = null;
    let fresh = false;
    let busy = false;
    let loading = false;
    let leaving = false;

    function navigate() {
        const requested = window.location.hash.slice(1);
        const selected = pages.has(requested)
            ? requested
            : "overview";

        for (const section of document.querySelectorAll("[data-view]")) {
            section.hidden = section.dataset.view !== selected;
        }

        for (const link of document.querySelectorAll("[data-nav]")) {
            if (link.dataset.nav === selected) {
                link.setAttribute("aria-current", "page");
            } else {
                link.removeAttribute("aria-current");
            }
        }
    }

    window.addEventListener("hashchange", () => {
        navigate();
        window.scrollTo(0, 0);
    });

    navigate();

    function showMessage(text, success = false) {
        message.textContent = text;
        message.classList.toggle("success", success);
        message.hidden = false;
    }

    function showWarning(text) {
        warning.textContent = text;
        warning.hidden = false;
    }

    function redirectToLogin() {
        leaving = true;
        fresh = false;
        updateControls();
        window.location.replace("/");
    }

    async function api(path, options = {}) {
        const headers = new Headers(options.headers || {});

        if (options.method === "POST") {
            headers.set("Content-Type", "application/json");
            headers.set("X-HKC-Owner-Action", "1");
        }

        const controller = new AbortController();

        const timeout = window.setTimeout(
            () => controller.abort(),
            12000
        );

        try {
            const response = await fetch(path, {
                ...options,
                headers,
                credentials: "same-origin",
                cache: "no-store",
                redirect: "error",
                signal: controller.signal
            });

            const body = await response.json().catch(() => null);

            if (!response.ok) {
                const error = new Error(
                    body?.error || "Die Anfrage ist fehlgeschlagen."
                );

                error.status = response.status;
                throw error;
            }

            if (!body || typeof body !== "object") {
                throw new Error("Ungültige Serverantwort.");
            }

            return body;
        } finally {
            window.clearTimeout(timeout);
        }
    }

    function setStatus(id, card, text, state = "unknown") {
        get(id).textContent = text;
        get(card).dataset.state = state;
    }

    function setMission(headline, detail, state = "unknown") {
        get("status-headline").textContent = headline;
        get("status-subline").textContent = detail;
        get("mission-panel").dataset.state = state;
    }

    function updateControls() {
        const locked = busy || loading || leaving;
        const authorized = current?.chatAuthorization?.authorized;
        const channel = current?.channel;
        const isPublic = channel?.isPublic === true;

        refreshButton.disabled = locked;
        refreshButton.textContent = loading
            ? "Status wird geladen …"
            : "Status aktualisieren";

        logout.disabled = locked;
        authorize.disabled = locked || !fresh || !channel;
        disconnect.disabled = locked || !fresh || authorized !== true;

        publication.disabled =
            locked ||
            !fresh ||
            !channel ||
            (!isPublic && authorized !== true);
    }

    function validateStatus(data) {
        if (
            !data.identity ||
            typeof data.identity.login !== "string" ||
            !data.chatAuthorization ||
            ![true, false, null].includes(
                data.chatAuthorization.authorized
            ) ||
            ![true, false, null].includes(
                data.chatAuthorization.eventSubConnected
            )
        ) {
            throw new Error("Ungültige Statusdaten.");
        }

        if (data.channel && (
            typeof data.channel.displayName !== "string" ||
            typeof data.channel.channelLogin !== "string" ||
            typeof data.channel.isPublic !== "boolean"
        )) {
            throw new Error("Ungültige Kanaldaten.");
        }
    }

    function formatChannelDate(value) {
        if (typeof value !== "string" || !value) {
            return "Nicht verfügbar";
        }

        const date = new Date(value);

        if (!Number.isFinite(date.getTime())) {
            return "Nicht verfügbar";
        }

        return date.toLocaleString("de-DE");
    }

    function mirrorStatus(sourceId, cardId, detailId) {
        const source = get(sourceId);
        const card = get(cardId);
        const detail = get(detailId);

        detail.textContent = source.textContent;
        detail.dataset.state = card.dataset.state || "unknown";
    }

    function refreshDiagnostic() {
        const lines = [
            "HKC StreamConnect - Verbindungsdiagnose",
            "",
            "Datenstand: " + (fresh
                ? "Letzte Statusabfrage erfolgreich"
                : "Aktueller Status nicht bestätigt"),
            "",
            "Kanal: " + (
                get("channel-login").textContent ||
                "Nicht verfügbar"
            ),
            "Registrierung: " +
                get("registration-status").textContent,
            "Chat-Autorisierung: " +
                get("chat-status").textContent,
            "EventSub: " +
                get("eventsub-status").textContent,
            "Sichtbarkeit: " +
                get("visibility-status").textContent,
            "",
            get("last-refresh").textContent
        ];

        get("channel-diagnostic").value = lines.join("\\n");
    }

    function refreshChannelDetails(data) {
        mirrorStatus(
            "registration-status",
            "registration-card",
            "channel-registration-detail"
        );

        mirrorStatus(
            "chat-status",
            "authorization-card",
            "channel-authorization-detail"
        );

        mirrorStatus(
            "eventsub-status",
            "eventsub-card",
            "channel-eventsub-detail"
        );

        mirrorStatus(
            "visibility-status",
            "visibility-card",
            "channel-visibility-detail"
        );

        get("channel-refresh-at").textContent =
            get("last-refresh").textContent;

        const link = get("channel-twitch-link");

        if (!data || !fresh) {
            get("channel-registered-at").textContent =
                "Nicht bestätigt";

            get("channel-updated-at").textContent =
                "Nicht bestätigt";

            link.hidden = true;
            link.removeAttribute("href");

            refreshDiagnostic();

            return;
        }

        const channel = data.channel;

        get("channel-registered-at").textContent =
            formatChannelDate(channel?.registeredAt);

        get("channel-updated-at").textContent =
            formatChannelDate(channel?.updatedAt);

        const login = channel?.channelLogin;

        if (
            typeof login === "string" &&
            /^[a-zA-Z0-9_]{1,25}$/.test(login)
        ) {
            link.href =
                "https://www.twitch.tv/" +
                encodeURIComponent(login);

            link.hidden = false;
        } else {
            link.hidden = true;
            link.removeAttribute("href");
        }

        refreshDiagnostic();
    }

    async function copyDiagnostic() {
        const output = get("channel-diagnostic");

        refreshDiagnostic();

        try {
            if (!navigator.clipboard) {
                throw new Error("Clipboard unavailable");
            }

            await navigator.clipboard.writeText(output.value);

            showMessage(
                "Verbindungsdiagnose wurde kopiert.",
                true
            );
        } catch {
            output.focus();
            output.select();

            showMessage(
                "Automatisches Kopieren ist nicht verfügbar. Kopiere den markierten Text mit Strg+C."
            );
        }
    }

    function render(data) {
        validateStatus(data);

        current = data;

        const name = data.identity.displayName ||
            data.identity.login ||
            "Creator";

        get("creator-name").textContent = name;

        get("account-avatar").textContent =
            name.slice(0, 2).toUpperCase();

        const channel = data.channel;
        const registered = Boolean(channel);

        const authorized = data.chatAuthorization.authorized;
        const connected = data.chatAuthorization.eventSubConnected;

        const isPublic = channel?.isPublic === true;

        get("channel-name").textContent = registered
            ? channel.displayName
            : "Kanal nicht registriert";

        get("channel-login").textContent = registered
            ? "@" + channel.channelLogin
            : "";

        setStatus(
            "registration-status",
            "registration-card",
            registered ? "Registriert" : "Nicht registriert",
            registered ? "good" : "bad"
        );

        setStatus(
            "chat-status",
            "authorization-card",
            authorized === true
                ? "Autorisiert"
                : authorized === false
                    ? "Nicht autorisiert"
                    : "Unbekannt",
            authorized === true
                ? "good"
                : authorized === false
                    ? "bad"
                    : "warning"
        );

        setStatus(
            "eventsub-status",
            "eventsub-card",
            connected === true
                ? "Verbunden"
                : connected === false
                    ? "Getrennt"
                    : "Unbekannt",
            connected === true
                ? "good"
                : connected === false
                    ? "bad"
                    : "warning"
        );

        setStatus(
            "visibility-status",
            "visibility-card",
            !registered
                ? "Nicht verfügbar"
                : isPublic
                    ? "Öffentlich"
                    : "Privat",
            !registered
                ? "unknown"
                : isPublic
                    ? "good"
                    : "warning"
        );

        publication.checked = isPublic;

        get("publication-label").textContent =
            !registered
                ? "Nicht verfügbar"
                : isPublic
                    ? "Öffentlich"
                    : "Privat";

        get("publication-description").textContent =
            !registered
                ? "Es ist kein Kanal registriert."
                : isPublic
                    ? "Dein Kanal ist öffentlich gelistet."
                    : "Dein Kanal ist nicht öffentlich gelistet.";

        authorize.textContent = authorized === true
            ? "Twitch-Autorisierung erneuern"
            : "Chat mit Twitch autorisieren";

        if (!registered) {
            setMission(
                "Kein Kanal registriert",
                "Für dieses Konto ist kein Kanal verfügbar.",
                "bad"
            );
        } else if (authorized === false) {
            setMission(
                "Autorisierung erforderlich",
                "Die Chat-Autorisierung fehlt oder ist nicht mehr gültig.",
                "bad"
            );
        } else if (authorized !== true || connected === null) {
            setMission(
                "Verbindungsstatus unbekannt",
                "Mindestens ein Statuswert konnte nicht bestätigt werden.",
                "warning"
            );
        } else if (connected === false) {
            setMission(
                "EventSub nicht verbunden",
                "Die Chat-Autorisierung ist vorhanden, aber die EventSub-Verbindung ist getrennt.",
                "bad"
            );
        } else if (isPublic) {
            setMission(
                "Kanal verbunden und öffentlich",
                "Autorisierung und EventSub werden als aktiv gemeldet. Die tatsächliche HUD-Zustellung wird hier nicht geprüft.",
                "good"
            );
        } else {
            setMission(
                "Verbunden, aber privat",
                "Die Chat-Autorisierung und EventSub-Verbindung sind aktiv. Dein Kanal ist nicht öffentlich gelistet.",
                "warning"
            );
        }

        get("channel-summary").textContent =
            get("status-subline").textContent;

        get("publication-note").textContent =
            !registered
                ? "Ohne registrierten Kanal ist keine Freigabe möglich."
                : isPublic
                    ? "Du kannst die öffentliche Freigabe jederzeit deaktivieren."
                    : authorized === true
                        ? "Eine gültige Chat-Autorisierung wurde bestätigt."
                        : "Für die öffentliche Freigabe ist eine bestätigte Chat-Autorisierung erforderlich.";

        fresh = true;

        get("last-refresh").textContent =
            "Letzte erfolgreiche Statusabfrage: " +
            new Date().toLocaleString("de-DE");

        warning.hidden = true;

        publication.indeterminate = false;

        refreshChannelDetails(data);

        updateControls();
    }

    function markUnavailable() {
        fresh = false;

        publication.indeterminate = true;

        setStatus(
            "registration-status",
            "registration-card",
            "Unbekannt",
            "warning"
        );

        setStatus(
            "chat-status",
            "authorization-card",
            "Unbekannt",
            "warning"
        );

        setStatus(
            "eventsub-status",
            "eventsub-card",
            "Unbekannt",
            "warning"
        );

        setStatus(
            "visibility-status",
            "visibility-card",
            "Unbekannt",
            "warning"
        );

        get("publication-label").textContent = "Nicht bestätigt";

        get("publication-description").textContent =
            "Der aktuelle Freigabestatus ist nicht verfügbar.";

        get("publication-note").textContent =
            "Aktualisiere den Status, bevor du Änderungen vornimmst.";

        get("channel-summary").textContent =
            "Der aktuelle Kanalstatus konnte nicht bestätigt werden.";

        setMission(
            "Statusabfrage fehlgeschlagen",
            "Die Verbindung zum Dashboard konnte nicht sicher bestätigt werden.",
            "warning"
        );

        showWarning(
            "Der aktuelle Kanalstatus ist nicht verfügbar. Kanaländerungen wurden vorübergehend deaktiviert."
        );

        refreshChannelDetails(null);

        updateControls();
    }

    async function refresh() {
        if (busy || loading || leaving) return;

        loading = true;
        updateControls();

        try {
            const data = await api("/api/owner/me");
            render(data);
        } catch (error) {
            if (error.status === 401) {
                redirectToLogin();
                return;
            }

            markUnavailable();
        } finally {
            loading = false;
            updateControls();
        }
    }

    async function action(work, successText = "", requiresFresh = true) {
        if (
            busy ||
            loading ||
            leaving ||
            (requiresFresh && !fresh)
        ) {
            return;
        }

        busy = true;
        message.hidden = true;

        updateControls();

        try {
            await work();

            if (successText) {
                showMessage(successText, true);
            }
        } catch (error) {
            if (error.status === 401) {
                redirectToLogin();
                return;
            }

            showMessage(
                error.message || "Die Aktion ist fehlgeschlagen."
            );
        } finally {
            busy = false;

            if (!leaving) {
                fresh = false;

                updateControls();

                await refresh();
            }
        }
    }

    get("copy-diagnostic").addEventListener("click", () => {
        void copyDiagnostic();
    });

    refreshButton.addEventListener("click", () => {
        void refresh();
    });

    authorize.addEventListener("click", () => {
        void action(async () => {
            const result = await api(
                "/api/owner/chat-authorization",
                {
                    method: "POST",
                    body: "{}"
                }
            );

            const target = new URL(result.authorizationUrl);

            if (
                target.origin !== "https://id.twitch.tv" ||
                target.pathname !== "/oauth2/authorize"
            ) {
                throw new Error("Ungültiges Twitch-Autorisierungsziel.");
            }

            leaving = true;
            updateControls();

            window.location.assign(target.toString());
        });
    });

    disconnect.addEventListener("click", () => {
        if (
            !window.confirm(
                "Chat-Autorisierung wirklich trennen und die öffentliche Kanalfreigabe entfernen?"
            )
        ) {
            return;
        }

        void action(async () => {
            await api(
                "/api/owner/chat-authorization/disconnect",
                {
                    method: "POST",
                    body: "{}"
                }
            );
        }, "Die Chat-Autorisierung wurde getrennt.");
    });

    publication.addEventListener("change", () => {
        const requested = publication.checked;

        publication.checked = current?.channel?.isPublic === true;

        void action(async () => {
            await api(
                "/api/owner/channel/publication",
                {
                    method: "POST",
                    body: JSON.stringify({
                        isPublic: requested
                    })
                }
            );
        }, requested
            ? "Der Kanal wurde öffentlich freigegeben."
            : "Der Kanal wurde auf privat gesetzt."
        );
    });

    logout.addEventListener("click", () => {
        void action(async () => {
            await api("/api/owner/logout", {
                method: "POST",
                body: "{}"
            });

            redirectToLogin();
        }, "", false);
    });

    window.addEventListener("pageshow", event => {
        if (event.persisted) {
            leaving = false;
            busy = false;
            loading = false;
            fresh = false;
            void refresh();
        }
    });

    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
            void refresh();
        }
    });

    window.setInterval(() => {
        if (document.visibilityState === "visible") {
            void refresh();
        }
    }, 30000);

    // ----------------------------------------------------
    // Optional creator device management
    // ----------------------------------------------------

    const deviceList = get("device-list");
    const deviceCount = get("device-count");
    const deviceState = get("device-state");
    const deviceFeedback = get("device-feedback");
    const deviceRefresh = get("device-refresh");
    const deviceLastRefresh = get("device-last-refresh");

    const deviceClaimForm = get("device-claim-form");
    const deviceCode = get("device-pairing-code");
    const deviceName = get("device-pairing-name");
    const deviceClaimButton = get("device-claim-button");

    let deviceBusy = false;
    let deviceFresh = false;
    let ownedDevices = [];

    function showDeviceFeedback(text, success = false) {

        deviceFeedback.textContent = text;

        deviceFeedback.classList.toggle(
            "success",
            success
        );

        deviceFeedback.hidden = false;
    }

    function updateDeviceControls() {

        const locked = deviceBusy || leaving;

        deviceRefresh.disabled = locked;

        deviceRefresh.textContent = deviceBusy
            ? "Bitte warten …"
            : "Geräte aktualisieren";

        deviceCode.disabled = locked || !deviceFresh;

        deviceName.disabled = locked || !deviceFresh;

        deviceClaimButton.disabled =
            locked || !deviceFresh;

        for (const control of
            deviceList.querySelectorAll("button,input")) {

            control.disabled =
                locked || !deviceFresh;
        }

        deviceList.setAttribute(
            "aria-busy",
            String(deviceBusy)
        );
    }

    function validateOwnedDevices(data) {

        if (
            !data ||
            !Array.isArray(data.devices) ||
            data.devices.length > 1000
        ) {
            throw new Error("Invalid device response");
        }

        const knownIds = new Set();

        function validTimestamp(value) {

            return (
                Number.isSafeInteger(value) &&
                value > 0 &&
                Number.isFinite(
                    new Date(value).getTime()
                )
            );
        }

        for (const item of data.devices) {

            if (
                !item ||

                typeof item.deviceId !== "string" ||

                !/^device:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
                    .test(item.deviceId) ||

                knownIds.has(item.deviceId) ||

                typeof item.name !== "string" ||
                item.name.length < 1 ||
                item.name.length > 40 ||

                !validTimestamp(item.createdAt) ||
                !validTimestamp(item.lastSeenAt) ||
                !validTimestamp(item.linkedAt) ||
                !validTimestamp(item.expiresAt) ||

                (
                    item.revokedAt !== null &&
                    !validTimestamp(item.revokedAt)
                )
            ) {
                throw new Error(
                    "Invalid device record"
                );
            }

            knownIds.add(item.deviceId);
        }

        return data.devices;
    }

    function formatDeviceDate(timestamp) {

        const date = new Date(timestamp);

        if (!Number.isFinite(date.getTime())) {
            return "Nicht verfügbar";
        }

        return date.toLocaleString("de-DE");
    }

    function createDeviceElement(
        tag,
        className,
        text
    ) {

        const element =
            document.createElement(tag);

        if (className) {
            element.className = className;
        }

        if (text !== undefined) {
            element.textContent = text;
        }

        return element;
    }

    function createDeviceFact(
        list,
        label,
        value
    ) {

        const row = createDeviceElement("div");

        row.append(
            createDeviceElement("dt", "", label),
            createDeviceElement("dd", "", value)
        );

        list.append(row);
    }

    function credentialState(device) {

        if (device.revokedAt !== null) {

            return {
                state: "bad",
                label: "Credentials widerrufen"
            };
        }

        if (device.expiresAt <= Date.now()) {

            return {
                state: "warning",
                label: "Credentials abgelaufen"
            };
        }

        return {
            state: "good",
            label: "Credentials gültig laut Ablaufstatus"
        };
    }

    function renderDeviceCard(device) {

        const status =
            credentialState(device);

        const card = createDeviceElement(
            "article",
            "cc-panel cc-device-card"
        );

        card.dataset.state = status.state;

        const heading = createDeviceElement(
            "div",
            "cc-device-heading"
        );

        heading.append(

            createDeviceElement(
                "p",
                "cc-eyebrow",
                "SPIELINSTALLATION"
            ),

            createDeviceElement(
                "h2",
                "",
                device.name
            ),

            createDeviceElement(
                "span",
                "cc-device-status",
                status.label
            )
        );

        const facts = createDeviceElement(
            "dl",
            "cc-device-facts"
        );

        createDeviceFact(
            facts,
            "Registriert seit",
            formatDeviceDate(device.createdAt)
        );

        createDeviceFact(
            facts,
            "Letzte erfasste Aktivität",
            formatDeviceDate(device.lastSeenAt)
        );

        createDeviceFact(
            facts,
            "Gekoppelt seit",
            formatDeviceDate(device.linkedAt)
        );

        createDeviceFact(
            facts,
            "Credential-Ablauf",
            formatDeviceDate(device.expiresAt)
        );

        if (device.revokedAt !== null) {

            createDeviceFact(
                facts,
                "Widerrufen am",
                formatDeviceDate(device.revokedAt)
            );
        }

        const form =
            createDeviceElement("form");

        form.autocomplete = "off";

        const field = createDeviceElement(
            "div",
            "cc-field"
        );

        const label =
            createDeviceElement(
                "label",
                "",
                "Gerätename ändern"
            );

        const input = createDeviceElement(
            "input",
            "cc-input"
        );

        input.type = "text";
        input.maxLength = 40;
        input.required = true;
        input.value = device.name;

        label.append(input);
        field.append(label);

        const actions = createDeviceElement(
            "div",
            "cc-device-actions"
        );

        const renameButton =
            createDeviceElement(
                "button",
                "cc-button cc-secondary",
                "Umbenennen"
            );

        renameButton.type = "submit";

        const unlinkButton =
            createDeviceElement(
                "button",
                "cc-button cc-danger",
                "Entkoppeln"
            );

        unlinkButton.type = "button";

        form.addEventListener(
            "submit",
            event => {

                event.preventDefault();

                const name = input.value.trim();

                if (!name || name.length > 40) {

                    showDeviceFeedback(
                        "Der Gerätename muss 1 bis 40 Zeichen enthalten."
                    );

                    return;
                }

                void performDeviceAction(
                    "/api/owner/devices/rename",

                    {
                        deviceId: device.deviceId,
                        name
                    },

                    "Das Gerät wurde umbenannt.",

                    "renamed"
                );
            }
        );

        unlinkButton.addEventListener(
            "click",
            () => {

                if (
                    !window.confirm(
                        "Gerät wirklich entkoppeln? Die unabhängige HUD-Nutzung bleibt erhalten."
                    )
                ) {
                    return;
                }

                void performDeviceAction(
                    "/api/owner/devices/unlink",

                    {
                        deviceId: device.deviceId
                    },

                    "Die Gerätezuordnung wurde entfernt.",

                    "unlinked"
                );
            }
        );

        actions.append(
            renameButton,
            unlinkButton
        );

        form.append(
            field,
            actions
        );

        card.append(
            heading,
            facts,
            form
        );

        return card;
    }

    function renderOwnedDevices() {

        const fragment =
            document.createDocumentFragment();

        for (const device of ownedDevices) {

            fragment.append(
                renderDeviceCard(device)
            );
        }

        deviceList.replaceChildren(fragment);

        deviceCount.textContent =
            ownedDevices.length === 1
                ? "1 verbundenes Gerät"
                : ownedDevices.length +
                    " verbundene Geräte";

        deviceLastRefresh.textContent =
            "Letzte erfolgreiche Abfrage: " +
            new Date().toLocaleString("de-DE");

        deviceState.textContent =
            ownedDevices.length === 0

                ? "Du hast bisher keine Spielinstallation mit deinem Creator-Konto verbunden."

                : "Die angezeigte Aktivität ist kein Nachweis einer derzeit offenen Spielverbindung.";

        updateDeviceControls();
    }

    function deviceErrorText(error) {

        switch (error.status) {

            case 400:
                return "Die eingegebenen Daten sind ungültig.";

            case 403:
                return "Die Aktion wurde aus Sicherheitsgründen abgelehnt.";

            case 404:
                return "Das Gerät oder die Geräteverwaltung ist nicht verfügbar.";

            case 409:
                return "Die Kopplung ist nicht möglich. Der Code kann ungültig, abgelaufen oder bereits verwendet sein. Auch das Gerätelimit kann erreicht sein.";

            case 429:
                return "Zu viele Anfragen. Versuche es in etwa einer Minute erneut.";

            default:
                return "Die Serverantwort konnte nicht bestätigt werden. Prüfe den aktuellen Gerätestatus, bevor du die Aktion wiederholst.";
        }
    }

    function markDeviceListUnavailable(error) {

        deviceFresh = false;
        ownedDevices = [];

        deviceList.replaceChildren();

        deviceCount.textContent =
            "Gerätestatus nicht verfügbar";

        deviceState.textContent =
            error.status === 404

                ? "Die Geräteverwaltung ist in dieser Serverumgebung noch nicht aktiviert."

                : "Die Geräteliste konnte nicht geladen werden. Geräteänderungen bleiben bis zur nächsten erfolgreichen Abfrage deaktiviert.";

        if (error.status === 401) {
            redirectToLogin();
        }

        updateDeviceControls();
    }

    async function readOwnedDevices() {

        deviceFresh = false;

        updateDeviceControls();

        try {

            const result = await api(
                "/api/owner/devices"
            );

            ownedDevices =
                validateOwnedDevices(result);

            deviceFresh = true;

            renderOwnedDevices();

        } catch (error) {

            markDeviceListUnavailable(error);
        }
    }

    async function refreshOwnedDevices() {

        if (deviceBusy || leaving) {
            return;
        }

        deviceBusy = true;

        updateDeviceControls();

        try {

            await readOwnedDevices();

        } finally {

            deviceBusy = false;

            updateDeviceControls();
        }
    }

    async function performDeviceAction(
        path,
        body,
        successText,
        expectedField
    ) {

        if (
            deviceBusy ||
            !deviceFresh ||
            leaving
        ) {
            return;
        }

        deviceBusy = true;
        deviceFresh = false;

        deviceFeedback.hidden = true;

        updateDeviceControls();

        try {

            const result = await api(
                path,
                {
                    method: "POST",
                    body: JSON.stringify(body)
                }
            );

            if (
                result[expectedField] !== true
            ) {
                throw new Error(
                    "Unexpected mutation response"
                );
            }

            if (
                path === "/api/owner/devices/claim"
            ) {

                deviceCode.value = "";

                deviceName.value =
                    "Spielinstallation";
            }

            showDeviceFeedback(
                successText,
                true
            );

        } catch (error) {

            if (error.status === 401) {

                redirectToLogin();

                return;
            }

            if (
                path === "/api/owner/devices/claim" &&
                error.status === 409
            ) {
                deviceCode.value = "";
            }

            showDeviceFeedback(
                deviceErrorText(error)
            );

        } finally {

            try {

                if (!leaving) {

                    // Always obtain the actual database state.
                    // Never repeat a mutation automatically.
                    await readOwnedDevices();
                }

            } finally {

                deviceBusy = false;

                updateDeviceControls();
            }
        }
    }

    deviceClaimForm.addEventListener(
        "submit",
        event => {

            event.preventDefault();

            const code =
                deviceCode.value.trim();

            const name =
                deviceName.value.trim();

            if (
                !/^[A-Za-z0-9_-]{22}$/.test(code)
            ) {

                showDeviceFeedback(
                    "Der Kopplungscode muss aus 22 gültigen Zeichen bestehen."
                );

                return;
            }

            if (!name || name.length > 40) {

                showDeviceFeedback(
                    "Der Gerätename muss 1 bis 40 Zeichen enthalten."
                );

                return;
            }

            void performDeviceAction(
                "/api/owner/devices/claim",

                {
                    code,
                    name
                },

                "Die Spielinstallation wurde erfolgreich verbunden.",

                "linked"
            );
        }
    );

    deviceRefresh.addEventListener(
        "click",
        () => {

            deviceFeedback.hidden = true;

            void refreshOwnedDevices();
        }
    );

    function openDeviceView() {

        if (
            window.location.hash === "#devices"
        ) {

            void refreshOwnedDevices();

        } else {

            deviceCode.value = "";
        }
    }

    window.addEventListener(
        "hashchange",
        openDeviceView
    );

    window.addEventListener(
        "pageshow",
        event => {

            if (event.persisted) {

                deviceFresh = false;
                ownedDevices = [];

                deviceList.replaceChildren();

                deviceCode.value = "";

                updateDeviceControls();

                openDeviceView();
            }
        }
    );

    updateDeviceControls();

    openDeviceView();

    updateControls();

    refreshDiagnostic();

    void refresh();
})();`;
