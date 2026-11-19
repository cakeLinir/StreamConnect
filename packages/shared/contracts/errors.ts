export type StreamConnectErrorCode =
    | "AUTH_REQUIRED"
    | "AUTH_INVALID"
    | "AUTH_EXPIRED"
    | "ACCESS_DENIED"
    | "INVALID_MESSAGE"
    | "UNSUPPORTED_PROTOCOL_VERSION"
    | "CHANNEL_NOT_AUTHORIZED"
    | "RATE_LIMITED"
    | "INTERNAL_ERROR";

export interface StreamConnectError {
    code: StreamConnectErrorCode;
    message: string;
    retryable: boolean;
}
