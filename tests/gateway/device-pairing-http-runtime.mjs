import assert from "node:assert/strict";
import { test } from "node:test";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DeviceStore }
    from "../../apps/gateway/dist/auth/device-store.js";

import { DevicePairingStore }
    from "../../apps/gateway/dist/auth/device-pairing-store.js";

import { HudTicketStore }
    from "../../apps/gateway/dist/auth/hud-ticket-store.js";

import { OwnerSessionStore }
    from "../../apps/gateway/dist/auth/owner-session-store.js";

import { OwnerOAuthStateStore }
    from "../../apps/gateway/dist/auth/owner-oauth-state-store.js";

import { ChannelRegistryStore }
    from "../../apps/gateway/dist/auth/channel-registry-store.js";

import { startDeviceAuthHttpServer }
    from "../../apps/gateway/dist/auth/device-auth-http-server.js";

import { startOwnerHttpServer }
    from "../../apps/gateway/dist/auth/owner-http-server.js";

const OWNER = "900000001";
const OTHER = "900000002";

const PUBLIC_ORIGIN = "http://127.0.0.1:43191";

async function withHttp(callback, options = {}) {

    const directory = mkdtempSync(
        join(tmpdir(), "hkc-pairing-http-")
    );

    const databasePath = join(
        directory,
        "gateway.sqlite"
    );

    const resources = [];

    function track(resource) {
        resources.push(resource);
        return resource;
    }

    let clock = Date.now();

    try {

        const devices = track(
            new DeviceStore(
                databasePath,
                365 * 24 * 60 * 60 * 1000,
                () => clock
            )
        );

        const pairing = track(
            new DevicePairingStore(
                databasePath,
                devices,
                { now: () => clock }
            )
        );

        const registry = track(
            new ChannelRegistryStore(databasePath)
        );

        const sessions = track(
            new OwnerSessionStore()
        );

        const tickets = new HudTicketStore();

        const sharedOptions = options.enabled === false
            ? {}
            : { devicePairing: pairing };

        const deviceHttp = track(
            await startDeviceAuthHttpServer({
                port: 0,
                deviceStore: devices,
                ticketStore: tickets,
                ...sharedOptions
            })
        );

        const ownerHttp = track(
            await startOwnerHttpServer({
                port: 0,
                publicOrigin: PUBLIC_ORIGIN,
                redirectUri:
                    PUBLIC_ORIGIN + "/auth/twitch/callback",
                secureCookies: false,

                states: new OwnerOAuthStateStore(),
                sessions,
                registry,

                oauth: {
                    authorizationUrl() {
                        throw new Error(
                            "External OAuth disabled in HTTP tests."
                        );
                    },

                    async authenticate() {
                        throw new Error(
                            "External OAuth disabled in HTTP tests."
                        );
                    }
                },

                ...sharedOptions
            })
        );

        const deviceOrigin =
            "http://127.0.0.1:" + deviceHttp.port;

        const ownerOrigin =
            "http://127.0.0.1:" + ownerHttp.port;

        const tokens = {
            [OWNER]: sessions.issue({
                twitchUserId: OWNER,
                login: "owner_preview",
                displayName: "Owner Preview"
            }),

            [OTHER]: sessions.issue({
                twitchUserId: OTHER,
                login: "other_preview",
                displayName: "Other Preview"
            })
        };

        async function deviceRequest(
            path,
            body,
            method = "POST",
            extraHeaders = {}
        ) {
            return fetch(deviceOrigin + path, {
                method,

                headers: {
                    "Content-Type": "application/json",
                    ...extraHeaders
                },

                ...(method === "GET"
                    ? {}
                    : { body: JSON.stringify(body) })
            });
        }

        async function ownerRequest(
            path,
            owner,
            body,
            settings = {}
        ) {
            const method = settings.method ??
                (body === undefined ? "GET" : "POST");

            const headers = {
                "Origin": PUBLIC_ORIGIN,
                "X-HKC-Owner-Action": "1",
                "Content-Type": "application/json",
                ...(owner
                    ? {
                        Cookie: "hkc_owner=" + tokens[owner]
                    }
                    : {}),
                ...settings.headers
            };

            return fetch(ownerOrigin + path, {
                method,
                headers,

                ...(method === "GET"
                    ? {}
                    : {
                        body: JSON.stringify(body ?? {})
                    })
            });
        }

        async function register() {
            const response = await deviceRequest(
                "/api/v1/devices/register",
                {}
            );

            assert.equal(response.status, 201);

            return response.json();
        }

        async function issue(device) {
            const response = await deviceRequest(
                "/api/v1/devices/pairing",
                {
                    deviceId: device.deviceId,
                    credential: device.credential
                }
            );

            assert.equal(response.status, 201);

            assert.equal(
                response.headers.get("cache-control"),
                "no-store"
            );

            const body = await response.json();

            assert.match(
                body.code,
                /^[A-Za-z0-9_-]{22}$/
            );

            assert.ok(
                Number.isSafeInteger(body.expiresAt)
            );

            assert.deepEqual(
                Object.keys(body).sort(),
                ["code", "expiresAt"]
            );

            return body;
        }

        async function claim(
            owner,
            code,
            name = "Gaming-PC"
        ) {
            return ownerRequest(
                "/api/owner/devices/claim",
                owner,
                { code, name }
            );
        }

        async function list(owner) {
            const response = await ownerRequest(
                "/api/owner/devices",
                owner
            );

            assert.equal(response.status, 200);

            assert.equal(
                response.headers.get("cache-control"),
                "no-store"
            );

            return (await response.json()).devices;
        }

        async function linkedDevice() {
            const device = await register();

            const issued = await issue(device);

            const response = await claim(
                OWNER,
                issued.code
            );

            assert.equal(response.status, 201);

            return device;
        }

        await callback({
            devices,
            pairing,
            sessions,
            tokens,
            register,
            issue,
            claim,
            list,
            linkedDevice,
            ownerRequest,
            deviceRequest,

            advance(ms) {
                clock += ms;
            }
        });

    } finally {

        const errors = [];

        for (const resource of resources.reverse()) {
            try {
                await resource.close();
            } catch (error) {
                errors.push(error);
            }
        }

        rmSync(directory, {
            recursive: true,
            force: true
        });

        if (errors.length) {
            throw new AggregateError(
                errors,
                "HTTP test cleanup failed."
            );
        }
    }
}

