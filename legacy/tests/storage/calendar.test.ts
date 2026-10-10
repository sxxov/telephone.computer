import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { Migrator, sql, type Kysely } from "kysely";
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
import { tenantFoundation } from "../../packages/storage/migrations/tenant/001-foundation.js";
import { tenantIdentityMigration } from "../../packages/storage/migrations/tenant/002-tenant-identity.js";
import { tenantReplyabilityMigration } from "../../packages/storage/migrations/tenant/003-replyability.js";
import { tenantSourceIdentityMigration } from "../../packages/storage/migrations/tenant/004-source-identity.js";
import { tenantSourceMessageTimeMigration } from "../../packages/storage/migrations/tenant/005-source-message-time.js";
import { readOwnerActiveCalendar } from "../../packages/memory/src/calendar.js";

const writers: TenantWriter[] = [];
const databases: Kysely<TenantSchema>[] = [];
const directories: string[] = [];
const recordedAt = "2026-09-29T00:00:00.000Z";

afterEach(async () => {
  for (const writer of writers) await writer.close();
  for (const db of databases) await db.destroy();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  writers.length = 0;
  databases.length = 0;
  directories.length = 0;
});

async function tempDir(): Promise<string> {
  const directory = await makeTempDir("telephone-calendar-");
  directories.push(directory);
  return directory;
}

async function openTenant(
  directory: r<string>,
  name = "tenant.db",
): Promise<{ db: Kysely<TenantSchema>; writer: TenantWriter }> {
  const db = await openTenantDatabase(`file:${join(directory, name)}`);
  databases.push(db);
  await migrateTenant(db);
  const writer = new TenantWriter(db);
  writers.push(writer);
  return { db, writer };
}

async function migrateThroughFive(db: wr<Kysely<TenantSchema>>): Promise<void> {
  const result = await new Migrator({
    db,
    provider: {
      async getMigrations() {
        return {
          "001-foundation": tenantFoundation,
          "002-tenant-identity": tenantIdentityMigration,
          "003-replyability": tenantReplyabilityMigration,
          "004-source-identity": tenantSourceIdentityMigration,
          "005-source-message-time": tenantSourceMessageTimeMigration,
        };
      },
    },
  }).migrateToLatest();
  if (result.error !== undefined) throw result.error;
}

async function addSource(
  db: r<Kysely<TenantSchema>>,
  sourceId: r<string>,
  messageId: r<string> = "message-a",
): Promise<void> {
  const source: SourceMessageRef = {
    chat: {
      network: "whatsapp",
      accountId: "account-a",
      conversationId: "chat-a",
    },
    messageId,
  };
  const messageKey = sourcePartKey(source);
  const parentKey = sourceParentKey(source);
  await db
    .insertInto("source_refs")
    .values({
      id: sourceId,
      message_key: messageKey,
      parent_key: parentKey,
      connection_id: "connection-a",
      network: "whatsapp",
      account_id: "account-a",
      realm_id: null,
      conversation_id: "chat-a",
      message_id: messageId,
      revision_id: sourceId,
      observed_at: recordedAt,
      part_present: 0,
      part_id: null,
      status: "present",
    })
    .execute();
  await sql`INSERT INTO source_heads (message_key, current_source_ref_id)
    VALUES (${messageKey}, ${sourceId})
    ON CONFLICT (message_key) DO UPDATE SET current_source_ref_id=excluded.current_source_ref_id`.execute(
    db,
  );
  await sql`INSERT INTO source_parent_heads (parent_key, status, generation, revision_id, changed_at)
    VALUES (${parentKey}, 'active', 1, ${sourceId}, ${recordedAt})
    ON CONFLICT (parent_key) DO UPDATE SET generation=source_parent_heads.generation+1,
      status='active', revision_id=excluded.revision_id, changed_at=excluded.changed_at`.execute(
    db,
  );
}

