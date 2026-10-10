import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { Kysely, sql, type Transaction } from "kysely";

import {
  publishSuggestion,
  publishSuggestionInTransaction,
  readSuggestion,
  reserveSuggestion,
  reserveSuggestionInTransaction,
  type ResolvedSuggestionTarget,
} from "../../packages/suggest/src/cache.js";
import {
  sourceParentKey,
  sourcePartKey,
  type SourceMessageRef,
} from "../../../packages/contracts/src/source.js";
import {
  migrateControl,
  migrateTenant,
} from "../../packages/storage/src/migrate.js";
import {
  openControlDatabase,
  revokeAssignment,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
  TenantWriter,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";

const controlDatabases: Kysely<ControlSchema>[] = [];
const tenantDatabases: Kysely<TenantSchema>[] = [];
const tenantWriters: TenantWriter[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const writer of tenantWriters) await writer.close();
  for (const db of tenantDatabases) await db.destroy();
  for (const db of controlDatabases) await db.destroy();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
  tenantWriters.length = 0;
  tenantDatabases.length = 0;
  controlDatabases.length = 0;
  directories.length = 0;
});

interface CacheFixture {
  controlDb: Kysely<ControlSchema>;
  ownerDb: Kysely<TenantSchema>;
  target: ResolvedSuggestionTarget;
  source: SourceMessageRef;
  writer: TenantWriter;
  resolveTenant: (
    ownerTenantId: r<string>,
    databaseName: r<string>,
  ) => Promise<Kysely<TenantSchema>>;
}

