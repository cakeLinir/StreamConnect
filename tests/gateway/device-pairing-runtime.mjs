import assert from "node:assert/strict";
import { test } from "node:test";

import {
    mkdtempSync,
    rmSync
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
    DeviceStore
} from "../../apps/gateway/dist/auth/device-store.js";

import {
    DevicePairingStore
} from "../../apps/gateway/dist/auth/device-pairing-store.js";

import {
    ChannelRegistryStore
} from "../../apps/gateway/dist/auth/channel-registry-store.js";

import {
    HudAccessPolicy
} from "../../apps/gateway/dist/auth/hud-access-policy.js";

const OWNER = "900000001";
const OTHER = "900000002";

function withStore(callback, options = {}) {
    const directory = mkdtempSync(
        join(tmpdir(), "hkc-device-pairing-")
    );

    const databasePath = join(
        directory,
        "gateway.sqlite"
    );

    let clock = Date.now();

    const now = () => clock;

    let devices;
    let pairing;

    try {
        devices = new DeviceStore(
            databasePath,
            365 * 24 * 60 * 60 * 1000,
            now
        );

        const createPairing = () =>
            new DevicePairingStore(
                databasePath,
                devices,
                {
                    ...options,
                    now
                }
            );

        pairing = createPairing();

        callback({
            databasePath,
            devices,

            get pairing() {
                return pairing;
            },

            advance(ms) {
                clock += ms;
            },

            restartPairing() {
                pairing.close();
                pairing = createPairing();
            }
        });

    } finally {
        try {
            pairing?.close();
        } finally {
            try {
                devices?.close();
            } finally {
                rmSync(directory, {
                    recursive: true,
                    force: true
                });
            }
        }
    }
}

test(
    "A valid registered device can be linked to an owner",
    () => {
        withStore(({ devices, pairing }) => {
            const device = devices.register();

            const issued = pairing.issue(
                device.deviceId,
                device.credential
            );

            assert.ok(issued);

            assert.match(
                issued.code,
                /^[A-Za-z0-9_-]{22}$/
            );

            assert.equal(
                pairing.claim(
                    OWNER,
                    issued.code,
                    "Gaming-PC"
                ),
                true
            );

            const owned = pairing.list(OWNER);

            assert.equal(owned.length, 1);

            assert.equal(
                owned[0].deviceId,
                device.deviceId
            );

            assert.equal(
                owned[0].name,
                "Gaming-PC"
            );

            assert.ok(
                !("credential" in owned[0])
            );

            assert.ok(
                !("credentialHash" in owned[0])
            );
        });
    }
);

test(
    "Invalid device credentials cannot issue a pairing code",
    () => {
        withStore(({ devices, pairing }) => {
            const device = devices.register();

            assert.equal(
                pairing.issue(
                    device.deviceId,
                    "A".repeat(43)
                ),
                null
            );

            assert.equal(
                pairing.issue(
                    "invalid-device",
                    device.credential
                ),
                null
            );
        });
    }
);

test(
    "A pairing code cannot be reused",
    () => {
        withStore(({ devices, pairing }) => {
            const device = devices.register();

            const issued = pairing.issue(
                device.deviceId,
                device.credential
            );

            assert.ok(issued);

            assert.equal(
                pairing.claim(OWNER, issued.code),
                true
            );

            assert.equal(
                pairing.claim(OTHER, issued.code),
                false
            );

            assert.equal(
                pairing.list(OTHER).length,
                0
            );
        });
    }
);

test(
    "A new pairing code invalidates the previous code",
    () => {
        withStore(({ devices, pairing }) => {
            const device = devices.register();

            const first = pairing.issue(
                device.deviceId,
                device.credential
            );

            const second = pairing.issue(
                device.deviceId,
                device.credential
            );

            assert.ok(first);
            assert.ok(second);

            assert.notEqual(
                first.code,
                second.code
            );

            assert.equal(
                pairing.claim(OWNER, first.code),
                false
            );

            assert.equal(
                pairing.claim(OWNER, second.code),
                true
            );
        });
    }
);

test(
    "Expired pairing codes are rejected",
    () => {
        withStore(
            ({ devices, pairing, advance }) => {
                const device = devices.register();

                const issued = pairing.issue(
                    device.deviceId,
                    device.credential
                );

                assert.ok(issued);

                advance(300_000);

                assert.equal(
                    pairing.claim(OWNER, issued.code),
                    false
                );

                assert.equal(
                    pairing.list(OWNER).length,
                    0
                );
            }
        );
    }
);

test(
    "A revoked device cannot issue or complete pairing",
    () => {
        withStore(({ devices, pairing }) => {
            const device = devices.register();

            const issued = pairing.issue(
                device.deviceId,
                device.credential
            );

            assert.ok(issued);

            assert.equal(
                devices.revoke(device.deviceId),
                true
            );

            assert.equal(
                pairing.claim(OWNER, issued.code),
                false
            );

            assert.equal(
                pairing.issue(
                    device.deviceId,
                    device.credential
                ),
                null
            );
        });
    }
);

