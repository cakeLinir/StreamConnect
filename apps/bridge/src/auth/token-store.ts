
import {
    createCipheriv,
    createDecipheriv,
    randomBytes,
    randomUUID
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
    authorizationId?: string;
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

interface QuarantinedGrant {
    record: TwitchTokenRecord;
    quarantinedAt: string;
    relatedRecords?: TwitchTokenRecord[];
    subscriptionId?: string;

    progress?: {
        subscriptionDeleted: boolean;
        revokedAccessTokens: number;
    };
}

export interface KnownAccessRevocationReceipt {
    twitchUserId: string;
    authorizationId: string;
    completedAt: string;
    knownAccessTokens: number;
    knownSubscriptionDeleted: boolean;
    scope: "known-access-tokens";
}

export interface PendingRevocationMetadata {
    streamerId: string;
    twitchUserId: string;
    authorizationId: string;
    quarantinedAt: string;
}

interface TokenDatabase {
    version: 1 | 2 | 3 | 4 | 5;
    records: TwitchTokenRecord[];
    pendingRevocations?: QuarantinedGrant[];
    revocationReceipts?: KnownAccessRevocationReceipt[];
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

    if (record.authorizationId !== undefined &&
        (typeof record.authorizationId !== "string" || !record.authorizationId.trim())) {
        throw new Error("Invalid Twitch authorization ID.");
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

    private pendingRevocations =
        new Map<string, QuarantinedGrant>();

    private revocationReceipts =
        new Map<string, KnownAccessRevocationReceipt>();

    private readonly revocationTransitions =
        new Set<string>();

    private readonly oauthCompletions =
        new Set<string>();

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
            this.pendingRevocations.clear();
            this.revocationReceipts.clear();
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
            (parsed.version !== 1 && parsed.version !== 2 && parsed.version !== 3 && parsed.version !== 4 && parsed.version !== 5) ||
            !Array.isArray(parsed.records) ||
            (
                parsed.version === 1 &&
                parsed.pendingRevocations !== undefined
            ) ||
            (
                (parsed.version === 2 || parsed.version === 3 || parsed.version === 4 || parsed.version === 5) &&
                !Array.isArray(parsed.pendingRevocations)
            )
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

        const quarantined =
            new Map<string, QuarantinedGrant>();

        const pending = parsed.version === 2 || parsed.version === 3 || parsed.version === 4 || parsed.version === 5
            ? parsed.pendingRevocations as unknown[]
            : [];

        const streamerIds = new Set(loaded.keys());

        for (const value of pending) {

            if (
                typeof value !== "object" ||
                value === null ||
                Array.isArray(value)
            ) {
                throw new Error(
                    "Invalid quarantined Twitch authorization."
                );
            }

            const item =
                value as Record<string, unknown>;

            validateRecord(item.record);

            const record = item.record;

            if (
                !record.authorizationId ||
                !/^[1-9][0-9]{0,31}$/.test(record.twitchUserId) ||
                typeof item.quarantinedAt !== "string" ||
                !Number.isFinite(
                    Date.parse(item.quarantinedAt)
                ) ||
                twitchUserIds.has(record.twitchUserId) ||
                streamerIds.has(record.streamerId)
            ) {
                throw new Error(
                    "Invalid or duplicate quarantined Twitch authorization."
                );
            }

            const relatedRecords: TwitchTokenRecord[] = [];

            if (item.relatedRecords !== undefined) {

                if (
                    (parsed.version !== 3 && parsed.version !== 4 && parsed.version !== 5) ||
                    !Array.isArray(item.relatedRecords) ||
                    item.relatedRecords.length === 0 ||
                    item.relatedRecords.length > 4
                ) {
                    throw new Error(
                        "Invalid related quarantine credentials."
                    );
                }

                for (const related of item.relatedRecords) {

                    validateRecord(related);

                    if (
                        related.streamerId !== record.streamerId ||
                        related.twitchUserId !== record.twitchUserId ||
                        related.authorizationId !== record.authorizationId
                    ) {
                        throw new Error(
                            "Quarantined credential identity mismatch."
                        );
                    }

                    relatedRecords.push(cloneRecord(related));
                }
            }

            if (
                item.subscriptionId !== undefined &&
                (
                    (parsed.version !== 4 && parsed.version !== 5) ||
                    typeof item.subscriptionId !== "string" ||
                    !item.subscriptionId.trim() ||
                    item.subscriptionId.length > 512
                )
            ) {
                throw new Error(
                    "Invalid quarantined subscription reference."
                );
            }

            let progress: QuarantinedGrant["progress"];

            if (item.progress !== undefined) {

                if (
                    parsed.version !== 5 ||
                    !item.progress ||
                    typeof item.progress !== "object" ||
                    Array.isArray(item.progress)
                ) {
                    throw new Error(
                        "Invalid encrypted revocation progress."
                    );
                }

                const value =
                    item.progress as Record<string, unknown>;

                const total = new Set(
                    [record, ...relatedRecords]
                        .map(entry => entry.accessToken)
                ).size;

                if (
                    Object.keys(value).length !== 2 ||
                    typeof value.subscriptionDeleted !== "boolean" ||
                    typeof value.revokedAccessTokens !== "number" ||
                    !Number.isSafeInteger(value.revokedAccessTokens) ||
                    value.revokedAccessTokens < 0 ||
                    value.revokedAccessTokens > total ||
                    (
                        value.subscriptionDeleted &&
                        item.subscriptionId === undefined
                    ) ||
                    (
                        value.revokedAccessTokens > 0 &&
                        item.subscriptionId !== undefined &&
                        !value.subscriptionDeleted
                    )
                ) {
                    throw new Error(
                        "Invalid revocation checkpoint sequence."
                    );
                }

                progress = {
                    subscriptionDeleted:
                        value.subscriptionDeleted,

                    revokedAccessTokens:
                        value.revokedAccessTokens
                };
            }

            quarantined.set(record.twitchUserId, {
                record: cloneRecord(record),
                quarantinedAt: item.quarantinedAt,

                ...(progress !== undefined && {
                    progress
                }),

                ...(typeof item.subscriptionId === "string" && {
                    subscriptionId: item.subscriptionId
                }),

                ...(relatedRecords.length > 0 && {
                    relatedRecords
                })
            });

            twitchUserIds.add(record.twitchUserId);
            streamerIds.add(record.streamerId);
        }

        const receipts =
            new Map<string, KnownAccessRevocationReceipt>();

        if (
            (parsed.version === 4 || parsed.version === 5)
                ? !Array.isArray(parsed.revocationReceipts)
                : parsed.revocationReceipts !== undefined
        ) {
            throw new Error(
                "Invalid encrypted revocation receipt inventory."
            );
        }

        for (
            const value of
                (parsed.revocationReceipts as unknown[] | undefined) ?? []
        ) {

            if (
                !value ||
                typeof value !== "object" ||
                Array.isArray(value)
            ) {
                throw new Error("Invalid revocation receipt.");
            }

            const item =
                value as Record<string, unknown>;

            if (
                Object.keys(item).length !== 6 ||
                typeof item.twitchUserId !== "string" ||
                !/^[1-9][0-9]{0,31}$/.test(item.twitchUserId) ||
                typeof item.authorizationId !== "string" ||
                !item.authorizationId.trim() ||
                typeof item.completedAt !== "string" ||
                !Number.isFinite(Date.parse(item.completedAt)) ||
                typeof item.knownAccessTokens !== "number" ||
                !Number.isSafeInteger(item.knownAccessTokens) ||
                item.knownAccessTokens < 1 ||
                item.knownAccessTokens > 5 ||
                typeof item.knownSubscriptionDeleted !== "boolean" ||
                item.scope !== "known-access-tokens"
            ) {
                throw new Error("Invalid revocation receipt.");
            }

            const receipt: KnownAccessRevocationReceipt = {
                twitchUserId: item.twitchUserId,
                authorizationId: item.authorizationId,
                completedAt: item.completedAt,
                knownAccessTokens: item.knownAccessTokens,
                knownSubscriptionDeleted: item.knownSubscriptionDeleted,
                scope: "known-access-tokens"
            };

            const key = JSON.stringify([
                receipt.twitchUserId,
                receipt.authorizationId
            ]);

            if (
                receipts.has(key) ||
                [...loaded.values()].some(record =>
                    record.twitchUserId === receipt.twitchUserId &&
                    record.authorizationId === receipt.authorizationId
                ) ||
                quarantined.get(receipt.twitchUserId)
                    ?.record.authorizationId === receipt.authorizationId
            ) {
                throw new Error(
                    "Conflicting revocation receipt."
                );
            }

            receipts.set(key, receipt);
        }

        this.records = loaded;
        this.pendingRevocations = quarantined;
        this.revocationReceipts = receipts;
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

    isRevocationTransition(twitchUserId: string): boolean {
        this.requireLoaded();

        return this.revocationTransitions.has(twitchUserId);
    }

    beginRevocationTransition(
        twitchUserId: string
    ): () => void {

        this.requireLoaded();

        if (!/^[1-9][0-9]{0,31}$/.test(twitchUserId)) {
            throw new Error("Invalid Twitch user ID.");
        }

        if (this.oauthCompletions.has(twitchUserId)) {
            throw new Error(
                "OAuth completion in progress."
            );
        }

        if (
            this.revocationTransitions.has(twitchUserId) ||
            this.pendingRevocations.has(twitchUserId)
        ) {
            throw new Error(
                "Twitch revocation already pending."
            );
        }

        this.revocationTransitions.add(twitchUserId);

        return () => {
            this.revocationTransitions.delete(twitchUserId);
        };
    }

    beginOAuthCompletion(
        twitchUserId: string
    ): () => void {

        this.requireLoaded();

        if (
            this.revocationTransitions.has(twitchUserId) ||
            this.pendingRevocations.has(twitchUserId)
        ) {
            throw new Error(
                "Pending Twitch revocation blocks OAuth completion."
            );
        }

        if (this.oauthCompletions.has(twitchUserId)) {
            throw new Error(
                "OAuth completion already in progress."
            );
        }

        this.oauthCompletions.add(twitchUserId);

        return () => {
            this.oauthCompletions.delete(twitchUserId);
        };
    }

    hasPendingRevocation(twitchUserId: string): boolean {
        this.requireLoaded();

        return this.pendingRevocations.has(twitchUserId);
    }

    getPendingRevocation(
        twitchUserId: string
    ): PendingRevocationMetadata | null {

        this.requireLoaded();

        const pending =
            this.pendingRevocations.get(twitchUserId);

        if (!pending) return null;

        return {
            streamerId: pending.record.streamerId,
            twitchUserId: pending.record.twitchUserId,
            authorizationId: pending.record.authorizationId!,
            quarantinedAt: pending.quarantinedAt
        };
    }

    // Internal credential access for a future guarded
    // revocation executor. Never expose through an API,
    // operator output, status response or logs.
    readQuarantinedGrant(
        twitchUserId: string,
        authorizationId: string
    ): TwitchTokenRecord | null {

        this.requireLoaded();

        const pending =
            this.pendingRevocations.get(twitchUserId);

        if (
            !pending ||
            pending.record.authorizationId !== authorizationId
        ) {
            return null;
        }

        return cloneRecord(pending.record);
    }

    // Internal access only. Never return these records
    // through the operator or Gateway status interface.
    readQuarantinedCredentials(
        twitchUserId: string,
        authorizationId: string
    ): TwitchTokenRecord[] | null {

        this.requireLoaded();

        const pending =
            this.pendingRevocations.get(twitchUserId);

        if (
            !pending ||
            pending.record.authorizationId !== authorizationId
        ) {
            return null;
        }

        return [
            pending.record,
            ...(pending.relatedRecords ?? [])
        ].map(record => cloneRecord(record));
    }

    async quarantine(
        expected: TwitchTokenRecord,
        relatedRecords: TwitchTokenRecord[] = [],
        options: {
            legacyMigration?: boolean;
            subscriptionId?: string;
        } = {}
    ): Promise<boolean> {

        this.requireLoaded();
        validateRecord(expected);

        if (
            (
                !expected.authorizationId &&
                options.legacyMigration !== true
            ) ||
            (
                expected.authorizationId !== undefined &&
                options.legacyMigration === true
            ) ||
            !/^[1-9][0-9]{0,31}$/.test(expected.twitchUserId)
        ) {
            throw new Error(
                "Identified Twitch authorization required for quarantine."
            );
        }

        const snapshot = cloneRecord(expected);

        const subscriptionId = options.subscriptionId;

        if (
            subscriptionId !== undefined &&
            (
                typeof subscriptionId !== "string" ||
                !subscriptionId.trim() ||
                subscriptionId.length > 512
            )
        ) {
            throw new Error(
                "Invalid subscription reference."
            );
        }

        if (relatedRecords.length > 4) {
            throw new Error(
                "Too many related quarantine credentials."
            );
        }

        const relatedSnapshots: TwitchTokenRecord[] = [];

        for (const related of relatedRecords) {

            validateRecord(related);

            if (
                related.streamerId !== snapshot.streamerId ||
                related.twitchUserId !== snapshot.twitchUserId ||
                related.authorizationId !== snapshot.authorizationId
            ) {
                throw new Error(
                    "Related quarantine credential identity mismatch."
                );
            }

            const duplicate = [
                snapshot,
                ...relatedSnapshots
            ].some(item =>
                item.accessToken === related.accessToken &&
                item.refreshToken === related.refreshToken
            );

            if (!duplicate) {
                relatedSnapshots.push(cloneRecord(related));
            }
        }

        return this.enqueue(async () => {

            const current =
                this.records.get(snapshot.streamerId);

            if (
                !current ||
                current.authorizationId !== snapshot.authorizationId ||
                current.twitchUserId !== snapshot.twitchUserId ||
                current.accessToken !== snapshot.accessToken ||
                current.refreshToken !== snapshot.refreshToken ||
                current.updatedAt !== snapshot.updatedAt
            ) {
                return false;
            }

            if (
                this.pendingRevocations.has(current.twitchUserId)
            ) {
                throw new Error(
                    "Conflicting pending Twitch revocation."
                );
            }

            const next = new Map(this.records);

            const pending =
                new Map(this.pendingRevocations);

            next.delete(current.streamerId);

            const authorizationId =
                current.authorizationId ?? randomUUID();

            const receiptKey = JSON.stringify([
                current.twitchUserId,
                authorizationId
            ]);

            if (this.revocationReceipts.has(receiptKey)) {
                throw new Error(
                    "Authorization already has a revocation receipt."
                );
            }

            pending.set(current.twitchUserId, {
                record: {
                    ...cloneRecord(current),
                    authorizationId
                },

                quarantinedAt: new Date().toISOString(),

                ...(subscriptionId !== undefined && {
                    subscriptionId
                }),

                ...(relatedSnapshots.length > 0 && {
                    relatedRecords: relatedSnapshots.map(record => ({
                        ...record,
                        authorizationId
                    }))
                })
            });

            // One encrypted file replacement contains
            // both removal from active records and
            // creation of the quarantined record.
            await this.persist(next, pending);

            this.records = next;
            this.pendingRevocations = pending;

            return true;
        });
    }

    getQuarantinedSubscriptionId(
        twitchUserId: string,
        authorizationId: string
    ): string | null {

        this.requireLoaded();

        const pending =
            this.pendingRevocations.get(twitchUserId);

        if (
            !pending ||
            pending.record.authorizationId !== authorizationId
        ) {
            return null;
        }

        return pending.subscriptionId ?? null;
    }

    getKnownAccessRevocationProgress(
        twitchUserId: string,
        authorizationId: string
    ): {
        knownAccessTokens: number;
        revokedAccessTokens: number;
        knownSubscriptionPresent: boolean;
        knownSubscriptionDeleted: boolean;
    } | null {

        this.requireLoaded();

        const pending =
            this.pendingRevocations.get(twitchUserId);

        if (
            !pending ||
            pending.record.authorizationId !== authorizationId
        ) {
            return null;
        }

        const records = [
            pending.record,
            ...(pending.relatedRecords ?? [])
        ];

        return {
            knownAccessTokens: new Set(
                records.map(record => record.accessToken)
            ).size,

            revokedAccessTokens:
                pending.progress?.revokedAccessTokens ?? 0,

            knownSubscriptionPresent:
                pending.subscriptionId !== undefined,

            knownSubscriptionDeleted:
                pending.progress?.subscriptionDeleted ?? false
        };
    }

    async checkpointKnownAccessRevocation(
        twitchUserId: string,
        authorizationId: string,
        step: "subscription" | "access-token",
        expectedIndex?: number
    ): Promise<void> {

        this.requireLoaded();

        return this.enqueue(async () => {

            const pending =
                this.pendingRevocations.get(twitchUserId);

            if (
                !pending ||
                pending.record.authorizationId !== authorizationId
            ) {
                throw new Error(
                    "Revocation checkpoint identity mismatch."
                );
            }

            const records = [
                pending.record,
                ...(pending.relatedRecords ?? [])
            ];

            const count = new Set(
                records.map(record => record.accessToken)
            ).size;

            const progress = {

                subscriptionDeleted:
                    pending.progress?.subscriptionDeleted ?? false,

                revokedAccessTokens:
                    pending.progress?.revokedAccessTokens ?? 0
            };

            if (step === "subscription") {

                if (
                    expectedIndex !== undefined ||
                    !pending.subscriptionId ||
                    progress.subscriptionDeleted ||
                    progress.revokedAccessTokens !== 0
                ) {
                    throw new Error(
                        "Invalid subscription checkpoint."
                    );
                }

                progress.subscriptionDeleted = true;

            } else if (step === "access-token") {

                if (
                    !Number.isSafeInteger(expectedIndex) ||
                    expectedIndex !== progress.revokedAccessTokens ||
                    progress.revokedAccessTokens >= count ||
                    (
                        pending.subscriptionId !== undefined &&
                        !progress.subscriptionDeleted
                    )
                ) {
                    throw new Error(
                        "Invalid access-token checkpoint."
                    );
                }

                progress.revokedAccessTokens++;

            } else {

                throw new Error(
                    "Unknown revocation checkpoint step."
                );
            }

            const next =
                new Map(this.pendingRevocations);

            next.set(twitchUserId, {
                ...pending,
                progress
            });

            // Publish progress only after the actual
            // encrypted file replacement succeeds.
            await this.persist(this.records, next);

            this.pendingRevocations = next;
        });
    }

    listKnownAccessRevocationReceipts():
        KnownAccessRevocationReceipt[] {

        this.requireLoaded();

        return [...this.revocationReceipts.values()]
            .map(receipt => ({ ...receipt }));
    }

    // Internal only: called after the actual disconnect
    // executor has successfully completed its known
    // subscription and access-token requests.
    async completeKnownAccessRevocation(
        twitchUserId: string,
        authorizationId: string
    ): Promise<boolean> {

        this.requireLoaded();

        return this.enqueue(async () => {

            const pending =
                this.pendingRevocations.get(twitchUserId);

            if (
                !pending ||
                pending.record.authorizationId !== authorizationId
            ) {
                return false;
            }

            const key = JSON.stringify([
                twitchUserId,
                authorizationId
            ]);

            if (this.revocationReceipts.has(key)) {
                return false;
            }

            const records = [
                pending.record,
                ...(pending.relatedRecords ?? [])
            ];

            const knownAccessTokens = new Set(
                records.map(record => record.accessToken)
            ).size;

            if (
                pending.progress?.revokedAccessTokens !==
                    knownAccessTokens ||
                (
                    pending.subscriptionId !== undefined &&
                    !pending.progress?.subscriptionDeleted
                )
            ) {
                return false;
            }

            const receipt: KnownAccessRevocationReceipt = {
                twitchUserId,
                authorizationId,
                completedAt: new Date().toISOString(),
                knownAccessTokens,

                knownSubscriptionDeleted:
                    pending.subscriptionId !== undefined,

                scope: "known-access-tokens"
            };

            const nextPending =
                new Map(this.pendingRevocations);

            const nextReceipts =
                new Map(this.revocationReceipts);

            nextPending.delete(twitchUserId);
            nextReceipts.set(key, receipt);

            // Removing the credentials and storing the
            // limited execution receipt is one write.
            await this.persist(
                this.records,
                nextPending,
                nextReceipts
            );

            this.pendingRevocations = nextPending;
            this.revocationReceipts = nextReceipts;

            return true;
        });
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

    async save(record: TwitchTokenRecord): Promise<void> {
        await this.write(record.streamerId, record);
    }

    async replace(
        expected: TwitchTokenRecord,
        record: TwitchTokenRecord | null
    ): Promise<boolean> {
        if (record && record.streamerId !== expected.streamerId) {
            throw new Error("Twitch token replacement must use the same streamer ID.");
        }
        return this.write(expected.streamerId, record, expected);
    }

    async delete(streamerId: string): Promise<boolean> {
        return this.write(streamerId, null);
    }

    private write(
        streamerId: string,
        record: TwitchTokenRecord | null,
        expected?: TwitchTokenRecord
    ): Promise<boolean> {
        this.requireLoaded();
        if (record) validateRecord(record);
        const snapshot = record ? cloneRecord(record) : null;

        return this.enqueue(async () => {
            const current = this.records.get(streamerId);
            if (expected && (
                !current ||
                current.authorizationId !== expected.authorizationId ||
                current.twitchUserId !== expected.twitchUserId ||
                current.accessToken !== expected.accessToken ||
                current.refreshToken !== expected.refreshToken ||
                current.updatedAt !== expected.updatedAt
            )) {
                return false;
            }
            if (!snapshot && !current) return false;

            if (snapshot) {

                for (const pending of this.pendingRevocations.values()) {

                    if (
                        pending.record.twitchUserId ===
                            snapshot.twitchUserId ||

                        pending.record.streamerId ===
                            snapshot.streamerId
                    ) {
                        throw new Error(
                            "Pending Twitch revocation blocks authorization replacement."
                        );
                    }
                }
            }

            const next = new Map(this.records);
            if (snapshot) {
                for (const existing of next.values()) {
                    if (existing.streamerId !== streamerId &&
                        existing.twitchUserId === snapshot.twitchUserId) {
                        throw new Error("Twitch account already linked to another streamer.");
                    }
                }
                next.set(streamerId, snapshot);
            } else {
                next.delete(streamerId);
            }

            await this.persist(next);
            this.records = next;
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
            this.pendingRevocations.clear();
            this.revocationReceipts.clear();

            TwitchTokenStore.activePaths.delete(
                this.filePath
            );
        } finally {
            this.closing = false;
        }
    }

    private async persist(
        records: Map<string, TwitchTokenRecord>,
        pendingRevocations = this.pendingRevocations,
        revocationReceipts = this.revocationReceipts
    ): Promise<void> {

        const requiresVersion5 =
            [...pendingRevocations.values()]
                .some(item =>
                    item.progress !== undefined
                );

        const requiresVersion4 =
            requiresVersion5 ||
            revocationReceipts.size > 0 ||
            [...pendingRevocations.values()]
                .some(item =>
                    item.subscriptionId !== undefined
                );

        const database: TokenDatabase =
            requiresVersion4

                ? {
                    version: requiresVersion5 ? 5 : 4,
                    records: [...records.values()],

                    pendingRevocations: [
                        ...pendingRevocations.values()
                    ],

                    revocationReceipts: [
                        ...revocationReceipts.values()
                    ]
                }

                : pendingRevocations.size === 0

                ? {
                    version: 1,
                    records: [...records.values()]
                }

                : {
                    version: [...pendingRevocations.values()]
                        .some(item =>
                            (item.relatedRecords?.length ?? 0) > 0
                        )
                        ? 3
                        : 2,

                    records: [...records.values()],
                    pendingRevocations: [
                        ...pendingRevocations.values()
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
                    flag: "wx",
                    flush: true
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