async function openFixture(): Promise<CacheFixture> {
  const directory = await makeTempDir("telephone-cache-");
  directories.push(directory);
  const controlDb = await openControlDatabase(
    `file:${join(directory, "control.db")}`,
  );
  controlDatabases.push(controlDb);
  await migrateControl(controlDb);
  const ownerDb = await openTenantDatabase(
    `file:${join(directory, "owner.db")}`,
  );
  tenantDatabases.push(ownerDb);
  await migrateTenant(ownerDb);
  await claimTenantIdentity(ownerDb, "owner-a", "owner-db");
  const writer = new TenantWriter(ownerDb);
  tenantWriters.push(writer);

  const source: SourceMessageRef = {
    chat: {
      network: "whatsapp",
      accountId: "account-a",
      conversationId: "chat-a",
    },
    messageId: "message-a",
    revisionId: "source-revision-1",
  };
  const messageKey = sourcePartKey(source);
  const parentKey = sourceParentKey(source);
  const changedAt = "2026-09-29T00:00:00.000Z";
  await ownerDb
    .insertInto("source_refs")
    .values({
      id: "source-ref-a",
      message_key: messageKey,
      connection_id: "connection-a",
      network: "whatsapp",
      account_id: "account-a",
      realm_id: null,
      conversation_id: "chat-a",
      message_id: "message-a",
      revision_id: "source-revision-1",
      observed_at: changedAt,
      parent_key: parentKey,
      part_present: 0,
      part_id: null,
      status: "present",
    })
    .execute();
  await ownerDb
    .insertInto("source_heads")
    .values({ message_key: messageKey, current_source_ref_id: "source-ref-a" })
    .execute();
  await ownerDb
    .insertInto("source_parent_heads")
    .values({
      parent_key: parentKey,
      status: "active",
      generation: 1,
      revision_id: "source-revision-1",
      changed_at: changedAt,
    })
    .execute();
  expect(
    await writer.commitMemory({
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
        content: "Synthetic cited memory",
        recordedAt: "2026-09-29T00:01:00.000Z",
        sourceStartAt: changedAt,
        sourceEndAt: "2026-09-30T00:00:00.000Z",
        extractionVersion: "extractor-v1",
      },
      sourceRefIds: ["source-ref-a"],
      calendarEntries: [],
    }),
  ).toEqual({ kind: "committed", receiptId: "receipt-a" });

  await controlDb
    .insertInto("tenants")
    .values({
      tenant_id: "owner-a",
      database_name: "owner-db",
      schema_version: 4,
      ready: 1,
      updated_at: changedAt,
    })
    .execute();
  await controlDb
    .insertInto("paid_groups")
    .values({
      id: "group-a",
      status: "active",
      name: "Synthetic group",
      owner_tenant_id: "owner-a",
      access_revision: 0,
      created_at: changedAt,
    })
    .execute();
  await controlDb
    .insertInto("pilot_creation_grants")
    .values({
      id: "grant-a",
      tenant_id: "owner-a",
      issued_at: changedAt,
      consumed_group_id: "group-a",
    })
    .execute();
  await controlDb
    .insertInto("group_entitlements")
    .values({
      group_id: "group-a",
      grant_id: "grant-a",
      active: 1,
      activated_at: changedAt,
    })
    .execute();
  await controlDb
    .insertInto("memberships")
    .values([
      { group_id: "group-a", tenant_id: "owner-a", active: 1, role: "owner" },
      { group_id: "group-a", tenant_id: "member-a", active: 1, role: "member" },
      { group_id: "group-a", tenant_id: "member-b", active: 1, role: "member" },
    ])
    .execute();
  await controlDb
    .insertInto("owner_chat_bindings")
    .values({
      owner_tenant_id: "owner-a",
      chat_key: "chat-key-a",
      network: "whatsapp",
      account_id: "account-a",
      realm_id: null,
      conversation_id: "chat-a",
    })
    .execute();
  await controlDb
    .insertInto("chat_assignments")
    .values({
      id: "assignment-a",
      group_id: "group-a",
      owner_tenant_id: "owner-a",
      chat_key: "chat-key-a",
      active: 1,
      epoch: 1,
    })
    .execute();

  return {
    controlDb,
    ownerDb,
    source,
    writer,
    target: {
      groupId: "group-a",
      targetKey: "v1:whatsapp:shared-chat:message-a",
      mappings: [
        {
          ownerTenantId: "owner-a",
          chatKey: "chat-key-a",
          sourceRefId: "source-ref-a",
        },
      ],
      sourceRevision: "source-revision-1",
      contextRevision: "context-v1",
      memoryRevision: "memory-revision-1",
      modelRevision: "model-v1",
      promptRevision: "prompt-v1",
      replyLanguage: "en",
    },
    resolveTenant: async (
      ownerTenantId: r<string>,
      databaseName: r<string>,
    ) => {
      if (ownerTenantId !== "owner-a" || databaseName !== "owner-db") {
        throw new Error("Unexpected synthetic tenant binding");
      }
      return ownerDb;
    },
  };
}

async function seedSuggestionAttempt(fixture: r<CacheFixture>): Promise<void> {
  const workKey = "a".repeat(64);
  const claimId = "b".repeat(64);
  const attemptId = "c".repeat(64);
  await fixture.controlDb
    .insertInto("first_funding_claims")
    .values({
      claim_id: claimId,
      owner_tenant_id: "owner-a",
      work_key: workKey,
      group_id: fixture.target.groupId,
      assignment_id: "assignment-a",
      assignment_epoch: 1,
      access_revision: 0,
      rule_revision: 0,
      owner_connection_id: "connection-a",
      chat_key: "chat-key-a",
      request_operation_id: "request-a",
      reservation_id: "reservation-a",
      resource_payload: "synthetic-resource",
      worker_fence: 1,
      created_at: "2026-10-03T00:00:00.000Z",
    })
    .execute();
  await fixture.controlDb
    .insertInto("group_work_attempts")
    .values({
      attempt_id: attemptId,
      owner_tenant_id: "owner-a",
      work_key: workKey,
      group_id: fixture.target.groupId,
      assignment_id: "assignment-a",
      assignment_epoch: 1,
      access_revision: 0,
      rule_revision: 0,
      funding_claim_id: claimId,
      target_key: fixture.target.targetKey,
      cache_revision: 0,
      source_cache_revision: 0,
      source_revision: fixture.target.sourceRevision,
      context_revision: fixture.target.contextRevision,
      memory_revision: fixture.target.memoryRevision,
      model_revision: fixture.target.modelRevision,
      prompt_revision: fixture.target.promptRevision,
      reply_language: fixture.target.replyLanguage,
      provider: "openai",
      input_digest: "d".repeat(64),
      reserved_at: "2026-10-03T00:00:00.000Z",
      deadline_at: "2026-10-03T00:01:00.000Z",
      state: "reserved",
      input_tokens: null,
      output_tokens: null,
      total_tokens: null,
      result_kind: null,
      settled_at: null,
    })
    .execute();
}

