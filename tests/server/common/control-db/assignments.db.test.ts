import { createAssignmentQueries } from "@server/common/control-db/queries/assignments";
import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { uuidv7 } from "@server/common/platform/ids";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { createManualClock } from "../../../support/clock";
import {
  makeControlDb,
  seedControlDb,
} from "../../../support/control-db-fixture";

const signal = new AbortController().signal;
const chatKey = (index: number) => index.toString(16).padStart(64, "0");

async function fixture(chatCount = 3) {
  const db = await makeControlDb();
  try {
    await migrateControlDb(db.control.db);
    await seedControlDb(db.control);
    await db.control.batch([
      sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at)
        VALUES ('group-1', 'owner-1', 'owner', 1)`,
      sql`INSERT INTO groups (id, status, name, owner_tenant_id, created_at)
        VALUES ('group-2', 'active', 'Other group', 'owner-1', 1)`,
      sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at)
        VALUES ('group-2', 'owner-1', 'owner', 1)`,
      sql`INSERT INTO pilot_grants (id, tenant_id, issued_at)
        VALUES ('grant-2', 'owner-1', 1)`,
      sql`INSERT INTO entitlements (group_id, grant_id, active, activated_at)
        VALUES ('group-1', 'grant-1', 1, 1), ('group-2', 'grant-2', 1, 1)`,
      db.control.db.insertInto("chats").values(
        Array.from({ length: chatCount }, (_, index) => ({
          id: uuidv7(),
          owner_tenant_id: "owner-1",
          chat_key: chatKey(index + 1),
          network: "whatsapp" as const,
          account_id: "synthetic-source",
          realm_id: null,
          conversation_id: String(index + 1),
        })),
      ),
    ]);
    const clock = createManualClock(1000);
    return {
      ...db,
      clock,
      queries: createAssignmentQueries(db.control, clock),
    };
  } catch (error) {
    await db.cleanup();
    throw error;
  }
}

async function seedCache(control: ControlDb) {
  const entries = [
    ["matching", "group-1", "owner-1", chatKey(1)],
    ["other-chat", "group-1", "owner-1", chatKey(2)],
    ["other-group", "group-2", "owner-1", chatKey(1)],
    ["other-owner", "group-1", "peer", chatKey(1)],
    ["multiple", "group-1", "owner-1", chatKey(1)],
  ] as const;
  await control.batch([
    control.db.insertInto("suggestion_cache").values(
      entries.map(([id, group]) => ({
        id,
        group_id: group,
        target_key: id,
        model_rev: "model-1",
        prompt_rev: "prompt-1",
        access_epoch: 1,
        options: "[]",
        coverage: "{}",
        created_at: 1,
        generation: uuidv7(),
      })),
    ),
    control.db.insertInto("suggestion_dependencies").values([
      ...entries.map(([id, _group, owner, chat]) => ({
        suggestion_id: id,
        owner_tenant_id: owner,
        chat_key: chat,
        memory_id: id,
      })),
      {
        suggestion_id: "multiple",
        owner_tenant_id: "owner-1",
        chat_key: chatKey(2),
        memory_id: "second",
      },
    ]),
  ]);
}

test("assignments authorize the member's own known chats and preserve no-op epochs", async () => {
  const db = await fixture();
  try {
    expect(
      await db.queries.assignChat("stranger", "group-1", chatKey(1), signal),
    ).toEqual({ kind: "not_authorized" });
    expect(
      await db.queries.assignChat("owner-1", "group-1", chatKey(99), signal),
    ).toEqual({ kind: "unknown_chat" });
    expect(
      await db.queries.assignChat("owner-1", "group-1", chatKey(1), signal),
    ).toEqual({ kind: "changed", accessEpoch: 1 });
    expect(
      await db.queries.assignChat("owner-1", "group-1", chatKey(1), signal),
    ).toEqual({ kind: "existing", accessEpoch: 1 });
    expect(
      await db.queries.unassignChat("owner-1", "group-1", chatKey(2), signal),
    ).toEqual({ kind: "existing", accessEpoch: 1 });
    await db.control
      .run(sql`INSERT INTO group_members (group_id, tenant_id, joined_at)
      VALUES ('group-1', 'peer', 1)`);
    expect(
      await db.queries.assignChat("peer", "group-1", chatKey(1), signal),
    ).toEqual({ kind: "unknown_chat" });
    await db.control.run(
      sql`UPDATE groups SET status = 'provisioning' WHERE id = 'group-1'`,
    );
    expect(
      await db.queries.assignChat("owner-1", "group-1", chatKey(2), signal),
    ).toEqual({ kind: "changed", accessEpoch: 2 });
    await db.control.run(
      sql`UPDATE entitlements SET active = 0 WHERE group_id = 'group-1'`,
    );
    expect(
      await db.queries.unassignChat("owner-1", "group-1", chatKey(1), signal),
    ).toEqual({ kind: "not_authorized" });
  } finally {
    await db.cleanup();
  }
});

