import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import {
  invalidateByUser,
  memoryExists,
  readActiveChatMemoryIds,
} from "@server/common/tenant-db/queries/memory-actions";
import { memoriesBySources } from "@server/common/tenant-db/queries/memory-sources";
import {
  insertCitations,
  insertMemories,
  insertSupersessions,
  invalidateCiting,
} from "@server/common/tenant-db/queries/memories";
import {
  insertSourceMessages,
  sourceRefId,
} from "@server/common/tenant-db/queries/sources";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { chatHistory, seedHistory } from "../../../support/memory-history";
import { makeTenantDb } from "../../../support/tenant-db-fixture";

const CHAT = "c".repeat(64);
const OTHER = "d".repeat(64);

/** One message of `chatKey` and the memories citing it. */
function citing(
  chatKey: string,
  messageId: string,
  memoryIds: readonly string[],
) {
  const rows = memoryIds.map((id, index) => ({
    ...chatHistory(id, chatKey, 1)[0]!,
    id,
    createdAt: 1000 + index,
  }));
  return [
    ...insertSourceMessages(chatKey, [
      {
        sourceMessageId: messageId,
        revision: "original",
        sentAt: "2026-10-01T00:00:00.000Z",
        senderRef: "a".repeat(64),
        contentDigest: "b".repeat(64),
      },
    ]),
    ...insertMemories(rows),
    ...insertCitations(
      memoryIds.map((memoryId) => ({
        memoryId,
        sourceRefId: sourceRefId(chatKey, messageId, "original"),
      })),
    ),
  ];
}

test("version 5 widens the invalidation reasons: rows survive the rebuild, user_deleted is accepted, anything else is not, and a version 4 reader still opens the tenant", async () => {
  // Migrated to version 4 first, with a source deletion on record, then upgraded to the full list.
  const tenant = await makeTenantDb(
    tenantMigrations(EMBEDDING_DIMS),
    { oldestSchema: 1, readerVersion: 4 },
    4,
  );
  try {
    const history = chatHistory("old", CHAT, 3);
    await tenant.write((_db, client) =>
      seedHistory(client, {
        memories: history,
        invalidations: [{ memoryId: history[1]!.id, reason: "source_deleted" }],
      }),
    );
    const before = await tenant.read((db) =>
      db.selectFrom("memory_invalidations").selectAll().execute(),
    );
    expect(before).toHaveLength(1);
    await tenant.pool.migrate("tenant-1", 5, tenant.signal);
    expect(
      await tenant.read((db) =>
        db
          .selectFrom("schema_migrations")
          .select(["version", "min_supported"])
          .orderBy("version", "desc")
          .executeTakeFirstOrThrow(),
      ),
    ).toEqual({ version: 5, min_supported: 1 });
    expect(
      await tenant.read((db) =>
        db.selectFrom("memory_invalidations").selectAll().execute(),
      ),
    ).toEqual(before);
    const insert = (reason: string) =>
      tenant.write((_db, client) =>
        client.execute({
          sql: `INSERT INTO memory_invalidations (id, memory_id, source_ref_id, reason, invalidated_at)
            VALUES (?, ?, ?, ?, 1)`,
          args: [
            `x-${reason}`,
            history[0]!.id,
            sourceRefId(CHAT, `message-${history[0]!.id}`, "original"),
            reason,
          ],
        }),
      );
    await insert("user_deleted");
    await expect(insert("user_removed")).rejects.toThrow();
    // Still immutable, and still one row per memory, source and reason.
    await expect(
      tenant.write((db) =>
        sql`UPDATE memory_invalidations SET invalidated_at = 2`.execute(db),
      ),
    ).rejects.toThrow();
    await expect(insert("user_deleted")).rejects.toThrow();
  } finally {
    await tenant.cleanup();
  }
});