test("transaction publication and immutable receipt commit together", async () => {
  const fixture = await openFixture();
  await seedSuggestionAttempt(fixture);
  const reserved = await reserveSuggestion(
    fixture.controlDb,
    "member-a",
    fixture.target,
  );
  if (reserved.kind !== "reserved") throw new Error("Suggestion not reserved");

  const published = await fixture.controlDb
    .transaction()
    .execute(async (trx: wr<Transaction<ControlSchema>>) => {
      const result = await publishSuggestionInTransaction(
        trx,
        reserved.reservation,
        {
          text: "Synthetic transactional publication",
          dependencies: [{ ownerTenantId: "owner-a", memoryId: "memory-a" }],
        },
      );
      if (result.kind !== "published")
        throw new Error("Suggestion not published");
      await trx
        .insertInto("group_suggestion_receipts")
        .values({
          receipt_id: "e".repeat(64),
          attempt_id: "c".repeat(64),
          disposition: "published",
          publication_id: result.publicationId,
          slot_generation: result.slotGeneration,
          result_digest: "f".repeat(64),
          created_at: "2026-10-03T00:02:00.000Z",
        })
        .execute();
      return result;
    });

  expect(published.slotGeneration).toBe(reserved.reservation.generation);
  expect(published.publicationId).toMatch(/^[0-9a-f-]{36}$/);
  expect(
    await fixture.controlDb
      .selectFrom("group_suggestion_receipts")
      .select(["publication_id", "slot_generation"])
      .where("receipt_id", "=", "e".repeat(64))
      .executeTakeFirst(),
  ).toEqual({
    publication_id: published.publicationId,
    slot_generation: published.slotGeneration,
  });
  expect(
    await readSuggestion(
      fixture.controlDb,
      fixture.resolveTenant,
      "member-b",
      fixture.target,
    ),
  ).toEqual({
    kind: "ready",
    text: "Synthetic transactional publication",
    suggestionId: published.publicationId,
  });
  await expect(
    fixture.controlDb
      .updateTable("group_suggestion_receipts")
      .set({ result_digest: "0".repeat(64) })
      .where("receipt_id", "=", "e".repeat(64))
      .execute(),
  ).rejects.toThrow("Observed saga history is immutable");
});

test("receipt insertion failure rolls back the cache publication", async () => {
  const fixture = await openFixture();
  await seedSuggestionAttempt(fixture);
  const reserved = await reserveSuggestion(
    fixture.controlDb,
    "member-a",
    fixture.target,
  );
  if (reserved.kind !== "reserved") throw new Error("Suggestion not reserved");
  await sql`CREATE TRIGGER reject_test_suggestion_receipt
    BEFORE INSERT ON group_suggestion_receipts
    BEGIN SELECT RAISE(ABORT, 'synthetic receipt insert failure'); END`.execute(
    fixture.controlDb,
  );

  await expect(
    fixture.controlDb
      .transaction()
      .execute(async (trx: wr<Transaction<ControlSchema>>) => {
        const published = await publishSuggestionInTransaction(
          trx,
          reserved.reservation,
          {
            text: "Must roll back with its receipt",
            dependencies: [{ ownerTenantId: "owner-a", memoryId: "memory-a" }],
          },
        );
        if (published.kind !== "published")
          throw new Error("Suggestion not published");
        await trx
          .insertInto("group_suggestion_receipts")
          .values({
            receipt_id: "1".repeat(64),
            attempt_id: "c".repeat(64),
            disposition: "published",
            publication_id: published.publicationId,
            slot_generation: published.slotGeneration,
            result_digest: "2".repeat(64),
            created_at: "2026-10-03T00:02:00.000Z",
          })
          .execute();
      }),
  ).rejects.toThrow("synthetic receipt insert failure");

  expect(
    await fixture.controlDb
      .selectFrom("group_suggestions")
      .select("id")
      .where("group_id", "=", fixture.target.groupId)
      .where("target_key", "=", fixture.target.targetKey)
      .execute(),
  ).toEqual([]);
  expect(
    await fixture.controlDb
      .selectFrom("suggestion_publications")
      .select("suggestion_id")
      .execute(),
  ).toEqual([]);
  expect(
    await fixture.controlDb
      .selectFrom("group_suggestion_receipts")
      .select("receipt_id")
      .execute(),
  ).toEqual([]);
});

