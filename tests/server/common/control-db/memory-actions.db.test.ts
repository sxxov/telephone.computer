import { migrateControlDb } from "@server/common/control-db/migrate";
import { createMemoryActionQueries } from "@server/common/control-db/queries/memory-actions";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { makeControlDb } from "../../../support/control-db-fixture";
import {
  searchChatKey,
  seedActiveGroup,
  seedGroupOwners,
} from "../../../support/group-search-fixture";

const GROUP = "workspace";
const ME = "me";
const signal = new AbortController().signal;
/** The conversation every member's chat of the shared WhatsApp group shows. */
const CANONICAL = "9".repeat(64);

/**
 * A workspace of `me` (chat 0 of 2) and three members who all show the same
 * conversation: bob assigns chat 0, carol Selects All, dave assigned nothing
 * of it. Erin shows it too but is in no workspace with me.
 */
async function seeded() {
  const fixture = await makeControlDb();
  await migrateControlDb(fixture.control.db);
  await seedActiveGroup(fixture.control, GROUP, ME, 1000);
  await seedGroupOwners(
    fixture.control,
    GROUP,
    [
      { tenantId: ME, assigned: [], unassigned: [searchChatKey(0, 0)] },
      {
        tenantId: "bob",
        assigned: [searchChatKey(1, 0)],
        unassigned: [searchChatKey(1, 1)],
      },
      {
        tenantId: "carol",
        assigned: [searchChatKey(2, 0), searchChatKey(2, 1)],
        unassigned: [],
        selectAll: true,
      },
      { tenantId: "dave", assigned: [], unassigned: [searchChatKey(3, 0)] },
    ],
    1000,
  );
  await seedActiveGroup(fixture.control, "elsewhere", "erin", 1000);
  await seedGroupOwners(
    fixture.control,
    "elsewhere",
    [{ tenantId: "erin", assigned: [searchChatKey(4, 0)], unassigned: [] }],
    1000,
  );
  const run = (query: ReturnType<typeof sql>) =>
    fixture.control.withWriteRetry(() => fixture.control.run(query), signal);
  // The conversation: chat 0 of each of these, and carol's chat 1 is another conversation.
  await run(
    sql`UPDATE chats SET canonical_chat_id = ${CANONICAL}
      WHERE chat_key IN (${searchChatKey(0, 0)}, ${searchChatKey(1, 0)}, ${searchChatKey(2, 0)},
        ${searchChatKey(3, 0)}, ${searchChatKey(4, 0)})`,
  );
  return {
    ...fixture,
    run,
    actions: createMemoryActionQueries(fixture.control, {
      requiredSchemaVersion: 1,
    }),
  };
}

const MINE = searchChatKey(0, 0);

const bob = { tenantId: "bob", chatKeys: [searchChatKey(1, 0)] };
const carol = { tenantId: "carol", chatKeys: [searchChatKey(2, 0)] };