test("Select All includes future chats; deselect preserves every remaining chat with unique UUIDv7 IDs", async () => {
  const count = 256;
  const db = await fixture(count);
  try {
    for (const group of ["group-1", "group-2"]) {
      expect(
        await db.queries.assignChat("owner-1", group, chatKey(2), signal),
      ).toEqual({ kind: "changed", accessEpoch: 1 });
      expect(
        await db.queries.setSelectionMode(
          "owner-1",
          group,
          { mode: "all", expectedAccessEpoch: 1 },
          signal,
        ),
      ).toEqual({ kind: "changed", accessEpoch: 2 });
    }
    await db.control.db
      .insertInto("chats")
      .values({
        id: uuidv7(),
        owner_tenant_id: "owner-1",
        chat_key: chatKey(count + 1),
        network: "whatsapp",
        account_id: "synthetic-source",
        realm_id: null,
        conversation_id: "future",
      })
      .execute();
    expect(
      await db.queries.assignChat(
        "owner-1",
        "group-1",
        chatKey(count + 1),
        signal,
      ),
    ).toEqual({ kind: "existing", accessEpoch: 2 });
    expect(
      await db.queries.unassignChat("owner-1", "group-1", chatKey(1), signal),
    ).toEqual({ kind: "changed", accessEpoch: 3 });
    expect(
      await db.queries.setSelectionMode(
        "owner-1",
        "group-2",
        { mode: "explicit", expectedAccessEpoch: 2 },
        signal,
      ),
    ).toEqual({ kind: "changed", accessEpoch: 3 });
    const rows = await db.control.db
      .selectFrom("group_assignments")
      .selectAll()
      .execute();
    expect(rows.length).toBe(count * 2 + 1);
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    expect(
      rows.every((row) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(
          row.id,
        ),
      ),
    ).toBe(true);
    expect(
      rows
        .filter((row) => row.group_id === "group-1")
        .map((row) => row.chat_key)
        .sort(),
    ).toEqual(Array.from({ length: count }, (_, index) => chatKey(index + 2)));
    await db.control.db
      .insertInto("chats")
      .values({
        id: uuidv7(),
        owner_tenant_id: "owner-1",
        chat_key: chatKey(count + 2),
        network: "whatsapp",
        account_id: "synthetic-source",
        realm_id: null,
        conversation_id: "after-deselection",
      })
      .execute();
    const after = await db.queries.readSelection(
      "owner-1",
      "group-1",
      { limit: 2, after: chatKey(count + 1), expectedAccessEpoch: 3 },
      signal,
    );
    expect(
      after.kind === "selection" &&
        after.mode === "explicit" &&
        !after.items.some((item) => item.chatKey === chatKey(count + 2)),
    ).toBe(true);
  } finally {
    await db.cleanup();
  }
});

test("selection pages are bounded, preserve empty metadata, and reject changed epochs", async () => {
  const db = await fixture();
  try {
    expect(
      await db.queries.readSelection(
        "owner-1",
        "group-1",
        { limit: 2 },
        signal,
      ),
    ).toEqual({
      kind: "selection",
      mode: "explicit",
      accessEpoch: 0,
      items: [],
      next: null,
    });
    await db.queries.setSelectionMode(
      "owner-1",
      "group-1",
      { mode: "all", expectedAccessEpoch: 0 },
      signal,
    );
    const first = await db.queries.readSelection(
      "owner-1",
      "group-1",
      { limit: 2 },
      signal,
    );
    expect(first).toEqual({
      kind: "selection",
      mode: "all",
      accessEpoch: 1,
      items: [{ chatKey: chatKey(1) }, { chatKey: chatKey(2) }],
      next: chatKey(2),
    });
    expect(
      await db.queries.readSelection(
        "owner-1",
        "group-1",
        { limit: 2, after: chatKey(2), expectedAccessEpoch: 1 },
        signal,
      ),
    ).toEqual({
      kind: "selection",
      mode: "all",
      accessEpoch: 1,
      items: [{ chatKey: chatKey(3) }],
      next: null,
    });
    await db.queries.unassignChat("owner-1", "group-1", chatKey(1), signal);
    expect(
      await db.queries.readSelection(
        "owner-1",
        "group-1",
        { limit: 2, after: chatKey(2), expectedAccessEpoch: 1 },
        signal,
      ),
    ).toEqual({ kind: "conflict" });
    expect(
      await db.queries.setSelectionMode(
        "owner-1",
        "group-1",
        { mode: "all", expectedAccessEpoch: 1 },
        signal,
      ),
    ).toEqual({ kind: "conflict" });
    expect(
      await db.queries.setSelectionMode(
        "owner-1",
        "group-1",
        { mode: "explicit", expectedAccessEpoch: 2 },
        signal,
      ),
    ).toEqual({ kind: "existing", accessEpoch: 2 });
  } finally {
    await db.cleanup();
  }
});

