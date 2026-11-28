
const TWITCH_AUTHORIZE_URL =
    "https://id.twitch.tv/oauth2/authorize";

const TWITCH_TOKEN_URL =
    "https://id.twitch.tv/oauth2/token";

const TWITCH_VALIDATE_URL =
    "https://id.twitch.tv/oauth2/validate";

const TWITCH_REVOKE_URL =
    "https://id.twitch.tv/oauth2/revoke";

export class TwitchOAuthError extends Error {
    constructor(
        readonly reason: "http" | "network" | "invalid_refresh_token" | "client_mismatch",
        readonly httpStatus: number | null = null,
        readonly retryAfterMs = 0
    ) {
        super({
            http: `Twitch OAuth request failed: HTTP ${httpStatus}`,
            network: "Twitch OAuth network request failed.",
            invalid_refresh_token: "Twitch refresh token is invalid.",
            client_mismatch: "Twitch token belongs to another application."
        }[reason]);
        this.name = "TwitchOAuthError";
    }

    get retryable(): boolean {
        return this.reason === "network" || this.httpStatus === 408 ||
            this.httpStatus === 429 || (this.httpStatus ?? 0) >= 500;
    }
}

function retryAfterMs(response: Response): number {
    const header = response.headers.get("retry-after");
    const delay = header === null ? 0 : /^\d+$/.test(header)
        ? Number(header) * 1000 : Date.parse(header) - Date.now();
    const reset = Number(response.headers.get("ratelimit-reset")) * 1000 - Date.now();
    return Math.max(0, Number.isFinite(delay) ? delay : 0, Number.isFinite(reset) ? reset : 0);
}

export interface TwitchOAuthConfig {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    scopes: string[];
    fetchImpl?: typeof fetch;
}

export interface TwitchOAuthTokens {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    scopes: string[];
}

export interface TwitchValidatedUser {
    userId: string;
    login: string;
    clientId: string;
    scopes: string[];
    expiresIn: number;
}

function asObject(
    value: unknown
): Record<string, unknown> {
    if (
        typeof value !== "object" ||
        value === null ||
        Array.isArray(value)
    ) {
        throw new Error("Invalid Twitch response.");
    }

    return value as Record<string, unknown>;
}

function requiredString(
    value: unknown,
    field: string
): string {
    if (
        typeof value !== "string" ||
        value.trim().length === 0
    ) {
        throw new Error(
            `Invalid Twitch response field: ${field}`
        );
    }

    return value;
}

function requiredSeconds(
    value: unknown
): number {
    if (
        typeof value !== "number" ||
        !Number.isSafeInteger(value) ||
        value < 0
    ) {
        throw new Error(
            "Invalid Twitch token expiration."
        );
    }

    return value;
}

function requiredScopes(
    value: unknown
): string[] {
    if (
        !Array.isArray(value) ||
        !value.every(
            item => typeof item === "string"
        )
    ) {
        throw new Error(
            "Invalid Twitch token scopes."
        );
    }

    return [...value];
}

export class TwitchOAuthClient {
    private readonly config: TwitchOAuthConfig;
    private readonly request: typeof fetch;

    constructor(config: TwitchOAuthConfig) {
        if (
            !config.clientId?.trim() ||
            !config.clientSecret?.trim() ||
            !config.redirectUri?.trim()
        ) {
            throw new Error(
                "Incomplete Twitch OAuth configuration."
            );
        }

        const redirect = new URL(
            config.redirectUri
        );

        if (
            redirect.protocol !== "https:" &&
            !(
                redirect.protocol === "http:" &&
                ["localhost", "127.0.0.1"].includes(
                    redirect.hostname
                )
            )
        ) {
            throw new Error(
                "OAuth redirect must use HTTPS or local HTTP."
            );
        }

        if (
            !Array.isArray(config.scopes) ||
            !config.scopes.every(
                scope =>
                    typeof scope === "string" &&
                    scope.trim().length > 0
            )
        ) {
            throw new Error(
                "Invalid Twitch OAuth scopes."
            );
        }

        this.config = {
            ...config,
            scopes: [...config.scopes]
        };

        this.request = config.fetchImpl ?? fetch;
    }

    createAuthorizationUrl(state: string): string {
        if (
            !/^[a-f0-9]{64}$/i.test(state)
        ) {
            throw new Error(
                "Invalid OAuth state."
            );
        }

        const url = new URL(
            TWITCH_AUTHORIZE_URL
        );

        url.searchParams.set(
            "response_type",
            "code"
        );

        url.searchParams.set(
            "client_id",
            this.config.clientId
        );

        url.searchParams.set(
            "redirect_uri",
            this.config.redirectUri
        );

        url.searchParams.set(
            "scope",
            this.config.scopes.join(" ")
        );

        url.searchParams.set(
            "state",
            state
        );

        return url.toString();
    }