test(
    "An already linked device cannot be transferred with a new code",
    () => {
        withStore(({ devices, pairing }) => {
            const device = devices.register();

            const issued = pairing.issue(
                device.deviceId,
                device.credential
            );

            assert.ok(issued);

            assert.equal(
                pairing.claim(OWNER, issued.code),
                true
            );

            assert.equal(
                pairing.issue(
                    device.deviceId,
                    device.credential
                ),
                null
            );
        });
    }
);

test(
    "Device listing, rename and unlink are owner scoped",
    () => {
        withStore(({ devices, pairing }) => {
            const device = devices.register();

            const issued = pairing.issue(
                device.deviceId,
                device.credential
            );

            assert.ok(issued);

            assert.equal(
                pairing.claim(
                    OWNER,
                    issued.code,
                    "Gaming-PC"
                ),
                true
            );

            assert.equal(
                pairing.list(OTHER).length,
                0
            );

            assert.equal(
                pairing.rename(
                    OTHER,
                    device.deviceId,
                    "Foreign owner"
                ),
                false
            );

            assert.equal(
                pairing.unlink(
                    OTHER,
                    device.deviceId
                ),
                false
            );

            assert.equal(
                pairing.rename(
                    OWNER,
                    device.deviceId,
                    "Mein Gaming-PC"
                ),
                true
            );

            assert.equal(
                pairing.list(OWNER)[0].name,
                "Mein Gaming-PC"
            );

            assert.equal(
                pairing.unlink(
                    OWNER,
                    device.deviceId
                ),
                true
            );

            assert.equal(
                pairing.list(OWNER).length,
                0
            );

            assert.ok(
                devices.authenticate(
                    device.deviceId,
                    device.credential
                )
            );
        });
    }
);

test(
    "The owner device limit is enforced in SQLite",
    () => {
        withStore(({ devices, pairing }) => {
            for (let index = 0; index < 11; index++) {
                const device = devices.register();

                const issued = pairing.issue(
                    device.deviceId,
                    device.credential
                );

                assert.ok(issued);

                assert.equal(
                    pairing.claim(
                        OWNER,
                        issued.code,
                        "Device " + index
                    ),
                    index < 10
                );
            }

            assert.equal(
                pairing.list(OWNER).length,
                10
            );
        });
    }
);

test(
    "Pending pairing capacity is bounded",
    () => {
        withStore(({ devices, pairing }) => {
            const first = devices.register();

            const second = devices.register();

            assert.ok(
                pairing.issue(
                    first.deviceId,
                    first.credential
                )
            );

            assert.equal(
                pairing.issue(
                    second.deviceId,
                    second.credential
                ),
                null
            );
        }, {
            maxPendingPairings: 1
        });
    }
);

test(
    "Ownership persists while pending codes disappear after restart",
    () => {
        withStore(context => {
            const { devices } = context;

            const linked = devices.register();

            const issued = context.pairing.issue(
                linked.deviceId,
                linked.credential
            );

            assert.ok(issued);

            assert.equal(
                context.pairing.claim(
                    OWNER,
                    issued.code,
                    "Persistent device"
                ),
                true
            );

            const pending = devices.register();

            const pendingCode = context.pairing.issue(
                pending.deviceId,
                pending.credential
            );

            assert.ok(pendingCode);

            context.restartPairing();

            assert.equal(
                context.pairing.list(OWNER).length,
                1
            );

            assert.equal(
                context.pairing.list(OWNER)[0].name,
                "Persistent device"
            );

            assert.equal(
                context.pairing.claim(
                    OWNER,
                    pendingCode.code
                ),
                false
            );
        });
    }
);

test(
    "Deleting a device removes its owner link even with foreign keys disabled",
    () => {
        withStore(
            ({ databasePath, devices, pairing }) => {
                const device = devices.register();

                const issued = pairing.issue(
                    device.deviceId,
                    device.credential
                );

                assert.ok(issued);

                assert.equal(
                    pairing.claim(OWNER, issued.code),
                    true
                );

                const db = new DatabaseSync(
                    databasePath
                );

                try {
                    db.exec("PRAGMA foreign_keys = OFF");

                    db.prepare(`
                        DELETE FROM hud_devices
                        WHERE device_id = ?
                    `).run(device.deviceId);

                    const remaining = db.prepare(`
                        SELECT COUNT(*) AS count
                        FROM hud_device_owner_links
                    `).get();

                    assert.equal(
                        remaining.count,
                        0
                    );

                } finally {
                    db.close();
                }

                assert.equal(
                    pairing.list(OWNER).length,
                    0
                );
            }
        );
    }
);

