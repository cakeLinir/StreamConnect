import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { MessageStore } from "../../apps/gateway/dist/messaging/message-store.js";
import { DeliveryStore } from "../../apps/gateway/dist/messaging/delivery-store.js";
import { ChannelRegistryStore } from "../../apps/gateway/dist/auth/channel-registry-store.js";
import { OwnerSessionStore } from "../../apps/gateway/dist/auth/owner-session-store.js";
import { startLocalAdminServer } from "../../apps/gateway/dist/admin/local-admin-server.js";

test("Privacy erasure, opt-out and channel removal are transactional and persist after restart", async () => {
    const dir = await mkdtemp(join(tmpdir(), "streamconnect-privacy-test-"));
    const path = join(dir, "test.sqlite");
    let messages = new MessageStore(path);
    const deliveries = new DeliveryStore(path);
    const channels = new ChannelRegistryStore(path, id => !messages.isChannelRemoved(id));
    const owners = new OwnerSessionStore(43_200_000, 1000, path);
    const sql = new DatabaseSync(path);
    try {
        const old = new Date(Date.now() - 60_000).toISOString();
        const fresh = new Date(Date.now() + 60_000).toISOString();
        const count = table => sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
        const make = (author, channel, when, mention) => ({
            eventSubMessageId: randomUUID(),
            protocolMessageId: randomUUID(),
            channelId: channel,
            payloadJson: JSON.stringify({
                author: { id: author },
                channel: { id: channel },
                fragments: mention ? [{type: "mention", userId: mention}] : [],
                sentAt: when
            })
        });
        messages.store(make("101", "101", old));
        messages.store(make("202", "101", old, "101"));
        messages.store(make("202", "202", old));
        const queued = make("101", "202", old);
        messages.store(queued);
        deliveries.createDelivery("recipient", queued.eventSubMessageId);
        for (const id of ["101", "202"]) {
            channels.register(id, "fixture", "fixture", id);
            channels.setPublic(id, id, true);
        }
        const affected = owners.issue({twitchUserId:"101", login:"abc", displayName:"abc"});
        const retained = owners.issue({twitchUserId:"202", login:"def", displayName:"def"});
        sql.exec("CREATE TRIGGER fixture_abort BEFORE DELETE ON incoming_chat_messages BEGIN SELECT RAISE(ABORT, 'fixture'); END;");
        assert.throws(() => messages.applyPrivacyAction("opt-out-author", "101"), /fixture/);
        assert.equal(count("privacy_subjects"), 0);
        assert.equal(count("incoming_chat_messages"), 4);
        assert.equal(count("hud_message_deliveries"), 1);
        sql.exec("DROP TRIGGER fixture_abort");
        assert.equal(messages.applyPrivacyAction("erase-author", "101"), 3);
        assert.equal(count("eventsub_deduplication"), 1);
        assert.equal(count("hud_message_deliveries"), 0);
        assert.equal(messages.getMessage(queued.eventSubMessageId), null);
        assert.equal(messages.store(queued).suppressed, true);
        assert.equal(messages.store(make("101", "202", fresh)).stored, true);
        assert.equal(messages.applyPrivacyAction("opt-out-author", "101"), 1);
        assert.equal(messages.store(make("101", "202", fresh)).suppressed, true);
        assert.equal(messages.store(make("202", "202", fresh, "101")).suppressed, true);
        assert.equal(messages.applyPrivacyAction("opt-out-author", "101"), 0);

        messages.store(make("202", "101", fresh));
        assert.equal(messages.applyPrivacyAction("remove-channel", "101"), 1);
        assert.equal(channels.get("101"), null);
        assert.equal(owners.get(affected), null);
        assert.equal(channels.isPublic("202"), true);
        assert.ok(owners.get(retained));
        assert.throws(() => channels.register("101", "abc", "abc", "101"));
        assert.equal(messages.startChannelRevocation("101"), true);
        assert.equal(messages.startChannelRevocation("101"), false);
        assert.equal(messages.getChannelRevocationState("101"), "verification-required");
        messages.confirmChannelRevocation("101");
        assert.equal(messages.applyPrivacyAction("remove-channel", "101"), 0);
        assert.equal(messages.getChannelRevocationState("101"), "bridge-confirmed");

        messages.close();
        messages = new MessageStore(path);
        assert.equal(messages.store(make("303", "101", fresh)).suppressed, true);
        assert.equal(messages.store(make("101", "202", fresh)).suppressed, true);
        assert.equal(messages.applyPrivacyAction("pause-channel", "202"), 1);
        assert.equal(messages.store(make("303", "202", fresh)).suppressed, true);
        messages.resumeChannel("202", messages.getPausedChannelCutoff("202"));
        assert.equal(messages.store(make("303", "202", old)).suppressed, true);
        assert.equal(messages.store(make("303", "202", fresh)).stored, true);
        assert.deepEqual(sql.prepare("PRAGMA foreign_key_check").all(), []);
        assert.equal(sql.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    } finally {
        sql.close();
        owners.close();
        channels.close();
        deliveries.close();
        messages.close();
        await rm(dir, { recursive: true, force: true });
    }
});

test("Only the authenticated local operator can request a verified action", async () => {
    const reserve = createServer().listen(0, "127.0.0.1");
    await once(reserve, "listening");
    const {port} = reserve.address();
    await new Promise(resolve => reserve.close(resolve));
    const secret = "synthetic-privacy-operator-secret-never-used-in-production";
    const calls = [];
    const server = await startLocalAdminServer({
        port, secret,
        async applyPrivacyAction(action, id) {
            calls.push([action, id]);
            return { deletedMessages: 3, remote: "verification-required" };
        }
    });
    const endpoint = `http://127.0.0.1:${port}/admin/privacy`;
    const send = (data, token) => fetch(endpoint, {
        method: "POST",
        headers: token ? {Authorization: `Bearer ${token}`} : {},
        body: JSON.stringify(data)
    });
    try {
        const data = {action: "remove-channel", twitchUserId: "101"};
        assert.equal((await send(data)).status, 401);
        assert.equal((await send({...data, requestedBy: "unverified"}, secret)).status, 400);
        assert.equal((await send({...data, twitchUserId: "abc"}, secret)).status, 400);
        const result = await send(data, secret);
        assert.equal(result.status, 202);
        assert.deepEqual(await result.json(), {deletedMessages:3, remote:"verification-required"});
        assert.deepEqual(calls, [["remove-channel", "101"]]);
    } finally {
        await server.close();
    }
});
