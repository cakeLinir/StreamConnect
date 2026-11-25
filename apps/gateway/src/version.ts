import { readFileSync } from "node:fs";

const metadata: unknown = JSON.parse(
    readFileSync(
        new URL("../package.json", import.meta.url),
        "utf8"
    )
);

if (
    typeof metadata !== "object" ||
    metadata === null ||
    !("version" in metadata) ||
    typeof metadata.version !== "string" ||
    !metadata.version.trim()
) {
    throw new Error("Invalid application package version.");
}

export const APP_VERSION = metadata.version;
