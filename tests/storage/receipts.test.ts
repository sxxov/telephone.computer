import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { sql, type Kysely } from "kysely";
import {
  sourceParentKey,
  sourcePartKey,
  type SourceMessageRef,
} from "../../packages/contracts/src/source.js";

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

function temporaryDirectory(): string {
  const directory = mkdtempSync(join("/private/tmp", "telephone-receipts-"));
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
      effectiveAt: "2026-09-27T00:00:00.000Z",
      extractionVersion: "synthetic-v1",
    },
    sourceRefIds: ["source-a"],
    ...fields,
  };
}

describe("tenant persistence receipts", () => {
  test("migrations can be applied repeatedly and foreign keys reject missing rows", async () => {
    const { db } = await tenantDatabase(temporaryDirectory());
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

  test("a citation conflict rolls back the event and receipt atomically", async () => {
    const { db, writer } = await tenantDatabase(temporaryDirectory());
    await seedSource(db, "source-a");

    const results = await Promise.allSettled([
      writer.commitMemory(
        memoryInput({
          jobKey: "failed-job",
          receiptId: "failed-receipt",
          memory: { ...memoryInput().memory, id: "failed-memory" },
          sourceRefIds: ["source-a", "source-a"],
        }),
      ),
      writer.commitMemory(memoryInput()),
    ]);
    expect(results[0]?.status).toBe("rejected");
    expect(results[1]).toEqual({
      status: "fulfilled",
      value: { kind: "committed", receiptId: "receipt-a" },
    });
    expect(await db.selectFrom("memory_events").select("id").execute()).toEqual(
      [{ id: "memory-a" }],
    );
    expect(
      await db.selectFrom("processing_receipts").select("job_key").execute(),
    ).toEqual([{ job_key: "job-a" }]);
  });

  test("a lost-ACK retry returns the durable receipt without a second memory", async () => {
    const { db, writer } = await tenantDatabase(temporaryDirectory());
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
    const directory = temporaryDirectory();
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
        .select(["job_key", "receipt_id"])
        .execute(),
    ).toEqual([{ job_key: "job-a", receipt_id: "receipt-a" }]);
  });

  test("concurrent same-job writes return one durable receipt", async () => {
    const { db, writer } = await tenantDatabase(temporaryDirectory());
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
    const { db, writer } = await tenantDatabase(temporaryDirectory());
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
    const { db, writer } = await tenantDatabase(temporaryDirectory());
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
    const directory = temporaryDirectory();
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
    const { db, writer } = await tenantDatabase(temporaryDirectory());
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
    const { db, writer } = await tenantDatabase(temporaryDirectory());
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
    const { db, writer } = await tenantDatabase(temporaryDirectory());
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
    const { db, writer } = await tenantDatabase(temporaryDirectory());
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
        effective_at: "2026-09-28T00:00:00.000Z",
        extraction_version: "synthetic-v1",
      })
      .execute();

    for (const ids of [
      ["missing-memory"],
      ["foreign-chat-memory"],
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
    const { db, writer } = await tenantDatabase(temporaryDirectory());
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
    const directory = temporaryDirectory();
    const { db: first } = await tenantDatabase(directory, "shared.db");
    await seedSource(first, "source-a");
    const contender = join(import.meta.dir, "receipt-contender.ts");
    const startAt = String(Date.now() + 500);
    const children = ["contender-a", "contender-b"].map((id: r<string>) =>
      Bun.spawn(
        [
          process.execPath,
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
        const [exit, stdout, stderr] = await Promise.all([
          child.exited,
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
        ]);
        expect(stderr).toBe("");
        expect(exit).toBe(0);
        return stdout;
      }),
    );

    expect(results.sort()).toEqual(["committed", "duplicate"]);
    expect(
      await first.selectFrom("memory_events").selectAll().execute(),
    ).toHaveLength(1);
    expect(
      await first.selectFrom("processing_receipts").selectAll().execute(),
    ).toHaveLength(1);
  }, 10_000);

  test("two Bun processes racing a superseding job link once", async () => {
    const directory = temporaryDirectory();
    const { db: first, writer } = await tenantDatabase(directory, "shared.db");
    await seedSource(first, "source-a");
    await writer.commitMemory(memoryInput());
    const contender = join(import.meta.dir, "receipt-contender.ts");
    const startAt = String(Date.now() + 500);
    const children = ["supersede-a", "supersede-b"].map((id: r<string>) =>
      Bun.spawn(
        [
          process.execPath,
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
        const [exit, stdout, stderr] = await Promise.all([
          child.exited,
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
        ]);
        expect(stderr).toBe("");
        expect(exit).toBe(0);
        return stdout;
      }),
    );
    expect(results.sort()).toEqual(["committed", "duplicate"]);
    expect(
      await first.selectFrom("memory_supersessions").selectAll().execute(),
    ).toHaveLength(1);
    expect(
      await first.selectFrom("memory_active").selectAll().execute(),
    ).toHaveLength(1);
  }, 10_000);
});