test("slot reservation rolls back with its caller transaction", async () => {
  const fixture = await openFixture();
  const first = await reserveSuggestion(
    fixture.controlDb,
    "member-a",
    fixture.target,
  );
  if (first.kind !== "reserved") throw new Error("Suggestion not reserved");
  expect(first.reservation.generation).toBe(1);

  await expect(
    fixture.controlDb
      .transaction()
      .execute(async (trx: wr<Transaction<ControlSchema>>) => {
        const second = await reserveSuggestionInTransaction(
          trx,
          "member-b",
          fixture.target,
        );
        expect(second.kind).toBe("reserved");
        if (second.kind !== "reserved") return;
        expect(second.reservation.generation).toBe(2);
        throw new Error("rollback caller transaction");
      }),
  ).rejects.toThrow("rollback caller transaction");

  expect(
    await fixture.controlDb
      .selectFrom("suggestion_slot_generations")
      .select("generation")
      .where("group_id", "=", fixture.target.groupId)
      .where("target_key", "=", fixture.target.targetKey)
      .executeTakeFirst(),
  ).toEqual({ generation: 1 });
  const afterRollback = await reserveSuggestion(
    fixture.controlDb,
    "member-b",
    fixture.target,
  );
  if (afterRollback.kind !== "reserved")
    throw new Error("Suggestion not reserved after rollback");
  expect(afterRollback.reservation.generation).toBe(2);
});

test("generation exhaustion refuses reservation without changing the slot", async () => {
  const fixture = await openFixture();
  const reserved = await reserveSuggestion(
    fixture.controlDb,
    "member-a",
    fixture.target,
  );
  if (reserved.kind !== "reserved") throw new Error("Suggestion not reserved");
  await fixture.controlDb
    .updateTable("suggestion_slot_generations")
    .set({ generation: Number.MAX_SAFE_INTEGER })
    .where("group_id", "=", fixture.target.groupId)
    .where("target_key", "=", fixture.target.targetKey)
    .execute();

  expect(
    await reserveSuggestion(fixture.controlDb, "member-b", fixture.target),
  ).toEqual({ kind: "unavailable" });
  expect(
    await fixture.controlDb
      .selectFrom("suggestion_slot_generations")
      .select("generation")
      .where("group_id", "=", fixture.target.groupId)
      .where("target_key", "=", fixture.target.targetKey)
      .executeTakeFirst(),
  ).toEqual({ generation: Number.MAX_SAFE_INTEGER });
});

test("separate authorized callers receive increasing reservations through the wrapper", async () => {
  const fixture = await openFixture();
  const first = await reserveSuggestion(
    fixture.controlDb,
    "member-a",
    fixture.target,
  );
  const second = await reserveSuggestion(
    fixture.controlDb,
    "member-b",
    fixture.target,
  );
  expect(first.kind).toBe("reserved");
  expect(second.kind).toBe("reserved");
  if (first.kind !== "reserved" || second.kind !== "reserved") return;
  expect(first.reservation.generation).toBe(1);
  expect(second.reservation.generation).toBe(2);
  expect(second.reservation).toMatchObject({
    actorTenantId: "member-b",
    target: fixture.target,
    assignmentId: "assignment-a",
    assignmentEpoch: 1,
  });
});

