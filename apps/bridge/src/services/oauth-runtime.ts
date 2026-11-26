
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
    createChatAuthorization(twitchUserId: string): string;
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

    const server = new OAuthHttpServer({
        service,
        host: config.host,
        port: config.port,
        callbackPath: config.callbackPath,
        successRedirectUri: config.successRedirectUri,
        onAccountLinked
    });

    try {
        const port = await server.listen();

        console.log(
            `[Bridge] OAuth callback listening on ${config.host}:${port}.`
        );

        let closing: Promise<void> | null = null;

        return {
            tokens,
            oauth,
            createChatAuthorization(twitchUserId) {
                return service.createAuthorizationForTwitchUser(
                    twitchUserId
                );
            },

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
