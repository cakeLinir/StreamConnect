const DEVICE_ID_PATTERN =
    /^device:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const MAX_BETA_DEVICES = 100;

export function readBetaAllowedDeviceIds(
    env: NodeJS.ProcessEnv = process.env
): ReadonlySet<string> | undefined {

    const mode = env.GATEWAY_BETA_MODE;
    const raw = env.GATEWAY_BETA_ALLOWED_DEVICES;

    if (
        mode !== undefined &&
        mode !== "true" &&
        mode !== "false"
    ) {
        throw new Error(
            "Invalid GATEWAY_BETA_MODE."
        );
    }

    if (mode !== "true") {

        if (raw !== undefined) {
            throw new Error(
                "Beta device list requires explicit beta mode."
            );
        }

        return undefined;
    }

    if (raw === undefined) {
        throw new Error(
            "Missing GATEWAY_BETA_ALLOWED_DEVICES."
        );
    }

    // An explicitly empty list denies access to all devices.
    const values = raw.trim() === ""
        ? []
        : raw.split(",").map(value => value.trim());

    if (
        values.length > MAX_BETA_DEVICES ||
        values.some(value =>
            !DEVICE_ID_PATTERN.test(value)
        )
    ) {
        throw new Error(
            "Invalid beta device list."
        );
    }

    const unique = new Set(values);

    if (unique.size !== values.length) {
        throw new Error(
            "Duplicate beta device identity."
        );
    }

    return unique;
}