test("the members sharing my conversation are those whose assigned chat of it a workspace I belong to shares, Select All included", async () => {
  const fixture = await seeded();
  try {
    expect(await fixture.actions.sharedMembers(ME, MINE, 10)).toEqual({
      members: [bob, carol],
      truncated: false,
    });
    // Dave shows the conversation but assigned nothing, and erin shares it in a workspace I am not in.
    // Seen from bob's chat, the members are the others who share it: carol, not me (I assigned nothing).
    expect(
      (await fixture.actions.sharedMembers("bob", bob.chatKeys[0]!, 10))
        .members,
    ).toEqual([carol]);
    // A chat that is not mine, or shows another conversation, has no members to read.
    for (const chatKey of [searchChatKey(1, 1), "f".repeat(64)])
      expect(await fixture.actions.sharedMembers(ME, chatKey, 10)).toEqual({
        members: [],
        truncated: false,
      });
    // Past the limit the members are cut, in tenant order, and the answer says so.
    expect(await fixture.actions.sharedMembers(ME, MINE, 1)).toEqual({
      members: [bob],
      truncated: true,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a member whose tenant is not ready or who left, an inactive or deleted workspace, and my own leaving each end the sharing", async () => {
  const fixture = await seeded();
  try {
    for (const [state, version] of [
      ["pending", 1],
      ["failed", 1],
      ["ready", 0],
    ] as const) {
      await fixture.run(
        sql`UPDATE tenants SET state = ${state}, schema_version = ${version} WHERE user_id = 'bob'`,
      );
      expect(
        (await fixture.actions.sharedMembers(ME, MINE, 10)).members,
      ).toEqual([carol]);
    }
    await fixture.run(
      sql`UPDATE tenants SET state = 'ready', schema_version = 1 WHERE user_id = 'bob'`,
    );
    await fixture.run(sql`DELETE FROM group_members WHERE tenant_id = 'carol'`);
    expect((await fixture.actions.sharedMembers(ME, MINE, 10)).members).toEqual(
      [bob],
    );
    for (const status of ["paused", "expired", "provisioning"]) {
      await fixture.run(sql`UPDATE groups SET status = ${status}`);
      expect(
        (await fixture.actions.sharedMembers(ME, MINE, 10)).members,
      ).toEqual([]);
    }
    await fixture.run(sql`UPDATE groups SET status = 'active'`);
    await fixture.run(sql`UPDATE entitlements SET active = 0`);
    expect((await fixture.actions.sharedMembers(ME, MINE, 10)).members).toEqual(
      [],
    );
    await fixture.run(sql`UPDATE entitlements SET active = 1`);
    await fixture.run(
      sql`UPDATE groups SET deleted_at = 5 WHERE id = ${GROUP}`,
    );
    expect((await fixture.actions.sharedMembers(ME, MINE, 10)).members).toEqual(
      [],
    );
    await fixture.run(
      sql`UPDATE groups SET deleted_at = NULL WHERE id = ${GROUP}`,
    );
    expect((await fixture.actions.sharedMembers(ME, MINE, 10)).members).toEqual(
      [bob],
    );
    // I left: bob's memories are no longer mine to read.
    await fixture.run(sql`DELETE FROM group_members WHERE tenant_id = ${ME}`);
    expect((await fixture.actions.sharedMembers(ME, MINE, 10)).members).toEqual(
      [],
    );
  } finally {
    await fixture.cleanup();
  }
});

test("without a chat the members are everyone who shares any chat with me, Select All included; with an owner, only that member", async () => {
  const fixture = await seeded();
  try {
    // Bob's assigned chat, and every chat carol registered (both, Select All): not dave, who assigned
    // nothing, and not erin, who shares in a workspace I am not in.
    const everything = [
      bob,
      {
        tenantId: "carol",
        chatKeys: [searchChatKey(2, 0), searchChatKey(2, 1)],
      },
    ];
    expect(await fixture.actions.sharedMembers(ME, null, 10)).toEqual({
      members: everything,
      truncated: false,
    });
    expect(await fixture.actions.sharedMembers(ME, null, 1)).toEqual({
      members: [bob],
      truncated: true,
    });
    expect(await fixture.actions.sharedMembers(ME, null, 10, "carol")).toEqual({
      members: [everything[1]!],
      truncated: false,
    });
    for (const owner of ["dave", "erin", ME, "nobody"])
      expect(await fixture.actions.sharedMembers(ME, null, 10, owner)).toEqual({
        members: [],
        truncated: false,
      });
    // Someone in no workspace shares nothing with anyone.
    expect(await fixture.actions.sharedMembers("erin", null, 10)).toEqual({
      members: [],
      truncated: false,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("only the chat's registrant owns it", async () => {
  const fixture = await seeded();
  try {
    expect(await fixture.actions.ownsChat(ME, MINE)).toBe(true);
    expect(await fixture.actions.ownsChat("bob", MINE)).toBe(false);
    expect(await fixture.actions.ownsChat(ME, "f".repeat(64))).toBe(false);
  } finally {
    await fixture.cleanup();
  }
});

/** One `clear_chat_memories` job (or another kind) of `tenant` for `chat`. */
function job(
  id: string,
  state: string,
  fields: r<{
    tenant?: string;
    chat?: string;
    kind?: string;
    progress?: string;
    summary?: string;
    createdAt?: number;
  }> = {},
) {
  const { tenant = ME, chat = MINE, kind = "clear_chat_memories" } = fields;
  return sql`INSERT INTO jobs (id, kind, tenant_id, chat_key, idempotency_key, state, priority,
      max_attempts, run_after, progress, result_summary, created_at, updated_at)
    VALUES (${id}, ${kind}, ${tenant}, ${chat}, ${`key-${id}`}, ${state}, 0, 5, 0,
      ${fields.progress ?? "{}"}, ${fields.summary ?? "{}"}, ${fields.createdAt ?? 1}, 1)`;
}

test("a running clear is the chat's unfinished one, oldest first; finished and other jobs do not count", async () => {
  const fixture = await seeded();
  try {
    expect(await fixture.actions.runningClear(ME, MINE)).toBeNull();
    for (const [id, state] of [
      ["done", "succeeded"],
      ["gave-up", "failed_final"],
      ["cancelled", "cancelled"],
    ] as const)
      await fixture.run(job(id, state));
    await fixture.run(
      job("other-chat", "queued", { chat: searchChatKey(0, 1) }),
    );
    await fixture.run(job("other-user", "queued", { tenant: "bob" }));
    await fixture.run(job("other-kind", "queued", { kind: "apply_outbox" }));
    expect(await fixture.actions.runningClear(ME, MINE)).toBeNull();
    await fixture.run(job("second", "leased", { createdAt: 20 }));
    await fixture.run(job("first", "failed_retryable", { createdAt: 10 }));
    expect(await fixture.actions.runningClear(ME, MINE)).toBe("first");
  } finally {
    await fixture.cleanup();
  }
});

test("a clear's status is pending with its progress, done with its total, or failed; another user's job or kind is not found", async () => {
  const fixture = await seeded();
  try {
    const progress = '{"lastId":"memory-9","processedCount":500}';
    const summary = '{"tenantId":"me","invalidatedCount":1200}';
    await fixture.run(job("queued", "queued"));
    await fixture.run(job("running", "leased", { progress }));
    await fixture.run(job("retrying", "failed_retryable", { progress }));
    await fixture.run(job("done", "succeeded", { progress, summary }));
    await fixture.run(job("failed", "failed_final", { progress }));
    await fixture.run(job("stopped", "cancelled"));
    await fixture.run(job("theirs", "queued", { tenant: "bob" }));
    await fixture.run(job("other-kind", "queued", { kind: "apply_outbox" }));
    const status = (id: string, tenant = ME) =>
      fixture.actions.clearStatus(tenant, id);
    expect(await status("queued")).toEqual({
      state: "pending",
      clearedCount: 0,
    });
    expect(await status("running")).toEqual({
      state: "pending",
      clearedCount: 500,
    });
    expect(await status("retrying")).toEqual({
      state: "pending",
      clearedCount: 500,
    });
    expect(await status("done")).toEqual({ state: "done", clearedCount: 1200 });
    expect(await status("failed")).toEqual({
      state: "failed",
      clearedCount: 500,
    });
    expect(await status("stopped")).toEqual({
      state: "failed",
      clearedCount: 0,
    });
    expect(await status("theirs")).toBeNull();
    expect(await status("other-kind")).toBeNull();
    expect(await status("missing")).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});