test("one publication is shared by authorized group members", async () => {
  const fixture = await openFixture();
  const reserved = await reserveSuggestion(
    fixture.controlDb,
    "member-a",
    fixture.target,
  );
  expect(reserved.kind).toBe("reserved");
  if (reserved.kind !== "reserved") return;

  expect(
    await publishSuggestion(
      fixture.controlDb,
      fixture.resolveTenant,
      reserved.reservation,
      {
        text: "Synthetic shared suggestion",
        dependencies: [{ ownerTenantId: "owner-a", memoryId: "memory-a" }],
      },
    ),
  ).toEqual({ kind: "published" });
  const published = await fixture.controlDb
    .selectFrom("group_suggestions")
    .select("id")
    .where("group_id", "=", fixture.target.groupId)
    .where("target_key", "=", fixture.target.targetKey)
    .executeTakeFirst();
  if (published === undefined) throw new Error("Published suggestion missing");
  for (const memberTenantId of ["member-a", "member-b"]) {
    expect(
      await readSuggestion(
        fixture.controlDb,
        fixture.resolveTenant,
        memberTenantId,
        fixture.target,
      ),
    ).toEqual({
      kind: "ready",
      text: "Synthetic shared suggestion",
      suggestionId: published.id,
    });
  }
});

test("publication rejects a reservation missing its source cache revision", async () => {
  const fixture = await openFixture();
  const reserved = await reserveSuggestion(
    fixture.controlDb,
    "member-a",
    fixture.target,
  );
  if (reserved.kind !== "reserved") throw new Error("Suggestion not reserved");
  const incompleteReservation = { ...reserved.reservation };
  expect(
    Reflect.deleteProperty(incompleteReservation, "sourceCacheRevision"),
  ).toBe(true);

  expect(
    await publishSuggestion(
      fixture.controlDb,
      fixture.resolveTenant,
      incompleteReservation,
      {
        text: "Must not publish without a source cache revision",
        dependencies: [{ ownerTenantId: "owner-a", memoryId: "memory-a" }],
      },
    ),
  ).toEqual({ kind: "unavailable" });
  expect(
    await fixture.controlDb
      .selectFrom("group_suggestions")
      .select("id")
      .where("group_id", "=", fixture.target.groupId)
      .execute(),
  ).toEqual([]);
});