function input(fields: r<Partial<CommitMemoryInput>> = {}): CommitMemoryInput {
  return {
    jobKey: "job-a",
    receiptId: "receipt-a",
    fundingGroupId: "group-a",
    workerFence: 0,
    memory: {
      id: "memory-a",
      connectionId: "connection-a",
      network: "whatsapp",
      accountId: "account-a",
      realmId: null,
      conversationId: "chat-a",
      content: "The appointment is on the stated date",
      recordedAt,
      sourceStartAt: "2026-09-28T00:00:00.000Z",
      sourceEndAt: "2026-09-30T00:00:00.000Z",
      extractionVersion: "extract-v1",
    },
    sourceRefIds: ["source-a"],
    calendarEntries: [],
    ...fields,
  };
}

test("fresh and repeated migration retain source rows and enforce calendar variant CHECKs", async () => {
  const db = await openTenantDatabase(
    `file:${join(await tempDir(), "source-preserved.db")}`,
  );
  databases.push(db);
  await migrateThroughFive(db);
  await addSource(db, "source-a");
  const sourceRows = await db.selectFrom("source_refs").selectAll().execute();
  const sourceHeadRows = await db
    .selectFrom("source_heads")
    .selectAll()
    .execute();
  const parentHeadRows = await db
    .selectFrom("source_parent_heads")
    .select([
      "parent_key",
      "status",
      "generation",
      "revision_id",
      "changed_at",
      "original_message_at",
    ])
    .execute();
  await migrateTenant(db);
  expect(await db.selectFrom("source_refs").selectAll().execute()).toEqual(
    sourceRows,
  );
  expect(await db.selectFrom("source_heads").selectAll().execute()).toEqual(
    sourceHeadRows,
  );
  expect(
    await db
      .selectFrom("source_parent_heads")
      .select([
        "parent_key",
        "status",
        "generation",
        "revision_id",
        "changed_at",
        "original_message_at",
      ])
      .execute(),
  ).toEqual(parentHeadRows);
  expect(
    await db
      .selectFrom("source_parent_heads")
      .select("original_message_at_exact")
      .execute(),
  ).toEqual([{ original_message_at_exact: null }]);
  await migrateTenant(db);
  expect(await db.selectFrom("source_refs").selectAll().execute()).toEqual(
    sourceRows,
  );
  expect(await db.selectFrom("source_heads").selectAll().execute()).toEqual(
    sourceHeadRows,
  );
  expect(
    await db
      .selectFrom("source_parent_heads")
      .select([
        "parent_key",
        "status",
        "generation",
        "revision_id",
        "changed_at",
        "original_message_at",
      ])
      .execute(),
  ).toEqual(parentHeadRows);
  expect(
    await db
      .selectFrom("source_parent_heads")
      .select("original_message_at_exact")
      .execute(),
  ).toEqual([{ original_message_at_exact: null }]);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);
  const columns = await sql<{
    name: string;
  }>`PRAGMA table_info(memory_events)`.execute(db);
  expect(columns.rows.map((row: r<{ name: string }>) => row.name)).toContain(
    "source_start_at",
  );
  expect(
    columns.rows.map((row: r<{ name: string }>) => row.name),
  ).not.toContain("effective_at");

  await db
    .insertInto("memory_events")
    .values({
      id: "valid-memory",
      connection_id: "connection-a",
      network: "whatsapp",
      account_id: "account-a",
      realm_id: null,
      conversation_id: "chat-a",
      content: "A valid fixture",
      recorded_at: recordedAt,
      source_start_at: "2026-09-28T00:00:00.000Z",
      source_end_at: "2026-09-30T00:00:00.000Z",
      extraction_version: "extract-v1",
    })
    .execute();

  await expect(
    sql`INSERT INTO calendar_entries
    (id,memory_id,connection_id,chat_key,recorded_at,kind,from_date,to_date,from_at)
    VALUES ('bad-entry','valid-memory','connection-a','chat-a',${recordedAt},'date',
      '2026-02-28','2026-03-01','2026-02-28T00:00:00.000Z')`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO calendar_entries
    (id,memory_id,connection_id,chat_key,recorded_at,kind,from_date,to_date,from_at,to_at,
      time_zone,time_zone_source_ref_id)
    VALUES ('bad-null','valid-memory','connection-a','chat-a',${recordedAt},'instant',NULL,NULL,
      NULL,NULL,'UTC','source-a')`.execute(db),
  ).rejects.toThrow();
  await expect(
    sql`INSERT INTO calendar_entries
    (id,memory_id,connection_id,chat_key,recorded_at,kind,previous_entry_id)
    VALUES ('bad-cancel','valid-memory','connection-a','chat-a',${recordedAt},'cancel',NULL)`.execute(
      db,
    ),
  ).rejects.toThrow();
});

test("migration 006 refuses preexisting foreign-key violations before DDL", async () => {
  const db = await openTenantDatabase(
    `file:${join(await tempDir(), "legacy-fk.db")}`,
  );
  databases.push(db);
  await migrateThroughFive(db);
  await sql`PRAGMA foreign_keys = OFF`.execute(db);
  const foreignKeys = await sql<{
    foreign_keys: number;
  }>`PRAGMA foreign_keys`.execute(db);
  expect(foreignKeys.rows[0]?.foreign_keys).toBe(0);
  await sql`INSERT INTO memory_citations (memory_id,source_ref_id)
    VALUES ('missing-memory','missing-source')`.execute(db);
  await sql`PRAGMA foreign_keys = ON`.execute(db);
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toHaveLength(
    2,
  );

  await expect(migrateTenant(db)).rejects.toThrow(
    "Tenant calendar migration requires valid foreign keys",
  );
  const memoryColumns = await sql<{
    name: string;
  }>`PRAGMA table_info(memory_events)`.execute(db);
  const receiptColumns = await sql<{
    name: string;
  }>`PRAGMA table_info(processing_receipts)`.execute(db);
  expect(
    memoryColumns.rows.map((row: r<{ name: string }>) => row.name),
  ).toContain("effective_at");
  expect(
    memoryColumns.rows.map((row: r<{ name: string }>) => row.name),
  ).not.toContain("source_start_at");
  expect(
    receiptColumns.rows.map((row: r<{ name: string }>) => row.name),
  ).not.toContain("semantic_digest");
  expect(
    (
      await sql<{ name: string }>`SELECT name FROM sqlite_master
    WHERE type='table' AND name='calendar_entries'`.execute(db)
    ).rows,
  ).toEqual([]);
  expect(await db.selectFrom("memory_citations").selectAll().execute()).toEqual(
    [{ memory_id: "missing-memory", source_ref_id: "missing-source" }],
  );
});

test("migration 006 refuses populated legacy memory state without changing it", async () => {
  const directory = await tempDir();
  const db = await openTenantDatabase(`file:${join(directory, "legacy.db")}`);
  databases.push(db);
  await migrateThroughFive(db);
  await sql`INSERT INTO memory_events
    (id,connection_id,network,account_id,realm_id,conversation_id,content,recorded_at,effective_at,extraction_version)
    VALUES ('legacy-memory','connection-a','whatsapp','account-a',NULL,'chat-a',
      'Legacy event',${recordedAt},'2026-09-28T00:00:00.000Z','extract-v1')`.execute(
    db,
  );
  await expect(migrateTenant(db)).rejects.toThrow(
    "Tenant calendar migration requires empty derived state",
  );
  const columns = await sql<{
    name: string;
  }>`PRAGMA table_info(memory_events)`.execute(db);
  expect(columns.rows.map((row: r<{ name: string }>) => row.name)).toContain(
    "effective_at",
  );
  expect(
    columns.rows.map((row: r<{ name: string }>) => row.name),
  ).not.toContain("source_start_at");
  expect(await db.selectFrom("memory_events").select("id").execute()).toEqual([
    { id: "legacy-memory" },
  ]);
  const calendar = await sql<{ name: string }>`SELECT name FROM sqlite_master
    WHERE type='table' AND name='calendar_entries'`.execute(db);
  expect(calendar.rows).toEqual([]);
});

test("migration 006 refuses a populated legacy receipt without adding digest or calendar schema", async () => {
  const directory = await tempDir();
  const db = await openTenantDatabase(
    `file:${join(directory, "legacy-receipt.db")}`,
  );
  databases.push(db);
  await migrateThroughFive(db);
  await sql`INSERT INTO processing_receipts
    (job_key,receipt_id,funding_group_id,worker_fence,memory_id,committed_at)
    VALUES ('legacy-job','legacy-receipt','legacy-group',0,NULL,NULL)`.execute(
    db,
  );
  await expect(migrateTenant(db)).rejects.toThrow(
    "Tenant calendar migration requires empty derived state",
  );
  const columns = await sql<{
    name: string;
  }>`PRAGMA table_info(processing_receipts)`.execute(db);
  expect(
    columns.rows.map((row: r<{ name: string }>) => row.name),
  ).not.toContain("semantic_digest");
  expect(
    await db.selectFrom("processing_receipts").select("job_key").execute(),
  ).toEqual([{ job_key: "legacy-job" }]);
  expect(
    (
      await sql<{ name: string }>`SELECT name FROM sqlite_master
    WHERE type='table' AND name='calendar_entries'`.execute(db)
    ).rows,
  ).toEqual([]);
});

test("date, timed, cancellation and reinstatement history append atomically", async () => {
  const { db, writer } = await openTenant(await tempDir());
  await addSource(db, "source-a");
  await addSource(db, "source-b", "message-b");
  await addSource(db, "source-c", "message-c");
  const first = input({
    calendarEntries: [
      {
        id: "entry-a",
        value: {
          kind: "date",
          previousEntryId: null,
          fromDate: "2028-02-29",
          toDate: "2028-03-01",
        },
      },
    ],
  });
  expect(await writer.commitMemory(first)).toEqual({
    kind: "committed",
    receiptId: "receipt-a",
  });
  expect(
    await writer.commitMemory(
      input({
        jobKey: "job-update",
        receiptId: "receipt-update",
        memory: {
          ...input().memory,
          id: "memory-update",
          content: "Changed date",
          recordedAt: "2026-09-29T00:01:00.000Z",
        },
        sourceRefIds: ["source-b"],
        supersedesIds: ["memory-a"],
        calendarEntries: [
          {
            id: "entry-b",
            value: {
              kind: "range",
              previousEntryId: "entry-a",
              fromAt: "2028-03-01T10:00:00.000Z",
              toAt: "2028-03-01T11:00:00.000Z",
              timeZone: "+08:00",
              timeZoneSourceRefId: "source-b",
            },
          },
        ],
      }),
    ),
  ).toEqual({ kind: "committed", receiptId: "receipt-update" });
  expect(
    await writer.commitMemory(
      input({
        jobKey: "job-cancel",
        receiptId: "receipt-cancel",
        memory: {
          ...input().memory,
          id: "memory-cancel",
          content: "Appointment cancelled",
          recordedAt: "2026-09-29T00:02:00.000Z",
        },
        sourceRefIds: ["source-c"],
        supersedesIds: ["memory-update"],
        calendarEntries: [
          {
            id: "entry-c",
            value: { kind: "cancel", previousEntryId: "entry-b" },
          },
        ],
      }),
    ),
  ).toEqual({ kind: "committed", receiptId: "receipt-cancel" });
  expect(
    await writer.commitMemory(
      input({
        jobKey: "job-reinstate",
        receiptId: "receipt-reinstate",
        memory: {
          ...input().memory,
          id: "memory-reinstate",
          content: "Appointment restored",
          recordedAt: "2026-09-29T00:03:00.000Z",
        },
        sourceRefIds: ["source-a"],
        supersedesIds: ["memory-cancel"],
        calendarEntries: [
          {
            id: "entry-d",
            value: {
              kind: "instant",
              previousEntryId: "entry-c",
              fromAt: "2028-03-01T10:00:00.000Z",
              toAt: "2028-03-01T10:00:00.000Z",
              timeZone: "Asia/Kuala_Lumpur",
              timeZoneSourceRefId: "source-a",
            },
          },
        ],
      }),
    ),
  ).toEqual({ kind: "committed", receiptId: "receipt-reinstate" });

  expect(
    await db
      .selectFrom("calendar_entries")
      .select(["id", "previous_entry_id", "kind"])
      .orderBy("id")
      .execute(),
  ).toEqual([
    { id: "entry-a", previous_entry_id: null, kind: "date" },
    { id: "entry-b", previous_entry_id: "entry-a", kind: "range" },
    { id: "entry-c", previous_entry_id: "entry-b", kind: "cancel" },
    { id: "entry-d", previous_entry_id: "entry-c", kind: "instant" },
  ]);
  expect(
    await db
      .selectFrom("calendar_entries as entry")
      .innerJoin(
        "memory_active as active",
        "active.memory_id",
        "entry.memory_id",
      )
      .select("entry.id")
      .execute(),
  ).toEqual([{ id: "entry-d" }]);
});

test("invalidated latest head can be corrected and predecessor rows never resurrect", async () => {
  const { db, writer } = await openTenant(await tempDir());
  await addSource(db, "source-a");
  await addSource(db, "source-b", "message-b");
  await writer.commitMemory(
    input({
      calendarEntries: [
        {
          id: "head-a",
          value: {
            kind: "date",
            previousEntryId: null,
            fromDate: "2026-10-01",
            toDate: "2026-10-02",
          },
        },
      ],
    }),
  );
  await writer.commitMemory(
    input({
      jobKey: "job-b",
      receiptId: "receipt-b",
      memory: {
        ...input().memory,
        id: "memory-b",
        content: "Updated appointment",
        recordedAt: "2026-09-29T00:01:00.000Z",
      },
      sourceRefIds: ["source-b"],
      supersedesIds: ["memory-a"],
      calendarEntries: [
        {
          id: "head-b",
          value: {
            kind: "date",
            previousEntryId: "head-a",
            fromDate: "2026-10-02",
            toDate: "2026-10-03",
          },
        },
      ],
    }),
  );
  await writer.invalidateSource(
    "source-b",
    "source_deleted",
    "2026-09-29T00:02:00.000Z",
  );
  expect(
    await writer.commitMemory(
      input({
        jobKey: "job-c",
        receiptId: "receipt-c",
        memory: {
          ...input().memory,
          id: "memory-c",
          content: "Corrected appointment",
          recordedAt: "2026-09-29T00:03:00.000Z",
        },
        sourceRefIds: ["source-a"],
        supersedesIds: ["memory-b"],
        calendarEntries: [
          {
            id: "head-c",
            value: {
              kind: "date",
              previousEntryId: "head-b",
              fromDate: "2026-10-03",
              toDate: "2026-10-04",
            },
          },
        ],
      }),
    ),
  ).toEqual({ kind: "committed", receiptId: "receipt-c" });
  expect(
    await db
      .selectFrom("calendar_entries as entry")
      .innerJoin(
        "memory_active as active",
        "active.memory_id",
        "entry.memory_id",
      )
      .select("entry.id")
      .execute(),
  ).toEqual([{ id: "head-c" }]);
  expect(
    await db
      .selectFrom("calendar_entries as entry")
      .leftJoin(
        "calendar_entries as successor",
        "successor.previous_entry_id",
        "entry.id",
      )
      .select("entry.id")
      .where("successor.id", "is", null)
      .execute(),
  ).toEqual([{ id: "head-c" }]);
});

test("invalid or already advanced predecessor is rejected without claiming a receipt", async () => {
  const { db, writer } = await openTenant(await tempDir());
  await addSource(db, "source-a");
  await addSource(db, "source-b", "message-b");
  await writer.commitMemory(
    input({
      calendarEntries: [
        {
          id: "root",
          value: {
            kind: "date",
            previousEntryId: null,
            fromDate: "2026-10-01",
            toDate: "2026-10-02",
          },
        },
      ],
    }),
  );
  const bad = input({
    jobKey: "job-invalid",
    receiptId: "receipt-invalid",
    memory: { ...input().memory, id: "memory-invalid" },
    calendarEntries: [
      {
        id: "bad-next",
        value: {
          kind: "date",
          previousEntryId: "root",
          fromDate: "2026-10-02",
          toDate: "2026-10-03",
        },
      },
    ],
  });
  expect(await writer.commitMemory(bad)).toEqual({ kind: "invalid_calendar" });
  expect(
    await writer.commitMemory(
      input({
        jobKey: "job-missing",
        receiptId: "receipt-missing",
        memory: { ...input().memory, id: "memory-missing" },
        calendarEntries: [
          {
            id: "missing-next",
            value: {
              kind: "date",
              previousEntryId: "missing-entry",
              fromDate: "2026-10-02",
              toDate: "2026-10-03",
            },
          },
        ],
      }),
    ),
  ).toEqual({ kind: "invalid_calendar" });
  expect(
    await writer.commitMemory(
      input({
        jobKey: "job-same-batch",
        receiptId: "receipt-same-batch",
        memory: { ...input().memory, id: "memory-same-batch" },
        calendarEntries: [
          {
            id: "new-parent",
            value: {
              kind: "date",
              previousEntryId: null,
              fromDate: "2026-10-02",
              toDate: "2026-10-03",
            },
          },
          {
            id: "new-child",
            value: {
              kind: "date",
              previousEntryId: "new-parent",
              fromDate: "2026-10-03",
              toDate: "2026-10-04",
            },
          },
        ],
      }),
    ),
  ).toEqual({ kind: "invalid_calendar" });
  await expect(
    writer.commitMemory(
      input({
        jobKey: "job-zone-citation",
        receiptId: "receipt-zone-citation",
        memory: { ...input().memory, id: "memory-zone-citation" },
        calendarEntries: [
          {
            id: "zone-entry",
            value: {
              kind: "instant",
              previousEntryId: null,
              fromAt: "2026-10-02T10:00:00.000Z",
              toAt: "2026-10-02T10:00:00.000Z",
              timeZone: "UTC",
              timeZoneSourceRefId: "source-b",
            },
          },
        ],
      }),
    ),
  ).rejects.toThrow("Invalid memory commit input");
  expect(
    await db.selectFrom("processing_receipts").select("job_key").execute(),
  ).toEqual([{ job_key: "job-a" }]);
});

test("multi-range supersession requires explicitly re-emitting unchanged active survivors", async () => {
  const { db, writer } = await openTenant(await tempDir());
  await addSource(db, "source-a");
  await addSource(db, "source-b", "message-b");
  await addSource(db, "source-c", "message-c");

  expect(
    await writer.commitMemory(
      input({
        calendarEntries: [
          {
            id: "a-event-one",
            value: {
              kind: "date",
              previousEntryId: null,
              fromDate: "2026-10-02",
              toDate: "2026-10-03",
            },
          },
          {
            id: "a-event-two",
            value: {
              kind: "date",
              previousEntryId: null,
              fromDate: "2026-10-05",
              toDate: "2026-10-06",
            },
          },
        ],
      }),
    ),
  ).toEqual({ kind: "committed", receiptId: "receipt-a" });

  expect(
    await writer.commitMemory(
      input({
        jobKey: "job-b",
        receiptId: "receipt-b",
        memory: {
          ...input().memory,
          id: "memory-b",
          content: "One event changed",
          recordedAt: "2026-09-29T00:01:00.000Z",
        },
        sourceRefIds: ["source-b"],
        supersedesIds: ["memory-a"],
        calendarEntries: [
          {
            id: "b-event-one",
            value: {
              kind: "date",
              previousEntryId: "a-event-one",
              fromDate: "2026-10-03",
              toDate: "2026-10-04",
            },
          },
        ],
      }),
    ),
  ).toEqual({ kind: "committed", receiptId: "receipt-b" });

  const window = {
    kind: "date" as const,
    fromDate: "2026-10-01",
    toDate: "2026-10-10",
  };
  const afterB = await readOwnerActiveCalendar(
    db,
    "connection-a",
    {
      network: "whatsapp",
      accountId: "account-a",
      conversationId: "chat-a",
    },
    window,
    100,
  );
  expect(afterB.kind).toBe("page");
  if (afterB.kind !== "page") throw new Error("Expected B calendar page");
  expect(
    afterB.entries.map((entry: r<(typeof afterB.entries)[number]>) => entry.id),
  ).toEqual(["b-event-one"]);

  expect(
    await writer.commitMemory(
      input({
        jobKey: "job-c",
        receiptId: "receipt-c",
        memory: {
          ...input().memory,
          id: "memory-c",
          content: "Changed event and explicitly preserved the other event",
          recordedAt: "2026-09-29T00:02:00.000Z",
        },
        sourceRefIds: ["source-c"],
        supersedesIds: ["memory-a", "memory-b"],
        calendarEntries: [
          {
            id: "c-event-one",
            value: {
              kind: "date",
              previousEntryId: "b-event-one",
              fromDate: "2026-10-04",
              toDate: "2026-10-05",
            },
          },
          {
            id: "c-event-two",
            value: {
              kind: "date",
              previousEntryId: "a-event-two",
              fromDate: "2026-10-05",
              toDate: "2026-10-06",
            },
          },
        ],
      }),
    ),
  ).toEqual({ kind: "committed", receiptId: "receipt-c" });

  const afterC = await readOwnerActiveCalendar(
    db,
    "connection-a",
    {
      network: "whatsapp",
      accountId: "account-a",
      conversationId: "chat-a",
    },
    window,
    100,
  );
  expect(afterC.kind).toBe("page");
  if (afterC.kind !== "page") throw new Error("Expected C calendar page");
  expect(
    afterC.entries.map((entry: r<(typeof afterC.entries)[number]>) => entry.id),
  ).toEqual(["c-event-one", "c-event-two"]);
  expect(
    afterC.entries.every(
      (entry: r<(typeof afterC.entries)[number]>) =>
        entry.memoryId === "memory-c",
    ),
  ).toBe(true);
  expect(
    await db
      .selectFrom("calendar_entries")
      .select("id")
      .orderBy("id")
      .execute(),
  ).toEqual([
    { id: "a-event-one" },
    { id: "a-event-two" },
    { id: "b-event-one" },
    { id: "c-event-one" },
    { id: "c-event-two" },
  ]);
  expect(
    await db
      .selectFrom("memory_supersessions")
      .selectAll()
      .orderBy("old_memory_id")
      .orderBy("new_memory_id")
      .execute(),
  ).toEqual([
    { old_memory_id: "memory-a", new_memory_id: "memory-b" },
    { old_memory_id: "memory-a", new_memory_id: "memory-c" },
    { old_memory_id: "memory-b", new_memory_id: "memory-c" },
  ]);
});

test("independent processes racing one calendar head yield one commit and one typed loser", async () => {
  const directory = await tempDir();
  const { db, writer } = await openTenant(directory, "race.db");
  await addSource(db, "source-a");
  await addSource(db, "source-b", "message-b");
  expect(
    await writer.commitMemory(
      input({
        calendarEntries: [
          {
            id: "entry-root",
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
  const contender = join(import.meta.dir, "calendar-contender.ts");
  const startAt = String(Date.now() + 350);
  const children = ["a", "b"].map((suffix: r<string>) =>
    Bun.spawn(
      [
        "bun",
        "run",
        contender,
        `file:${join(directory, "race.db")}`,
        suffix,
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
  expect(results.sort()).toEqual([0, 2]);
  expect(
    await db.selectFrom("calendar_entries").select("id").execute(),
  ).toHaveLength(2);
  expect(
    await db.selectFrom("processing_receipts").select("job_key").execute(),
  ).toHaveLength(2);
  expect(
    await db.selectFrom("memory_active").selectAll().execute(),
  ).toHaveLength(1);
}, 10_000);