test(
    "A real device HTTP registration can be linked through the owner HTTP API",
    async () => {
        await withHttp(async context => {

            const device =
                await context.linkedDevice();

            const owned =
                await context.list(OWNER);

            assert.equal(owned.length, 1);

            assert.equal(
                owned[0].deviceId,
                device.deviceId
            );

            assert.equal(
                owned[0].name,
                "Gaming-PC"
            );

            assert.deepEqual(
                Object.keys(owned[0]).sort(),
                [
                    "createdAt",
                    "deviceId",
                    "expiresAt",
                    "lastSeenAt",
                    "linkedAt",
                    "name",
                    "revokedAt"
                ].sort()
            );

            assert.ok(
                !JSON.stringify(owned)
                    .includes(device.credential)
            );
        });
    }
);

test(
    "Invalid device credentials are rejected over HTTP",
    async () => {
        await withHttp(async context => {

            const device =
                await context.register();

            const response =
                await context.deviceRequest(
                    "/api/v1/devices/pairing",
                    {
                        deviceId: device.deviceId,
                        credential: "A".repeat(43)
                    }
                );

            assert.equal(response.status, 401);
        });
    }
);

test(
    "All owner device endpoints require an authenticated session",
    async () => {
        await withHttp(async context => {

            const paths = [
                ["/api/owner/devices", undefined],

                [
                    "/api/owner/devices/claim",
                    { code: "A".repeat(22), name: "Test" }
                ],

                [
                    "/api/owner/devices/rename",
                    { deviceId: "invalid", name: "Test" }
                ],

                [
                    "/api/owner/devices/unlink",
                    { deviceId: "invalid" }
                ]
            ];

            for (const [path, body] of paths) {

                const response =
                    await context.ownerRequest(
                        path,
                        null,
                        body
                    );

                assert.equal(response.status, 401);
            }
        });
    }
);