test("a user's delete invalidates each memory once per cited source, leaves the active projection, writes one outbox row, and a repeat changes nothing", async () => {
  const tenant = await makeTenantDb();
  try {
    const history = chatHistory("memory", CHAT, 4);
    await tenant.write((_db, client) =>
      seedHistory(client, { memories: history }),
    );
    // The second memory cites a second message too.
    const second = sourceRefId(CHAT, "second-message", "original");
    await tenant.write((_db, client) =>
      runTenantBatch(client, [
        ...insertSourceMessages(CHAT, [
          {
            sourceMessageId: "second-message",
            revision: "original",
            sentAt: "2026-10-01T00:00:00.000Z",
            senderRef: "a".repeat(64),
            contentDigest: "b".repeat(64),
          },
        ]),
        ...insertCitations([{ memoryId: history[1]!.id, sourceRefId: second }]),
      ]),
    );
    const deleted = [history[1]!.id, history[2]!.id];
    const run = (prefix: string, at: number) =>
      tenant.write((_db, client) =>
        runTenantBatch(client, invalidateByUser(prefix, deleted, at)),
      );
    await run("first", 2000);
    const state = () =>
      tenant.read(async (db) => ({
        invalidations: await db
          .selectFrom("memory_invalidations")
          .select(["memory_id", "source_ref_id", "reason", "invalidated_at"])
          .orderBy("memory_id")
          .orderBy("source_ref_id")
          .execute(),
        active: (
          await db
            .selectFrom("memory_active")
            .select("memory_id")
            .orderBy("memory_id")
            .execute()
        ).map((row) => row.memory_id),
        outbox: await db
          .selectFrom("outbox")
          .select(["id", "kind", "memory_id", "chat_key"])
          .orderBy("memory_id")
          .execute(),
        memories: await db.selectFrom("memories").select("content").execute(),
      }));
    const first = await state();
    expect(first.invalidations).toHaveLength(3);
    expect(first.invalidations.map((row) => row.reason)).toEqual([
      "user_deleted",
      "user_deleted",
      "user_deleted",
    ]);
    expect(first.active).toEqual([history[0]!.id, history[3]!.id]);
    // One outbox row per memory, however many sources it cites.
    expect(first.outbox).toEqual(
      deleted.map((memoryId) => ({
        id: `first:u:${memoryId}`,
        kind: "memory_invalidated",
        memory_id: memoryId,
        chat_key: CHAT,
      })),
    );
    // Memories stay as written: nothing is hard-deleted.
    expect(first.memories).toHaveLength(4);
    await run("again", 3000);
    expect(await state()).toEqual(first);
    // A memory invalidated by a source deletion earlier is still invalidated by the user too, once.
    await tenant.write((_db, client) =>
      runTenantBatch(client, [
        ...invalidateCiting(
          sourceRefId(CHAT, `message-${history[3]!.id}`, "original"),
          "source_deleted",
          4000,
        ),
        ...invalidateByUser("late", [history[3]!.id], 5000),
      ]),
    );
    expect(
      await tenant.read((db) =>
        db
          .selectFrom("memory_invalidations")
          .select("reason")
          .where("memory_id", "=", history[3]!.id)
          .orderBy("reason")
          .execute(),
      ),
    ).toEqual([{ reason: "source_deleted" }, { reason: "user_deleted" }]);
    expect(invalidateByUser("none", [], 1)).toEqual([]);
  } finally {
    await tenant.cleanup();
  }
});

test("by-sources lists only active memories citing a message of the named chats, counting past the ids it lists", async () => {
  const tenant = await makeTenantDb();
  try {
    const crowd = Array.from({ length: 7 }, (_, index) => `crowd-${index}`);
    await tenant.write((_db, client) =>
      runTenantBatch(client, [
        ...citing(CHAT, "message-a", [...crowd, "gone", "replaced", "newer"]),
        ...citing(CHAT, "message-b", ["only"]),
        // The same message id in another chat is another message.
        ...citing(OTHER, "message-a", ["elsewhere"]),
        ...citing(CHAT, "message-c", []),
      ]),
    );
    await tenant.write((_db, client) =>
      runTenantBatch(client, [
        ...invalidateByUser("u", ["gone"], 2000),
        ...insertSupersessions([
          { oldMemoryId: "replaced", newMemoryId: "newer" },
        ]),
      ]),
    );
    const found = await tenant.read((db) =>
      memoriesBySources(db, {
        chatKeys: [CHAT],
        sourceMessageIds: ["message-a", "message-b", "message-c", "unknown"],
        memoriesPerSource: 3,
      }),
    );
    // Seven crowd memories and `newer`; `gone` was deleted and `replaced` superseded.
    expect([...found.keys()]).toEqual(["message-a", "message-b"]);
    // Each listed memory carries its text and its chat; the count carries the rest.
    expect(found.get("message-a")?.count).toBe(8);
    expect(found.get("message-a")?.memories.map((memory) => memory.id)).toEqual(
      ["crowd-0", "crowd-1", "crowd-2"],
    );
    expect(found.get("message-b")?.count).toBe(1);
    expect(found.get("message-b")?.memories).toEqual([
      { id: "only", text: expect.stringContaining("only"), chatKey: CHAT },
    ]);
    const both = await tenant.read((db) =>
      memoriesBySources(db, {
        chatKeys: [CHAT, OTHER],
        sourceMessageIds: ["message-a"],
        memoriesPerSource: 20,
      }),
    );
    expect(both.get("message-a")?.count).toBe(9);
    expect(
      await tenant.read((db) =>
        memoriesBySources(db, {
          chatKeys: [],
          sourceMessageIds: ["message-a"],
          memoriesPerSource: 3,
        }),
      ),
    ).toEqual(new Map());
  } finally {
    await tenant.cleanup();
  }
});

test("the active walk of a chat pages by id after the last one and skips deleted and other chats' memories", async () => {
  const tenant = await makeTenantDb();
  try {
    const mine = chatHistory("a", CHAT, 10);
    await tenant.write((_db, client) =>
      seedHistory(client, {
        memories: [...mine, ...chatHistory("b", OTHER, 5)],
      }),
    );
    await tenant.write((_db, client) =>
      runTenantBatch(client, invalidateByUser("u", [mine[2]!.id], 2000)),
    );
    const page = (afterId: string, limit: number) =>
      tenant.read((db) =>
        readActiveChatMemoryIds(db, { chatKey: CHAT, afterId, limit }),
      );
    const ids = mine.map((row) => row.id).filter((id) => id !== mine[2]!.id);
    expect(await page("", 4)).toEqual(ids.slice(0, 4));
    expect(await page(ids[3]!, 4)).toEqual(ids.slice(4, 8));
    expect(await page(ids[7]!, 4)).toEqual(ids.slice(8));
    expect(await page(ids.at(-1)!, 4)).toEqual([]);
    expect(await tenant.read((db) => memoryExists(db, mine[2]!.id))).toBe(true);
    expect(await tenant.read((db) => memoryExists(db, "nope"))).toBe(false);
  } finally {
    await tenant.cleanup();
  }
});