test("unassignment atomically deletes only exact group, owner, chat dependencies", async () => {
  const db = await fixture();
  try {
    await db.queries.assignChat("owner-1", "group-1", chatKey(1), signal);
    await seedCache(db.control);
    expect(
      await db.queries.unassignChat("owner-1", "group-1", chatKey(1), signal),
    ).toEqual({ kind: "changed", accessEpoch: 2 });
    expect(
      (
        await db.control.db
          .selectFrom("suggestion_cache")
          .select("id")
          .orderBy("id")
          .execute()
      ).map((row) => row.id),
    ).toEqual(["other-chat", "other-group", "other-owner"]);
    expect(
      (
        await db.control.db
          .selectFrom("suggestion_dependencies")
          .selectAll()
          .execute()
      ).length,
    ).toBe(3);
  } finally {
    await db.cleanup();
  }
});

test("stale CAS retries reauthorize without removing assignments or cache after membership revocation", async () => {
  const db = await fixture();
  try {
    const initialDb = db.control.db;
    await db.queries.assignChat("owner-1", "group-1", chatKey(1), signal);
    await seedCache(db.control);
    let revoke = true;
    const competing: ControlDb = {
      get db() {
        return db.control.db;
      },
      run: (query) => db.control.run(query),
      close: () => db.control.close(),
      withWriteRetry: (work, abort, options) =>
        db.control.withWriteRetry(work, abort, {
          ...options,
          sleep: async () => {},
          random: () => 0,
        }),
      batch: async (queries) => {
        if (revoke) {
          revoke = false;
          await db.control.batch([
            sql`DELETE FROM group_members WHERE group_id = 'group-1' AND tenant_id = 'owner-1'`,
            sql`UPDATE groups SET access_epoch = access_epoch + 1 WHERE id = 'group-1'`,
          ]);
        }
        return db.control.batch(queries);
      },
    };
    expect(
      await createAssignmentQueries(competing, db.clock).unassignChat(
        "owner-1",
        "group-1",
        chatKey(1),
        signal,
      ),
    ).toEqual({ kind: "not_authorized" });
    expect(
      (await initialDb.selectFrom("group_assignments").selectAll().execute())
        .length,
    ).toBe(1);
    expect(
      (await initialDb.selectFrom("suggestion_cache").selectAll().execute())
        .length,
    ).toBe(5);
    expect(db.control.db).toBe(initialDb);
    expect(db.lines.some((line) => line.includes('"code":"conflict"'))).toBe(
      true,
    );
  } finally {
    await db.cleanup();
  }
});

test("an unexpected batch failure rolls back assignment, dependency deletion and epoch", async () => {
  const db = await fixture();
  try {
    await db.queries.assignChat("owner-1", "group-1", chatKey(1), signal);
    await seedCache(db.control);
    const failing: ControlDb = {
      get db() {
        return db.control.db;
      },
      run: (query) => db.control.run(query),
      close: () => db.control.close(),
      withWriteRetry: (work, abort, options) =>
        db.control.withWriteRetry(work, abort, options),
      batch: (queries) =>
        db.control.batch([
          ...queries,
          sql`UPDATE groups SET status = 'invalid' WHERE id = 'group-1'`,
        ]),
    };
    await expect(
      createAssignmentQueries(failing, db.clock).unassignChat(
        "owner-1",
        "group-1",
        chatKey(1),
        signal,
      ),
    ).rejects.toThrow(/CHECK constraint failed/);
    expect(
      (
        await db.control.db
          .selectFrom("group_assignments")
          .selectAll()
          .execute()
      ).length,
    ).toBe(1);
    expect(
      (await db.control.db.selectFrom("suggestion_cache").selectAll().execute())
        .length,
    ).toBe(5);
    expect(
      await db.control.db
        .selectFrom("groups")
        .select("access_epoch")
        .where("id", "=", "group-1")
        .executeTakeFirst(),
    ).toEqual({ access_epoch: 1 });
  } finally {
    await db.cleanup();
  }
});

test("two independent database clients return epochs that order acknowledged assignment writes", async () => {
  const db = await fixture(2);
  const peer = await openControlDb({ url: db.url, logger: db.logger });
  try {
    const queries = [db.queries, createAssignmentQueries(peer, db.clock)];
    const operations = await Promise.all(
      Array.from({ length: 16 }, async (_, index) => {
        const key = chatKey((index % 2) + 1);
        const assigned = index % 4 < 2;
        const query = queries[index % 2];
        if (query === undefined) throw new Error("Missing test query client");
        const result = assigned
          ? await query.assignChat("owner-1", "group-1", key, signal)
          : await query.unassignChat("owner-1", "group-1", key, signal);
        if (result.kind !== "changed" && result.kind !== "existing")
          throw new Error("Concurrent assignment write did not complete");
        return { key, assigned, epoch: result.accessEpoch };
      }),
    );
    const rows = await db.control.db
      .selectFrom("group_assignments")
      .select("chat_key")
      .execute();
    for (const key of [chatKey(1), chatKey(2)]) {
      const last = operations
        .filter((item) => item.key === key)
        .sort((a, b) => b.epoch - a.epoch)[0];
      if (last === undefined)
        throw new Error("Missing acknowledged chat write");
      expect(rows.some((row) => row.chat_key === key)).toBe(last.assigned);
    }
  } finally {
    await peer.close();
    await db.cleanup();
  }
});