test(
    "Owner mutations reject cross-origin requests",
    async () => {
        await withHttp(async context => {

            const response =
                await context.ownerRequest(
                    "/api/owner/devices/claim",
                    OWNER,
                    {
                        code: "A".repeat(22),
                        name: "Test"
                    },
                    {
                        headers: {
                            Origin: "https://example.invalid"
                        }
                    }
                );

            assert.equal(response.status, 403);
        });
    }
);

test(
    "Owner mutations require the custom action header",
    async () => {
        await withHttp(async context => {

            const response =
                await context.ownerRequest(
                    "/api/owner/devices/claim",
                    OWNER,
                    {
                        code: "A".repeat(22),
                        name: "Test"
                    },
                    {
                        headers: {
                            "X-HKC-Owner-Action": ""
                        }
                    }
                );

            assert.equal(response.status, 403);
        });
    }
);

test(
    "Request bodies cannot override the verified owner identity",
    async () => {
        await withHttp(async context => {

            const device = await context.register();
            const issued = await context.issue(device);

            const response =
                await context.ownerRequest(
                    "/api/owner/devices/claim",
                    OWNER,
                    {
                        code: issued.code,
                        name: "Test",
                        ownerTwitchId: OTHER
                    }
                );

            assert.equal(response.status, 400);

            assert.equal(
                (await context.list(OWNER)).length,
                0
            );

            assert.equal(
                (await context.list(OTHER)).length,
                0
            );

            assert.equal(
                (await context.claim(
                    OWNER,
                    issued.code
                )).status,
                201
            );
        });
    }
);

test(
    "HTTP ownership checks prevent foreign listing, renaming and unlinking",
    async () => {
        await withHttp(async context => {

            const device =
                await context.linkedDevice();

            assert.deepEqual(
                await context.list(OTHER),
                []
            );

            const rename =
                await context.ownerRequest(
                    "/api/owner/devices/rename",
                    OTHER,
                    {
                        deviceId: device.deviceId,
                        name: "Foreign device"
                    }
                );

            assert.equal(rename.status, 404);

            const unlink =
                await context.ownerRequest(
                    "/api/owner/devices/unlink",
                    OTHER,
                    { deviceId: device.deviceId }
                );

            assert.equal(unlink.status, 404);

            assert.equal(
                (await context.list(OWNER))[0].name,
                "Gaming-PC"
            );
        });
    }
);

test(
    "The owner can rename and unlink without losing HUD ticket access",
    async () => {
        await withHttp(async context => {

            const device =
                await context.linkedDevice();

            const rename =
                await context.ownerRequest(
                    "/api/owner/devices/rename",
                    OWNER,
                    {
                        deviceId: device.deviceId,
                        name: "Mein Gaming-PC"
                    }
                );

            assert.equal(rename.status, 200);

            assert.equal(
                (await context.list(OWNER))[0].name,
                "Mein Gaming-PC"
            );

            const unlink =
                await context.ownerRequest(
                    "/api/owner/devices/unlink",
                    OWNER,
                    { deviceId: device.deviceId }
                );

            assert.equal(unlink.status, 200);

            assert.deepEqual(
                await context.list(OWNER),
                []
            );

            const ticket =
                await context.deviceRequest(
                    "/api/v1/hud/ticket",
                    {
                        deviceId: device.deviceId,
                        credential: device.credential
                    }
                );

            assert.equal(ticket.status, 200);

            assert.ok(
                (await ticket.json()).ticket
            );
        });
    }
);

test(
    "Consumed pairing codes cannot be replayed over HTTP",
    async () => {
        await withHttp(async context => {

            const device = await context.register();

            const issued = await context.issue(device);

            assert.equal(
                (await context.claim(
                    OWNER,
                    issued.code
                )).status,
                201
            );

            assert.equal(
                (await context.claim(
                    OTHER,
                    issued.code
                )).status,
                409
            );

            assert.deepEqual(
                await context.list(OTHER),
                []
            );
        });
    }
);

