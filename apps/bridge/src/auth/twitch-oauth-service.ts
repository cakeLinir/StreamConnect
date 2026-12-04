import { randomUUID } from "node:crypto";
import {
    OAuthStateStore
} from "./oauth-state-store.js";

import {
    TwitchOAuthClient
} from "./twitch-oauth-client.js";

import {
    TwitchTokenStore
} from "./token-store.js";

export interface TwitchOAuthServiceOptions {
    states: OAuthStateStore;
    oauth: TwitchOAuthClient;
    tokens: TwitchTokenStore;
    redirectUri: string;
    requiredScopes: string[];
    now?: () => number;
}

export interface TwitchOAuthResult {
    streamerId: string;
    twitchUserId: string;
    twitchLogin: string;
}

export class TwitchOAuthService {
    private readonly options:
        TwitchOAuthServiceOptions;

    private readonly now: () => number;

    /**
     * Serialisiert OAuth-Abschlüsse innerhalb
     * dieser Service-Instanz.
     */
    private completionQueue: Promise<void> =
        Promise.resolve();

    constructor(options: TwitchOAuthServiceOptions) {
        if (!options.redirectUri.trim()) {
            throw new Error(
                "OAuth redirect URI is required."
            );
        }

        if (
            !Array.isArray(options.requiredScopes) ||
            !options.requiredScopes.every(
                scope =>
                    typeof scope === "string" &&
                    scope.trim().length > 0
            )
        ) {
            throw new Error(
                "Invalid required Twitch scopes."
            );
        }

        this.options = {
            ...options,
            requiredScopes: [
                ...options.requiredScopes
            ]
        };

        this.now = options.now ?? Date.now;
    }

    createAuthorizationForTwitchUser(
        twitchUserId: string
    ): string {
        if (
            typeof twitchUserId !== "string" ||
            !/^[0-9]+$/.test(twitchUserId)
        ) {
            throw new Error("Verified Twitch user ID is required.");
        }

        if (
            this.options.tokens.hasPendingRevocation(
                twitchUserId
            ) ||
            this.options.tokens.isRevocationTransition(
                twitchUserId
            )
        ) {
            throw new Error(
                "Pending Twitch revocation blocks new authorization."
            );
        }

        const existingStreamerId =
            this.options.tokens.listStreamerIds().find(
                streamerId =>
                    this.options.tokens.get(streamerId)
                        ?.twitchUserId === twitchUserId
            );
        const streamerId = existingStreamerId ?? twitchUserId;
        const state = this.options.states.create(
            streamerId,
            this.options.redirectUri,
            twitchUserId
        );

        return this.options.oauth.createAuthorizationUrl(state);
    }

    /**
     * Invalidiert einen ausstehenden OAuth-State.
     * Ein bereits verbrauchter oder abgelaufener
     * State liefert false.
     */
    cancelAuthorization(state: string): boolean {
        return (
            this.options.states.consume(state) !== null
        );
    }

    /**
     * Öffentlicher Abschluss.
     *
     * Die Warteschlange verhindert innerhalb
     * dieser Instanz, dass zwei Abschlüsse
     * gleichzeitig dieselbe Kontozuordnung
     * prüfen und speichern.
     */
    async completeAuthorization(
        state: string,
        code: string
    ): Promise<TwitchOAuthResult> {
        const operation = this.completionQueue.then(
            () => this.completeAuthorizationInternal(
                state,
                code
            )
        );

        this.completionQueue = operation.then(
            () => undefined,
            () => undefined
        );

        return operation;
    }

    private async completeAuthorizationInternal(
        state: string,
        code: string
    ): Promise<TwitchOAuthResult> {
        const pending =
            this.options.states.consume(state);

        if (!pending) {
            throw new Error(
                "Invalid or expired OAuth state."
            );
        }

        if (
            pending.redirectUri !==
            this.options.redirectUri
        ) {
            throw new Error(
                "OAuth redirect mismatch."
            );
        }

        if (
            typeof code !== "string" ||
            !code.trim()
        ) {
            throw new Error(
                "Authorization code is required."
            );
        }

        if (
            typeof pending.expectedTwitchUserId === "string" &&
            this.options.tokens.hasPendingRevocation(
                pending.expectedTwitchUserId
            )
        ) {
            throw new Error(
                "Pending Twitch revocation blocks OAuth completion."
            );
        }

        const release =
            this.options.tokens.beginOAuthCompletion(
                pending.expectedTwitchUserId
            );

        try {

        const issued =
            await this.options.oauth.exchangeCode(code);

        const identity =
            await this.options.oauth.validateToken(
                issued.accessToken
            );

        if (identity.userId !== pending.expectedTwitchUserId) {
            throw new Error(
                "Authenticated Twitch account does not match the verified owner."
            );
        }

        const required =
            new Set(this.options.requiredScopes);

        const issuedScopes =
            new Set(issued.scopes);

        const validatedScopes =
            new Set(identity.scopes);

        for (const scope of required) {
            if (
                !issuedScopes.has(scope) ||
                !validatedScopes.has(scope)
            ) {
                throw new Error(
                    `Missing Twitch scope: ${scope}`
                );
            }
        }

        if (
            !Number.isSafeInteger(issued.expiresIn) ||
            issued.expiresIn <= 0 ||
            !Number.isSafeInteger(identity.expiresIn) ||
            identity.expiresIn <= 0
        ) {
            throw new Error(
                "Invalid Twitch token expiration."
            );
        }

        const existingIds =
            this.options.tokens.listStreamerIds();

        for (const streamerId of existingIds) {
            if (
                streamerId === pending.streamerId
            ) {
                continue;
            }

            const existing =
                this.options.tokens.get(streamerId);

            if (
                existing?.twitchUserId ===
                identity.userId
            ) {
                throw new Error(
                    "Twitch account is already linked."
                );
            }
        }

        const timestamp = this.now();

        const expiresIn = Math.min(
            issued.expiresIn,
            identity.expiresIn
        );

        await this.options.tokens.save({
            streamerId: pending.streamerId,
            twitchUserId: identity.userId,
            twitchLogin: identity.login,
            authorizationId: randomUUID(),
            accessToken: issued.accessToken,
            refreshToken: issued.refreshToken,
            scopes: identity.scopes,
            expiresAt: new Date(
                timestamp + expiresIn * 1000
            ).toISOString(),
            updatedAt:
                new Date(timestamp).toISOString()
        });

        return {
            streamerId: pending.streamerId,
            twitchUserId: identity.userId,
            twitchLogin: identity.login
        };

        } finally {

            release();
        }
    }
}
