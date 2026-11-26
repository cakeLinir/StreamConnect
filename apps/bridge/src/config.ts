
import { resolve } from "node:path";

export interface OAuthRuntimeConfig {
    enabled: boolean;
    clientId?: string;
    clientSecret?: string;
    redirectUri?: string;
    successRedirectUri?: string;
    scopes: string[];
    encryptionKey?: string;
    tokenFile?: string;
    host: string;
    port: number;
    callbackPath: string;
}

export interface BridgeRuntimeConfig {
    oauth: OAuthRuntimeConfig;
}

function required(
    name: string
): string {
    const value = process.env[name];

    if (!value?.trim()) {
        throw new Error(
            `${name} is required.`
        );
    }

    return value;
}

function parsePort(
    value: string | undefined,
    fallback: number
): number {
    if (value === undefined) {
        return fallback;
    }

    if (!/^\d+$/.test(value)) {
        throw new Error(
            "Invalid BRIDGE_OAUTH_PORT."
        );
    }

    const port = Number(value);

    if (
        !Number.isInteger(port) ||
        port < 1 ||
        port > 65535
    ) {
        throw new Error(
            "Invalid BRIDGE_OAUTH_PORT."
        );
    }

    return port;
}

export function loadBridgeConfig():
    BridgeRuntimeConfig {
    const enabledValue =
        process.env.BRIDGE_OAUTH_ENABLED ??
        "false";

    if (
        enabledValue !== "true" &&
        enabledValue !== "false"
    ) {
        throw new Error(
            "BRIDGE_OAUTH_ENABLED must be true or false."
        );
    }

    const enabled =
        enabledValue === "true";

    const host =
        process.env.BRIDGE_OAUTH_HOST ??
        "127.0.0.1";

    const port = parsePort(
        process.env.BRIDGE_OAUTH_PORT,
        3003
    );

    const callbackPath =
        "/bridge/auth/twitch/callback";

    const scopes = (
        process.env.TWITCH_OAUTH_SCOPES ??
        "user:read:chat"
    )
        .split(/\s+/)
        .filter(Boolean);

    if (!enabled) {
        return {
            oauth: {
                enabled: false,
                scopes,
                host,
                port,
                callbackPath
            }
        };
    }

    // Der HTTP-Listener bleibt zunächst
    // ausschließlich lokal erreichbar.
    if (
        host !== "127.0.0.1" &&
        host !== "::1"
    ) {
        throw new Error(
            "OAuth HTTP listener must bind to loopback."
        );
    }

    const clientId =
        required("TWITCH_CLIENT_ID");

    const clientSecret =
        required("TWITCH_CLIENT_SECRET");

    const redirectUri =
        required("TWITCH_OAUTH_REDIRECT_URI");

    const successRedirectUri =
        process.env.BRIDGE_OAUTH_SUCCESS_REDIRECT_URI ??
        new URL("/dashboard", redirectUri).toString();

    const encryptionKey =
        required("TWITCH_TOKEN_ENCRYPTION_KEY");

    const tokenFile = resolve(
        process.env.TWITCH_TOKEN_FILE ??
        "./data/twitch-tokens.enc"
    );

    const redirect = new URL(redirectUri);

    if (
        redirect.protocol !== "https:" &&
        !(
            redirect.protocol === "http:" &&
            (
                redirect.hostname === "localhost" ||
                redirect.hostname === "127.0.0.1"
            )
        )
    ) {
        throw new Error(
            "OAuth redirect URI must use HTTPS or local HTTP."
        );
    }

    if (
        redirect.pathname !== callbackPath ||
        redirect.search ||
        redirect.hash
    ) {
        throw new Error(
            "OAuth redirect URI must match the callback path without query or fragment."
        );
    }

    const successRedirect = new URL(successRedirectUri);
    if (
        (successRedirect.protocol !== "https:" &&
            !(
                successRedirect.protocol === "http:" &&
                ["localhost", "127.0.0.1"].includes(
                    successRedirect.hostname
                )
            )) ||
        successRedirect.username ||
        successRedirect.password ||
        successRedirect.pathname !== "/dashboard" ||
        successRedirect.search ||
        successRedirect.hash
    ) {
        throw new Error(
            "BRIDGE_OAUTH_SUCCESS_REDIRECT_URI must be a trusted dashboard URL."
        );
    }

    if (
        !/^[0-9a-fA-F]{64}$/.test(
            encryptionKey
        )
    ) {
        throw new Error(
            "TWITCH_TOKEN_ENCRYPTION_KEY must be 64 hex characters."
        );
    }

    if (scopes.length === 0) {
        throw new Error(
            "At least one Twitch OAuth scope is required."
        );
    }

    return {
        oauth: {
            enabled,
            clientId,
            clientSecret,
            redirectUri,
            successRedirectUri,
            scopes,
            encryptionKey,
            tokenFile,
            host,
            port,
            callbackPath
        }
    };
}
