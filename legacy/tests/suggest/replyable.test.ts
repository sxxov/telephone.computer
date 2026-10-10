import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Migrator, sql } from "kysely";
import {
  sourceParentKey,
  sourcePartKey,
  type SourceMessageRef,
} from "../../../packages/contracts/src/source.js";

import {
  listReplyable,
  recordReplyability,
} from "../../packages/suggest/src/replyable.js";
import { migrateTenant } from "../../packages/storage/src/migrate.js";
import { tenantFoundation } from "../../packages/storage/migrations/tenant/001-foundation.js";
import { tenantIdentityMigration } from "../../packages/storage/migrations/tenant/002-tenant-identity.js";
import { tenantReplyabilityMigration } from "../../packages/storage/migrations/tenant/003-replyability.js";
import { tenantSourceIdentityMigration } from "../../packages/storage/migrations/tenant/004-source-identity.js";
import { commitConditionalSourceChange } from "../../packages/storage/src/source-change.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
} from "../../packages/storage/src/tenant.js";

function fixtureMessageKey(messageId: r<string>): string {
  return sourcePartKey({
    chat: {
      network: "whatsapp",
      accountId: "account-a",
      conversationId: "chat-a",
    },
    messageId,
  });
}

function fixtureParentKey(messageId: r<string>): string {
  return sourceParentKey({
    chat: {
      network: "whatsapp",
      accountId: "account-a",
      conversationId: "chat-a",
    },
    messageId,
  });
}

