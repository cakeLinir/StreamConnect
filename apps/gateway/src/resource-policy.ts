export interface HudResourcePolicy {
    replayBatchSize: number;
    maxInflight: number;
    maxConnectionsPerDevice: number;
    maxConnections: number;
    maxBufferedBytes: number;
    maxSessionHours: number;
}

export const DEFAULT_HUD_RESOURCE_POLICY:
    Readonly<HudResourcePolicy> = Object.freeze({
        replayBatchSize: 100,
        maxInflight: 50,
        maxConnectionsPerDevice: 3,
        maxConnections: 100,
        maxBufferedBytes: 524288,
        maxSessionHours: 48
    });

function validateInteger(
    value: number,
    minimum: number,
    maximum: number,
    name: string
): number {
    if (
        !Number.isSafeInteger(value) ||
        value < minimum ||
        value > maximum
    ) {
        throw new RangeError(
            `${name} must be an integer between ` +
            `${minimum} and ${maximum}.`
        );
    }

    return value;
}

function readInteger(
    env: NodeJS.ProcessEnv,
    name: string,
    fallback: number
): number {
    const raw = env[name];

    if (raw === undefined) {
        return fallback;
    }

    if (!/^\d+$/.test(raw)) {
        throw new Error(
            `Invalid HUD resource environment variable: ${name}`
        );
    }

    return Number(raw);
}

export function validateHudResourcePolicy(
    policy: HudResourcePolicy
): Readonly<HudResourcePolicy> {
    const validated: HudResourcePolicy = {
        replayBatchSize: validateInteger(
            policy.replayBatchSize,
            1,
            1000,
            "HUD replay batch size"
        ),

        maxInflight: validateInteger(
            policy.maxInflight,
            1,
            1000,
            "HUD maximum inflight deliveries"
        ),

        maxConnectionsPerDevice: validateInteger(
            policy.maxConnectionsPerDevice,
            1,
            10,
            "HUD maximum connections per device"
        ),

        maxConnections: validateInteger(
            policy.maxConnections,
            1,
            1000,
            "HUD maximum connections"
        ),

        maxBufferedBytes: validateInteger(
            policy.maxBufferedBytes,
            65536,
            4194304,
            "HUD maximum buffered bytes"
        ),

        maxSessionHours: validateInteger(
            policy.maxSessionHours,
            1,
            168,
            "HUD maximum session hours"
        )
    };

    if (
        validated.maxConnectionsPerDevice >
        validated.maxConnections
    ) {
        throw new Error(
            "HUD per-device connection limit must not " +
            "exceed the global connection limit."
        );
    }

    return Object.freeze(validated);
}

export function readHudResourcePolicy(
    env: NodeJS.ProcessEnv = process.env
): Readonly<HudResourcePolicy> {
    const defaults = DEFAULT_HUD_RESOURCE_POLICY;

    return validateHudResourcePolicy({
        replayBatchSize: readInteger(
            env,
            "GATEWAY_HUD_REPLAY_BATCH_SIZE",
            defaults.replayBatchSize
        ),

        maxInflight: readInteger(
            env,
            "GATEWAY_HUD_MAX_INFLIGHT",
            defaults.maxInflight
        ),

        maxConnectionsPerDevice: readInteger(
            env,
            "GATEWAY_HUD_MAX_CONNECTIONS_PER_DEVICE",
            defaults.maxConnectionsPerDevice
        ),

        maxConnections: readInteger(
            env,
            "GATEWAY_HUD_MAX_CONNECTIONS",
            defaults.maxConnections
        ),

        maxBufferedBytes: readInteger(
            env,
            "GATEWAY_HUD_MAX_BUFFERED_BYTES",
            defaults.maxBufferedBytes
        ),

        maxSessionHours: readInteger(
            env,
            "GATEWAY_HUD_MAX_SESSION_HOURS",
            defaults.maxSessionHours
        )
    });
}