test("two owner mappings share one publication and either revocation denies reads", async () => {
  const fixture = await openFixture();
  const directory = directories[0];
  if (directory === undefined) throw new Error("Fixture directory missing");
  const secondOwnerDb = await openTenantDatabase(
    `file:${join(directory, "owner-b.db")}`,
  );
  tenantDatabases.push(secondOwnerDb);
  await migrateTenant(secondOwnerDb);
  await claimTenantIdentity(secondOwnerDb, "owner-b", "owner-b-db");
  const secondOwnerWriter = new TenantWriter(secondOwnerDb);
  tenantWriters.push(secondOwnerWriter);

  const secondSource: SourceMessageRef = {
    chat: {
      network: "instagram",
      accountId: "account-b",
      conversationId: "chat-b",
    },
    messageId: "message-b",
    revisionId: "source-b-revision-1",
  };
  const secondMessageKey = sourcePartKey(secondSource);
  const secondParentKey = sourceParentKey(secondSource);
  const changedAt = "2026-09-29T00:00:00.000Z";
  await secondOwnerDb
    .insertInto("source_refs")
    .values({
      id: "source-ref-b",
      message_key: secondMessageKey,
      connection_id: "connection-b",
      network: "instagram",
      account_id: "account-b",
      realm_id: null,
      conversation_id: "chat-b",
      message_id: "message-b",
      revision_id: "source-b-revision-1",
      observed_at: changedAt,
      parent_key: secondParentKey,
      part_present: 0,
      part_id: null,
      status: "present",
    })
    .execute();
  await secondOwnerDb
    .insertInto("source_heads")
    .values({
      message_key: secondMessageKey,
      current_source_ref_id: "source-ref-b",
    })
    .execute();
  await secondOwnerDb
    .insertInto("source_parent_heads")
    .values({
      parent_key: secondParentKey,
      status: "active",
      generation: 1,
      revision_id: "source-b-revision-1",
      changed_at: changedAt,
    })
    .execute();
  expect(
    await secondOwnerWriter.commitMemory({
      jobKey: "job-b",
      receiptId: "receipt-b",
      fundingGroupId: "group-a",
      workerFence: 0,
      memory: {
        id: "memory-b",
        connectionId: "connection-b",
        network: "instagram",
        accountId: "account-b",
        realmId: null,
        conversationId: "chat-b",
        content: "Second owner's synthetic cited memory",
        recordedAt: "2026-09-29T00:01:00.000Z",
        sourceStartAt: changedAt,
        sourceEndAt: "2026-09-30T00:00:00.000Z",
        extractionVersion: "extractor-v1",
      },
      sourceRefIds: ["source-ref-b"],
      calendarEntries: [],
    }),
  ).toEqual({ kind: "committed", receiptId: "receipt-b" });

  await fixture.controlDb
    .insertInto("tenants")
    .values({
      tenant_id: "owner-b",
      database_name: "owner-b-db",
      schema_version: 4,
      ready: 1,
      updated_at: changedAt,
    })
    .execute();
  await fixture.controlDb
    .insertInto("memberships")
    .values({
      group_id: "group-a",
      tenant_id: "owner-b",
      active: 1,
      role: "member",
    })
    .execute();
  await fixture.controlDb
    .insertInto("owner_chat_bindings")
    .values({
      owner_tenant_id: "owner-b",
      chat_key: "chat-key-b",
      network: "instagram",
      account_id: "account-b",
      realm_id: null,
      conversation_id: "chat-b",
    })
    .execute();
  await fixture.controlDb
    .insertInto("chat_assignments")
    .values({
      id: "assignment-b",
      group_id: "group-a",
      owner_tenant_id: "owner-b",
      chat_key: "chat-key-b",
      active: 1,
      epoch: 1,
    })
    .execute();

  const target: ResolvedSuggestionTarget = {
    ...fixture.target,
    targetKey: "v1:synthetic-shared:conversation-1:target-1",
    mappings: [
      ...fixture.target.mappings,
      {
        ownerTenantId: "owner-b",
        chatKey: "chat-key-b",
        sourceRefId: "source-ref-b",
      },
    ],
    sourceRevision: "shared-source-revision-1",
    memoryRevision: "shared-memory-revision-1",
  };
  const resolveTenant = async (
    ownerTenantId: r<string>,
    databaseName: r<string>,
  ): Promise<Kysely<TenantSchema>> => {
    if (ownerTenantId === "owner-a" && databaseName === "owner-db") {
      return fixture.ownerDb;
    }
    if (ownerTenantId === "owner-b" && databaseName === "owner-b-db") {
      return secondOwnerDb;
    }
    throw new Error("Unexpected synthetic tenant binding");
  };
  const reserved = await reserveSuggestion(
    fixture.controlDb,
    "member-a",
    target,
  );
  if (reserved.kind !== "reserved") throw new Error("Suggestion not reserved");
  expect(
    await publishSuggestion(
      fixture.controlDb,
      resolveTenant,
      reserved.reservation,
      {
        text: "One synthetic suggestion for the explicit shared target",
        dependencies: [
          { ownerTenantId: "owner-a", memoryId: "memory-a" },
          { ownerTenantId: "owner-b", memoryId: "memory-b" },
        ],
      },
    ),
  ).toEqual({ kind: "published" });
  const published = await fixture.controlDb
    .selectFrom("group_suggestions")
    .select("id")
    .where("group_id", "=", target.groupId)
    .where("target_key", "=", target.targetKey)
    .executeTakeFirst();
  if (published === undefined) throw new Error("Published suggestion missing");
  for (const memberTenantId of ["member-a", "member-b"]) {
    expect(
      await readSuggestion(
        fixture.controlDb,
        resolveTenant,
        memberTenantId,
        target,
      ),
    ).toEqual({
      kind: "ready",
      text: "One synthetic suggestion for the explicit shared target",
      suggestionId: published.id,
    });
  }

  await revokeAssignment(fixture.controlDb, "assignment-b");
  for (const memberTenantId of ["member-a", "member-b"]) {
    expect(
      await readSuggestion(
        fixture.controlDb,
        resolveTenant,
        memberTenantId,
        target,
      ),
    ).toEqual({ kind: "missing" });
  }
});