test(
    "Expired pairing codes are rejected by the HTTP claim endpoint",
    async () => {
        await withHttp(async context => {

            const device = await context.register();

            const issued = await context.issue(device);

            context.advance(300_000);

            assert.equal(
                (await context.claim(
                    OWNER,
                    issued.code
                )).status,
                409
            );
        });
    }
);

test(
    "A device revoked after code issuance cannot be linked",
    async () => {
        await withHttp(async context => {

            const device = await context.register();

            const issued = await context.issue(device);

            assert.equal(
                context.devices.revoke(device.deviceId),
                true
            );

            assert.equal(
                (await context.claim(
                    OWNER,
                    issued.code
                )).status,
                409
            );
        });
    }
);

test(
    "Device pairing issuance has a separate per-device rate limit",
    async () => {
        await withHttp(async context => {

            const device =
                await context.register();

            for (let index = 0; index < 3; index++) {
                await context.issue(device);
            }

            const response =
                await context.deviceRequest(
                    "/api/v1/devices/pairing",
                    {
                        deviceId: device.deviceId,
                        credential: device.credential
                    }
                );

            assert.equal(response.status, 429);

            assert.equal(
                response.headers.get("retry-after"),
                "60"
            );

            const ticket =
                await context.deviceRequest(
                    "/api/v1/hud/ticket",
                    {
                        deviceId: device.deviceId,
                        credential: device.credential
                    }
                );

            assert.equal(ticket.status, 200);
        });
    }
);

test(
    "Device pairing requests are rate limited before credential authentication",
    async () => {
        await withHttp(async context => {

            for (let index = 0; index < 11; index++) {

                const response =
                    await context.deviceRequest(
                        "/api/v1/devices/pairing",
                        {
                            deviceId: "invalid",
                            credential: "invalid"
                        }
                    );

                assert.equal(
                    response.status,
                    index < 10 ? 401 : 429
                );
            }
        });
    }
);

test(
    "Owner mutation rate limits are scoped to the verified owner",
    async () => {
        await withHttp(async context => {

            for (let index = 0; index < 11; index++) {

                const response =
                    await context.claim(
                        OWNER,
                        "A".repeat(22)
                    );

                assert.equal(
                    response.status,
                    index < 10 ? 409 : 429
                );
            }

            const other =
                await context.claim(
                    OTHER,
                    "A".repeat(22)
                );

            assert.equal(other.status, 409);

            assert.deepEqual(
                await context.list(OWNER),
                []
            );
        });
    }
);

test(
    "Owner device list requests have a separate read limit",
    async () => {
        await withHttp(async context => {

            for (let index = 0; index < 31; index++) {

                const response =
                    await context.ownerRequest(
                        "/api/owner/devices",
                        OWNER
                    );

                assert.equal(
                    response.status,
                    index < 30 ? 200 : 429
                );
            }

            assert.deepEqual(
                await context.list(OTHER),
                []
            );
        });
    }
);

test(
    "Revoked owner sessions cannot access device management",
    async () => {
        await withHttp(async context => {

            await context.linkedDevice();

            assert.equal(
                context.sessions.revoke(
                    context.tokens[OWNER]
                ),
                true
            );

            const response =
                await context.ownerRequest(
                    "/api/owner/devices",
                    OWNER
                );

            assert.equal(response.status, 401);
        });
    }
);

test(
    "Invalid methods and content types are rejected",
    async () => {
        await withHttp(async context => {

            const wrongDeviceMethod =
                await context.deviceRequest(
                    "/api/v1/devices/pairing",
                    undefined,
                    "GET"
                );

            assert.equal(
                wrongDeviceMethod.status,
                405
            );

            const wrongOwnerMethod =
                await context.ownerRequest(
                    "/api/owner/devices/claim",
                    OWNER
                );

            assert.equal(
                wrongOwnerMethod.status,
                405
            );

            const wrongType =
                await context.ownerRequest(
                    "/api/owner/devices/claim",
                    OWNER,
                    {
                        code: "A".repeat(22),
                        name: "Test"
                    },
                    {
                        headers: {
                            "Content-Type": "text/plain"
                        }
                    }
                );

            assert.equal(wrongType.status, 415);
        });
    }
);