    private async postToken(
        parameters: URLSearchParams
    ): Promise<TwitchOAuthTokens> {
        const response = await this.fetchOAuth(
            TWITCH_TOKEN_URL,
            {
                method: "POST",
                headers: {
                    "Content-Type":
                        "application/x-www-form-urlencoded"
                },
                body: parameters.toString(),
                redirect: "error",
                signal: AbortSignal.timeout(10000)
            }
        );

        if (!response.ok) {
            if (
                parameters.get("grant_type") === "refresh_token" &&
                (response.status === 400 || response.status === 401)
            ) {
                const body = await response.json().catch(() => null);
                const message = typeof body?.message === "string"
                    ? body.message.trim().toLowerCase().replace(/\.$/, "") : "";
                if (message === "invalid refresh token" || body?.error === "invalid_grant") {
                    throw new TwitchOAuthError("invalid_refresh_token", response.status);
                }
            }
            throw new TwitchOAuthError("http", response.status, retryAfterMs(response));
        }

        const body = asObject(
            await response.json()
        );

        if (
            typeof body.token_type !== "string" ||
            body.token_type.toLowerCase() !== "bearer"
        ) {
            throw new Error(
                "Unexpected Twitch token type."
            );
        }

        return {
            accessToken: requiredString(
                body.access_token,
                "access_token"
            ),
            refreshToken: requiredString(
                body.refresh_token,
                "refresh_token"
            ),
            expiresIn: requiredSeconds(
                body.expires_in
            ),
            scopes: requiredScopes(
                body.scope
            )
        };
    }

    async exchangeCode(
        code: string
    ): Promise<TwitchOAuthTokens> {
        if (!code.trim()) {
            throw new Error(
                "Authorization code is required."
            );
        }

        const parameters =
            new URLSearchParams({
                client_id:
                    this.config.clientId,
                client_secret:
                    this.config.clientSecret,
                grant_type:
                    "authorization_code",
                code,
                redirect_uri:
                    this.config.redirectUri
            });

        return this.postToken(parameters);
    }

    async refreshTokens(
        refreshToken: string
    ): Promise<TwitchOAuthTokens> {
        if (!refreshToken.trim()) {
            throw new Error(
                "Refresh token is required."
            );
        }

        const parameters =
            new URLSearchParams({
                client_id:
                    this.config.clientId,
                client_secret:
                    this.config.clientSecret,
                grant_type:
                    "refresh_token",
                refresh_token:
                    refreshToken
            });

        return this.postToken(parameters);
    }

    async validateToken(
        accessToken: string
    ): Promise<TwitchValidatedUser> {
        if (!accessToken.trim()) {
            throw new Error(
                "Access token is required."
            );
        }

        const response = await this.fetchOAuth(
            TWITCH_VALIDATE_URL,
            {
                method: "GET",
                headers: {
                    Authorization:
                        `OAuth ${accessToken}`
                },
                redirect: "error",
                signal: AbortSignal.timeout(10000)
            }
        );

        if (!response.ok) {
            throw new TwitchOAuthError("http", response.status, retryAfterMs(response));
        }

        const body = asObject(
            await response.json()
        );

        const clientId = requiredString(
            body.client_id,
            "client_id"
        );

        if (
            clientId !== this.config.clientId
        ) {
            throw new TwitchOAuthError("client_mismatch");
        }

        return {
            clientId,
            userId: requiredString(
                body.user_id,
                "user_id"
            ),
            login: requiredString(
                body.login,
                "login"
            ),
            scopes: requiredScopes(
                body.scopes
            ),
            expiresIn: requiredSeconds(
                body.expires_in
            )
        };
    }

    private async fetchOAuth(url: string, options: RequestInit): Promise<Response> {
        try {
            return await this.request(url, options);
        } catch {
            throw new TwitchOAuthError("network");
        }
    }

    async revokeToken(accessToken: string): Promise<void> {
        if (!accessToken.trim()) {
            throw new Error("Access token is required.");
        }

        const response = await this.request(
            TWITCH_REVOKE_URL,
            {
                method: "POST",
                headers: {
                    "Content-Type":
                        "application/x-www-form-urlencoded"
                },
                body: new URLSearchParams({
                    client_id: this.config.clientId,
                    token: accessToken
                }).toString(),
                redirect: "error",
                signal: AbortSignal.timeout(10000)
            }
        );

        if (!response.ok) {
            throw new Error(
                `Twitch token revocation failed: HTTP ${response.status}`
            );
        }
    }
}