test("positive replyability survives negative classifications and source revisions", async () => {
  const directory = mkdtempSync(join("/private/tmp", "telephone-replyable-"));
  const db = await openTenantDatabase(`file:${join(directory, "tenant.db")}`);
  try {
    await migrateTenant(db);
    await claimTenantIdentity(db, "tenant-a", "tenant-a-db");
    const timestamp = "2026-09-29T08:00:00.000Z";
    const sourceRefs = ["a", "b", "c"].map((id: r<string>) => {
      const source: SourceMessageRef = {
        chat: {
          network: "whatsapp",
          accountId: "account-a",
          conversationId: "chat-a",
        },
        messageId: id,
      };
      return {
        id,
        source,
        messageKey: sourcePartKey(source),
        parentKey: sourceParentKey(source),
      };
    });
    await db
      .insertInto("source_refs")
      .values([
        ...sourceRefs.map((row: r<(typeof sourceRefs)[number]>) => ({
          id: `source-${row.id}-1`,
          message_key: row.messageKey,
          connection_id: "connection-a",
          network: row.source.chat.network,
          account_id: row.source.chat.accountId,
          realm_id: null,
          conversation_id: row.source.chat.conversationId,
          message_id: row.source.messageId,
          revision_id: "revision-1",
          observed_at: timestamp,
          parent_key: row.parentKey,
          part_present: 0 as const,
          part_id: null,
          status: "present" as const,
        })),
      ])
      .execute();
    await db
      .insertInto("source_heads")
      .values([
        ...sourceRefs.map((row: r<(typeof sourceRefs)[number]>) => ({
          message_key: row.messageKey,
          current_source_ref_id: `source-${row.id}-1`,
        })),
      ])
      .execute();
    for (const { id, parentKey } of sourceRefs) {
      await sql`INSERT INTO source_parent_heads (parent_key, status, generation, revision_id, changed_at, original_message_at)
        VALUES (${parentKey}, 'active', 1, 'revision-1', ${timestamp}, ${timestamp})`.execute(
        db,
      );
    }
    for (const [sourceRefId, replyable] of [
      ["source-a-1", true],
      ["source-b-1", false],
      ["source-c-1", true],
    ] as const) {
      expect(
        await recordReplyability(
          db,
          { tenantId: "tenant-a", workerFence: 0 },
          {
            sourceRefId,
            classificationRevision: "classifier-v1",
            replyable,
          },
        ),
      ).toBe("recorded");
    }
    expect(
      await recordReplyability(
        db,
        { tenantId: "tenant-a", workerFence: 0 },
        {
          sourceRefId: "source-a-1",
          classificationRevision: "classifier-v2",
          replyable: false,
        },
      ),
    ).toBe("recorded");

    const chat = {
      network: "whatsapp" as const,
      accountId: "account-a",
      conversationId: "chat-a",
    };
    const first = await listReplyable(
      db,
      chat,
      "2026-09-29T00:00:00.000Z",
      "2026-09-30T00:00:00.000Z",
      1,
    );
    expect(
      first.messages.map(
        (message: r<(typeof first.messages)[number]>) => message.messageKey,
      ),
    ).toEqual([fixtureParentKey("c")]);
    expect(first.coverage).toBe("unknown");
    if (first.next === null) throw new Error("Next replyable cursor missing");
    const second = await listReplyable(
      db,
      chat,
      "2026-09-29T00:00:00.000Z",
      "2026-09-30T00:00:00.000Z",
      1,
      first.next,
    );
    expect(
      second.messages.map(
        (message: r<(typeof second.messages)[number]>) => message.messageKey,
      ),
    ).toEqual([fixtureParentKey("a")]);
    expect(second.next).toBeNull();
    await expect(
      listReplyable(
        db,
        { ...chat, conversationId: "chat-b" },
        "2026-09-29T00:00:00.000Z",
        "2026-09-30T00:00:00.000Z",
        1,
        first.next,
      ),
    ).rejects.toThrow("another query");

    const revisedSource = sourceRefs[0];
    if (revisedSource === undefined) throw new Error("Missing source fixture");
    await db
      .insertInto("source_refs")
      .values({
        id: "source-a-2",
        message_key: revisedSource.messageKey,
        connection_id: "connection-a",
        network: "whatsapp",
        account_id: "account-a",
        realm_id: null,
        conversation_id: "chat-a",
        message_id: revisedSource.source.messageId,
        revision_id: "revision-2",
        observed_at: timestamp,
        parent_key: revisedSource.parentKey,
        part_present: 0,
        part_id: null,
        status: "present",
      })
      .execute();
    await db
      .updateTable("source_heads")
      .set({ current_source_ref_id: "source-a-2" })
      .where("message_key", "=", revisedSource.messageKey)
      .execute();
    await db
      .updateTable("source_parent_heads")
      .set({ generation: 2, revision_id: "revision-2", changed_at: timestamp })
      .where("parent_key", "=", revisedSource.parentKey)
      .execute();
    expect(
      await recordReplyability(
        db,
        { tenantId: "tenant-a", workerFence: 0 },
        {
          sourceRefId: "source-a-1",
          classificationRevision: "late-v1",
          replyable: false,
        },
      ),
    ).toBe("stale_source");
    expect(
      await recordReplyability(
        db,
        { tenantId: "tenant-a", workerFence: 0 },
        {
          sourceRefId: "source-a-2",
          classificationRevision: "classifier-v3",
          replyable: false,
        },
      ),
    ).toBe("recorded");
    const current = await listReplyable(
      db,
      chat,
      "2026-09-29T00:00:00.000Z",
      "2026-09-30T00:00:00.000Z",
      10,
    );
    expect(
      current.messages.find(
        (message: r<(typeof current.messages)[number]>) =>
          message.messageKey === fixtureParentKey("a"),
      )?.sourceRefId,
    ).toBe("source-a-2");
    expect(current.messages).toHaveLength(2);
  } finally {
    await db.destroy();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("replyability writes require current tenant and worker admission", async () => {
  const directory = mkdtempSync(
    join("/private/tmp", "telephone-replyable-admission-"),
  );
  const db = await openTenantDatabase(`file:${join(directory, "tenant.db")}`);
  try {
    await migrateTenant(db);
    const source: SourceMessageRef = {
      chat: {
        network: "whatsapp",
        accountId: "account-a",
        conversationId: "chat-a",
      },
      messageId: "admission-message",
      revisionId: "revision-a",
    };
    const messageKey = sourcePartKey(source);
    const parentKey = sourceParentKey(source);
    const sourceTime = "2026-09-29T08:00:00.000Z";
    await db
      .insertInto("source_refs")
      .values({
        id: "admission-source-a",
        message_key: messageKey,
        connection_id: "connection-a",
        network: "whatsapp",
        account_id: "account-a",
        realm_id: null,
        conversation_id: "chat-a",
        message_id: source.messageId,
        revision_id: source.revisionId ?? null,
        observed_at: sourceTime,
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
        current_source_ref_id: "admission-source-a",
      })
      .execute();
    await sql`INSERT INTO source_parent_heads
      (parent_key, status, generation, revision_id, changed_at, original_message_at)
      VALUES (${parentKey}, 'active', 1, 'revision-a', ${sourceTime}, ${sourceTime})`.execute(
      db,
    );

    const classification = (revision: r<string>, replyable: r<boolean>) => ({
      sourceRefId: "admission-source-a",
      classificationRevision: revision,
      replyable,
    });
    const readState = () =>
      db
        .selectFrom("replyable_messages")
        .select([
          "replyable",
          "classification_revision",
          "classified_source_ref_id",
          "source_timestamp",
        ])
        .where("message_key", "=", parentKey)
        .executeTakeFirst();

    expect(
      await recordReplyability(
        db,
        { tenantId: "tenant-a", workerFence: 0 },
        classification("unclaimed-tenant", true),
      ),
    ).toBe("tenant_mismatch");
    expect(await readState()).toBeUndefined();
    await claimTenantIdentity(db, "tenant-a", "tenant-a-db");
    expect(
      await recordReplyability(
        db,
        { tenantId: "tenant-b", workerFence: 0 },
        classification("wrong-tenant", true),
      ),
    ).toBe("tenant_mismatch");
    expect(
      await recordReplyability(
        db,
        { tenantId: "tenant-a", workerFence: 1 },
        classification("wrong-fence", true),
      ),
    ).toBe("stale_fence");
    await expect(
      recordReplyability(
        db,
        { tenantId: "", workerFence: 0 },
        classification("invalid-tenant", true),
      ),
    ).rejects.toThrow();
    await expect(
      recordReplyability(
        db,
        { tenantId: "tenant-a", workerFence: -1 },
        classification("invalid-fence", true),
      ),
    ).rejects.toThrow("Invalid replyability worker fence");
    await expect(
      recordReplyability(
        db,
        { tenantId: "tenant-a", workerFence: Number.MAX_SAFE_INTEGER + 1 },
        classification("unsafe-fence", true),
      ),
    ).rejects.toThrow("Invalid replyability worker fence");
    await expect(
      Reflect.apply(recordReplyability, undefined, [
        db,
        { tenantId: "tenant-a" },
        classification("missing-fence", true),
      ]),
    ).rejects.toThrow("Invalid replyability worker fence");
    expect(await readState()).toBeUndefined();

    const mutableAdmission = { tenantId: "tenant-a", workerFence: 0 };
    const mutableClassification = classification("negative-v1", false);
    const recording = recordReplyability(
      db,
      mutableAdmission,
      mutableClassification,
    );
    mutableAdmission.tenantId = "tenant-b";
    mutableAdmission.workerFence = 1;
    mutableClassification.sourceRefId = "missing-source";
    mutableClassification.classificationRevision = "mutated-v1";
    mutableClassification.replyable = true;
    expect(await recording).toBe("recorded");
    const negative = await readState();
    expect(negative).toMatchObject({
      replyable: 0,
      classification_revision: "negative-v1",
      classified_source_ref_id: "admission-source-a",
      source_timestamp: sourceTime,
    });

    await db
      .updateTable("worker_fence")
      .set({ generation: 1 })
      .where("id", "=", 1)
      .execute();
    expect(
      await db
        .selectFrom("source_heads")
        .select("current_source_ref_id")
        .where("message_key", "=", messageKey)
        .executeTakeFirst(),
    ).toEqual({ current_source_ref_id: "admission-source-a" });
    expect(
      await recordReplyability(
        db,
        { tenantId: "tenant-a", workerFence: 0 },
        classification("stale-positive-v2", true),
      ),
    ).toBe("stale_fence");
    expect(await readState()).toEqual(negative);
    expect(
      await recordReplyability(
        db,
        { tenantId: "tenant-a", workerFence: 1 },
        classification("positive-v3", true),
      ),
    ).toBe("recorded");
    const positive = await readState();
    expect(positive).toMatchObject({
      replyable: 1,
      classification_revision: "positive-v3",
      classified_source_ref_id: "admission-source-a",
      source_timestamp: sourceTime,
    });
    expect(
      await recordReplyability(
        db,
        { tenantId: "tenant-b", workerFence: 1 },
        classification("wrong-tenant-v4", false),
      ),
    ).toBe("tenant_mismatch");
    expect(
      await recordReplyability(
        db,
        { tenantId: "tenant-a", workerFence: 0 },
        classification("stale-negative-v4", false),
      ),
    ).toBe("stale_fence");
    expect(await readState()).toEqual(positive);
    expect(
      await recordReplyability(
        db,
        { tenantId: "tenant-a", workerFence: 1 },
        classification("negative-v5", false),
      ),
    ).toBe("recorded");
    expect(await readState()).toMatchObject({
      replyable: 1,
      classification_revision: "negative-v5",
      classified_source_ref_id: "admission-source-a",
      source_timestamp: sourceTime,
    });
  } finally {
    await db.destroy();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("forward migration preserves a positive latch until trusted original time is bound", async () => {
  const directory = mkdtempSync(
    join("/private/tmp", "telephone-replyable-time-"),
  );
  const db = await openTenantDatabase(`file:${join(directory, "tenant.db")}`);
  try {
    const prior = await new Migrator({
      db,
      provider: {
        async getMigrations() {
          return {
            "001-foundation": tenantFoundation,
            "002-tenant-identity": tenantIdentityMigration,
            "003-replyability": tenantReplyabilityMigration,
            "004-source-identity": tenantSourceIdentityMigration,
          };
        },
      },
    }).migrateToLatest();
    if (prior.error !== undefined) throw prior.error;
    await claimTenantIdentity(db, "tenant-a", "tenant-a-db");
    const source: SourceMessageRef = {
      chat: {
        network: "whatsapp",
        accountId: "account-a",
        conversationId: "chat-a",
      },
      messageId: "legacy-message",
      revisionId: "revision-1",
    };
    const messageKey = sourcePartKey(source);
    const parentKey = sourceParentKey(source);
    const observedAt = "2026-09-30T10:00:00.000Z";
    const originalTime = "2026-09-28T23:30:00.000Z";
    await sql`INSERT INTO source_refs
      (id, message_key, parent_key, part_present, part_id, status,
        connection_id, network, account_id, realm_id, conversation_id,
        message_id, revision_id, observed_at)
      VALUES ('legacy-ref', ${messageKey}, ${parentKey}, 0, NULL, 'present',
        'connection-a', 'whatsapp', 'account-a', NULL, 'chat-a',
        'legacy-message', 'revision-1', ${observedAt})`.execute(db);
    await sql`INSERT INTO source_heads (message_key, current_source_ref_id)
      VALUES (${messageKey}, 'legacy-ref')`.execute(db);
    await sql`INSERT INTO source_parent_heads
      (parent_key, status, generation, revision_id, changed_at)
      VALUES (${parentKey}, 'active', 1, 'revision-1', ${observedAt})`.execute(
      db,
    );
    await sql`INSERT INTO replyable_messages
      (message_key, classified_source_ref_id, source_timestamp,
        classification_revision, replyable, classified_at)
      VALUES (${parentKey}, 'legacy-ref', ${observedAt},
        'legacy-classifier', 1, ${observedAt})`.execute(db);
    const priorPayload = JSON.stringify([
      "tenant-a",
      "connection-a",
      0,
      "upsert",
      parentKey,
      messageKey,
      "revision-1",
      "legacy-ref",
      0,
      null,
      observedAt,
    ]);
    await sql`INSERT INTO source_change_intents
      (id, parent_key, kind, operation_payload, result_ref_id,
        parent_generation, invalidated_memories, created_at)
      VALUES ('legacy-operation', ${parentKey}, 'upsert', ${priorPayload},
        'legacy-ref', 1, 0, ${observedAt})`.execute(db);

    await migrateTenant(db);
    expect(
      await commitConditionalSourceChange(db, {
        kind: "upsert",
        operationId: "legacy-operation",
        tenantId: "tenant-a",
        connectionId: "connection-a",
        workerFence: 0,
        source,
        sourceRefId: "legacy-ref",
        expectedParentGeneration: 0,
        expectedPartSourceRefId: null,
        observedAt,
        originalMessageAt: null,
      }),
    ).toMatchObject({ kind: "duplicate", parentGeneration: 1 });
    const chat = source.chat;
    const wrongDay = await listReplyable(
      db,
      chat,
      "2026-09-30T00:00:00.000Z",
      "2026-10-01T00:00:00.000Z",
      10,
    );
    expect(wrongDay.messages).toEqual([]);
    expect(wrongDay.coverage).toBe("unknown");
    expect(
      await recordReplyability(
        db,
        { tenantId: "tenant-a", workerFence: 0 },
        {
          sourceRefId: "legacy-ref",
          classificationRevision: "unverified-time",
          replyable: false,
        },
      ),
    ).toBe("source_time_unknown");
    expect(
      await db
        .selectFrom("replyable_messages")
        .select(["replyable", "classification_revision", "source_timestamp"])
        .where("message_key", "=", parentKey)
        .executeTakeFirst(),
    ).toEqual({
      replyable: 1,
      classification_revision: "legacy-classifier",
      source_timestamp: observedAt,
    });

    expect(
      await commitConditionalSourceChange(db, {
        kind: "upsert",
        operationId: "bind-original-time",
        tenantId: "tenant-a",
        connectionId: "connection-a",
        workerFence: 0,
        source: { ...source, revisionId: "revision-2" },
        sourceRefId: "current-ref",
        expectedParentGeneration: 1,
        expectedPartSourceRefId: "legacy-ref",
        observedAt,
        originalMessageAt: originalTime,
      }),
    ).toMatchObject({ kind: "committed", parentGeneration: 2 });
    expect(
      await db
        .selectFrom("replyable_messages")
        .select(["replyable", "classification_revision", "source_timestamp"])
        .where("message_key", "=", parentKey)
        .executeTakeFirst(),
    ).toEqual({
      replyable: 1,
      classification_revision: "legacy-classifier",
      source_timestamp: originalTime,
    });
    const correctDay = await listReplyable(
      db,
      chat,
      "2026-09-28T00:00:00.000Z",
      "2026-09-29T00:00:00.000Z",
      10,
    );
    expect(
      correctDay.messages.map(
        (item: r<(typeof correctDay.messages)[number]>) => item.messageKey,
      ),
    ).toEqual([parentKey]);
    expect(
      await recordReplyability(
        db,
        { tenantId: "tenant-a", workerFence: 0 },
        {
          sourceRefId: "legacy-ref",
          classificationRevision: "late-stale",
          replyable: false,
        },
      ),
    ).toBe("stale_source");
    expect(
      await recordReplyability(
        db,
        { tenantId: "tenant-a", workerFence: 0 },
        {
          sourceRefId: "current-ref",
          classificationRevision: "current-negative",
          replyable: false,
        },
      ),
    ).toBe("recorded");
    expect(
      await db
        .selectFrom("replyable_messages")
        .select("replyable")
        .where("message_key", "=", parentKey)
        .executeTakeFirst(),
    ).toEqual({ replyable: 1 });
  } finally {
    await db.destroy();
    rmSync(directory, { recursive: true, force: true });
  }
});
