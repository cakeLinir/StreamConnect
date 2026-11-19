
import {
    createCipheriv,
    createDecipheriv,
    randomBytes
} from "node:crypto";

import {
    mkdir,
    readFile,
    rename,
    rm,
    writeFile
} from "node:fs/promises";

import { dirname, resolve } from "node:path";

export interface TwitchTokenRecord {
    streamerId: string;
    twitchUserId: string;
    twitchLogin: string;
    accessToken: string;
    refreshToken: string;
    scopes: string[];
    expiresAt: string;
    updatedAt: string;
}

interface EncryptedFile {
    version: 1;
    iv: string;
    authTag: string;
    ciphertext: string;
}

interface TokenDatabase {
    version: 1;
    records: TwitchTokenRecord[];
}

function decodeKey(value: string): Buffer {
    if (!/^[0-9a-fA-F]{64}$/.test(value)) {
        throw new Error(
            "TWITCH_TOKEN_ENCRYPTION_KEY must be 64 hex characters."
        );
    }

    return Buffer.from(value, "hex");
}

function cloneRecord(
    record: TwitchTokenRecord
): TwitchTokenRecord {
    return {
        ...record,
        scopes: [...record.scopes]
    };
}

function validateRecord(
    value: unknown
): asserts value is TwitchTokenRecord {
    if (
        typeof value !== "object" ||
        value === null ||
        Array.isArray(value)
    ) {
        throw new Error("Invalid Twitch token record.");
    }

    const record = value as Record<string, unknown>;

    const required = [
        "streamerId",
        "twitchUserId",
        "twitchLogin",
        "accessToken",
        "refreshToken",
        "expiresAt",
        "updatedAt"
    ];

    for (const field of required) {
        if (
            typeof record[field] !== "string" ||
            !(record[field] as string).trim()
        ) {
            throw new Error(
                `Invalid Twitch token field: ${field}`
            );
        }
    }

    if (
        !Array.isArray(record.scopes) ||
        !record.scopes.every(
            scope =>
                typeof scope === "string" &&
                scope.length > 0
        )
    ) {
        throw new Error("Invalid Twitch token scopes.");
    }

    for (const field of ["expiresAt", "updatedAt"]) {
        const timestamp = record[field] as string;

        if (
            !Number.isFinite(Date.parse(timestamp))
        ) {
            throw new Error(
                `Invalid Twitch token timestamp: ${field}`
            );
        }
    }
}

async function renameWithRetry(
    source: string,
    destination: string
): Promise<void> {
    const maxAttempts = 8;

    for (
        let attempt = 1;
        attempt <= maxAttempts;
        attempt++
    ) {
        try {
            await rename(source, destination);
            return;
        } catch (error) {
            const code =
                (error as NodeJS.ErrnoException).code;

            const retryable =
                code === "EPERM" ||
                code === "EACCES" ||
                code === "EBUSY";

            if (
                !retryable ||
                attempt === maxAttempts
            ) {
                throw error;
            }

            const delayMs = Math.min(
                25 * 2 ** (attempt - 1),
                500
            );

            await new Promise<void>(done => {
                setTimeout(done, delayMs);
            });
        }
    }
}

export class TwitchTokenStore {
    private static readonly activePaths =
        new Set<string>();

    private readonly key: Buffer;
    private readonly filePath: string;

    private records =
        new Map<string, TwitchTokenRecord>();

    private loaded = false;
    private loading: Promise<void> | null = null;

    private writeQueue: Promise<void> =
        Promise.resolve();

    private closing = false;

    constructor(
        filePath: string,
        encryptionKeyHex: string
    ) {
        if (!filePath.trim()) {
            throw new Error(
                "Token file path is required."
            );
        }

        this.filePath = resolve(filePath);
        this.key = decodeKey(encryptionKeyHex);
    }

    async load(): Promise<void> {
        if (this.closing) {
            throw new Error(
                "Token store is closing."
            );
        }

        if (this.loaded) {
            return;
        }

        if (this.loading) {
            return this.loading;
        }

        if (
            TwitchTokenStore.activePaths.has(
                this.filePath
            )
        ) {
            throw new Error(
                "Token file already opened by another store instance."
            );
        }

        TwitchTokenStore.activePaths.add(
            this.filePath
        );

        const operation = this.readDatabase();
        this.loading = operation;

        try {
            await operation;
            this.loaded = true;
        } catch (error) {
            TwitchTokenStore.activePaths.delete(
                this.filePath
            );

            this.records.clear();
            throw error;
        } finally {
            this.loading = null;
        }
    }

