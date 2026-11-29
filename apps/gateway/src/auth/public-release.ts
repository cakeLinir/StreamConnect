import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";

export const RELEASE_VERSION = "0.1.0-beta.4";
export const CANDIDATE_VERSION = "0.1.0-beta.4-rc.1";
export const SUPPORTED_GAME_VERSION = "7 Days to Die 3.4.0 (b10)";
export const CLIENT_ARCHIVE = `HKC-StreamConnect-Client-${CANDIDATE_VERSION}.zip`;
export const RELEASE_METADATA_FILE = "release-metadata.json";
export const DOWNLOAD_PATH = `/assets/releases/${CLIENT_ARCHIVE}`;
export const METADATA_PATH = `/assets/releases/${RELEASE_METADATA_FILE}`;

interface ReleaseMetadata {
    releaseVersion: typeof RELEASE_VERSION;
    clientVersion: typeof RELEASE_VERSION;
    candidateVersion: typeof CANDIDATE_VERSION;
    status: "release-candidate";
    supportedGameVersion: typeof SUPPORTED_GAME_VERSION;
    eacRequired: false;
    eacMustBeDisabled: true;
    fileName: typeof CLIENT_ARCHIVE;
    sizeBytes: number;
    sha256: string;
    changelog: readonly string[];
    downloadPath: typeof DOWNLOAD_PATH;
}

export interface ReleasePreview {
    metadata: ReleaseMetadata;
    zip: Buffer;
}

async function readArtifact(
    path: string,
    maxBytes: number
): Promise<Buffer> {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.size < 1 || stat.size > maxBytes) {
        throw new Error("Invalid release artifact.");
    }
    const bytes = await readFile(path);
    if (bytes.length !== stat.size) {
        throw new Error("Release artifact changed while loading.");
    }
    return bytes;
}

export async function loadReleasePreview(
    directory: string
): Promise<ReleasePreview> {
    const metadataBytes = await readArtifact(
        join(directory, RELEASE_METADATA_FILE),
        16 * 1024
    );
    const candidate: unknown = JSON.parse(metadataBytes.toString("utf8"));
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
        throw new Error("Invalid local release metadata.");
    }

    const fields = candidate as Record<string, unknown>;
    const changelog = fields.changelog;
    if (
        fields.releaseVersion !== RELEASE_VERSION ||
        fields.clientVersion !== RELEASE_VERSION ||
        fields.candidateVersion !== CANDIDATE_VERSION ||
        fields.status !== "release-candidate" ||
        fields.supportedGameVersion !== SUPPORTED_GAME_VERSION ||
        fields.eacRequired !== false ||
        fields.eacMustBeDisabled !== true ||
        fields.fileName !== CLIENT_ARCHIVE ||
        fields.downloadPath !== DOWNLOAD_PATH ||
        typeof fields.sha256 !== "string" ||
        !/^[0-9a-f]{64}$/.test(fields.sha256) ||
        !Array.isArray(changelog) ||
        changelog.length === 0 ||
        !changelog.every(
            entry => typeof entry === "string" && entry.trim().length > 0
        )
    ) {
        throw new Error("Invalid local release metadata.");
    }

    const zip = await readArtifact(join(directory, CLIENT_ARCHIVE), 16 * 1024 * 1024);
    const sha256 = createHash("sha256").update(zip).digest("hex");
    if (
        zip.length < 4 ||
        zip.readUInt32LE(0) !== 0x04034b50 ||
        fields.sizeBytes !== zip.length ||
        fields.sha256 !== sha256
    ) {
        throw new Error("Local release ZIP does not match its metadata.");
    }

    return {
        zip,
        metadata: {
            releaseVersion: RELEASE_VERSION,
            clientVersion: RELEASE_VERSION,
            candidateVersion: CANDIDATE_VERSION,
            status: "release-candidate",
            supportedGameVersion: SUPPORTED_GAME_VERSION,
            eacRequired: false,
            eacMustBeDisabled: true,
            fileName: CLIENT_ARCHIVE,
            sizeBytes: zip.length,
            sha256,
            changelog,
            downloadPath: DOWNLOAD_PATH
        }
    };
}
