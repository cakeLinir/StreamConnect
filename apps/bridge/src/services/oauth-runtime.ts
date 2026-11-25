
import { randomBytes } from "node:crypto";

import { OAuthStateStore } from "../auth/oauth-state-store.js";
import { TwitchTokenStore } from "../auth/token-store.js";
import { TwitchOAuthClient } from "../auth/twitch-oauth-client.js";
import { TwitchOAuthService } from "../auth/twitch-oauth-service.js";
import { OAuthHttpServer } from "../auth/oauth-http-server.js";

import type { OAuthRuntimeConfig } from "../config.js";
import type { TwitchOAuthResult } from "../auth/twitch-oauth-service.js";

export interface OAuthRuntime {
    readonly tokens: TwitchTokenStore;
    readonly oauth: TwitchOAuthClient;
    close(): Promise<void>;
}

export async function startOAuthRuntime(
    config: OAuthRuntimeConfig,
    onAccountLinked?: (account: TwitchOAuthResult) => void
): Promise<OAuthRuntime | null> {
    if (!config.enabled) {
        console.log("[Bridge] OAuth HTTP runtime disabled.");
        return null;
    }

    if (
        !config.clientId ||
        !config.clientSecret ||
        !config.redirectUri ||
        !config.encryptionKey ||
        !config.tokenFile
    ) {
        throw new Error("Incomplete OAuth runtime configuration.");
    }

    const tokens = new TwitchTokenStore(
        config.tokenFile,
        config.encryptionKey
    );

    await tokens.load();

    const states = new OAuthStateStore();

    const oauth = new TwitchOAuthClient({
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        redirectUri: config.redirectUri,
        scopes: config.scopes
    });

    const service = new TwitchOAuthService({
        states,
        oauth,
        tokens,
        redirectUri: config.redirectUri,
        requiredScopes: config.scopes
    });

    const setupStreamerId =
        process.env.STREAMCONNECT_BOOTSTRAP_STREAMER_ID?.trim();

    // Keine Bootstrap-Freigabe ohne explizite Streamer-ID.
    // Bereits gespeicherte Konten benötigen keine neue Freigabe.
    const needsBootstrap =
        tokens.listStreamerIds().length === 0;

    if (needsBootstrap && !setupStreamerId) {
        await tokens.close();
        throw new Error(
            "STREAMCONNECT_BOOTSTRAP_STREAMER_ID is required for initial OAuth setup."
        );
    }

    const setupKey = randomBytes(32).toString("hex");

    const server = new OAuthHttpServer({
        service,
        host: config.host,
        port: config.port,
        callbackPath: config.callbackPath,
        setupKey,
        setupStreamerId: setupStreamerId ?? "__setup_disabled__",
        onAccountLinked
    });

    try {
        const port = await server.listen();

        console.log(
            `[Bridge] OAuth callback listening on ${config.host}:${port}.`
        );

        if (needsBootstrap) {
            console.log(
                "[Bridge] Initial Twitch OAuth setup URL:"
            );
            console.log(
                `http://127.0.0.1:${port}/auth/twitch/start?key=${setupKey}`
            );
            console.log(
                "[Bridge] Keep this URL private; it can be used once."
            );
        }

        let closing: Promise<void> | null = null;

        return {
            tokens,
            oauth,

            close(): Promise<void> {
                if (closing) return closing;

                closing = (async () => {
                    try {
                        await server.close();
                    } finally {
                        await tokens.close();
                    }
                })();

                return closing;
            }
        };
    } catch (error) {
        try {
            await server.close();
        } finally {
            await tokens.close();
        }

        throw error;
    }
}
