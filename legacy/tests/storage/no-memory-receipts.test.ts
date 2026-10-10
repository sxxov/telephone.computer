import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { Migrator, sql, type Kysely, type Migration } from "kysely";
import {
  canonicalChatKey,
  sourceParentKey,
  sourcePartKey,
  type SourceMessageRef,
} from "../../../packages/contracts/src/source.js";
import { tenantFoundation } from "../../packages/storage/migrations/tenant/001-foundation.js";
import { tenantIdentityMigration } from "../../packages/storage/migrations/tenant/002-tenant-identity.js";
import { tenantReplyabilityMigration } from "../../packages/storage/migrations/tenant/003-replyability.js";
import { tenantSourceIdentityMigration } from "../../packages/storage/migrations/tenant/004-source-identity.js";
import { tenantSourceMessageTimeMigration } from "../../packages/storage/migrations/tenant/005-source-message-time.js";
import { tenantMemoryCalendarMigration } from "../../packages/storage/migrations/tenant/006-memory-calendar.js";
import { migrateTenant } from "../../packages/storage/src/migrate.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
  TenantWriter,
  type CommitNoMemoryInput,
  type CommitMemoryInput,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";
import type { ConditionalSourceChange } from "../../packages/storage/src/source-change.js";

const directories: string[] = [];
const writers: TenantWriter[] = [];
const databases: Kysely<TenantSchema>[] = [];
const at = "2026-09-28T00:00:00.000Z";
const end = "2026-09-29T00:00:00.000Z";
const chat = {
  network: "whatsapp" as const,
  accountId: "account-a",
  conversationId: "chat-a",
};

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
  const directory = await makeTempDir("telephone-no-memory-");
  directories.push(directory);
  return directory;
}

