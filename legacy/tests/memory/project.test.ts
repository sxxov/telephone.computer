import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import {
  sourceParentKey,
  sourcePartKey,
  type SourceMessageRef,
} from "../../../packages/contracts/src/source.js";
import { sql } from "kysely";

import { readOwnerActiveMemories } from "../../packages/memory/src/project.js";
import { migrateTenant } from "../../packages/storage/src/migrate.js";
import {
  openTenantDatabase,
  TenantWriter,
} from "../../packages/storage/src/tenant.js";

const writers: TenantWriter[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const writer of writers) await writer.close();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
  writers.length = 0;
  directories.length = 0;
});

test("active memory pages exclude invalid, superseded and stale cited evidence", async () => {
  const directory = await makeTempDir("telephone-memory-page-");
  directories.push(directory);
  const db = await openTenantDatabase(`file:${join(directory, "tenant.db")}`);
  await migrateTenant(db);
  const writer = new TenantWriter(db);
  writers.push(writer);

  for (const id of ["b", "c", "a"]) {
    const sourceStartAt =
      id === "a" ? "2026-09-27T00:00:00.000Z" : "2026-09-29T00:00:00.000Z";
    const recordedAt =
      id === "a"
        ? "2026-09-30T00:00:00.000Z"
        : id === "b"
          ? "2026-09-28T00:00:00.000Z"
          : "2026-09-29T00:00:00.000Z";
    const calendarRange =
      id === "a"
        ? { fromDate: "2028-01-01", toDate: "2028-01-02" }
        : id === "b"
          ? { fromDate: "2035-01-01", toDate: "2035-01-02" }
          : { fromDate: "2020-01-01", toDate: "2020-01-02" };
    const source: SourceMessageRef = {
      chat: {
        network: "whatsapp",
        accountId: "account-a",
        conversationId: "chat-a",
      },
      messageId: `message-${id}`,
    };
    const messageKey = sourcePartKey(source);
    const parentKey = sourceParentKey(source);
    await db
      .insertInto("source_refs")
      .values({
        id: `source-${id}`,
        message_key: messageKey,
        connection_id: "connection-a",
        network: "whatsapp",
        account_id: "account-a",
        realm_id: null,
        conversation_id: "chat-a",
        message_id: source.messageId,
        revision_id: `revision-${id}`,
        observed_at: sourceStartAt,
        parent_key: parentKey,
        part_present: 0,
        part_id: null,
        status: "present",
      })
      .execute();
    await db
      .insertInto("source_heads")
      .values({
        message_key: messageKey,
        current_source_ref_id: `source-${id}`,
      })
      .execute();
    await sql`INSERT INTO source_parent_heads (parent_key, status, generation, revision_id, changed_at)
      VALUES (${parentKey}, 'active', 1, ${`revision-${id}`}, ${sourceStartAt})`.execute(
      db,
    );
    expect(
      await writer.commitMemory({
        jobKey: `job-${id}`,
        receiptId: `receipt-${id}`,
        fundingGroupId: "group-a",
        workerFence: 0,
        memory: {
          id: `memory-${id}`,
          connectionId: "connection-a",
          network: "whatsapp",
          accountId: "account-a",
          realmId: null,
          conversationId: "chat-a",
          content: `Synthetic fact ${id}`,
          recordedAt,
          sourceStartAt,
          sourceEndAt: "2026-10-01T00:00:00.000Z",
          extractionVersion: "synthetic-v1",
        },
        sourceRefIds: [`source-${id}`],
        calendarEntries: [
          {
            id: `calendar-${id}`,
            value: {
              kind: "date",
              previousEntryId: null,
              ...calendarRange,
            },
          },
        ],
      }),
    ).toEqual({ kind: "committed", receiptId: `receipt-${id}` });
  }

  const chat = {
    network: "whatsapp" as const,
    accountId: "account-a",
    conversationId: "chat-a",
  };
  const first = await readOwnerActiveMemories(db, chat, 2);
  expect(
    first.memories.map(
      (memory: r<(typeof first.memories)[number]>) => memory.id,
    ),
  ).toEqual(["memory-c", "memory-b"]);
  expect(first.memories[0]?.sourceRefIds).toEqual(["source-c"]);
  expect(first.next).toEqual({
    sourceStartAt: "2026-09-29T00:00:00.000Z",
    recordedAt: "2026-09-28T00:00:00.000Z",
    memoryId: "memory-b",
  });
  if (first.next === null) throw new Error("Expected memory continuation");
  const second = await readOwnerActiveMemories(db, chat, 2, first.next);
  expect(
    second.memories.map(
      (memory: r<(typeof second.memories)[number]>) => memory.id,
    ),
  ).toEqual(["memory-a"]);
  expect(second.next).toBeNull();

  await writer.invalidateSource(
    "source-b",
    "source_deleted",
    "2026-09-29T00:02:00.000Z",
  );
  expect(
    (await readOwnerActiveMemories(db, chat, 100)).memories.map(
      (memory: r<(typeof first.memories)[number]>) => memory.id,
    ),
  ).toEqual(["memory-c", "memory-a"]);

  expect(
    await writer.commitMemory({
      jobKey: "job-d",
      receiptId: "receipt-d",
      fundingGroupId: "group-a",
      workerFence: 0,
      memory: {
        id: "memory-d",
        connectionId: "connection-a",
        network: "whatsapp",
        accountId: "account-a",
        realmId: null,
        conversationId: "chat-a",
        content: "Synthetic corrected fact",
        recordedAt: "2026-09-29T00:03:00.000Z",
        sourceStartAt: "2026-09-29T00:00:00.000Z",
        sourceEndAt: "2026-09-30T00:00:00.000Z",
        extractionVersion: "synthetic-v1",
      },
      sourceRefIds: ["source-c"],
      supersedesIds: ["memory-a"],
      calendarEntries: [],
    }),
  ).toEqual({ kind: "committed", receiptId: "receipt-d" });
  expect(
    (await readOwnerActiveMemories(db, chat, 100)).memories.map(
      (memory: r<(typeof first.memories)[number]>) => memory.id,
    ),
  ).toEqual(["memory-d", "memory-c"]);

  const editedSource: SourceMessageRef = {
    chat: {
      network: "whatsapp",
      accountId: "account-a",
      conversationId: "chat-a",
    },
    messageId: "message-c",
  };
  const editedMessageKey = sourcePartKey(editedSource);
  await db
    .insertInto("source_refs")
    .values({
      id: "source-c-edited",
      message_key: editedMessageKey,
      connection_id: "connection-a",
      network: "whatsapp",
      account_id: "account-a",
      realm_id: null,
      conversation_id: "chat-a",
      message_id: editedSource.messageId,
      revision_id: "revision-c-edited",
      observed_at: "2026-09-29T00:04:00.000Z",
      parent_key: sourceParentKey(editedSource),
      part_present: 0,
      part_id: null,
      status: "present",
    })
    .execute();
  await db
    .updateTable("source_heads")
    .set({ current_source_ref_id: "source-c-edited" })
    .where("message_key", "=", editedMessageKey)
    .execute();
  await db
    .updateTable("source_parent_heads")
    .set({
      generation: 2,
      revision_id: "revision-c-edited",
      changed_at: "2026-09-29T00:04:00.000Z",
    })
    .where("parent_key", "=", sourceParentKey(editedSource))
    .execute();
  expect((await readOwnerActiveMemories(db, chat, 100)).memories).toEqual([]);
});
