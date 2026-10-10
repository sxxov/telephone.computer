import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { sql, type Kysely } from "kysely";
import {
  sourceParentKey,
  sourcePartKey,
  type SourceMessageRef,
} from "../../../packages/contracts/src/source.js";

import {
  openTenantDatabase,
  TenantWriter,
  type CommitMemoryInput,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";
import { migrateTenant } from "../../packages/storage/src/migrate.js";

const openWriters: TenantWriter[] = [];
const tempDirectories: string[] = [];

afterEach(async () => {
  for (const writer of openWriters) await writer.close();
  for (const directory of tempDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
  openWriters.length = 0;
  tempDirectories.length = 0;
});

async function temporaryDirectory(): Promise<string> {
  const directory = await makeTempDir("telephone-receipts-");
  tempDirectories.push(directory);
  return directory;
}

async function tenantDatabase(
  directory: r<string>,
  filename = "tenant.db",
): Promise<{ db: Kysely<TenantSchema>; writer: TenantWriter }> {
  const db = await openTenantDatabase(`file:${join(directory, filename)}`);
  try {
    await migrateTenant(db);
  } catch (error: unknown) {
    await db.destroy();
    throw error;
  }
  const writer = new TenantWriter(db);
  openWriters.push(writer);
  return { db, writer };
}

async function seedSource(
  db: r<Kysely<TenantSchema>>,
  sourceRefId: r<string>,
  messageId = "message-a",
): Promise<void> {
  const source: SourceMessageRef = {
    chat: {
      network: "whatsapp",
      accountId: "account-a",
      conversationId: "conversation-a",
    },
    messageId,
  };
  const messageKey = sourcePartKey(source);
  const parentKey = sourceParentKey(source);
  await db
    .insertInto("source_refs")
    .values({
      id: sourceRefId,
      message_key: messageKey,
      connection_id: "connection-a",
      network: "whatsapp",
      account_id: "account-a",
      realm_id: null,
      conversation_id: "conversation-a",
      message_id: messageId,
      revision_id: sourceRefId,
      observed_at: "2026-09-28T00:00:00.000Z",
      parent_key: parentKey,
      part_present: 0,
      part_id: null,
      status: "present",
    })
    .execute();

  await sql`INSERT INTO source_heads (message_key, current_source_ref_id)
    VALUES (${messageKey}, ${sourceRefId})
    ON CONFLICT (message_key) DO UPDATE SET current_source_ref_id = excluded.current_source_ref_id`.execute(
    db,
  );
  await sql`INSERT INTO source_parent_heads (parent_key, status, generation, revision_id, changed_at)
    VALUES (${parentKey}, 'active', 1, ${sourceRefId}, '2026-09-28T00:00:00.000Z')
    ON CONFLICT (parent_key) DO UPDATE SET generation = source_parent_heads.generation + 1,
      status = 'active', revision_id = excluded.revision_id, changed_at = excluded.changed_at`.execute(
    db,
  );
}

function memoryInput(
  fields: r<Partial<CommitMemoryInput>> = {},
): CommitMemoryInput {
  return {
    jobKey: "job-a",
    receiptId: "receipt-a",
    fundingGroupId: "paid-group-a",
    workerFence: 0,
    memory: {
      id: "memory-a",
      connectionId: "connection-a",
      network: "whatsapp",
      accountId: "account-a",
      realmId: null,
      conversationId: "conversation-a",
      content: "Synthetic remembered fact",
      recordedAt: "2026-09-28T00:01:00.000Z",
      sourceStartAt: "2026-09-27T00:00:00.000Z",
      sourceEndAt: "2026-09-28T00:00:00.000Z",
      extractionVersion: "synthetic-v1",
    },
    sourceRefIds: ["source-a"],
    calendarEntries: [],
    ...fields,
  };
}

describe("tenant persistence receipts", () => {
  test("migrations can be applied repeatedly and foreign keys reject missing rows", async () => {
    const { db } = await tenantDatabase(await temporaryDirectory());
    await migrateTenant(db);

    await expect(
      db
        .insertInto("memory_citations")
        .values({
          memory_id: "missing-memory",
          source_ref_id: "missing-source",
        })
        .execute(),
    ).rejects.toThrow();
  });

  test("storage rejects empty and oversized job keys before claiming a receipt", async () => {
    const { db, writer } = await tenantDatabase(await temporaryDirectory());
    await seedSource(db, "source-a");
    await expect(
      writer.commitMemory(memoryInput({ jobKey: "" })),
    ).rejects.toThrow("Invalid memory commit input");
    await expect(
      writer.commitMemory(memoryInput({ jobKey: "j".repeat(257) })),
    ).rejects.toThrow("Invalid memory commit input");
    expect(
      await db.selectFrom("processing_receipts").selectAll().execute(),
    ).toEqual([]);
    expect(await db.selectFrom("memory_events").selectAll().execute()).toEqual(
      [],
    );
  });

  test("a late calendar insert failure preserves existing active history and rolls back new state", async () => {
    const { db, writer } = await tenantDatabase(await temporaryDirectory());
    await seedSource(db, "source-a");
    await seedSource(db, "source-b", "message-b");
    expect(
      await writer.commitMemory(
        memoryInput({
          calendarEntries: [
            {
              id: "entry-old",
              value: {
                kind: "date",
                previousEntryId: null,
                fromDate: "2026-10-01",
                toDate: "2026-10-02",
              },
            },
          ],
        }),
      ),
    ).toEqual({ kind: "committed", receiptId: "receipt-a" });
    expect(
      await writer.commitMemory(
        memoryInput({
          jobKey: "prior-update",
          receiptId: "prior-update-receipt",
          memory: {
            ...memoryInput().memory,
            id: "memory-prior-update",
            content: "Existing replacement",
          },
          sourceRefIds: ["source-b"],
          supersedesIds: ["memory-a"],
          calendarEntries: [
            {
              id: "entry-prior",
              value: {
                kind: "date",
                previousEntryId: "entry-old",
                fromDate: "2026-10-02",
                toDate: "2026-10-03",
              },
            },
          ],
        }),
      ),
    ).toEqual({ kind: "committed", receiptId: "prior-update-receipt" });
    await sql`CREATE TRIGGER fail_calendar_insert BEFORE INSERT ON calendar_entries
      BEGIN SELECT RAISE(ABORT, 'injected calendar failure'); END`.execute(db);

    const results = await Promise.allSettled([
      writer.commitMemory(
        memoryInput({
          jobKey: "failed-job",
          receiptId: "failed-receipt",
          memory: {
            ...memoryInput().memory,
            id: "failed-memory",
            content: "Attempted replacement",
          },
          sourceRefIds: ["source-a"],
          supersedesIds: ["memory-prior-update"],
          calendarEntries: [
            {
              id: "calendar-fails",
              value: {
                kind: "date",
                previousEntryId: "entry-prior",
                fromDate: "2026-10-03",
                toDate: "2026-10-04",
              },
            },
          ],
        }),
      ),
    ]);
    expect(results[0]?.status).toBe("rejected");
    expect(
      await db.selectFrom("memory_events").select("id").orderBy("id").execute(),
    ).toEqual([{ id: "memory-a" }, { id: "memory-prior-update" }]);
    expect(
      await db
        .selectFrom("memory_citations")
        .select(["memory_id", "source_ref_id"])
        .orderBy("memory_id")
        .execute(),
    ).toEqual([
      { memory_id: "memory-a", source_ref_id: "source-a" },
      { memory_id: "memory-prior-update", source_ref_id: "source-b" },
    ]);
    expect(
      await db.selectFrom("memory_supersessions").selectAll().execute(),
    ).toEqual([
      { old_memory_id: "memory-a", new_memory_id: "memory-prior-update" },
    ]);
    expect(await db.selectFrom("memory_active").selectAll().execute()).toEqual([
      { memory_id: "memory-prior-update" },
    ]);
    expect(
      await db
        .selectFrom("processing_receipts")
        .select("job_key")
        .orderBy("job_key")
        .execute(),
    ).toEqual([{ job_key: "job-a" }, { job_key: "prior-update" }]);
    expect(
      await db
        .selectFrom("calendar_entries")
        .select(["id", "previous_entry_id"])
        .orderBy("id")
        .execute(),
    ).toEqual([
      { id: "entry-old", previous_entry_id: null },
      { id: "entry-prior", previous_entry_id: "entry-old" },
    ]);
    await sql`DROP TRIGGER fail_calendar_insert`.execute(db);
  });

  test("a lost-ACK retry returns the durable receipt without a second memory", async () => {
    const { db, writer } = await tenantDatabase(await temporaryDirectory());
    await seedSource(db, "source-a");
    expect(await writer.commitMemory(memoryInput())).toEqual({
      kind: "committed",
      receiptId: "receipt-a",
    });

    expect(
      await writer.commitMemory(
        memoryInput({
          receiptId: "retry-receipt",
          memory: { ...memoryInput().memory, id: "retry-memory" },
        }),
      ),
    ).toEqual({ kind: "duplicate", receiptId: "receipt-a" });
    expect(
      await db.selectFrom("memory_events").selectAll().execute(),
    ).toHaveLength(1);
  });

  test("a lost-ACK retry after restart returns the original receipt", async () => {
    const directory = await temporaryDirectory();
    const first = await tenantDatabase(directory);
    await seedSource(first.db, "source-a");
    expect(await first.writer.commitMemory(memoryInput())).toEqual({
      kind: "committed",
      receiptId: "receipt-a",
    });
    await first.writer.close();

    const second = await tenantDatabase(directory);
    expect(
      await second.writer.commitMemory(
        memoryInput({
          receiptId: "retry-receipt",
          memory: { ...memoryInput().memory, id: "retry-memory" },
        }),
      ),
    ).toEqual({ kind: "duplicate", receiptId: "receipt-a" });
    expect(
      await second.db.selectFrom("memory_events").select("id").execute(),
    ).toEqual([{ id: "memory-a" }]);
    expect(
      await second.db
        .selectFrom("processing_receipts")
        .select(["job_key", "receipt_id", "outcome"])
        .execute(),
    ).toEqual([
      { job_key: "job-a", receipt_id: "receipt-a", outcome: "memory" },
    ]);
  });

  test("semantic retries ignore regenerated attempt metadata but reject changed meaning", async () => {
    const { db, writer } = await tenantDatabase(await temporaryDirectory());
    await seedSource(db, "source-a", "message-a");
    await seedSource(db, "source-b", "message-b");
    await seedSource(db, "source-c", "message-c");
    const original = memoryInput({
      sourceRefIds: ["source-a", "source-b", "source-c"],
      calendarEntries: [
        {
          id: "date-a",
          value: {
            kind: "date",
            previousEntryId: null,
            fromDate: "2026-10-03",
            toDate: "2026-10-04",
          },
        },
        {
          id: "date-b",
          value: {
            kind: "date",
            previousEntryId: null,
            fromDate: "2026-10-03",
            toDate: "2026-10-04",
          },
        },
        {
          id: "date-distinct",
          value: {
            kind: "date",
            previousEntryId: null,
            fromDate: "2026-10-05",
            toDate: "2026-10-06",
          },
        },
        {
          id: "timed-root",
          value: {
            kind: "instant",
            previousEntryId: null,
            fromAt: "2026-10-07T02:00:00.000Z",
            toAt: "2026-10-07T02:00:00.000Z",
            timeZone: "UTC",
            timeZoneSourceRefId: "source-a",
          },
        },
      ],
    });
    expect(await writer.commitMemory(original)).toEqual({
      kind: "committed",
      receiptId: "receipt-a",
    });
    await db
      .updateTable("worker_fence")
      .set({ generation: 1 })
      .where("id", "=", 1)
      .execute();
    const equivalent = memoryInput({
      receiptId: "new-receipt",
      fundingGroupId: "another-authorized-group",
      workerFence: 0,
      memory: {
        ...original.memory,
        id: "new-memory",
        recordedAt: "2026-09-30T00:00:00.000Z",
      },
      sourceRefIds: ["source-c", "source-a", "source-b"],
      calendarEntries: [...original.calendarEntries]
        .reverse()
        .map((entry: r<CommitMemoryInput["calendarEntries"][number]>) => ({
          id: `retry-${entry.id}`,
          value: { ...entry.value },
        })),
    });
    await seedSource(db, "source-a-revision", "message-a");
    expect(await writer.commitMemory(equivalent)).toEqual({
      kind: "duplicate",
      receiptId: "receipt-a",
    });
    const timedEntry = equivalent.calendarEntries.find(
      (entry: r<CommitMemoryInput["calendarEntries"][number]>) =>
        entry.value.kind === "instant",
    );
    if (timedEntry === undefined || timedEntry.value.kind !== "instant") {
      throw new Error("Timed replay fixture is missing");
    }
    const changedCalendar = equivalent.calendarEntries.map(
      (entry: r<CommitMemoryInput["calendarEntries"][number]>) =>
        entry.value.kind === "instant"
          ? {
              ...entry,
              value: { ...entry.value, timeZoneSourceRefId: "source-b" },
            }
          : entry,
    );
    const changedRange = equivalent.calendarEntries.map(
      (entry: r<CommitMemoryInput["calendarEntries"][number]>) =>
        entry.id === "retry-date-distinct" && entry.value.kind === "date"
          ? { ...entry, value: { ...entry.value, toDate: "2026-10-07" } }
          : entry,
    );
    const changedBodyInputs: CommitMemoryInput[] = [
      {
        ...equivalent,
        memory: { ...equivalent.memory, content: "Changed semantic content" },
      },
      {
        ...equivalent,
        memory: {
          ...equivalent.memory,
          sourceStartAt: "2026-09-26T00:00:00.000Z",
        },
      },
      {
        ...equivalent,
        memory: {
          ...equivalent.memory,
          sourceEndAt: "2026-10-01T00:00:00.000Z",
        },
      },
      {
        ...equivalent,
        memory: { ...equivalent.memory, extractionVersion: "extract-v2" },
      },
      { ...equivalent, sourceRefIds: ["source-a", "source-c"] },
      { ...equivalent, calendarEntries: changedCalendar },
      { ...equivalent, calendarEntries: changedRange },
      {
        ...equivalent,
        calendarEntries: equivalent.calendarEntries.filter(
          (entry: r<CommitMemoryInput["calendarEntries"][number]>) =>
            entry.id !== "retry-date-a",
        ),
      },
      {
        ...equivalent,
        supersedesIds: ["memory-a"],
      },
    ];
    for (const [index, changed] of changedBodyInputs.entries()) {
      const result = await writer.commitMemory(changed);
      if (result.kind !== "receipt_conflict") {
        throw new Error(`Semantic mutation ${index} returned ${result.kind}`);
      }
    }
    expect(await db.selectFrom("memory_events").select("id").execute()).toEqual(
      [{ id: "memory-a" }],
    );
    expect(
      await db
        .selectFrom("processing_receipts")
        .select(["receipt_id", "funding_group_id"])
        .where("job_key", "=", "job-a")
        .execute(),
    ).toEqual([{ receipt_id: "receipt-a", funding_group_id: "paid-group-a" }]);
    expect(
      await db.selectFrom("calendar_entries").select("id").execute(),
    ).toHaveLength(4);
  });

  test("commit owns caller arrays and nested calendar values before queued execution", async () => {
    const { db, writer } = await tenantDatabase(await temporaryDirectory());
    await seedSource(db, "source-a", "message-a");
    await seedSource(db, "source-b", "message-b");
    const blocker = writer.commitMemory(memoryInput());
    const references = ["source-b"];
    const values: CommitMemoryInput["calendarEntries"][number]["value"] = {
      kind: "date",
      previousEntryId: null,
      fromDate: "2026-10-04",
      toDate: "2026-10-05",
    };
    if (values.kind !== "date") throw new Error("Expected date fixture");
    const submitted = memoryInput({
      jobKey: "queued-job",
      receiptId: "queued-receipt",
      memory: {
        ...memoryInput().memory,
        id: "queued-memory",
        content: "Before queue",
      },
      sourceRefIds: references,
      calendarEntries: [{ id: "queued-entry", value: values }],
    });
    const queued = writer.commitMemory(submitted);
    submitted.memory.content = "Mutated after submission";
    references[0] = "missing-source";
    values.fromDate = "invalid";
    expect(await blocker).toEqual({
      kind: "committed",
      receiptId: "receipt-a",
    });
    expect(await queued).toEqual({
      kind: "committed",
      receiptId: "queued-receipt",
    });
    expect(
      await db
        .selectFrom("memory_events")
        .select(["id", "content"])
        .where("id", "=", "queued-memory")
        .execute(),
    ).toEqual([{ id: "queued-memory", content: "Before queue" }]);
    expect(
      await db
        .selectFrom("memory_citations")
        .select("source_ref_id")
        .where("memory_id", "=", "queued-memory")
        .execute(),
    ).toEqual([{ source_ref_id: "source-b" }]);
    expect(
      await db
        .selectFrom("calendar_entries")
        .select(["from_date", "to_date"])
        .where("id", "=", "queued-entry")
        .execute(),
    ).toEqual([{ from_date: "2026-10-04", to_date: "2026-10-05" }]);
  });

  test("concurrent same-job writes return one durable receipt", async () => {
    const { db, writer } = await tenantDatabase(await temporaryDirectory());
    await seedSource(db, "source-a");

    expect(
      await Promise.all([
        writer.commitMemory(memoryInput()),
        writer.commitMemory(
          memoryInput({
            receiptId: "retry-receipt",
            memory: { ...memoryInput().memory, id: "retry-memory" },
          }),
        ),
      ]),
    ).toEqual([
      { kind: "committed", receiptId: "receipt-a" },
      { kind: "duplicate", receiptId: "receipt-a" },
    ]);
    expect(
      await db.selectFrom("memory_events").selectAll().execute(),
    ).toHaveLength(1);
    expect(
      await db.selectFrom("processing_receipts").selectAll().execute(),
    ).toHaveLength(1);
  });

  test("concurrent distinct jobs both commit through one tenant writer", async () => {
    const { db, writer } = await tenantDatabase(await temporaryDirectory());
    await seedSource(db, "source-a");

    expect(
      await Promise.all([
        writer.commitMemory(memoryInput()),
        writer.commitMemory(
          memoryInput({
            jobKey: "job-b",
            receiptId: "receipt-b",
            memory: { ...memoryInput().memory, id: "memory-b" },
          }),
        ),
      ]),
    ).toEqual([
      { kind: "committed", receiptId: "receipt-a" },
      { kind: "committed", receiptId: "receipt-b" },
    ]);
    expect(
      await db.selectFrom("memory_events").selectAll().execute(),
    ).toHaveLength(2);
  });

  test("source invalidation removes active status and does not duplicate on retry", async () => {
    const { db, writer } = await tenantDatabase(await temporaryDirectory());
    await seedSource(db, "source-a");
    expect(await writer.commitMemory(memoryInput())).toEqual({
      kind: "committed",
      receiptId: "receipt-a",
    });
    expect(
      await writer.commitMemory(
        memoryInput({
          jobKey: "job-b",
          receiptId: "receipt-b",
          memory: { ...memoryInput().memory, id: "memory-b" },
        }),
      ),
    ).toEqual({ kind: "committed", receiptId: "receipt-b" });

    expect(
      await writer.invalidateSource(
        "source-a",
        "source_deleted",
        "2026-09-28T00:02:00.000Z",
      ),
    ).toBe(2);
    expect(
      await writer.invalidateSource(
        "source-a",
        "source_deleted",
        "2026-09-28T00:03:00.000Z",
      ),
    ).toBe(0);
    expect(await db.selectFrom("memory_active").selectAll().execute()).toEqual(
      [],
    );
    expect(
      await db.selectFrom("memory_invalidations").selectAll().execute(),
    ).toHaveLength(2);
  });

  test("close drains queued commit and invalidation before destroying the handle", async () => {
    const directory = await temporaryDirectory();
    const { db, writer } = await tenantDatabase(directory);
    await seedSource(db, "source-a");

    const commit = writer.commitMemory(memoryInput());
    const invalidation = writer.invalidateSource(
      "source-a",
      "source_deleted",
      "2026-09-28T00:02:00.000Z",
    );
    const closing = writer.close();
    expect(writer.close()).toBe(closing);
    await expect(writer.commitMemory(memoryInput())).rejects.toThrow(
      "Tenant writer is closed",
    );
    expect(await commit).toEqual({ kind: "committed", receiptId: "receipt-a" });
    expect(await invalidation).toBe(1);
    await closing;

    const reopened = await openTenantDatabase(
      `file:${join(directory, "tenant.db")}`,
    );
    try {
      expect(
        await reopened.selectFrom("memory_events").select("id").execute(),
      ).toEqual([{ id: "memory-a" }]);
      expect(
        await reopened
          .selectFrom("processing_receipts")
          .select("job_key")
          .execute(),
      ).toEqual([{ job_key: "job-a" }]);
      expect(
        await reopened.selectFrom("memory_active").selectAll().execute(),
      ).toEqual([]);
      expect(
        await reopened.selectFrom("memory_invalidations").selectAll().execute(),
      ).toHaveLength(1);
    } finally {
      await reopened.destroy();
    }
  });

  test("a source from another canonical chat cannot cite the new memory", async () => {
    const { db, writer } = await tenantDatabase(await temporaryDirectory());
    await seedSource(db, "source-a");
    expect(
      await writer.commitMemory(
        memoryInput({
          memory: { ...memoryInput().memory, conversationId: "different-chat" },
        }),
      ),
    ).toEqual({ kind: "chat_mismatch" });
    expect(
      await db.selectFrom("processing_receipts").selectAll().execute(),
    ).toEqual([]);
  });

  test("old worker fences and superseded source revisions are rejected", async () => {
    const { db, writer } = await tenantDatabase(await temporaryDirectory());
    await seedSource(db, "source-a");
    await db
      .updateTable("worker_fence")
      .set({ generation: 1 })
      .where("id", "=", 1)
      .execute();

    expect(await writer.commitMemory(memoryInput())).toEqual({
      kind: "stale_fence",
    });
    await db
      .updateTable("worker_fence")
      .set({ generation: 0 })
      .where("id", "=", 1)
      .execute();

    await seedSource(db, "source-b");

    expect(
      await writer.commitMemory(memoryInput({ jobKey: "job-stale-source" })),
    ).toEqual({ kind: "stale_source" });
    expect(
      await db.selectFrom("processing_receipts").selectAll().execute(),
    ).toEqual([]);
  });

  test("supersession preserves old history and moves the active projection", async () => {
    const { db, writer } = await tenantDatabase(await temporaryDirectory());
    await seedSource(db, "source-a");
    expect(await writer.commitMemory(memoryInput())).toEqual({
      kind: "committed",
      receiptId: "receipt-a",
    });

    const replacement = memoryInput({
      jobKey: "job-b",
      receiptId: "receipt-b",
      memory: { ...memoryInput().memory, id: "memory-b" },
      supersedesIds: ["memory-a"],
    });
    expect(await writer.commitMemory(replacement)).toEqual({
      kind: "committed",
      receiptId: "receipt-b",
    });
    expect(await writer.commitMemory(replacement)).toEqual({
      kind: "duplicate",
      receiptId: "receipt-b",
    });
    expect(
      await db.selectFrom("memory_events").select("id").orderBy("id").execute(),
    ).toEqual([{ id: "memory-a" }, { id: "memory-b" }]);
    expect(await db.selectFrom("memory_active").selectAll().execute()).toEqual([
      { memory_id: "memory-b" },
    ]);
    expect(
      await db.selectFrom("memory_supersessions").selectAll().execute(),
    ).toEqual([{ old_memory_id: "memory-a", new_memory_id: "memory-b" }]);

    expect(
      await writer.commitMemory(
        memoryInput({
          jobKey: "job-c",
          receiptId: "receipt-c",
          memory: { ...memoryInput().memory, id: "memory-c" },
          supersedesIds: ["memory-a"],
        }),
      ),
    ).toEqual({ kind: "committed", receiptId: "receipt-c" });
    expect(
      await db.selectFrom("memory_supersessions").selectAll().execute(),
    ).toHaveLength(2);
  });

  test("invalid replacement IDs leave no receipt, edge, or projection change", async () => {
    const { db, writer } = await tenantDatabase(await temporaryDirectory());
    await seedSource(db, "source-a");
    await writer.commitMemory(memoryInput());
    await db
      .insertInto("memory_events")
      .values({
        id: "foreign-chat-memory",
        connection_id: "connection-b",
        network: "whatsapp",
        account_id: "account-a",
        realm_id: null,
        conversation_id: "other-chat",
        content: "Synthetic foreign chat fact",
        recorded_at: "2026-09-28T00:00:00.000Z",
        source_start_at: "2026-09-28T00:00:00.000Z",
        source_end_at: "2026-09-29T00:00:00.000Z",
        extraction_version: "synthetic-v1",
      })
      .execute();
    await db
      .insertInto("memory_events")
      .values({
        id: "foreign-connection-memory",
        connection_id: "connection-b",
        network: "whatsapp",
        account_id: "account-a",
        realm_id: null,
        conversation_id: "conversation-a",
        content: "Synthetic same-chat other-connection fact",
        recorded_at: "2026-09-28T00:00:00.000Z",
        source_start_at: "2026-09-28T00:00:00.000Z",
        source_end_at: "2026-09-29T00:00:00.000Z",
        extraction_version: "synthetic-v1",
      })
      .execute();

    for (const ids of [
      ["missing-memory"],
      ["foreign-chat-memory"],
      ["foreign-connection-memory"],
      ["memory-b"],
      ["memory-a", "memory-a"],
    ]) {
      expect(
        await writer.commitMemory(
          memoryInput({
            jobKey: `invalid-${ids.join("-")}`,
            receiptId: `receipt-${ids.join("-")}`,
            memory: { ...memoryInput().memory, id: "memory-b" },
            supersedesIds: ids,
          }),
        ),
      ).toEqual({ kind: "invalid_supersession" });
    }
    expect(
      await db.selectFrom("processing_receipts").select("job_key").execute(),
    ).toEqual([{ job_key: "job-a" }]);
    expect(
      await db.selectFrom("memory_supersessions").selectAll().execute(),
    ).toEqual([]);
    expect(await db.selectFrom("memory_active").selectAll().execute()).toEqual([
      { memory_id: "memory-a" },
    ]);
  });

  test("an invalidated old memory can link to a cited current replacement", async () => {
    const { db, writer } = await tenantDatabase(await temporaryDirectory());
    await seedSource(db, "source-a");
    await writer.commitMemory(memoryInput());
    expect(
      await writer.invalidateSource(
        "source-a",
        "source_edited",
        "2026-09-28T00:02:00.000Z",
      ),
    ).toBe(1);
    await seedSource(db, "source-b");
    expect(
      await writer.commitMemory(
        memoryInput({
          jobKey: "job-replacement",
          receiptId: "receipt-replacement",
          memory: { ...memoryInput().memory, id: "memory-replacement" },
          sourceRefIds: ["source-b"],
          supersedesIds: ["memory-a"],
        }),
      ),
    ).toEqual({ kind: "committed", receiptId: "receipt-replacement" });
    expect(await db.selectFrom("memory_active").selectAll().execute()).toEqual([
      { memory_id: "memory-replacement" },
    ]);
    expect(
      await db.selectFrom("memory_invalidations").select("memory_id").execute(),
    ).toEqual([{ memory_id: "memory-a" }]);
  });

  test("two Bun processes racing one job produce one durable result", async () => {
    const directory = await temporaryDirectory();
    const { db: first } = await tenantDatabase(directory, "shared.db");
    await seedSource(first, "source-a");
    const contender = join(import.meta.dir, "receipt-contender.ts");
    const startAt = String(Date.now() + 500);
    const children = ["contender-a", "contender-b"].map((id: r<string>) =>
      Bun.spawn(
        [
          "bun",
          "run",
          contender,
          `file:${join(directory, "shared.db")}`,
          id,
          startAt,
        ],
        { stdout: "pipe", stderr: "pipe" },
      ),
    );
    const results = await Promise.all(
      children.map(async (child: r<(typeof children)[number]>) => {
        const [exit, stderr] = await Promise.all([
          child.exited,
          new Response(child.stderr).text(),
        ]);
        expect(stderr).toBe("");
        return exit;
      }),
    );

    expect(results.sort()).toEqual([0, 1]);
    expect(
      await first.selectFrom("memory_events").selectAll().execute(),
    ).toHaveLength(1);
    expect(
      await first.selectFrom("processing_receipts").selectAll().execute(),
    ).toHaveLength(1);
  }, 10_000);

  test("two Bun processes racing a superseding job link once", async () => {
    const directory = await temporaryDirectory();
    const { db: first, writer } = await tenantDatabase(directory, "shared.db");
    await seedSource(first, "source-a");
    await writer.commitMemory(memoryInput());
    const contender = join(import.meta.dir, "receipt-contender.ts");
    const startAt = String(Date.now() + 500);
    const children = ["supersede-a", "supersede-b"].map((id: r<string>) =>
      Bun.spawn(
        [
          "bun",
          "run",
          contender,
          `file:${join(directory, "shared.db")}`,
          id,
          startAt,
          "memory-a",
        ],
        { stdout: "pipe", stderr: "pipe" },
      ),
    );
    const results = await Promise.all(
      children.map(async (child: r<(typeof children)[number]>) => {
        const [exit, stderr] = await Promise.all([
          child.exited,
          new Response(child.stderr).text(),
        ]);
        expect(stderr).toBe("");
        return exit;
      }),
    );
    expect(results.sort()).toEqual([0, 1]);
    expect(
      await first.selectFrom("memory_supersessions").selectAll().execute(),
    ).toHaveLength(1);
    expect(
      await first.selectFrom("memory_active").selectAll().execute(),
    ).toHaveLength(1);
  }, 10_000);
});
