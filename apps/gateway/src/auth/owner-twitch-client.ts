export interface OwnerTwitchClientConfig {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    fetchImpl?: typeof fetch;
}

export interface OwnerTwitchIdentity {
    twitchUserId: string;
    login: string;
    expiresIn: number;
}

export class OwnerTwitchClient {
    private readonly request: typeof fetch;

    constructor(
        private readonly config: OwnerTwitchClientConfig
    ) {
        if (
            !config.clientId?.trim() ||
            !config.clientSecret?.trim() ||
            !config.redirectUri?.trim()
        ) {
            throw new Error("Incomplete owner OAuth configuration.");
        }

        const redirect = new URL(config.redirectUri);

        if (
            redirect.protocol !== "https:" &&
            !(
                redirect.protocol === "http:" &&
                ["localhost", "127.0.0.1"].includes(
                    redirect.hostname
                )
            )
        ) {
            throw new Error("Invalid OAuth redirect protocol.");
        }

        this.request = config.fetchImpl ?? fetch;
    }

    authorizationUrl(state: string): string {
        if (!/^[A-Za-z0-9_-]{43}$/.test(state)) {
            throw new Error("Invalid owner OAuth state.");
        }

        const url = new URL(
            "https://id.twitch.tv/oauth2/authorize"
        );

        url.searchParams.set("response_type", "code");
        url.searchParams.set("client_id", this.config.clientId);
        url.searchParams.set("redirect_uri", this.config.redirectUri);
        url.searchParams.set("state", state);

        return url.toString();
    }

    async authenticate(code: string): Promise<OwnerTwitchIdentity> {
        if (typeof code !== "string" || !code.trim()) {
            throw new Error("Authorization code required.");
        }

        const parameters = new URLSearchParams({
            client_id: this.config.clientId,
            client_secret: this.config.clientSecret,
            grant_type: "authorization_code",
            code,
            redirect_uri: this.config.redirectUri
        });

        const tokenResponse = await this.request(
            "https://id.twitch.tv/oauth2/token",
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

        if (!tokenResponse.ok) {
            throw new Error("Twitch token exchange failed.");
        }

        const tokenBody: unknown = await tokenResponse.json();

        if (
            typeof tokenBody !== "object" ||
            tokenBody === null ||
            !("access_token" in tokenBody) ||
            typeof tokenBody.access_token !== "string" ||
            !tokenBody.access_token ||
            !("token_type" in tokenBody) ||
            typeof tokenBody.token_type !== "string" ||
            tokenBody.token_type.toLowerCase() !== "bearer"
        ) {
            throw new Error("Invalid Twitch token response.");
        }

        const accessToken = tokenBody.access_token;

        const validationResponse = await this.request(
            "https://id.twitch.tv/oauth2/validate",
            {
                method: "GET",
                headers: {
                    Authorization: `OAuth ${accessToken}`
                },
                redirect: "error",
                signal: AbortSignal.timeout(10000)
            }
        );

        if (!validationResponse.ok) {
            throw new Error("Twitch token validation failed.");
        }

        const validated: unknown = await validationResponse.json();

        if (
            typeof validated !== "object" ||
            validated === null ||
            !("client_id" in validated) ||
            validated.client_id !== this.config.clientId ||
            !("user_id" in validated) ||
            typeof validated.user_id !== "string" ||
            !/^[0-9]+$/.test(validated.user_id) ||
            !("login" in validated) ||
            typeof validated.login !== "string" ||
            !validated.login.trim() ||
            !("expires_in" in validated) ||
            typeof validated.expires_in !== "number" ||
            !Number.isSafeInteger(validated.expires_in) ||
            validated.expires_in <= 0
        ) {
            throw new Error("Invalid validated Twitch identity.");
        }

        return {
            twitchUserId: validated.user_id,
            login: validated.login,
            expiresIn: validated.expires_in
        };
    }
}