test("a newer slot generation fences an older publication", async () => {
  const fixture = await openFixture();
  const first = await reserveSuggestion(
    fixture.controlDb,
    "member-a",
    fixture.target,
  );
  const second = await reserveSuggestion(
    fixture.controlDb,
    "member-b",
    fixture.target,
  );
  expect(first.kind).toBe("reserved");
  expect(second.kind).toBe("reserved");
  if (first.kind !== "reserved") return;
  expect(
    await publishSuggestion(
      fixture.controlDb,
      fixture.resolveTenant,
      first.reservation,
      {
        text: "Stale suggestion",
        dependencies: [{ ownerTenantId: "owner-a", memoryId: "memory-a" }],
      },
    ),
  ).toEqual({ kind: "stale" });
});

test("assignment revocation purges the shared publication", async () => {
  const fixture = await openFixture();
  const reserved = await reserveSuggestion(
    fixture.controlDb,
    "member-a",
    fixture.target,
  );
  if (reserved.kind !== "reserved") throw new Error("Suggestion not reserved");
  expect(
    await publishSuggestion(
      fixture.controlDb,
      fixture.resolveTenant,
      reserved.reservation,
      {
        text: "Synthetic shared suggestion",
        dependencies: [{ ownerTenantId: "owner-a", memoryId: "memory-a" }],
      },
    ),
  ).toEqual({ kind: "published" });
  await revokeAssignment(fixture.controlDb, "assignment-a");
  expect(
    await readSuggestion(
      fixture.controlDb,
      fixture.resolveTenant,
      "member-a",
      fixture.target,
    ),
  ).toEqual({ kind: "missing" });
  expect(
    await fixture.controlDb
      .selectFrom("suggestion_slot_generations")
      .select("generation")
      .where("group_id", "=", fixture.target.groupId)
      .where("target_key", "=", fixture.target.targetKey)
      .executeTakeFirst(),
  ).toEqual({ generation: reserved.reservation.generation });
});

test("a changed current source head makes the published evidence unavailable", async () => {
  const fixture = await openFixture();
  const reserved = await reserveSuggestion(
    fixture.controlDb,
    "member-a",
    fixture.target,
  );
  if (reserved.kind !== "reserved") throw new Error("Suggestion not reserved");
  expect(
    await publishSuggestion(
      fixture.controlDb,
      fixture.resolveTenant,
      reserved.reservation,
      {
        text: "Synthetic shared suggestion",
        dependencies: [{ ownerTenantId: "owner-a", memoryId: "memory-a" }],
      },
    ),
  ).toEqual({ kind: "published" });

  const messageKey = sourcePartKey(fixture.source);
  const parentKey = sourceParentKey(fixture.source);
  await fixture.ownerDb
    .insertInto("source_refs")
    .values({
      id: "source-ref-a-revised",
      message_key: messageKey,
      connection_id: "connection-a",
      network: "whatsapp",
      account_id: "account-a",
      realm_id: null,
      conversation_id: "chat-a",
      message_id: "message-a",
      revision_id: "source-revision-2",
      observed_at: "2026-09-29T00:02:00.000Z",
      parent_key: parentKey,
      part_present: 0,
      part_id: null,
      status: "present",
    })
    .execute();
  await fixture.ownerDb
    .updateTable("source_heads")
    .set({ current_source_ref_id: "source-ref-a-revised" })
    .where("message_key", "=", messageKey)
    .execute();
  await fixture.ownerDb
    .updateTable("source_parent_heads")
    .set({ generation: 2, revision_id: "source-revision-2" })
    .where("parent_key", "=", parentKey)
    .execute();

  expect(
    await readSuggestion(
      fixture.controlDb,
      fixture.resolveTenant,
      "member-a",
      fixture.target,
    ),
  ).toEqual({ kind: "unavailable" });
});