async function openDb(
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

async function migrateThroughSix(db: wr<Kysely<TenantSchema>>): Promise<void> {
  const migrations: Record<string, Migration> = {
    "001-foundation": tenantFoundation,
    "002-tenant-identity": tenantIdentityMigration,
    "003-replyability": tenantReplyabilityMigration,
    "004-source-identity": tenantSourceIdentityMigration,
    "005-source-message-time": tenantSourceMessageTimeMigration,
    "006-memory-calendar": tenantMemoryCalendarMigration,
  };
  const result = await new Migrator({
    db,
    provider: {
      async getMigrations() {
        return migrations;
      },
    },
  }).migrateToLatest();
  if (result.error !== undefined) throw result.error;
}

async function openSchemaSix(
  directory: r<string>,
  name = "tenant.db",
): Promise<Kysely<TenantSchema>> {
  const db = await openTenantDatabase(`file:${join(directory, name)}`);
  databases.push(db);
  await migrateThroughSix(db);
  return db;
}

async function commitSource(
  writer: wr<TenantWriter>,
  operation: r<string>,
  sourceId: r<string>,
  messageId: r<string>,
  originalMessageAt: r<string> | null,
  partId?: r<string>,
  options: r<{
    chat?: SourceMessageRef["chat"];
    connectionId?: string;
    expectedParentGeneration?: number;
    expectedPartSourceRefId?: string | null;
    revisionId?: string;
  }> = {},
): Promise<void> {
  const source: SourceMessageRef = {
    chat: options.chat ?? chat,
    messageId,
    ...(partId === undefined ? {} : { partId }),
    ...(options.revisionId === undefined
      ? {}
      : { revisionId: options.revisionId }),
  };
  const change: ConditionalSourceChange & { kind: "upsert" } = {
    kind: "upsert",
    operationId: `op-${operation}`,
    tenantId: "tenant-a",
    connectionId: options.connectionId ?? "connection-a",
    workerFence: 0,
    source,
    sourceRefId: sourceId,
    expectedParentGeneration: options.expectedParentGeneration ?? 0,
    expectedPartSourceRefId: options.expectedPartSourceRefId ?? null,
    observedAt: at,
    originalMessageAt,
  };
  const result = await writer.commitSourceChange(change);
  if (result.kind !== "committed") {
    throw new Error(`Source fixture failed: ${result.kind}`);
  }
}

function noMemoryInput(
  fields: r<Partial<CommitNoMemoryInput>> = {},
): CommitNoMemoryInput {
  return {
    jobKey: "job-no-memory",
    receiptId: "receipt-no-memory",
    fundingGroupId: "group-a",
    workerFence: 0,
    connectionId: "connection-a",
    chat,
    sourceStartAt: at,
    sourceEndAt: end,
    sources: [{ sourceRefId: "source-a", occurredAt: at, primary: true }],
    model: "gpt-6-luna",
    promptVersion: "memory-extraction-v1",
    extractionVersion: "memory-extraction-v1",
    completedAt: "2026-09-30T01:05:00.000Z",
    ...fields,
  };
}

async function seededWriter(): Promise<{
  db: Kysely<TenantSchema>;
  writer: TenantWriter;
}> {
  const result = await openDb(await tempDir());
  await claimTenantIdentity(result.db, "tenant-a", "tenant-a-db");
  await commitSource(result.writer, "primary", "source-a", "message-a", at);
  return result;
}

function memoryInput(
  fields: r<Partial<CommitMemoryInput>> = {},
): CommitMemoryInput {
  return {
    jobKey: "job-memory",
    receiptId: "receipt-memory",
    fundingGroupId: "group-a",
    workerFence: 0,
    memory: {
      id: "memory-a",
      connectionId: "connection-a",
      network: "whatsapp",
      accountId: "account-a",
      realmId: null,
      conversationId: "chat-a",
      content: "A genuine legacy memory fixture",
      recordedAt: at,
      sourceStartAt: at,
      sourceEndAt: end,
      extractionVersion: "extract-v1",
    },
    sourceRefIds: ["source-a"],
    calendarEntries: [],
    ...fields,
  };
}

async function seedSchemaSixRows(db: wr<Kysely<TenantSchema>>): Promise<void> {
  await claimTenantIdentity(db, "tenant-a", "tenant-a-db");
  const source: SourceMessageRef = { chat, messageId: "message-a" };
  const messageKey = sourcePartKey(source);
  const parentKey = sourceParentKey(source);
  await sql`INSERT INTO source_refs
    (id, message_key, connection_id, network, account_id, realm_id,
      conversation_id, message_id, revision_id, observed_at, parent_key,
      part_present, part_id, status)
    VALUES ('source-a', ${messageKey}, 'connection-a', 'whatsapp', 'account-a',
      NULL, 'chat-a', 'message-a', 'source-a', ${at}, ${parentKey}, 0, NULL,
      'present')`.execute(db);
  await sql`INSERT INTO source_heads (message_key, current_source_ref_id)
    VALUES (${messageKey}, 'source-a')`.execute(db);
  await sql`INSERT INTO source_parent_heads
    (parent_key, status, generation, revision_id, changed_at, original_message_at)
    VALUES (${parentKey}, 'active', 1, 'source-a', ${at}, ${at})`.execute(db);
  await sql`INSERT INTO memory_events
    (id, connection_id, network, account_id, realm_id, conversation_id,
      content, recorded_at, source_start_at, source_end_at, extraction_version)
    VALUES ('memory-a', 'connection-a', 'whatsapp', 'account-a', NULL, 'chat-a',
      'A genuine legacy memory fixture', ${at}, ${at}, ${end}, 'extract-v1')`.execute(
    db,
  );
  await sql`INSERT INTO memory_citations (memory_id, source_ref_id)
    VALUES ('memory-a', 'source-a')`.execute(db);
  await sql`INSERT INTO memory_active (memory_id) VALUES ('memory-a')`.execute(
    db,
  );
  await sql`INSERT INTO calendar_entries
    (id, memory_id, connection_id, chat_key, recorded_at, kind, from_date, to_date)
    VALUES ('entry-a', 'memory-a', 'connection-a', ${canonicalChatKey(chat)},
      ${at}, 'date', '2026-10-01', '2026-10-02')`.execute(db);
  await sql`INSERT INTO processing_receipts
    (job_key, receipt_id, funding_group_id, worker_fence, memory_id, committed_at,
      semantic_digest)
    VALUES ('legacy-memory-job', 'legacy-memory-receipt', 'group-a', 0, 'memory-a',
      ${at}, ${"a".repeat(64)})`.execute(db);
  await sql`INSERT INTO processing_receipts
    (job_key, receipt_id, funding_group_id, worker_fence, memory_id, committed_at,
      semantic_digest)
    VALUES ('legacy-pending-job', 'legacy-pending-receipt', 'group-b', 2, NULL,
      NULL, ${"b".repeat(64)})`.execute(db);
}

async function legacySnapshot(db: wr<Kysely<TenantSchema>>) {
  return {
    memories: await db.selectFrom("memory_events").selectAll().execute(),
    citations: await db.selectFrom("memory_citations").selectAll().execute(),
    active: await db.selectFrom("memory_active").selectAll().execute(),
    calendar: await db.selectFrom("calendar_entries").selectAll().execute(),
    receipts:
      await sql`SELECT * FROM processing_receipts ORDER BY job_key`.execute(db),
    migrations: await sql`SELECT * FROM kysely_migration ORDER BY name`.execute(
      db,
    ),
  };
}

test("schema 6 migration preserves committed history and leaves pending receipts pending", async () => {
  const directory = await tempDir();
  const db = await openSchemaSix(directory);
  await seedSchemaSixRows(db);
  const before = await legacySnapshot(db);

  await migrateTenant(db);
  await migrateTenant(db);

  const rows = await db
    .selectFrom("processing_receipts")
    .select([
      "job_key",
      "receipt_id",
      "funding_group_id",
      "worker_fence",
      "memory_id",
      "committed_at",
      "semantic_digest",
      "outcome",
    ])
    .orderBy("job_key")
    .execute();
  expect(rows).toEqual([
    {
      job_key: "legacy-memory-job",
      receipt_id: "legacy-memory-receipt",
      funding_group_id: "group-a",
      worker_fence: 0,
      memory_id: "memory-a",
      committed_at: at,
      semantic_digest: "a".repeat(64),
      outcome: "memory",
    },
    {
      job_key: "legacy-pending-job",
      receipt_id: "legacy-pending-receipt",
      funding_group_id: "group-b",
      worker_fence: 2,
      memory_id: null,
      committed_at: null,
      semantic_digest: "b".repeat(64),
      outcome: "pending",
    },
  ]);
  const after = await legacySnapshot(db);
  expect(after.memories).toEqual(before.memories);
  expect(after.citations).toEqual(before.citations);
  expect(after.active).toEqual(before.active);
  expect(after.calendar).toEqual(before.calendar);
  expect(after.migrations.rows.slice(0, before.migrations.rows.length)).toEqual(
    before.migrations.rows,
  );
  expect(
    await sql`SELECT job_key, receipt_id, funding_group_id, worker_fence,
      memory_id, committed_at, semantic_digest FROM processing_receipts
      ORDER BY job_key`.execute(db),
  ).toEqual(before.receipts);
  expect(after.migrations.rows).toHaveLength(
    before.migrations.rows.length + 10,
  );
  expect(after.migrations.rows.at(-1)).toMatchObject({
    name: "016-admitted-upload-continuations",
  });
  expect((await sql`PRAGMA foreign_key_check`.execute(db)).rows).toEqual([]);

  await db.destroy();
  databases.splice(databases.indexOf(db), 1);
  const reopened = await openTenantDatabase(
    `file:${join(directory, "tenant.db")}`,
  );
  databases.push(reopened);
  expect(
    await reopened
      .selectFrom("processing_receipts")
      .select(["job_key", "outcome", "receipt_id", "memory_id"])
      .orderBy("job_key")
      .execute(),
  ).toEqual([
    {
      job_key: "legacy-memory-job",
      outcome: "memory",
      receipt_id: "legacy-memory-receipt",
      memory_id: "memory-a",
    },
    {
      job_key: "legacy-pending-job",
      outcome: "pending",
      receipt_id: "legacy-pending-receipt",
      memory_id: null,
    },
  ]);
});

test("schema 7 rejects ambiguous and corrupt schema 6 receipts before DDL", async () => {
  const cases = [
    {
      name: "committed time without memory",
      error: "Tenant receipt migration requires unambiguous legacy state",
      async corrupt(db: wr<Kysely<TenantSchema>>) {
        await sql`INSERT INTO processing_receipts
          (job_key, receipt_id, funding_group_id, worker_fence, memory_id,
            committed_at, semantic_digest)
          VALUES ('mixed-null-memory', 'mixed-null-memory-receipt', 'group-a', 0,
            NULL, ${at}, ${"c".repeat(64)})`.execute(db);
      },
    },
    {
      name: "memory without committed time",
      error: "Tenant receipt migration requires unambiguous legacy state",
      async corrupt(db: wr<Kysely<TenantSchema>>) {
        await sql`INSERT INTO processing_receipts
          (job_key, receipt_id, funding_group_id, worker_fence, memory_id,
            committed_at, semantic_digest)
          VALUES ('mixed-memory', 'mixed-memory-receipt', 'group-a', 0,
            'memory-a', NULL, ${"d".repeat(64)})`.execute(db);
      },
    },
    {
      name: "null job key",
      error: "Tenant receipt migration requires unambiguous legacy state",
      async corrupt(db: wr<Kysely<TenantSchema>>) {
        await sql`INSERT INTO processing_receipts
          (job_key, receipt_id, funding_group_id, worker_fence, memory_id,
            committed_at, semantic_digest)
          VALUES (NULL, 'null-job-receipt', 'group-a', 0, NULL, NULL,
            ${"e".repeat(64)})`.execute(db);
      },
    },
    {
      name: "foreign-key violation",
      error: "Tenant receipt migration requires valid foreign keys",
      async corrupt(db: wr<Kysely<TenantSchema>>) {
        await sql`PRAGMA foreign_keys = OFF`.execute(db);
        await sql`INSERT INTO processing_receipts
          (job_key, receipt_id, funding_group_id, worker_fence, memory_id,
            committed_at, semantic_digest)
          VALUES ('bad-fk', 'bad-fk-receipt', 'group-a', 0, 'absent-memory',
            ${at}, ${"f".repeat(64)})`.execute(db);
        await sql`PRAGMA foreign_keys = ON`.execute(db);
      },
    },
  ];

  for (const fixture of cases) {
    const directory = await tempDir();
    const db = await openSchemaSix(
      directory,
      `${fixture.name.replaceAll(" ", "-")}.db`,
    );
    await seedSchemaSixRows(db);
    await fixture.corrupt(db);
    const receiptsBefore =
      await sql`SELECT * FROM processing_receipts ORDER BY receipt_id`.execute(
        db,
      );
    const migrationHistoryBefore =
      await sql`SELECT * FROM kysely_migration ORDER BY name`.execute(db);

    await expect(migrateTenant(db)).rejects.toThrow(fixture.error);

    const columns = await sql<{
      name: string;
    }>`PRAGMA table_info(processing_receipts)`.execute(db);
    expect(
      columns.rows.map((row: r<{ name: string }>) => row.name),
    ).not.toContain("outcome");
    expect(
      await sql`SELECT * FROM processing_receipts ORDER BY receipt_id`.execute(
        db,
      ),
    ).toEqual(receiptsBefore);
    expect(
      await sql`SELECT * FROM kysely_migration ORDER BY name`.execute(db),
    ).toEqual(migrationHistoryBefore);
    await db.destroy();
    databases.splice(databases.indexOf(db), 1);

    const reopened = await openTenantDatabase(
      `file:${join(directory, `${fixture.name.replaceAll(" ", "-")}.db`)}`,
    );
    databases.push(reopened);
    expect(
      await sql`SELECT * FROM processing_receipts ORDER BY receipt_id`.execute(
        reopened,
      ),
    ).toEqual(receiptsBefore);
    expect(
      await sql`SELECT * FROM kysely_migration ORDER BY name`.execute(reopened),
    ).toEqual(migrationHistoryBefore);
    const reopenedColumns = await sql<{
      name: string;
    }>`PRAGMA table_info(processing_receipts)`.execute(reopened);
    expect(
      reopenedColumns.rows.map((row: r<{ name: string }>) => row.name),
    ).not.toContain("outcome");
  }
});

test("schema 7 receipt CHECKs, uniqueness and memory foreign key remain enforced", async () => {
  const { db } = await openDb(await tempDir());
  const valid: TenantSchema["processing_receipts"] = {
    job_key: "direct-no-candidate",
    receipt_id: "direct-no-candidate-receipt",
    funding_group_id: "group-a",
    worker_fence: 0,
    memory_id: null,
    committed_at: at,
    semantic_digest: "a".repeat(64),
    outcome: "no_candidate",
  };
  await db.insertInto("processing_receipts").values(valid).execute();
  await db
    .insertInto("memory_events")
    .values({
      id: "memory-a",
      connection_id: "connection-a",
      network: "whatsapp",
      account_id: "account-a",
      realm_id: null,
      conversation_id: "chat-a",
      content: "fixture",
      recorded_at: at,
      source_start_at: at,
      source_end_at: end,
      extraction_version: "test-v1",
    })
    .execute();
  await db
    .insertInto("processing_receipts")
    .values({
      ...valid,
      job_key: "valid-pending",
      receipt_id: "valid-pending-receipt",
      committed_at: null,
      outcome: "pending",
    })
    .execute();
  await db
    .insertInto("processing_receipts")
    .values({
      ...valid,
      job_key: "valid-memory",
      receipt_id: "valid-memory-receipt",
      memory_id: "memory-a",
      outcome: "memory",
    })
    .execute();
  const invalidRows: TenantSchema["processing_receipts"][] = [
    {
      ...valid,
      job_key: "bad-pending-completed",
      receipt_id: "bad-pending-completed-receipt",
      outcome: "pending",
    },
    {
      ...valid,
      job_key: "bad-pending-memory",
      receipt_id: "bad-pending-memory-receipt",
      memory_id: "memory-a",
      committed_at: null,
      outcome: "pending",
    },
    {
      ...valid,
      job_key: "bad-memory-null",
      receipt_id: "bad-memory-null-receipt",
      outcome: "memory",
    },
    {
      ...valid,
      job_key: "bad-memory-incomplete",
      receipt_id: "bad-memory-incomplete-receipt",
      memory_id: "memory-a",
      committed_at: null,
      outcome: "memory",
    },
    {
      ...valid,
      job_key: "bad-no-candidate-time",
      receipt_id: "bad-no-candidate-time-receipt",
      committed_at: null,
    },
    {
      ...valid,
      job_key: "bad-no-candidate-memory",
      receipt_id: "bad-no-candidate-memory-receipt",
      memory_id: "memory-a",
    },
    {
      ...valid,
      job_key: "bad-digest",
      receipt_id: "bad-digest-receipt",
      semantic_digest: "z".repeat(64),
    },
    {
      ...valid,
      job_key: "bad-memory-fk",
      receipt_id: "bad-memory-fk-receipt",
      outcome: "memory",
      memory_id: "missing",
    },
  ];
  for (const row of invalidRows) {
    await expect(
      sql`INSERT INTO processing_receipts
        (job_key, receipt_id, funding_group_id, worker_fence, memory_id,
          committed_at, semantic_digest, outcome)
        VALUES (${row.job_key}, ${row.receipt_id}, ${row.funding_group_id},
          ${row.worker_fence}, ${row.memory_id}, ${row.committed_at},
          ${row.semantic_digest}, ${row.outcome})`.execute(db),
    ).rejects.toThrow();
  }
  await expect(
    sql`INSERT INTO processing_receipts
      (job_key, receipt_id, funding_group_id, worker_fence, memory_id,
        committed_at, semantic_digest, outcome)
      VALUES ('bad-unknown', 'bad-unknown-receipt', 'group-a', 0, NULL,
        ${at}, ${"a".repeat(64)}, 'completed')`.execute(db),
  ).rejects.toThrow();
  await expect(
    db
      .insertInto("processing_receipts")
      .values({ ...valid, job_key: "duplicate-receipt" })
      .execute(),
  ).rejects.toThrow();
  await expect(
    db
      .insertInto("processing_receipts")
      .values({
        ...valid,
        receipt_id: "unique-other-receipt",
        job_key: "direct-no-candidate",
      })
      .execute(),
  ).rejects.toThrow();
  expect(
    await db.selectFrom("processing_receipts").selectAll().execute(),
  ).toHaveLength(3);
});

test("no-memory commit persists one terminal receipt and no derived memory or calendar", async () => {
  const directory = await tempDir();
  const { db, writer } = await openDb(directory);
  await claimTenantIdentity(db, "tenant-a", "tenant-a-db");
  await commitSource(writer, "primary", "source-a", "message-a", at);

  expect(await writer.commitNoMemory(noMemoryInput())).toEqual({
    kind: "committed",
    receiptId: "receipt-no-memory",
  });
  expect(
    await db.selectFrom("processing_receipts").selectAll().execute(),
  ).toEqual([
    {
      job_key: "job-no-memory",
      receipt_id: "receipt-no-memory",
      funding_group_id: "group-a",
      worker_fence: 0,
      memory_id: null,
      committed_at: "2026-09-30T01:05:00.000Z",
      semantic_digest: expect.stringMatching(/^[0-9a-f]{64}$/),
      outcome: "no_candidate",
    },
  ]);
  expect(await db.selectFrom("memory_events").selectAll().execute()).toEqual(
    [],
  );
  expect(await db.selectFrom("memory_citations").selectAll().execute()).toEqual(
    [],
  );
  expect(await db.selectFrom("memory_active").selectAll().execute()).toEqual(
    [],
  );
  expect(await db.selectFrom("calendar_entries").selectAll().execute()).toEqual(
    [],
  );
  expect(
    await db.selectFrom("memory_supersessions").selectAll().execute(),
  ).toEqual([]);
  expect(
    await db.selectFrom("memory_invalidations").selectAll().execute(),
  ).toEqual([]);

  await writer.close();
  writers.splice(writers.indexOf(writer), 1);
  databases.splice(databases.indexOf(db), 1);
  const reopened = await openTenantDatabase(
    `file:${join(directory, "tenant.db")}`,
  );
  databases.push(reopened);
  expect(
    await reopened
      .selectFrom("processing_receipts")
      .select([
        "job_key",
        "receipt_id",
        "funding_group_id",
        "worker_fence",
        "memory_id",
        "committed_at",
        "outcome",
      ])
      .execute(),
  ).toEqual([
    {
      job_key: "job-no-memory",
      receipt_id: "receipt-no-memory",
      funding_group_id: "group-a",
      worker_fence: 0,
      memory_id: null,
      committed_at: "2026-09-30T01:05:00.000Z",
      outcome: "no_candidate",
    },
  ]);
});

test("completed no-memory replay wins over deleted evidence and a newer worker fence", async () => {
  const { db, writer } = await seededWriter();
  const original = noMemoryInput();
  expect(await writer.commitNoMemory(original)).toEqual({
    kind: "committed",
    receiptId: "receipt-no-memory",
  });
  const deleted = await writer.commitSourceChange({
    kind: "delete_message",
    operationId: "delete-primary",
    tenantId: "tenant-a",
    connectionId: "connection-a",
    workerFence: 0,
    source: { chat, messageId: "message-a" },
    expectedParentGeneration: 1,
    observedAt: "2026-09-30T01:06:00.000Z",
  });
  expect(deleted.kind).toBe("committed");
  await db
    .updateTable("worker_fence")
    .set({ generation: 1 })
    .where("id", "=", 1)
    .execute();

  expect(
    await writer.commitNoMemory(
      noMemoryInput({
        receiptId: "retry-receipt",
        fundingGroupId: "later-funder",
        workerFence: 1,
        completedAt: "2026-09-30T01:06:00.000Z",
      }),
    ),
  ).toEqual({ kind: "duplicate", receiptId: original.receiptId });
  expect(
    await db
      .selectFrom("processing_receipts")
      .select([
        "receipt_id",
        "funding_group_id",
        "worker_fence",
        "committed_at",
      ])
      .execute(),
  ).toEqual([
    {
      receipt_id: original.receiptId,
      funding_group_id: original.fundingGroupId,
      worker_fence: original.workerFence,
      committed_at: original.completedAt,
    },
  ]);
});

test("no-memory digest binds semantic descriptors but ignores metadata and source ordering", async () => {
  const { db, writer } = await seededWriter();
  await commitSource(writer, "secondary", "source-b", "message-b", end);
  const initial = noMemoryInput({
    sources: [
      { sourceRefId: "source-a", occurredAt: at, primary: true },
      { sourceRefId: "source-b", occurredAt: end, primary: false },
    ],
  });
  expect(await writer.commitNoMemory(initial)).toEqual({
    kind: "committed",
    receiptId: initial.receiptId,
  });
  expect(
    await writer.commitNoMemory(
      noMemoryInput({
        sources: [...initial.sources].reverse(),
        receiptId: "another-receipt",
        fundingGroupId: "another-funder",
        workerFence: 14,
        completedAt: "2026-09-30T01:06:00.000Z",
      }),
    ),
  ).toEqual({ kind: "duplicate", receiptId: initial.receiptId });

  const changed: CommitNoMemoryInput[] = [
    noMemoryInput({ connectionId: "connection-b" }),
    noMemoryInput({ chat: { ...chat, conversationId: "chat-b" } }),
    noMemoryInput({ sourceStartAt: "2026-09-27T00:00:00.000Z" }),
    noMemoryInput({ sourceEndAt: "2026-09-30T00:00:00.000Z" }),
    noMemoryInput({ model: "another-model" }),
    noMemoryInput({ promptVersion: "prompt-v2" }),
    noMemoryInput({ extractionVersion: "extract-v2" }),
    noMemoryInput({
      sources: [
        {
          sourceRefId: "source-a",
          occurredAt: "2026-09-28T01:00:00.000Z",
          primary: true,
        },
        { sourceRefId: "source-b", occurredAt: end, primary: false },
      ],
    }),
    noMemoryInput({
      sources: [
        { sourceRefId: "source-a", occurredAt: at, primary: true },
        { sourceRefId: "source-c", occurredAt: end, primary: false },
      ],
    }),
    noMemoryInput({
      sources: [
        { sourceRefId: "source-a", occurredAt: at, primary: true },
        { sourceRefId: "source-b", occurredAt: at, primary: true },
      ],
    }),
  ];
  for (const mutation of changed) {
    expect(await writer.commitNoMemory(mutation)).toEqual({
      kind: "receipt_conflict",
    });
  }
  expect(
    await db.selectFrom("processing_receipts").selectAll().execute(),
  ).toHaveLength(1);
});

test("no-memory commit validates every primary, source descriptor, scope, time, and size", async () => {
  const { db, writer } = await seededWriter();
  await commitSource(
    writer,
    "caption-known",
    "caption-known",
    "message-a",
    at,
    "caption",
    {
      expectedParentGeneration: 1,
    },
  );
  await commitSource(
    writer,
    "unknown-parent",
    "unknown-parent",
    "message-unknown",
    null,
  );
  await commitSource(
    writer,
    "foreign-chat",
    "foreign-chat",
    "message-foreign",
    at,
    undefined,
    {
      chat: { ...chat, conversationId: "other-chat" },
    },
  );

  const invalidInputs: CommitNoMemoryInput[] = [
    noMemoryInput({ sources: [] }),
    noMemoryInput({
      sources: [{ sourceRefId: "source-a", occurredAt: at, primary: false }],
    }),
    noMemoryInput({
      sources: [{ sourceRefId: "source-a", occurredAt: null, primary: true }],
    }),
    noMemoryInput({
      sources: [{ sourceRefId: "source-a", occurredAt: end, primary: true }],
    }),
    noMemoryInput({
      sources: [
        { sourceRefId: "source-a", occurredAt: at, primary: true },
        { sourceRefId: "source-a", occurredAt: at, primary: false },
      ],
    }),
  ];
  for (const [index, input] of invalidInputs.entries()) {
    await expect(
      writer.commitNoMemory({
        ...input,
        jobKey: `invalid-no-memory-${index}`,
        receiptId: `invalid-no-memory-receipt-${index}`,
      }),
    ).rejects.toThrow("Invalid no-memory commit input");
  }
  expect(
    await writer.commitNoMemory(
      noMemoryInput({
        jobKey: "missing-source",
        receiptId: "missing-source-receipt",
        sources: [
          { sourceRefId: "source-a", occurredAt: at, primary: true },
          { sourceRefId: "missing-source", occurredAt: null, primary: false },
        ],
      }),
    ),
  ).toEqual({ kind: "stale_source" });
  expect(
    await writer.commitNoMemory(
      noMemoryInput({
        jobKey: "wrong-chat",
        receiptId: "wrong-chat-receipt",
        sources: [
          { sourceRefId: "source-a", occurredAt: at, primary: true },
          { sourceRefId: "foreign-chat", occurredAt: at, primary: false },
        ],
      }),
    ),
  ).toEqual({ kind: "chat_mismatch" });
  for (const [index, occurredAt] of [null, end].entries()) {
    expect(
      await writer.commitNoMemory(
        noMemoryInput({
          jobKey: `parent-time-mismatch-${index}`,
          receiptId: `parent-time-mismatch-receipt-${index}`,
          sources: [
            { sourceRefId: "source-a", occurredAt: at, primary: true },
            { sourceRefId: "caption-known", occurredAt, primary: false },
          ],
        }),
      ),
    ).toEqual({ kind: "stale_source" });
  }

  expect(
    await writer.commitNoMemory(
      noMemoryInput({
        jobKey: "separate-unknown-parent",
        receiptId: "separate-unknown-parent-receipt",
        sources: [
          { sourceRefId: "source-a", occurredAt: at, primary: true },
          { sourceRefId: "unknown-parent", occurredAt: null, primary: false },
        ],
      }),
    ),
  ).toEqual({
    kind: "committed",
    receiptId: "separate-unknown-parent-receipt",
  });

  const oversizedSources = [
    { sourceRefId: "source-a", occurredAt: at, primary: true },
    ...Array.from({ length: 99 }, (_, index) => ({
      sourceRefId: `${"\u0001".repeat(254)}${String(index).padStart(2, "0")}`,
      occurredAt: null,
      primary: false,
    })),
  ];
  await expect(
    writer.commitNoMemory(
      noMemoryInput({
        jobKey: "oversized-no-memory",
        receiptId: "oversized-no-memory-receipt",
        sources: oversizedSources,
      }),
    ),
  ).rejects.toThrow("No-memory commit exceeds work budget");
  expect(
    await db.selectFrom("processing_receipts").selectAll().execute(),
  ).toHaveLength(1);
});

test("new no-memory work rejects stale fences, edited heads, and legacy pending claims", async () => {
  const { db, writer } = await seededWriter();
  await db
    .updateTable("worker_fence")
    .set({ generation: 1 })
    .where("id", "=", 1)
    .execute();
  expect(await writer.commitNoMemory(noMemoryInput())).toEqual({
    kind: "stale_fence",
  });
  await db
    .updateTable("worker_fence")
    .set({ generation: 0 })
    .where("id", "=", 1)
    .execute();

  await sql`INSERT INTO processing_receipts
    (job_key, receipt_id, funding_group_id, worker_fence, memory_id,
      committed_at, semantic_digest, outcome)
    VALUES ('legacy-pending', 'legacy-pending-receipt', 'group-old', 0,
      NULL, NULL, ${"a".repeat(64)}, 'pending')`.execute(db);
  await expect(
    writer.commitNoMemory(
      noMemoryInput({
        jobKey: "legacy-pending",
        receiptId: "new-pending-receipt",
      }),
    ),
  ).rejects.toThrow("Receipt claim conflict");
  expect(
    await db
      .selectFrom("processing_receipts")
      .select(["job_key", "outcome"])
      .orderBy("job_key")
      .execute(),
  ).toEqual([{ job_key: "legacy-pending", outcome: "pending" }]);

  await commitSource(
    writer,
    "edited",
    "source-a-edited",
    "message-a",
    at,
    undefined,
    {
      expectedParentGeneration: 1,
      expectedPartSourceRefId: "source-a",
      revisionId: "revision-two",
    },
  );
  expect(
    await writer.commitNoMemory(noMemoryInput({ jobKey: "edited-source" })),
  ).toEqual({
    kind: "stale_source",
  });
});

test("source-parent timestamp changes after prepared input reject before receipt insert", async () => {
  const { db, writer } = await seededWriter();
  const prepared = noMemoryInput();
  await sql`UPDATE source_parent_heads SET original_message_at =
    '2026-09-28T00:01:00.000Z',
    original_message_at_exact = '2026-09-28T00:01:00.000000000Z' WHERE parent_key =
    (SELECT parent_key FROM source_refs WHERE id = 'source-a')`.execute(db);

  expect(await writer.commitNoMemory(prepared)).toEqual({
    kind: "stale_source",
  });
  expect(
    await db.selectFrom("processing_receipts").selectAll().execute(),
  ).toEqual([]);
});

test("receipt ID uniqueness conflicts across distinct job keys without another receipt", async () => {
  const { db, writer } = await seededWriter();
  expect(await writer.commitNoMemory(noMemoryInput())).toEqual({
    kind: "committed",
    receiptId: "receipt-no-memory",
  });

  await expect(
    writer.commitNoMemory(
      noMemoryInput({
        jobKey: "different-job-same-receipt",
        receiptId: "receipt-no-memory",
      }),
    ),
  ).rejects.toThrow("Receipt claim conflict");
  expect(
    await db.selectFrom("processing_receipts").selectAll().execute(),
  ).toHaveLength(1);
});

test("memory and no-memory outcomes conflict in either commit order", async () => {
  {
    const { db, writer } = await seededWriter();
    const memory = memoryInput({
      jobKey: "shared-memory-first",
      receiptId: "shared-memory-first-receipt",
    });
    expect(await writer.commitMemory(memory)).toEqual({
      kind: "committed",
      receiptId: memory.receiptId,
    });
    expect(
      await writer.commitSourceChange({
        kind: "delete_message",
        operationId: "delete-after-memory",
        tenantId: "tenant-a",
        connectionId: "connection-a",
        workerFence: 0,
        source: { chat, messageId: "message-a" },
        expectedParentGeneration: 1,
        observedAt: "2026-09-30T01:06:00.000Z",
      }),
    ).toMatchObject({ kind: "committed" });
    await db
      .updateTable("worker_fence")
      .set({ generation: 1 })
      .where("id", "=", 1)
      .execute();
    expect(
      await writer.commitNoMemory(
        noMemoryInput({
          jobKey: memory.jobKey,
          receiptId: "cross-kind-no-memory",
        }),
      ),
    ).toEqual({ kind: "receipt_conflict" });
    expect(
      await db.selectFrom("processing_receipts").select("outcome").execute(),
    ).toEqual([{ outcome: "memory" }]);
    expect(await db.selectFrom("memory_events").select("id").execute()).toEqual(
      [{ id: "memory-a" }],
    );
  }
  {
    const { db, writer } = await seededWriter();
    const noMemory = noMemoryInput({ jobKey: "shared-no-memory-first" });
    expect(await writer.commitNoMemory(noMemory)).toEqual({
      kind: "committed",
      receiptId: noMemory.receiptId,
    });
    expect(
      await writer.commitSourceChange({
        kind: "delete_message",
        operationId: "delete-after-no-memory",
        tenantId: "tenant-a",
        connectionId: "connection-a",
        workerFence: 0,
        source: { chat, messageId: "message-a" },
        expectedParentGeneration: 1,
        observedAt: "2026-09-30T01:06:00.000Z",
      }),
    ).toMatchObject({ kind: "committed" });
    await db
      .updateTable("worker_fence")
      .set({ generation: 1 })
      .where("id", "=", 1)
      .execute();
    expect(
      await writer.commitMemory(
        memoryInput({
          jobKey: noMemory.jobKey,
          receiptId: "cross-kind-memory",
        }),
      ),
    ).toEqual({ kind: "receipt_conflict" });
    expect(
      await db.selectFrom("processing_receipts").select("outcome").execute(),
    ).toEqual([{ outcome: "no_candidate" }]);
    expect(await db.selectFrom("memory_events").selectAll().execute()).toEqual(
      [],
    );
    expect(
      await db.selectFrom("calendar_entries").selectAll().execute(),
    ).toEqual([]);
  }
});

test("independent database handles serialize identical no-memory commits to one receipt", async () => {
  const directory = await tempDir();
  const { db, writer } = await openDb(directory);
  await claimTenantIdentity(db, "tenant-a", "tenant-a-db");
  await commitSource(writer, "primary", "source-a", "message-a", at);
  const secondDb = await openTenantDatabase(
    `file:${join(directory, "tenant.db")}`,
  );
  databases.push(secondDb);
  const secondWriter = new TenantWriter(secondDb);
  writers.push(secondWriter);

  const body = noMemoryInput();
  const attempts = await Promise.allSettled([
    writer.commitNoMemory(body),
    secondWriter.commitNoMemory(body),
  ]);
  expect(attempts).toMatchObject([
    { status: "fulfilled" },
    { status: "fulfilled" },
  ]);
  const results = attempts.map((attempt: r<(typeof attempts)[number]>) => {
    if (attempt.status === "rejected") throw attempt.reason;
    return attempt.value;
  });
  expect(
    results.map((result: r<(typeof results)[number]>) => result.kind).sort(),
  ).toEqual(["committed", "duplicate"]);
  expect(
    results.every(
      (result: r<(typeof results)[number]>) =>
        "receiptId" in result && result.receiptId === body.receiptId,
    ),
  ).toBe(true);
  expect(
    await db.selectFrom("processing_receipts").selectAll().execute(),
  ).toHaveLength(1);
  expect(await db.selectFrom("memory_events").selectAll().execute()).toEqual(
    [],
  );
});

test("independent database handles racing memory and no-memory work leave one outcome", async () => {
  const directory = await tempDir();
  const { db, writer } = await openDb(directory);
  await claimTenantIdentity(db, "tenant-a", "tenant-a-db");
  await commitSource(writer, "primary", "source-a", "message-a", at);
  const secondDb = await openTenantDatabase(
    `file:${join(directory, "tenant.db")}`,
  );
  databases.push(secondDb);
  const secondWriter = new TenantWriter(secondDb);
  writers.push(secondWriter);

  const results = await Promise.all([
    writer.commitNoMemory(
      noMemoryInput({ jobKey: "mixed-race", receiptId: "mixed-no-memory" }),
    ),
    secondWriter.commitMemory(
      memoryInput({ jobKey: "mixed-race", receiptId: "mixed-memory-receipt" }),
    ),
  ]);
  expect(
    results.filter(
      (result: r<(typeof results)[number]>) => result.kind === "committed",
    ),
  ).toHaveLength(1);
  expect(
    results.filter(
      (result: r<(typeof results)[number]>) =>
        result.kind === "receipt_conflict",
    ),
  ).toHaveLength(1);
  expect(
    await db.selectFrom("processing_receipts").selectAll().execute(),
  ).toHaveLength(1);
  const outcome = await db
    .selectFrom("processing_receipts")
    .select("outcome")
    .executeTakeFirstOrThrow();
  expect(["memory", "no_candidate"]).toContain(outcome.outcome);
  expect(
    await db.selectFrom("memory_events").selectAll().execute(),
  ).toHaveLength(outcome.outcome === "memory" ? 1 : 0);
});

test("receipt insert failure rolls back and queued input mutation cannot change the owned commit", async () => {
  {
    const { db, writer } = await seededWriter();
    await sql`CREATE TRIGGER fail_no_memory_receipt
      BEFORE INSERT ON processing_receipts WHEN NEW.outcome = 'no_candidate'
      BEGIN SELECT RAISE(ABORT, 'injected no-memory receipt failure'); END`.execute(
      db,
    );
    await expect(writer.commitNoMemory(noMemoryInput())).rejects.toThrow(
      "injected no-memory receipt failure",
    );
    expect(
      await db.selectFrom("processing_receipts").selectAll().execute(),
    ).toEqual([]);
    expect(await db.selectFrom("memory_events").selectAll().execute()).toEqual(
      [],
    );
    expect(
      await db.selectFrom("calendar_entries").selectAll().execute(),
    ).toEqual([]);
    expect(
      await db.selectFrom("worker_fence").select("generation").execute(),
    ).toEqual([{ generation: 0 }]);
  }
  {
    const { db, writer } = await seededWriter();
    await commitSource(writer, "second-source", "source-b", "message-b", end);
    const blocker = writer.commitMemory(memoryInput());
    const submitted = noMemoryInput({
      jobKey: "queued-no-memory",
      receiptId: "queued-no-memory-receipt",
      fundingGroupId: "queued-funder",
      sourceEndAt: "2026-09-30T00:00:00.000Z",
      sources: [{ sourceRefId: "source-b", occurredAt: end, primary: true }],
    });
    const queued = writer.commitNoMemory(submitted);
    submitted.jobKey = "mutated-job";
    submitted.receiptId = "mutated-receipt";
    submitted.fundingGroupId = "mutated-funder";
    submitted.chat.conversationId = "mutated-chat";
    const descriptor = submitted.sources[0];
    if (descriptor === undefined)
      throw new Error("Missing queued source fixture");
    descriptor.sourceRefId = "missing-source";
    descriptor.occurredAt = null;

    expect(await blocker).toEqual({
      kind: "committed",
      receiptId: "receipt-memory",
    });
    expect(await queued).toEqual({
      kind: "committed",
      receiptId: "queued-no-memory-receipt",
    });
    expect(
      await db
        .selectFrom("processing_receipts")
        .select(["job_key", "receipt_id", "funding_group_id", "outcome"])
        .orderBy("job_key")
        .execute(),
    ).toEqual([
      {
        job_key: "job-memory",
        receipt_id: "receipt-memory",
        funding_group_id: "group-a",
        outcome: "memory",
      },
      {
        job_key: "queued-no-memory",
        receipt_id: "queued-no-memory-receipt",
        funding_group_id: "queued-funder",
        outcome: "no_candidate",
      },
    ]);
    expect(await db.selectFrom("memory_events").select("id").execute()).toEqual(
      [{ id: "memory-a" }],
    );
  }
});