test(
    "Pairing endpoints are disabled when no pairing store is configured",
    async () => {
        await withHttp(async context => {

            const device =
                await context.register();

            const pairing =
                await context.deviceRequest(
                    "/api/v1/devices/pairing",
                    {
                        deviceId: device.deviceId,
                        credential: device.credential
                    }
                );

            assert.equal(pairing.status, 404);

            const owner =
                await context.ownerRequest(
                    "/api/owner/devices",
                    OWNER
                );

            assert.equal(owner.status, 404);

        }, {
            enabled: false
        });
    }
);

import { createHash } from "node:crypto";

const PAIRING_STATUS_PATH =
    "/api/v1/devices/pairing?operation=status";

function fingerprintOf(code) {
    return createHash("sha256")
        .update(code, "utf8")
        .digest("hex");
}

function statusBody(device, code) {

    return {
        deviceId: device.deviceId,
        credential: device.credential,

        ...(code === undefined
            ? {}
            : {
                codeFingerprint: fingerprintOf(code)
            })
    };
}

async function expectPairingStatus(
    context,
    device,
    expected,
    code
) {
    const response = await context.deviceRequest(
        PAIRING_STATUS_PATH,
        statusBody(device, code)
    );

    assert.equal(response.status, 200);

    assert.equal(
        response.headers.get("cache-control"),
        "no-store"
    );

    const result = await response.json();

    // Exact equality also excludes credentials,
    // owner identities and other unexpected fields.
    assert.deepEqual(result, expected);
}

test(
    "Creator status follows registration, issue, claim, rename and unlink over HTTP",
    async () => {
        await withHttp(async context => {

            const device = await context.register();

            await expectPairingStatus(
                context,
                device,
                {
                    linked: false,
                    name: null,
                    codeActive: false
                }
            );

            const issued = await context.issue(device);

            await expectPairingStatus(
                context,
                device,
                {
                    linked: false,
                    name: null,
                    codeActive: true
                },
                issued.code
            );

            assert.equal(
                (await context.claim(
                    OWNER,
                    issued.code,
                    "Creator Test PC"
                )).status,
                201
            );

            await expectPairingStatus(
                context,
                device,
                {
                    linked: true,
                    name: "Creator Test PC",
                    codeActive: false
                },
                issued.code
            );

            assert.equal(
                (await context.ownerRequest(
                    "/api/owner/devices/rename",
                    OWNER,
                    {
                        deviceId: device.deviceId,
                        name: "Renamed Gaming PC"
                    }
                )).status,
                200
            );

            await expectPairingStatus(
                context,
                device,
                {
                    linked: true,
                    name: "Renamed Gaming PC",
                    codeActive: false
                }
            );

            assert.equal(
                (await context.ownerRequest(
                    "/api/owner/devices/unlink",
                    OWNER,
                    {
                        deviceId: device.deviceId
                    }
                )).status,
                200
            );

            await expectPairingStatus(
                context,
                device,
                {
                    linked: false,
                    name: null,
                    codeActive: false
                },
                issued.code
            );

            const ticket = await context.deviceRequest(
                "/api/v1/hud/ticket",
                statusBody(device)
            );

            assert.equal(ticket.status, 200);
        });
    }
);

test(
    "Status detects replaced and expired pairing codes",
    async () => {
        await withHttp(async context => {

            const device = await context.register();

            const first = await context.issue(device);
            const second = await context.issue(device);

            await expectPairingStatus(
                context,
                device,
                {
                    linked: false,
                    name: null,
                    codeActive: false
                },
                first.code
            );

            await expectPairingStatus(
                context,
                device,
                {
                    linked: false,
                    name: null,
                    codeActive: true
                },
                second.code
            );

            context.advance(300_000);

            await expectPairingStatus(
                context,
                device,
                {
                    linked: false,
                    name: null,
                    codeActive: false
                },
                second.code
            );
        });
    }
);