test("invalidated memory citations cannot back a previously published suggestion", async () => {
  const fixture = await openFixture();
  const reserved = await reserveSuggestion(
    fixture.controlDb,
    "member-a",
    fixture.target,
  );
  if (reserved.kind !== "reserved") throw new Error("Suggestion not reserved");
  expect(
    await publishSuggestion(
      fixture.controlDb,
      fixture.resolveTenant,
      reserved.reservation,
      {
        text: "Synthetic shared suggestion",
        dependencies: [{ ownerTenantId: "owner-a", memoryId: "memory-a" }],
      },
    ),
  ).toEqual({ kind: "published" });

  expect(
    await fixture.writer.invalidateSource(
      "source-ref-a",
      "source_edited",
      "2026-09-29T00:03:00.000Z",
    ),
  ).toBe(1);
  expect(
    await readSuggestion(
      fixture.controlDb,
      fixture.resolveTenant,
      "member-a",
      fixture.target,
    ),
  ).toEqual({ kind: "unavailable" });
});

test("legacy suggestion rows without publication metadata are cache misses", async () => {
  const fixture = await openFixture();
  await fixture.controlDb
    .insertInto("group_suggestions")
    .values({
      id: "legacy-suggestion",
      group_id: fixture.target.groupId,
      assignment_id: "assignment-a",
      target_key: fixture.target.targetKey,
      text: "Legacy row must not be served",
      assignment_epoch: 1,
    })
    .execute();
  expect(
    await readSuggestion(
      fixture.controlDb,
      fixture.resolveTenant,
      "member-a",
      fixture.target,
    ),
  ).toEqual({ kind: "missing" });
});

test("wrong tenant identity and wrong group cannot reserve or publish", async () => {
  const fixture = await openFixture();
  const wrongGroup = await reserveSuggestion(fixture.controlDb, "member-a", {
    ...fixture.target,
    groupId: "group-b",
  });
  expect(wrongGroup).toEqual({ kind: "not_authorized" });

  const directory = directories[0];
  if (directory === undefined) throw new Error("Fixture directory missing");
  const wrongDb = await openTenantDatabase(
    `file:${join(directory, "wrong-owner.db")}`,
  );
  tenantDatabases.push(wrongDb);
  await migrateTenant(wrongDb);
  await claimTenantIdentity(wrongDb, "different-owner", "wrong-db");
  const wrongIdentityResolver = async (
    ownerTenantId: r<string>,
    databaseName: r<string>,
  ): Promise<Kysely<TenantSchema>> => {
    expect(ownerTenantId).toBe("owner-a");
    expect(databaseName).toBe("owner-db");
    return wrongDb;
  };
  const reserved = await reserveSuggestion(
    fixture.controlDb,
    "member-a",
    fixture.target,
  );
  if (reserved.kind !== "reserved") throw new Error("Suggestion not reserved");
  expect(
    await publishSuggestion(
      fixture.controlDb,
      wrongIdentityResolver,
      reserved.reservation,
      {
        text: "Must not publish",
        dependencies: [{ ownerTenantId: "owner-a", memoryId: "memory-a" }],
      },
    ),
  ).toEqual({ kind: "unavailable" });
});
