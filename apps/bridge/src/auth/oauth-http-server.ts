
import {
    createServer,
    type IncomingMessage,
    type ServerResponse
} from "node:http";

import type { AddressInfo } from "node:net";

import { TwitchOAuthService } from "./twitch-oauth-service.js";
import type { TwitchOAuthResult } from "./twitch-oauth-service.js";

export interface OAuthHttpServerOptions {
    service: TwitchOAuthService;
    host: string;
    port: number;
    callbackPath: string;
    successRedirectUri?: string;
    onAccountLinked?: (account: TwitchOAuthResult) => void;
}

export class OAuthHttpServer {
    private readonly options: OAuthHttpServerOptions;

    private readonly server = createServer(
        (request, response) => {
            void this.handle(request, response);
        }
    );

    constructor(options: OAuthHttpServerOptions) {
        if (
            !options.callbackPath.startsWith("/") ||
            options.callbackPath.startsWith("//")
        ) {
            throw new Error("Invalid OAuth callback path.");
        }

        if (options.successRedirectUri) {
            const redirect = new URL(options.successRedirectUri);
            if (
                (redirect.protocol !== "https:" &&
                    !(
                        redirect.protocol === "http:" &&
                        ["localhost", "127.0.0.1"].includes(
                            redirect.hostname
                        )
                    )) ||
                redirect.username ||
                redirect.password ||
                redirect.pathname !== "/dashboard" ||
                redirect.search ||
                redirect.hash
            ) {
                throw new Error("Invalid OAuth success redirect.");
            }
        }

        if (
            !Number.isInteger(options.port) ||
            options.port < 0 ||
            options.port > 65535
        ) {
            throw new Error("Invalid OAuth HTTP port.");
        }

        if (!["127.0.0.1", "::1"].includes(options.host)) {
            throw new Error("OAuth HTTP host must be loopback.");
        }

        this.options = options;
    }

    private send(
        response: ServerResponse,
        status: number,
        message: string
    ): void {
        response.writeHead(status, {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'",
            "X-Frame-Options": "DENY"
        });

        response.end(message);
    }

    private async handle(
        request: IncomingMessage,
        response: ServerResponse
    ): Promise<void> {
        try {
            const url = new URL(
                request.url ?? "/",
                "http://localhost"
            );

            if (request.method !== "GET") {
                response.setHeader("Allow", "GET");
                this.send(response, 405, "Method not allowed.");
                return;
            }

            if (url.pathname !== this.options.callbackPath) {
                this.send(response, 404, "Not found.");
                return;
            }

            const state = url.searchParams.get("state");
            const code = url.searchParams.get("code");
            const error = url.searchParams.get("error");

            if (error !== null) {
                if (state) {
                    this.options.service.cancelAuthorization(state);
                }

                this.send(
                    response,
                    400,
                    "Twitch authorization was denied."
                );
                return;
            }

            if (!state || !code) {
                this.send(
                    response,
                    400,
                    "Missing OAuth parameters."
                );
                return;
            }

            const result =
                await this.options.service.completeAuthorization(
                    state,
                    code
                );

            console.log(
                `[Bridge] Twitch account linked: ${result.twitchLogin}`
            );

            try {
                this.options.onAccountLinked?.(result);
            } catch (error) {
                console.error(
                    "[Bridge] Channel registration notification failed:",
                    error instanceof Error ? error.message : "Unknown error"
                );
            }

            if (this.options.successRedirectUri) {
                response.writeHead(303, {
                    Location: this.options.successRedirectUri,
                    "Cache-Control": "no-store",
                    "Referrer-Policy": "no-referrer"
                });
                response.end();
            } else {
                this.send(
                    response,
                    200,
                    "Twitch account connected successfully."
                );
            }
        } catch (error) {
            console.error(
                "[Bridge] OAuth request failed:",
                error instanceof Error ? error.message : "Unknown error"
            );

            this.send(
                response,
                400,
                "Twitch authorization failed."
            );
        }
    }

    async listen(): Promise<number> {
        await new Promise<void>((resolve, reject) => {
            this.server.once("error", reject);

            this.server.listen(
                this.options.port,
                this.options.host,
                () => {
                    this.server.off("error", reject);
                    resolve();
                }
            );
        });

        const address = this.server.address();

        if (!address || typeof address === "string") {
            throw new Error("Unable to determine OAuth HTTP port.");
        }

        return (address as AddressInfo).port;
    }

    async close(): Promise<void> {
        if (!this.server.listening) return;

        await new Promise<void>((resolve, reject) => {
            this.server.close(error => {
                if (error) reject(error);
                else resolve();
            });
        });
    }
}