test(
    "Removing an owner preserves independent device authentication",
    () => {
        withStore(({ devices, pairing }) => {
            const device = devices.register();

            const issued = pairing.issue(
                device.deviceId,
                device.credential
            );

            assert.ok(issued);

            assert.equal(
                pairing.claim(OWNER, issued.code),
                true
            );

            assert.equal(
                pairing.removeOwner(OTHER),
                0
            );

            assert.equal(
                pairing.removeOwner(OWNER),
                1
            );

            assert.equal(
                pairing.list(OWNER).length,
                0
            );

            assert.ok(
                devices.authenticate(
                    device.deviceId,
                    device.credential
                )
            );
        });
    }
);

test(
    "Pairing does not grant access to private Twitch channels",
    () => {
        withStore(
            ({ databasePath, devices, pairing }) => {
                const registry =
                    new ChannelRegistryStore(
                        databasePath
                    );

                try {
                    registry.register(
                        OWNER,
                        "previewowner",
                        "PreviewOwner",
                        OWNER
                    );

                    const device = devices.register();

                    const policy = new HudAccessPolicy(
                        devices,
                        undefined,
                        registry
                    );

                    const identity = {
                        recipientId: device.deviceId,
                        streamerId: device.deviceId,
                        kind: "device"
                    };

                    assert.equal(
                        policy.canAccessChannel(
                            identity,
                            OWNER
                        ),
                        false
                    );

                    const issued = pairing.issue(
                        device.deviceId,
                        device.credential
                    );

                    assert.ok(issued);

                    assert.equal(
                        pairing.claim(OWNER, issued.code),
                        true
                    );

                    assert.equal(
                        policy.canAccessChannel(
                            identity,
                            OWNER
                        ),
                        false
                    );

                    registry.setPublic(
                        OWNER,
                        OWNER,
                        true
                    );

                    assert.equal(
                        policy.canAccessChannel(
                            identity,
                            OWNER
                        ),
                        true
                    );

                    assert.equal(
                        pairing.unlink(
                            OWNER,
                            device.deviceId
                        ),
                        true
                    );

                    assert.equal(
                        policy.canAccessChannel(
                            identity,
                            OWNER
                        ),
                        true
                    );

                } finally {
                    registry.close();
                }
            }
        );
    }
);

test(
    "Invalid device names and malformed owner identities are rejected",
    () => {
        withStore(({ devices, pairing }) => {
            const device = devices.register();

            const issued = pairing.issue(
                device.deviceId,
                device.credential
            );

            assert.ok(issued);

            assert.throws(
                () => pairing.claim(
                    OWNER,
                    issued.code,
                    " "
                )
            );

            assert.throws(
                () => pairing.claim(
                    OWNER,
                    issued.code,
                    "A".repeat(41)
                )
            );

            assert.throws(
                () => pairing.claim(
                    "invalid-owner",
                    issued.code
                )
            );

            assert.throws(
                () => pairing.claim(
                    OWNER,
                    issued.code,
                    "Invalid\nName"
                )
            );

            assert.equal(
                pairing.claim(
                    OWNER,
                    issued.code,
                    "Valid name"
                ),
                true
            );
        });
    }
);

test(
    "Device list includes persisted HUD activity",
    () => {
        withStore(
            ({ devices, pairing, advance }) => {
                const device = devices.register();

                const issued = pairing.issue(
                    device.deviceId,
                    device.credential
                );

                assert.ok(issued);

                assert.equal(
                    pairing.claim(OWNER, issued.code),
                    true
                );

                const before =
                    pairing.list(OWNER)[0].lastSeenAt;

                advance(30_000);

                devices.recordActivity(
                    device.deviceId
                );

                const after =
                    pairing.list(OWNER)[0].lastSeenAt;

                assert.equal(
                    after,
                    before + 30_000
                );
            }
        );
    }
);

test(
    "The owner link database passes SQLite integrity checks",
    () => {
        withStore(
            ({ databasePath, devices, pairing }) => {
                const device = devices.register();

                const issued = pairing.issue(
                    device.deviceId,
                    device.credential
                );

                assert.ok(issued);

                assert.equal(
                    pairing.claim(OWNER, issued.code),
                    true
                );

                const db = new DatabaseSync(
                    databasePath
                );

                try {
                    db.exec("PRAGMA foreign_keys = ON");

                    const integrity = db.prepare(
                        "PRAGMA integrity_check"
                    ).get();

                    assert.equal(
                        Object.values(integrity)[0],
                        "ok"
                    );

                    assert.deepEqual(
                        db.prepare(
                            "PRAGMA foreign_key_check"
                        ).all(),
                        []
                    );

                } finally {
                    db.close();
                }
            }
        );
    }
);