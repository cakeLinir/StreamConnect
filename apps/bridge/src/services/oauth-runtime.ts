
import { OAuthStateStore } from "../auth/oauth-state-store.js";
import { TwitchTokenStore } from "../auth/token-store.js";
import { TwitchOAuthClient } from "../auth/twitch-oauth-client.js";
import { TwitchOAuthService } from "../auth/twitch-oauth-service.js";
import {
    TwitchTokenLifecycle,
    type ReauthorizationReason
} from "../auth/twitch-token-lifecycle.js";
import { OAuthHttpServer } from "../auth/oauth-http-server.js";

import type { OAuthRuntimeConfig } from "../config.js";
import type { TwitchOAuthResult } from "../auth/twitch-oauth-service.js";

export interface OAuthRuntime {
    readonly tokens: TwitchTokenStore;
    readonly oauth: TwitchOAuthClient;
    readonly lifecycle: TwitchTokenLifecycle;
    createChatAuthorization(twitchUserId: string): string;
    close(): Promise<void>;
}

export async function startOAuthRuntime(
    config: OAuthRuntimeConfig,
    onAccountLinked?: (account: TwitchOAuthResult) => void,
    onAuthorizationRequired?: (twitchUserId: string, reason: ReauthorizationReason) => void,
    onTokenAvailable?: (streamerId: string) => void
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
    const scopes = [...new Set([...config.scopes, "user:read:chat"])];

    const oauth = new TwitchOAuthClient({
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        redirectUri: config.redirectUri,
        scopes
    });

    const lifecycle = new TwitchTokenLifecycle({
        tokens,
        oauth,
        clientId: config.clientId,
        requiredScopes: scopes,
        onStatus(status) {
            console.log(JSON.stringify({ event: "twitch_oauth_lifecycle", ...status }));
            if (status.status === "validated" || status.status === "refreshed") {
                onTokenAvailable?.(status.streamerId);
            }
        },
        ...(onAuthorizationRequired && { onAuthorizationRequired })
    });

    const service = new TwitchOAuthService({
        states,
        oauth,
        tokens,
        redirectUri: config.redirectUri,
        requiredScopes: scopes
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
            lifecycle,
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
                        await lifecycle.close();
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
            await lifecycle.close();
            await tokens.close();
        }

        throw error;
    }
}