    private async readDatabase(): Promise<void> {
        let content: string;

        try {
            content = await readFile(
                this.filePath,
                "utf8"
            );
        } catch (error) {
            if (
                (error as NodeJS.ErrnoException).code ===
                "ENOENT"
            ) {
                return;
            }

            throw error;
        }

        const encrypted: unknown =
            JSON.parse(content);

        if (
            typeof encrypted !== "object" ||
            encrypted === null ||
            Array.isArray(encrypted)
        ) {
            throw new Error(
                "Invalid encrypted token file."
            );
        }

        const file =
            encrypted as Record<string, unknown>;

        if (
            file.version !== 1 ||
            typeof file.iv !== "string" ||
            typeof file.authTag !== "string" ||
            typeof file.ciphertext !== "string"
        ) {
            throw new Error(
                "Unsupported encrypted token file."
            );
        }

        const iv = Buffer.from(
            file.iv,
            "base64"
        );

        const authTag = Buffer.from(
            file.authTag,
            "base64"
        );

        if (
            iv.length !== 12 ||
            authTag.length !== 16
        ) {
            throw new Error(
                "Invalid encrypted token metadata."
            );
        }

        const decipher = createDecipheriv(
            "aes-256-gcm",
            this.key,
            iv
        );

        decipher.setAuthTag(authTag);

        const plaintext = Buffer.concat([
            decipher.update(
                Buffer.from(
                    file.ciphertext,
                    "base64"
                )
            ),
            decipher.final()
        ]);

        const database: unknown = JSON.parse(
            plaintext.toString("utf8")
        );

        if (
            typeof database !== "object" ||
            database === null ||
            Array.isArray(database)
        ) {
            throw new Error(
                "Invalid token database."
            );
        }

        const parsed =
            database as Record<string, unknown>;

        if (
            parsed.version !== 1 ||
            !Array.isArray(parsed.records)
        ) {
            throw new Error(
                "Invalid token database."
            );
        }

        const loaded =
            new Map<string, TwitchTokenRecord>();

        const twitchUserIds = new Set<string>();

        for (const value of parsed.records) {
            validateRecord(value);

            if (loaded.has(value.streamerId)) {
                throw new Error(
                    "Duplicate streamer ID in token database."
                );
            }

            if (
                twitchUserIds.has(
                    value.twitchUserId
                )
            ) {
                throw new Error(
                    "Duplicate Twitch user ID in token database."
                );
            }

            loaded.set(
                value.streamerId,
                cloneRecord(value)
            );

            twitchUserIds.add(
                value.twitchUserId
            );
        }

        this.records = loaded;
    }

    private requireLoaded(): void {
        if (!this.loaded || this.closing) {
            throw new Error(
                "Token store is not available."
            );
        }
    }

    get(
        streamerId: string
    ): TwitchTokenRecord | null {
        this.requireLoaded();

        const record =
            this.records.get(streamerId);

        return record
            ? cloneRecord(record)
            : null;
    }

    listStreamerIds(): string[] {
        this.requireLoaded();

        return [...this.records.keys()];
    }

    private enqueue<T>(
        operation: () => Promise<T>
    ): Promise<T> {
        const result =
            this.writeQueue.then(operation);

        this.writeQueue = result.then(
            () => undefined,
            () => undefined
        );

        return result;
    }

    async save(
        record: TwitchTokenRecord
    ): Promise<void> {
        this.requireLoaded();
        validateRecord(record);

        const snapshot = cloneRecord(record);

        return this.enqueue(async () => {
            for (
                const existing of
                this.records.values()
            ) {
                if (
                    existing.streamerId !==
                    snapshot.streamerId &&
                    existing.twitchUserId ===
                    snapshot.twitchUserId
                ) {
                    throw new Error(
                        "Twitch account already linked to another streamer."
                    );
                }
            }

            const previous = this.records.get(
                snapshot.streamerId
            );

            this.records.set(
                snapshot.streamerId,
                cloneRecord(snapshot)
            );

            try {
                await this.persist();
            } catch (error) {
                if (previous) {
                    this.records.set(
                        snapshot.streamerId,
                        previous
                    );
                } else {
                    this.records.delete(
                        snapshot.streamerId
                    );
                }

                throw error;
            }
        });
    }

    async delete(
        streamerId: string
    ): Promise<boolean> {
        this.requireLoaded();

        return this.enqueue(async () => {
            const previous =
                this.records.get(streamerId);

            if (!previous) {
                return false;
            }

            this.records.delete(streamerId);

            try {
                await this.persist();
            } catch (error) {
                this.records.set(
                    streamerId,
                    previous
                );

                throw error;
            }

            return true;
        });
    }

    async flush(): Promise<void> {
        if (!this.loaded) {
            throw new Error(
                "Token store must be loaded first."
            );
        }

        await this.writeQueue;
    }

    async close(): Promise<void> {
        if (this.closing) {
            throw new Error(
                "Token store is already closing."
            );
        }

        this.closing = true;

        try {
            if (this.loading) {
                await this.loading;
            }

            if (this.loaded) {
                await this.writeQueue;
            }

            this.loaded = false;
            this.records.clear();

            TwitchTokenStore.activePaths.delete(
                this.filePath
            );
        } finally {
            this.closing = false;
        }
    }

    private async persist(): Promise<void> {
        const database: TokenDatabase = {
            version: 1,
            records: [
                ...this.records.values()
            ]
        };

        const iv = randomBytes(12);

        const cipher = createCipheriv(
            "aes-256-gcm",
            this.key,
            iv
        );

        const ciphertext = Buffer.concat([
            cipher.update(
                JSON.stringify(database),
                "utf8"
            ),
            cipher.final()
        ]);

        const encrypted: EncryptedFile = {
            version: 1,
            iv: iv.toString("base64"),
            authTag: cipher
                .getAuthTag()
                .toString("base64"),
            ciphertext:
                ciphertext.toString("base64")
        };

        await mkdir(
            dirname(this.filePath),
            {
                recursive: true,
                mode: 0o700
            }
        );

        const temporaryPath =
            `${this.filePath}.${randomBytes(8).toString("hex")}.tmp`;

        try {
            await writeFile(
                temporaryPath,
                JSON.stringify(encrypted),
                {
                    encoding: "utf8",
                    mode: 0o600,
                    flag: "wx"
                }
            );

            await renameWithRetry(
                temporaryPath,
                this.filePath
            );
        } catch (error) {
            await rm(
                temporaryPath,
                { force: true }
            ).catch(() => undefined);

            throw error;
        }
    }
}