test(
    "Pairing status rejects invalid and cross-device credentials",
    async () => {
        await withHttp(async context => {

            const first = await context.linkedDevice();
            const second = await context.register();

            const crossDevice =
                await context.deviceRequest(
                    PAIRING_STATUS_PATH,
                    {
                        deviceId: first.deviceId,
                        credential: second.credential
                    }
                );

            assert.equal(crossDevice.status, 401);

            await expectPairingStatus(
                context,
                second,
                {
                    linked: false,
                    name: null,
                    codeActive: false
                }
            );

            const issued = await context.issue(second);

            await expectPairingStatus(
                context,
                first,
                {
                    linked: true,
                    name: "Gaming-PC",
                    codeActive: false
                },
                issued.code
            );

            assert.equal(
                context.devices.revoke(first.deviceId),
                true
            );

            const revoked =
                await context.deviceRequest(
                    PAIRING_STATUS_PATH,
                    statusBody(first)
                );

            assert.equal(revoked.status, 401);
        });
    }
);

test(
    "Pairing code fingerprints are scoped to their own device",
    async () => {
        await withHttp(async context => {

            const first = await context.register();
            const second = await context.register();

            const issued = await context.issue(first);

            await expectPairingStatus(
                context,
                second,
                {
                    linked: false,
                    name: null,
                    codeActive: false
                },
                issued.code
            );

            await expectPairingStatus(
                context,
                first,
                {
                    linked: false,
                    name: null,
                    codeActive: true
                },
                issued.code
            );
        });
    }
);

test(
    "Status polling does not exhaust pairing issuance limits",
    async () => {
        await withHttp(async context => {

            const device = await context.register();

            for (let index = 0; index < 6; index++) {

                await expectPairingStatus(
                    context,
                    device,
                    {
                        linked: false,
                        name: null,
                        codeActive: false
                    }
                );
            }

            const limited = await context.deviceRequest(
                PAIRING_STATUS_PATH,
                statusBody(device)
            );

            assert.equal(limited.status, 429);
            assert.equal(
                limited.headers.get("retry-after"),
                "60"
            );

            const issued = await context.issue(device);

            assert.equal(
                (await context.claim(
                    OWNER,
                    issued.code
                )).status,
                201
            );
        });
    }
);

test(
    "Pairing status validates methods and request bodies",
    async () => {
        await withHttp(async context => {

            const device = await context.register();

            const invalidMethod =
                await context.deviceRequest(
                    PAIRING_STATUS_PATH,
                    undefined,
                    "GET"
                );

            assert.equal(invalidMethod.status, 405);

            const invalidFingerprint =
                await context.deviceRequest(
                    PAIRING_STATUS_PATH,
                    {
                        ...statusBody(device),
                        codeFingerprint: "invalid"
                    }
                );

            assert.equal(invalidFingerprint.status, 400);

            const unexpectedField =
                await context.deviceRequest(
                    PAIRING_STATUS_PATH,
                    {
                        ...statusBody(device),
                        ownerTwitchId: OWNER
                    }
                );

            assert.equal(unexpectedField.status, 400);

            const invalidIssuance =
                await context.deviceRequest(
                    "/api/v1/devices/pairing",
                    {
                        ...statusBody(device),
                        codeFingerprint: "a".repeat(64)
                    }
                );

            assert.equal(invalidIssuance.status, 400);

            const wrongType =
                await context.deviceRequest(
                    PAIRING_STATUS_PATH,
                    statusBody(device),
                    "POST",
                    { "Content-Type": "text/plain" }
                );

            assert.equal(wrongType.status, 415);
        });
    }
);

test(
    "Pairing status is unavailable when pairing is disabled",
    async () => {
        await withHttp(async context => {

            const device = await context.register();

            const response = await context.deviceRequest(
                PAIRING_STATUS_PATH,
                statusBody(device)
            );

            assert.equal(response.status, 404);

        }, {
            enabled: false
        });
    }
);
