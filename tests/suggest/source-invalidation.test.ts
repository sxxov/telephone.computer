import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { Kysely } from "kysely";

import {
  publishSuggestion,
  readSuggestion,
  reserveSuggestion,
  type ResolvedSuggestionTarget,
} from "../../packages/suggest/src/cache.js";
import {
  applyFencedSourceChange,
  prepareSourceCacheBarrier,
  settleSourceCacheBarrier,
} from "../../packages/suggest/src/source-invalidation.js";
import {
  canonicalChatKey,
  sourceParentKey,
  sourcePartKey,
  type SourceMessageRef,
} from "../../packages/contracts/src/source.js";
import {
  migrateControl,
  migrateTenant,
} from "../../packages/storage/src/migrate.js";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
  TenantWriter,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";
import {
  normalizeConditionalSourceChange,
  type ConditionalSourceChange,
} from "../../packages/storage/src/source-change.js";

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

interface Fixture {
  directory: string;
  control: Kysely<ControlSchema>;
  tenant: Kysely<TenantSchema>;
  writer: TenantWriter;
  change: Extract<ConditionalSourceChange, { kind: "upsert" }>;
  target: ResolvedSuggestionTarget;
  resolveTenant: (
    ownerTenantId: r<string>,
    databaseName: r<string>,
  ) => Promise<Kysely<TenantSchema>>;
}

async function openFixture(): Promise<Fixture> {
  const directory = mkdtempSync(
    join("/private/tmp", "telephone-source-barrier-"),
  );
  directories.push(directory);
  const control = await openControlDatabase(
    `file:${join(directory, "control.db")}`,
  );
  controlDatabases.push(control);
  await migrateControl(control);
  const tenant = await openTenantDatabase(
    `file:${join(directory, "owner.db")}`,
  );
  tenantDatabases.push(tenant);
  await migrateTenant(tenant);
  await claimTenantIdentity(tenant, "owner-a", "owner-db");
  const writer = new TenantWriter(tenant);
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
  const assignedChatKey = canonicalChatKey(source.chat);
  const changedAt = "2026-09-29T00:00:00.000Z";
  await tenant
    .insertInto("source_refs")
    .values({
      id: "source-ref-a",
      message_key: sourcePartKey(source),
      connection_id: "connection-a",
      network: "whatsapp",
      account_id: "account-a",
      realm_id: null,
      conversation_id: "chat-a",
      message_id: "message-a",
      revision_id: "source-revision-1",
      observed_at: changedAt,
      parent_key: sourceParentKey(source),
      part_present: 0,
      part_id: null,
      status: "present",
    })
    .execute();
  await tenant
    .insertInto("source_heads")
    .values({
      message_key: sourcePartKey(source),
      current_source_ref_id: "source-ref-a",
    })
    .execute();
  await tenant
    .insertInto("source_parent_heads")
    .values({
      parent_key: sourceParentKey(source),
      status: "active",
      generation: 1,
      revision_id: "source-revision-1",
      changed_at: changedAt,
      original_message_at: changedAt,
      original_message_at_exact: null,
    })
    .execute();
  expect(
    await writer.commitMemory({
      jobKey: "job-a",
      receiptId: "receipt-a",
      fundingGroupId: "group-active",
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

  await control
    .insertInto("tenants")
    .values({
      tenant_id: "owner-a",
      database_name: "owner-db",
      schema_version: 5,
      ready: 1,
      updated_at: changedAt,
    })
    .execute();
  await control
    .insertInto("paid_groups")
    .values([
      {
        id: "group-active",
        status: "active",
        name: "Active synthetic group",
        owner_tenant_id: "owner-a",
        access_revision: 0,
        created_at: changedAt,
      },
      {
        id: "group-paused",
        status: "paused",
        name: "Paused synthetic group",
        owner_tenant_id: "owner-a",
        access_revision: 0,
        created_at: changedAt,
      },
    ])
    .execute();
  await control
    .insertInto("pilot_creation_grants")
    .values([
      {
        id: "grant-active",
        tenant_id: "owner-a",
        issued_at: changedAt,
        consumed_group_id: "group-active",
      },
      {
        id: "grant-paused",
        tenant_id: "owner-a",
        issued_at: changedAt,
        consumed_group_id: "group-paused",
      },
    ])
    .execute();
  await control
    .insertInto("group_entitlements")
    .values([
      {
        group_id: "group-active",
        grant_id: "grant-active",
        active: 1,
        activated_at: changedAt,
      },
      {
        group_id: "group-paused",
        grant_id: "grant-paused",
        active: 0,
        activated_at: changedAt,
      },
    ])
    .execute();
  await control
    .insertInto("memberships")
    .values([
      {
        group_id: "group-active",
        tenant_id: "owner-a",
        active: 1,
        role: "owner",
      },
      {
        group_id: "group-active",
        tenant_id: "member-a",
        active: 1,
        role: "member",
      },
      {
        group_id: "group-paused",
        tenant_id: "owner-a",
        active: 1,
        role: "owner",
      },
    ])
    .execute();
  await control
    .insertInto("owner_chat_bindings")
    .values({
      owner_tenant_id: "owner-a",
      chat_key: assignedChatKey,
      network: "whatsapp",
      account_id: "account-a",
      realm_id: null,
      conversation_id: "chat-a",
    })
    .execute();
  await control
    .insertInto("chat_assignments")
    .values([
      {
        id: "assignment-active",
        group_id: "group-active",
        owner_tenant_id: "owner-a",
        chat_key: assignedChatKey,
        active: 1,
        epoch: 1,
      },
      {
        id: "assignment-paused",
        group_id: "group-paused",
        owner_tenant_id: "owner-a",
        chat_key: assignedChatKey,
        active: 1,
        epoch: 1,
      },
    ])
    .execute();

  const target: ResolvedSuggestionTarget = {
    groupId: "group-active",
    targetKey: "v1:whatsapp:shared-chat:message-a",
    mappings: [
      {
        ownerTenantId: "owner-a",
        chatKey: assignedChatKey,
        sourceRefId: "source-ref-a",
      },
    ],
    sourceRevision: "source-revision-1",
    contextRevision: "context-v1",
    memoryRevision: "memory-revision-1",
    modelRevision: "model-v1",
    promptRevision: "prompt-v1",
    replyLanguage: "en",
  };
  const change: Extract<ConditionalSourceChange, { kind: "upsert" }> = {
    kind: "upsert",
    operationId: "operation-a",
    tenantId: "owner-a",
    connectionId: "connection-a",
    workerFence: 0,
    source: { ...source, revisionId: "source-revision-2" },
    expectedParentGeneration: 1,
    expectedPartSourceRefId: "source-ref-a",
    sourceRefId: "source-ref-b",
    originalMessageAt: changedAt,
    observedAt: "2026-09-29T00:02:00.000Z",
  };
  return {
    directory,
    control,
    tenant,
    writer,
    change,
    target,
    resolveTenant: async (
      ownerTenantId: r<string>,
      databaseName: r<string>,
    ) => {
      if (ownerTenantId !== "owner-a" || databaseName !== "owner-db") {
        throw new Error("Unexpected synthetic tenant binding");
      }
      return tenant;
    },
  };
}

async function seedUnrelatedSuggestion(fixture: r<Fixture>): Promise<void> {
  const changedAt = "2026-09-29T00:00:00.000Z";
  const chatKey = canonicalChatKey({
    network: "whatsapp",
    accountId: "account-a",
    conversationId: "unrelated-chat",
  });
  await fixture.control
    .insertInto("paid_groups")
    .values({
      id: "group-unrelated",
      status: "active",
      name: "Unrelated synthetic group",
      owner_tenant_id: "owner-a",
      access_revision: 0,
      created_at: changedAt,
    })
    .execute();
  await fixture.control
    .insertInto("pilot_creation_grants")
    .values({
      id: "grant-unrelated",
      tenant_id: "owner-a",
      issued_at: changedAt,
      consumed_group_id: "group-unrelated",
    })
    .execute();
  await fixture.control
    .insertInto("group_entitlements")
    .values({
      group_id: "group-unrelated",
      grant_id: "grant-unrelated",
      active: 1,
      activated_at: changedAt,
    })
    .execute();
  await fixture.control
    .insertInto("memberships")
    .values({
      group_id: "group-unrelated",
      tenant_id: "owner-a",
      active: 1,
      role: "owner",
    })
    .execute();
  await fixture.control
    .insertInto("owner_chat_bindings")
    .values({
      owner_tenant_id: "owner-a",
      chat_key: chatKey,
      network: "whatsapp",
      account_id: "account-a",
      realm_id: null,
      conversation_id: "unrelated-chat",
    })
    .execute();
  await fixture.control
    .insertInto("chat_assignments")
    .values({
      id: "assignment-unrelated",
      group_id: "group-unrelated",
      owner_tenant_id: "owner-a",
      chat_key: chatKey,
      active: 1,
      epoch: 1,
    })
    .execute();
  await fixture.control
    .insertInto("group_suggestions")
    .values({
      id: "suggestion-unrelated",
      group_id: "group-unrelated",
      assignment_id: "assignment-unrelated",
      target_key: "v1:whatsapp:shared-chat:unrelated-message",
      text: "Unrelated suggestion remains",
      assignment_epoch: 1,
    })
    .execute();
  await fixture.control
    .insertInto("suggestion_publications")
    .values({
      suggestion_id: "suggestion-unrelated",
      slot_generation: 1,
      source_revision: "unrelated-source-revision",
      context_revision: "unrelated-context-revision",
      memory_revision: "unrelated-memory-revision",
      model_revision: "unrelated-model-revision",
      prompt_revision: "unrelated-prompt-revision",
      reply_language: "en",
    })
    .execute();
}

async function closeFixtureHandles(fixture: re<Fixture>): Promise<void> {
  await fixture.writer.close();
  await fixture.tenant.destroy();
  await fixture.control.destroy();
  tenantWriters.splice(tenantWriters.indexOf(fixture.writer), 1);
  tenantDatabases.splice(tenantDatabases.indexOf(fixture.tenant), 1);
  controlDatabases.splice(controlDatabases.indexOf(fixture.control), 1);
}

async function reopenFixtureDatabases(fixture: wr<Fixture>): Promise<void> {
  const control = await openControlDatabase(
    `file:${join(fixture.directory, "control.db")}`,
  );
  controlDatabases.push(control);
  await migrateControl(control);
  const tenant = await openTenantDatabase(
    `file:${join(fixture.directory, "owner.db")}`,
  );
  tenantDatabases.push(tenant);
  await migrateTenant(tenant);
  fixture.control = control;
  fixture.tenant = tenant;
  fixture.writer = new TenantWriter(tenant);
  tenantWriters.push(fixture.writer);
  fixture.resolveTenant = async (
    ownerTenantId: r<string>,
    databaseName: r<string>,
  ) => {
    if (ownerTenantId !== "owner-a" || databaseName !== "owner-db") {
      throw new Error("Unexpected synthetic tenant binding");
    }
    return fixture.tenant;
  };
}

async function setBarrierTerminalState(
  fixture: r<Fixture>,
  operationId: string,
  state: "settled" | "rejected",
): Promise<void> {
  await fixture.control
    .updateTable("source_cache_barriers")
    .set({ state, settled_at: "2026-10-02T00:00:00.000Z" })
    .where("owner_tenant_id", "=", "owner-a")
    .where("operation_id", "=", operationId)
    .execute();
}

async function insertContradictoryCommittedIntent(
  fixture: r<Fixture>,
  change: r<ConditionalSourceChange>,
): Promise<void> {
  const normalized = normalizeConditionalSourceChange(change);
  await fixture.tenant
    .insertInto("source_change_intents")
    .values({
      id: change.operationId,
      parent_key: normalized.parentKey,
      kind: change.kind,
      operation_payload: normalized.payload,
      original_message_at_exact: normalized.originalMessageAtExact,
      result_ref_id: null,
      parent_generation: change.expectedParentGeneration + 1,
      invalidated_memories: 0,
      created_at: normalized.observedAt,
      processed_at: null,
    })
    .execute();
}

test("source change barrier replays exactly, blocks cache, and settles on receipt", async () => {
  const fixture = await openFixture();
  const initial = await reserveSuggestion(
    fixture.control,
    "member-a",
    fixture.target,
  );
  if (initial.kind !== "reserved") throw new Error("Suggestion not reserved");
  expect(
    await publishSuggestion(
      fixture.control,
      fixture.resolveTenant,
      initial.reservation,
      {
        text: "Pre-change suggestion",
        dependencies: [{ ownerTenantId: "owner-a", memoryId: "memory-a" }],
      },
    ),
  ).toEqual({ kind: "published" });

  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change,
    ),
  ).toEqual({ kind: "prepared" });
  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change,
    ),
  ).toEqual({ kind: "prepared" });
  expect(
    await prepareSourceCacheBarrier(fixture.control, fixture.tenant, {
      ...fixture.change,
      sourceRefId: "different-result-ref",
    }),
  ).toEqual({ kind: "operation_conflict" });
  expect(
    await prepareSourceCacheBarrier(fixture.control, fixture.tenant, {
      ...fixture.change,
      operationId: "operation-b",
    }),
  ).toEqual({ kind: "busy" });

  const pendingReservation = await reserveSuggestion(
    fixture.control,
    "member-a",
    fixture.target,
  );
  expect(pendingReservation).toEqual({ kind: "unavailable" });
  expect(
    await publishSuggestion(
      fixture.control,
      fixture.resolveTenant,
      initial.reservation,
      {
        text: "Must not republish while pending",
        dependencies: [{ ownerTenantId: "owner-a", memoryId: "memory-a" }],
      },
    ),
  ).toEqual({ kind: "unavailable" });
  expect(
    await readSuggestion(
      fixture.control,
      fixture.resolveTenant,
      "member-a",
      fixture.target,
    ),
  ).toEqual({ kind: "unavailable" });
  expect(
    await fixture.control
      .selectFrom("group_suggestions")
      .select("id")
      .where("group_id", "=", "group-active")
      .execute(),
  ).toEqual([]);
  expect(
    await fixture.control
      .selectFrom("paid_groups")
      .select(["id", "access_revision"])
      .orderBy("id")
      .execute(),
  ).toEqual([
    { id: "group-active", access_revision: 1 },
    { id: "group-paused", access_revision: 1 },
  ]);

  expect(
    await settleSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change.tenantId,
      fixture.change.operationId,
    ),
  ).toEqual({ kind: "receipt_missing" });
  expect(
    await reserveSuggestion(fixture.control, "member-a", fixture.target),
  ).toEqual({ kind: "unavailable" });
  expect(
    await readSuggestion(
      fixture.control,
      fixture.resolveTenant,
      "member-a",
      fixture.target,
    ),
  ).toEqual({ kind: "unavailable" });
  expect(
    await applyFencedSourceChange(
      fixture.control,
      fixture.tenant,
      fixture.writer,
      fixture.change,
    ),
  ).toEqual({ kind: "settled" });
  expect(
    await settleSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change.tenantId,
      fixture.change.operationId,
    ),
  ).toEqual({ kind: "settled" });
  expect(
    await readSuggestion(
      fixture.control,
      fixture.resolveTenant,
      "member-a",
      fixture.target,
    ),
  ).toEqual({ kind: "missing" });
});

test("prepared barrier replay rejects different nanoseconds in the same millisecond", async () => {
  const fixture = await openFixture();
  const exactChange = {
    ...fixture.change,
    originalMessageAt: "2026-09-29T00:00:00.123456789Z",
  };
  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      exactChange,
    ),
  ).toEqual({ kind: "prepared" });
  expect(
    await prepareSourceCacheBarrier(fixture.control, fixture.tenant, {
      ...exactChange,
      originalMessageAt: "2026-09-29T00:00:00.123456780Z",
    }),
  ).toEqual({ kind: "operation_conflict" });
});

test("settled source change replay rejects different nanoseconds in the same millisecond", async () => {
  const fixture = await openFixture();
  const exactChange = {
    ...fixture.change,
    originalMessageAt: "2026-09-29T00:00:00.123456789Z",
  };
  await fixture.tenant
    .updateTable("source_parent_heads")
    .set({ original_message_at: "2026-09-29T00:00:00.123Z" })
    .where("parent_key", "=", sourceParentKey(exactChange.source))
    .execute();

  expect(
    await applyFencedSourceChange(
      fixture.control,
      fixture.tenant,
      fixture.writer,
      exactChange,
    ),
  ).toEqual({ kind: "settled" });
  expect(
    await applyFencedSourceChange(
      fixture.control,
      fixture.tenant,
      fixture.writer,
      {
        ...exactChange,
        originalMessageAt: "2026-09-29T00:00:00.123456780Z",
      },
    ),
  ).toEqual({ kind: "operation_conflict" });
  expect(
    await fixture.control
      .selectFrom("paid_groups")
      .select(["id", "access_revision"])
      .orderBy("id")
      .execute(),
  ).toEqual([
    { id: "group-active", access_revision: 1 },
    { id: "group-paused", access_revision: 1 },
  ]);
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select(["state", "original_message_at_exact"])
      .where("owner_tenant_id", "=", exactChange.tenantId)
      .where("operation_id", "=", exactChange.operationId)
      .executeTakeFirst(),
  ).toMatchObject({ state: "settled" });
});

test("settlement rejects a receipt with different exact time and keeps the barrier pending", async () => {
  const fixture = await openFixture();
  const barrierChange = {
    ...fixture.change,
    originalMessageAt: "2026-09-29T00:00:00.123456789Z",
  };
  await fixture.tenant
    .updateTable("source_parent_heads")
    .set({ original_message_at: "2026-09-29T00:00:00.123Z" })
    .where("parent_key", "=", sourceParentKey(barrierChange.source))
    .execute();
  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      barrierChange,
    ),
  ).toEqual({ kind: "prepared" });
  expect(
    await fixture.writer.commitSourceChange({
      ...barrierChange,
      originalMessageAt: "2026-09-29T00:00:00.123456780Z",
    }),
  ).toMatchObject({ kind: "committed" });

  expect(
    await settleSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      barrierChange.tenantId,
      barrierChange.operationId,
    ),
  ).toEqual({ kind: "operation_conflict" });
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select(["state", "original_message_at_exact"])
      .where("owner_tenant_id", "=", barrierChange.tenantId)
      .where("operation_id", "=", barrierChange.operationId)
      .executeTakeFirst(),
  ).toEqual({
    state: "pending",
    original_message_at_exact: "2026-09-29T00:00:00.123456789Z",
  });
  expect(
    await fixture.control
      .selectFrom("paid_groups")
      .select(["id", "access_revision"])
      .orderBy("id")
      .execute(),
  ).toEqual([
    { id: "group-active", access_revision: 1 },
    { id: "group-paused", access_revision: 1 },
  ]);
  expect(
    await fixture.control
      .selectFrom("group_suggestions")
      .select("id")
      .where("group_id", "=", "group-active")
      .execute(),
  ).toEqual([]);
});

test("strict replay rejects a legacy prepared barrier with unknown exact time", async () => {
  const fixture = await openFixture();
  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change,
    ),
  ).toEqual({ kind: "prepared" });
  await fixture.control
    .updateTable("source_cache_barriers")
    .set({ original_message_at_exact: null })
    .where("owner_tenant_id", "=", fixture.change.tenantId)
    .where("operation_id", "=", fixture.change.operationId)
    .execute();

  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change,
    ),
  ).toEqual({ kind: "operation_conflict" });
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select(["state", "original_message_at_exact"])
      .where("owner_tenant_id", "=", fixture.change.tenantId)
      .where("operation_id", "=", fixture.change.operationId)
      .executeTakeFirst(),
  ).toEqual({ state: "pending", original_message_at_exact: null });
});

test("settled barrier replay checks exact time before the settled return", async () => {
  const fixture = await openFixture();
  const exactChange = {
    ...fixture.change,
    originalMessageAt: "2026-09-29T00:00:00.123456789Z",
  };
  await fixture.tenant
    .updateTable("source_parent_heads")
    .set({ original_message_at: "2026-09-29T00:00:00.123Z" })
    .where("parent_key", "=", sourceParentKey(exactChange.source))
    .execute();
  expect(
    await applyFencedSourceChange(
      fixture.control,
      fixture.tenant,
      fixture.writer,
      exactChange,
    ),
  ).toEqual({ kind: "settled" });
  await fixture.control
    .updateTable("source_cache_barriers")
    .set({ original_message_at_exact: null })
    .where("owner_tenant_id", "=", exactChange.tenantId)
    .where("operation_id", "=", exactChange.operationId)
    .execute();

  expect(
    await settleSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      exactChange.tenantId,
      exactChange.operationId,
    ),
  ).toEqual({ kind: "operation_conflict" });
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select(["state", "original_message_at_exact"])
      .where("owner_tenant_id", "=", exactChange.tenantId)
      .where("operation_id", "=", exactChange.operationId)
      .executeTakeFirst(),
  ).toEqual({ state: "settled", original_message_at_exact: null });
});

test("strict replay rejects a settled legacy barrier with unknown exact time", async () => {
  const fixture = await openFixture();
  expect(
    await applyFencedSourceChange(
      fixture.control,
      fixture.tenant,
      fixture.writer,
      fixture.change,
    ),
  ).toEqual({ kind: "settled" });
  await fixture.control
    .updateTable("source_cache_barriers")
    .set({ original_message_at_exact: null })
    .where("owner_tenant_id", "=", fixture.change.tenantId)
    .where("operation_id", "=", fixture.change.operationId)
    .execute();

  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change,
    ),
  ).toEqual({ kind: "operation_conflict" });
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select(["state", "original_message_at_exact"])
      .where("owner_tenant_id", "=", fixture.change.tenantId)
      .where("operation_id", "=", fixture.change.operationId)
      .executeTakeFirst(),
  ).toEqual({ state: "settled", original_message_at_exact: null });
});

test("NULL exact receipt and barrier settle without promoting legacy time", async () => {
  const fixture = await openFixture();
  const legacyChange = { ...fixture.change, originalMessageAt: null };

  expect(
    await applyFencedSourceChange(
      fixture.control,
      fixture.tenant,
      fixture.writer,
      legacyChange,
    ),
  ).toEqual({ kind: "settled" });
  expect(
    await fixture.tenant
      .selectFrom("source_change_intents")
      .select("original_message_at_exact")
      .where("id", "=", legacyChange.operationId)
      .executeTakeFirst(),
  ).toEqual({ original_message_at_exact: null });
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select(["state", "original_message_at_exact"])
      .where("owner_tenant_id", "=", legacyChange.tenantId)
      .where("operation_id", "=", legacyChange.operationId)
      .executeTakeFirst(),
  ).toEqual({ state: "settled", original_message_at_exact: null });
  expect(
    await fixture.tenant
      .selectFrom("source_parent_heads")
      .select(["original_message_at", "original_message_at_exact"])
      .where("parent_key", "=", sourceParentKey(legacyChange.source))
      .executeTakeFirst(),
  ).toEqual({
    original_message_at: "2026-09-29T00:00:00.000Z",
    original_message_at_exact: null,
  });
});

test("tenant receipt without a control barrier remains a legacy operation", async () => {
  const fixture = await openFixture();
  expect(await fixture.writer.commitSourceChange(fixture.change)).toMatchObject(
    { kind: "committed" },
  );

  expect(
    await applyFencedSourceChange(
      fixture.control,
      fixture.tenant,
      fixture.writer,
      fixture.change,
    ),
  ).toEqual({ kind: "legacy_operation" });
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select("operation_id")
      .where("owner_tenant_id", "=", fixture.change.tenantId)
      .execute(),
  ).toEqual([]);
});

test("caller mutation cannot split source barrier and tenant receipt", async () => {
  const fixture = await openFixture();
  const expected = structuredClone(fixture.change);
  const expectedPayload = normalizeConditionalSourceChange(expected).payload;
  const input = structuredClone(expected);

  const application = applyFencedSourceChange(
    fixture.control,
    fixture.tenant,
    fixture.writer,
    input,
  );
  Object.assign(input, {
    kind: "delete_message",
    operationId: "foreign-operation",
    tenantId: "foreign-owner",
    connectionId: "foreign-connection",
    workerFence: 99,
    expectedParentGeneration: 99,
  });
  Object.assign(input.source.chat, {
    accountId: "foreign-account",
    conversationId: "foreign-chat",
  });
  Object.assign(input.source, {
    messageId: "foreign-message",
    revisionId: "foreign-revision",
  });

  expect(await application).toEqual({ kind: "settled" });
  expect(fixture.change).toEqual(expected);
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select([
        "owner_tenant_id",
        "operation_id",
        "chat_key",
        "operation_payload",
        "original_message_at_exact",
        "state",
      ])
      .execute(),
  ).toEqual([
    {
      owner_tenant_id: expected.tenantId,
      operation_id: expected.operationId,
      chat_key: normalizeConditionalSourceChange(expected).chatKey,
      operation_payload: expectedPayload,
      original_message_at_exact: "2026-09-29T00:00:00.000000000Z",
      state: "settled",
    },
  ]);
  expect(
    await fixture.tenant
      .selectFrom("source_change_intents")
      .select([
        "id",
        "operation_payload",
        "original_message_at_exact",
        "result_ref_id",
        "parent_generation",
      ])
      .execute(),
  ).toEqual([
    {
      id: expected.operationId,
      operation_payload: expectedPayload,
      original_message_at_exact: "2026-09-29T00:00:00.000000000Z",
      result_ref_id: expected.sourceRefId,
      parent_generation: 2,
    },
  ]);
  expect(
    await fixture.tenant
      .selectFrom("source_refs")
      .select([
        "id",
        "account_id",
        "conversation_id",
        "message_id",
        "revision_id",
      ])
      .orderBy("id")
      .execute(),
  ).toEqual([
    {
      id: "source-ref-a",
      account_id: expected.source.chat.accountId,
      conversation_id: expected.source.chat.conversationId,
      message_id: expected.source.messageId,
      revision_id: "source-revision-1",
    },
    {
      id: expected.sourceRefId,
      account_id: expected.source.chat.accountId,
      conversation_id: expected.source.chat.conversationId,
      message_id: expected.source.messageId,
      revision_id: expected.source.revisionId ?? null,
    },
  ]);
  expect(
    await fixture.tenant
      .selectFrom("source_parent_heads")
      .select([
        "parent_key",
        "generation",
        "revision_id",
        "original_message_at_exact",
      ])
      .execute(),
  ).toEqual([
    {
      parent_key: normalizeConditionalSourceChange(expected).parentKey,
      generation: 2,
      revision_id: expected.source.revisionId ?? null,
      original_message_at_exact: "2026-09-29T00:00:00.000000000Z",
    },
  ]);
  expect(
    await applyFencedSourceChange(
      fixture.control,
      fixture.tenant,
      fixture.writer,
      expected,
    ),
  ).toEqual({ kind: "settled" });
  expect(
    await fixture.tenant
      .selectFrom("source_change_intents")
      .select(["id", "operation_payload"])
      .execute(),
  ).toEqual([{ id: expected.operationId, operation_payload: expectedPayload }]);
});

test("future-generation tenant source CAS leaves the barrier pending", async () => {
  const fixture = await openFixture();
  const futureChange: ConditionalSourceChange = {
    ...fixture.change,
    expectedParentGeneration: 2,
  };
  expect(
    await applyFencedSourceChange(
      fixture.control,
      fixture.tenant,
      fixture.writer,
      futureChange,
    ),
  ).toEqual({ kind: "pending", source: { kind: "head_conflict" } });
  expect(
    await settleSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      futureChange.tenantId,
      futureChange.operationId,
    ),
  ).toEqual({ kind: "receipt_missing" });
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select("state")
      .where("owner_tenant_id", "=", futureChange.tenantId)
      .where("operation_id", "=", futureChange.operationId)
      .executeTakeFirst(),
  ).toEqual({ state: "pending" });
  expect(
    await fixture.tenant
      .selectFrom("source_change_rejections")
      .select("id")
      .execute(),
  ).toEqual([]);
  expect(
    await reserveSuggestion(fixture.control, "member-a", fixture.target),
  ).toEqual({ kind: "unavailable" });
  expect(
    await readSuggestion(
      fixture.control,
      fixture.resolveTenant,
      "member-a",
      fixture.target,
    ),
  ).toEqual({ kind: "unavailable" });
});

test("permanent stale parent CAS is durably rejected after cache invalidation", async () => {
  const fixture = await openFixture();
  await seedUnrelatedSuggestion(fixture);
  const initial = await reserveSuggestion(
    fixture.control,
    "member-a",
    fixture.target,
  );
  if (initial.kind !== "reserved") throw new Error("Suggestion not reserved");
  expect(
    await publishSuggestion(
      fixture.control,
      fixture.resolveTenant,
      initial.reservation,
      {
        text: "Must be purged before rejection recovery",
        dependencies: [{ ownerTenantId: "owner-a", memoryId: "memory-a" }],
      },
    ),
  ).toEqual({ kind: "published" });

  const staleChange: ConditionalSourceChange = {
    ...fixture.change,
    expectedParentGeneration: 0,
  };
  const beforeHeads = await fixture.tenant
    .selectFrom("source_parent_heads")
    .select(["parent_key", "generation", "status", "revision_id"])
    .execute();
  const result = await applyFencedSourceChange(
    fixture.control,
    fixture.tenant,
    fixture.writer,
    staleChange,
  );

  expect(
    await fixture.tenant
      .selectFrom("source_parent_heads")
      .select(["parent_key", "generation", "status", "revision_id"])
      .execute(),
  ).toEqual(beforeHeads);
  expect(
    await fixture.tenant
      .selectFrom("source_change_intents")
      .select("id")
      .execute(),
  ).toEqual([]);
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select("state")
      .where("owner_tenant_id", "=", staleChange.tenantId)
      .where("operation_id", "=", staleChange.operationId)
      .executeTakeFirst(),
  ).toEqual({ state: "rejected" });
  expect(
    await fixture.control
      .selectFrom("paid_groups")
      .select(["id", "access_revision"])
      .orderBy("id")
      .execute(),
  ).toEqual([
    { id: "group-active", access_revision: 1 },
    { id: "group-paused", access_revision: 1 },
    { id: "group-unrelated", access_revision: 0 },
  ]);
  expect(
    await fixture.control
      .selectFrom("group_suggestions")
      .select("id")
      .where("group_id", "=", "group-active")
      .execute(),
  ).toEqual([]);
  expect(
    await fixture.control
      .selectFrom("group_suggestions")
      .select(["id", "group_id", "text"])
      .execute(),
  ).toEqual([
    {
      id: "suggestion-unrelated",
      group_id: "group-unrelated",
      text: "Unrelated suggestion remains",
    },
  ]);
  expect(
    await fixture.tenant
      .selectFrom("source_change_rejections")
      .select([
        "id",
        "operation_payload",
        "original_message_at_exact",
        "reason",
      ])
      .execute(),
  ).toEqual([
    {
      id: staleChange.operationId,
      operation_payload: normalizeConditionalSourceChange(staleChange).payload,
      original_message_at_exact: "2026-09-29T00:00:00.000000000Z",
      reason: "head_conflict",
    },
  ]);
  expect(result).toEqual({ kind: "rejected" });
  expect(
    await readSuggestion(
      fixture.control,
      fixture.resolveTenant,
      "member-a",
      fixture.target,
    ),
  ).toEqual({ kind: "missing" });
  const staleReservation = await reserveSuggestion(
    fixture.control,
    "member-a",
    fixture.target,
  );
  if (staleReservation.kind !== "reserved") {
    throw new Error("Rejected barrier did not release the suggestion slot");
  }

  expect(
    await applyFencedSourceChange(
      fixture.control,
      fixture.tenant,
      fixture.writer,
      staleChange,
    ),
  ).toEqual({ kind: "rejected" });
  expect(
    await prepareSourceCacheBarrier(fixture.control, fixture.tenant, {
      ...staleChange,
      sourceRefId: "changed-source-ref",
    }),
  ).toEqual({ kind: "operation_conflict" });
  const changedExactTime: ConditionalSourceChange = {
    ...staleChange,
    originalMessageAt: "2026-09-29T00:00:00.000000001Z",
  };
  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      changedExactTime,
    ),
  ).toEqual({ kind: "operation_conflict" });
  expect(
    await applyFencedSourceChange(
      fixture.control,
      fixture.tenant,
      fixture.writer,
      changedExactTime,
    ),
  ).toEqual({ kind: "operation_conflict" });
  expect(
    await applyFencedSourceChange(
      fixture.control,
      fixture.tenant,
      fixture.writer,
      { ...staleChange, sourceRefId: "another-changed-source-ref" },
    ),
  ).toEqual({ kind: "operation_conflict" });

  await closeFixtureHandles(fixture);
  await reopenFixtureDatabases(fixture);
  expect(
    await settleSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      staleChange.tenantId,
      staleChange.operationId,
    ),
  ).toEqual({ kind: "rejected" });
  expect(
    await applyFencedSourceChange(
      fixture.control,
      fixture.tenant,
      fixture.writer,
      staleChange,
    ),
  ).toEqual({ kind: "rejected" });

  const freshChange: ConditionalSourceChange = {
    ...fixture.change,
    operationId: "operation-after-rejection",
    expectedParentGeneration: 1,
    sourceRefId: "source-ref-c",
    source: { ...fixture.change.source, revisionId: "source-revision-3" },
  };
  expect(
    await applyFencedSourceChange(
      fixture.control,
      fixture.tenant,
      fixture.writer,
      freshChange,
    ),
  ).toEqual({ kind: "settled" });
  expect(
    await publishSuggestion(
      fixture.control,
      fixture.resolveTenant,
      staleReservation.reservation,
      {
        text: "Stale source snapshot must stay unpublished",
        dependencies: [{ ownerTenantId: "owner-a", memoryId: "memory-a" }],
      },
    ),
  ).toEqual({ kind: "unavailable" });
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select(["operation_id", "state"])
      .where("owner_tenant_id", "=", staleChange.tenantId)
      .orderBy("operation_id")
      .execute(),
  ).toEqual([
    { operation_id: staleChange.operationId, state: "rejected" },
    { operation_id: freshChange.operationId, state: "settled" },
  ]);
  expect(
    await fixture.control
      .selectFrom("group_suggestions")
      .select("id")
      .execute(),
  ).toEqual(["suggestion-unrelated"].map((id) => ({ id })));
});

test("receipt-present pending barrier reconciles after tenant writer restart", async () => {
  const fixture = await openFixture();
  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change,
    ),
  ).toEqual({ kind: "prepared" });
  expect(await fixture.writer.commitSourceChange(fixture.change)).toMatchObject(
    {
      kind: "committed",
      sourceRefId: "source-ref-b",
    },
  );

  await fixture.writer.close();
  await fixture.tenant.destroy();
  await fixture.control.destroy();
  tenantWriters.splice(tenantWriters.indexOf(fixture.writer), 1);
  tenantDatabases.splice(tenantDatabases.indexOf(fixture.tenant), 1);
  controlDatabases.splice(controlDatabases.indexOf(fixture.control), 1);
  const control = await openControlDatabase(
    `file:${join(fixture.directory, "control.db")}`,
  );
  controlDatabases.push(control);
  await migrateControl(control);
  const tenant = await openTenantDatabase(
    `file:${join(fixture.directory, "owner.db")}`,
  );
  tenantDatabases.push(tenant);
  await migrateTenant(tenant);

  expect(
    await control
      .selectFrom("source_cache_barriers")
      .select("state")
      .where("owner_tenant_id", "=", fixture.change.tenantId)
      .where("operation_id", "=", fixture.change.operationId)
      .executeTakeFirst(),
  ).toEqual({ state: "pending" });
  expect(
    await settleSourceCacheBarrier(
      control,
      tenant,
      fixture.change.tenantId,
      fixture.change.operationId,
    ),
  ).toEqual({ kind: "settled" });
  expect(
    await settleSourceCacheBarrier(
      control,
      tenant,
      fixture.change.tenantId,
      fixture.change.operationId,
    ),
  ).toEqual({ kind: "settled" });
  expect(
    await control
      .selectFrom("source_cache_barriers")
      .select(["state", "settled_at"])
      .where("owner_tenant_id", "=", fixture.change.tenantId)
      .where("operation_id", "=", fixture.change.operationId)
      .executeTakeFirst(),
  ).toMatchObject({ state: "settled" });
});

test("rejected tenant CAS reconciles after both database handles restart", async () => {
  const fixture = await openFixture();
  const staleChange: ConditionalSourceChange = {
    ...fixture.change,
    expectedParentGeneration: 0,
  };
  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      staleChange,
    ),
  ).toEqual({ kind: "prepared" });
  expect(await fixture.writer.commitSourceChange(staleChange)).toEqual({
    kind: "head_conflict",
  });
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select("state")
      .where("owner_tenant_id", "=", staleChange.tenantId)
      .where("operation_id", "=", staleChange.operationId)
      .executeTakeFirst(),
  ).toEqual({ state: "pending" });
  expect(
    await fixture.tenant
      .selectFrom("source_change_rejections")
      .select("id")
      .where("id", "=", staleChange.operationId)
      .execute(),
  ).toEqual([{ id: staleChange.operationId }]);

  await closeFixtureHandles(fixture);
  await reopenFixtureDatabases(fixture);
  expect(
    await settleSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      staleChange.tenantId,
      staleChange.operationId,
    ),
  ).toEqual({ kind: "rejected" });
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select("state")
      .where("owner_tenant_id", "=", staleChange.tenantId)
      .where("operation_id", "=", staleChange.operationId)
      .executeTakeFirst(),
  ).toEqual({ state: "rejected" });
});

test("crash before tenant source decision leaves the prepared barrier pending", async () => {
  const fixture = await openFixture();
  const futureChange: ConditionalSourceChange = {
    ...fixture.change,
    expectedParentGeneration: 2,
  };
  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      futureChange,
    ),
  ).toEqual({ kind: "prepared" });
  await closeFixtureHandles(fixture);
  await reopenFixtureDatabases(fixture);

  expect(
    await settleSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      futureChange.tenantId,
      futureChange.operationId,
    ),
  ).toEqual({ kind: "receipt_missing" });
  expect(
    await applyFencedSourceChange(
      fixture.control,
      fixture.tenant,
      fixture.writer,
      futureChange,
    ),
  ).toEqual({ kind: "pending", source: { kind: "head_conflict" } });
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select("state")
      .where("owner_tenant_id", "=", futureChange.tenantId)
      .where("operation_id", "=", futureChange.operationId)
      .executeTakeFirst(),
  ).toEqual({ state: "pending" });
  expect(
    await fixture.tenant
      .selectFrom("source_change_rejections")
      .select("id")
      .where("id", "=", futureChange.operationId)
      .execute(),
  ).toEqual([]);
});

const terminalBarrierIntegrityCases = [
  {
    name: "settled_without_receipt",
    outcome: "none",
    state: "settled",
    expected: "receipt_missing",
  },
  {
    name: "rejected_without_receipt",
    outcome: "none",
    state: "rejected",
    expected: "receipt_missing",
  },
  {
    name: "settled_with_both_receipts",
    outcome: "both",
    state: "settled",
    expected: "operation_conflict",
  },
  {
    name: "rejected_with_both_receipts",
    outcome: "both",
    state: "rejected",
    expected: "operation_conflict",
  },
  {
    name: "settled_with_only_rejection",
    outcome: "rejected",
    state: "settled",
    expected: "operation_conflict",
  },
  {
    name: "rejected_with_only_commit",
    outcome: "committed",
    state: "rejected",
    expected: "operation_conflict",
  },
  {
    name: "rejected_with_payload_mismatch",
    outcome: "rejected_payload_mismatch",
    state: "rejected",
    expected: "operation_conflict",
  },
  {
    name: "rejected_with_null_exact_mismatch",
    outcome: "rejected_null_exact",
    state: "rejected",
    expected: "operation_conflict",
  },
  {
    name: "settled_with_payload_mismatch",
    outcome: "committed_payload_mismatch",
    state: "settled",
    expected: "operation_conflict",
  },
  {
    name: "settled_with_null_exact_mismatch",
    outcome: "committed_null_exact",
    state: "settled",
    expected: "operation_conflict",
  },
] as const;

for (const scenario of terminalBarrierIntegrityCases) {
  test(`terminal barrier integrity: ${scenario.name}`, async () => {
    const fixture = await openFixture();
    const change: ConditionalSourceChange =
      scenario.outcome === "committed" ||
      scenario.outcome === "committed_payload_mismatch" ||
      scenario.outcome === "committed_null_exact"
        ? fixture.change
        : { ...fixture.change, expectedParentGeneration: 0 };
    expect(
      await prepareSourceCacheBarrier(fixture.control, fixture.tenant, change),
    ).toEqual({ kind: "prepared" });

    if (
      scenario.outcome === "committed" ||
      scenario.outcome === "committed_payload_mismatch" ||
      scenario.outcome === "committed_null_exact"
    ) {
      expect(await fixture.writer.commitSourceChange(change)).toMatchObject({
        kind: "committed",
      });
    } else if (scenario.outcome !== "none") {
      expect(await fixture.writer.commitSourceChange(change)).toEqual({
        kind: "head_conflict",
      });
      if (scenario.outcome === "both") {
        await insertContradictoryCommittedIntent(fixture, change);
      }
      if (scenario.outcome === "rejected_payload_mismatch") {
        await fixture.tenant
          .updateTable("source_change_rejections")
          .set({ operation_payload: "mismatched-payload" })
          .where("id", "=", change.operationId)
          .execute();
      }
      if (scenario.outcome === "rejected_null_exact") {
        await fixture.tenant
          .updateTable("source_change_rejections")
          .set({ original_message_at_exact: null })
          .where("id", "=", change.operationId)
          .execute();
      }
    }
    if (scenario.outcome === "committed_payload_mismatch") {
      await fixture.tenant
        .updateTable("source_change_intents")
        .set({ operation_payload: "mismatched-payload" })
        .where("id", "=", change.operationId)
        .execute();
    }
    if (scenario.outcome === "committed_null_exact") {
      await fixture.tenant
        .updateTable("source_change_intents")
        .set({ original_message_at_exact: null })
        .where("id", "=", change.operationId)
        .execute();
    }
    await setBarrierTerminalState(fixture, change.operationId, scenario.state);
    const expected = { kind: scenario.expected };
    expect(
      await prepareSourceCacheBarrier(fixture.control, fixture.tenant, change),
    ).toEqual(expected);
    expect(
      await applyFencedSourceChange(
        fixture.control,
        fixture.tenant,
        fixture.writer,
        change,
      ),
    ).toEqual(expected);
    expect(
      await fixture.control
        .selectFrom("source_cache_barriers")
        .select("state")
        .where("owner_tenant_id", "=", change.tenantId)
        .where("operation_id", "=", change.operationId)
        .executeTakeFirst(),
    ).toEqual({ state: scenario.state });
  });
}

test("barrier reconciliation rejects wrong tenant and database routing", async () => {
  const fixture = await openFixture();
  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change,
    ),
  ).toEqual({ kind: "prepared" });
  expect(await fixture.writer.commitSourceChange(fixture.change)).toMatchObject(
    {
      kind: "committed",
    },
  );

  expect(
    await settleSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      "owner-b",
      fixture.change.operationId,
    ),
  ).toEqual({ kind: "tenant_unavailable" });

  await fixture.control
    .updateTable("tenants")
    .set({ database_name: "wrong-owner-db" })
    .where("tenant_id", "=", fixture.change.tenantId)
    .execute();
  expect(
    await settleSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change.tenantId,
      fixture.change.operationId,
    ),
  ).toEqual({ kind: "tenant_unavailable" });
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select("state")
      .where("owner_tenant_id", "=", fixture.change.tenantId)
      .where("operation_id", "=", fixture.change.operationId)
      .executeTakeFirst(),
  ).toEqual({ state: "pending" });
});

test("barrier reconciliation rejects a receipt with a different operation payload", async () => {
  const fixture = await openFixture();
  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change,
    ),
  ).toEqual({ kind: "prepared" });
  expect(
    await fixture.writer.commitSourceChange({
      ...fixture.change,
      observedAt: "2026-09-29T00:03:00.000Z",
    }),
  ).toMatchObject({ kind: "committed" });

  expect(
    await settleSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change.tenantId,
      fixture.change.operationId,
    ),
  ).toEqual({ kind: "operation_conflict" });
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select("state")
      .where("owner_tenant_id", "=", fixture.change.tenantId)
      .where("operation_id", "=", fixture.change.operationId)
      .executeTakeFirst(),
  ).toEqual({ state: "pending" });
});

test("concurrent receipt-present reconciliation is idempotent across control handles", async () => {
  const fixture = await openFixture();
  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change,
    ),
  ).toEqual({ kind: "prepared" });
  expect(await fixture.writer.commitSourceChange(fixture.change)).toMatchObject(
    {
      kind: "committed",
    },
  );
  const competingControl = await openControlDatabase(
    `file:${join(fixture.directory, "control.db")}`,
  );
  controlDatabases.push(competingControl);

  const results = await Promise.all([
    settleSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change.tenantId,
      fixture.change.operationId,
    ),
    settleSourceCacheBarrier(
      competingControl,
      fixture.tenant,
      fixture.change.tenantId,
      fixture.change.operationId,
    ),
  ]);
  expect(results).toEqual([{ kind: "settled" }, { kind: "settled" }]);
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select("state")
      .where("owner_tenant_id", "=", fixture.change.tenantId)
      .where("operation_id", "=", fixture.change.operationId)
      .executeTakeFirst(),
  ).toEqual({ state: "settled" });
});

test("pending barrier survives reopen and exact replay does not refan out", async () => {
  const fixture = await openFixture();
  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change,
    ),
  ).toEqual({ kind: "prepared" });

  await fixture.writer.close();
  await fixture.tenant.destroy();
  await fixture.control.destroy();
  tenantWriters.splice(tenantWriters.indexOf(fixture.writer), 1);
  tenantDatabases.splice(tenantDatabases.indexOf(fixture.tenant), 1);
  controlDatabases.splice(controlDatabases.indexOf(fixture.control), 1);

  const control = await openControlDatabase(
    `file:${join(fixture.directory, "control.db")}`,
  );
  controlDatabases.push(control);
  await migrateControl(control);
  const tenant = await openTenantDatabase(
    `file:${join(fixture.directory, "owner.db")}`,
  );
  tenantDatabases.push(tenant);
  await migrateTenant(tenant);
  const writer = new TenantWriter(tenant);
  tenantWriters.push(writer);

  expect(await reserveSuggestion(control, "member-a", fixture.target)).toEqual({
    kind: "unavailable",
  });
  expect(
    await applyFencedSourceChange(control, tenant, writer, fixture.change),
  ).toEqual({ kind: "settled" });
  expect(
    await applyFencedSourceChange(control, tenant, writer, fixture.change),
  ).toEqual({ kind: "settled" });
  expect(
    await control
      .selectFrom("paid_groups")
      .select(["id", "access_revision"])
      .orderBy("id")
      .execute(),
  ).toEqual([
    { id: "group-active", access_revision: 1 },
    { id: "group-paused", access_revision: 1 },
  ]);
});

test("concurrent handles admit only one pending barrier per owner chat", async () => {
  const fixture = await openFixture();
  const competingControl = await openControlDatabase(
    `file:${join(fixture.directory, "control.db")}`,
  );
  controlDatabases.push(competingControl);

  const results = await Promise.allSettled([
    prepareSourceCacheBarrier(fixture.control, fixture.tenant, fixture.change),
    prepareSourceCacheBarrier(competingControl, fixture.tenant, {
      ...fixture.change,
      operationId: "operation-race-b",
    }),
  ]);
  const resultKinds = results.map((result: r<(typeof results)[number]>) =>
    result.status === "fulfilled" ? result.value.kind : "rejected",
  );
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select("operation_id")
      .where("owner_tenant_id", "=", "owner-a")
      .where("chat_key", "=", canonicalChatKey(fixture.change.source.chat))
      .where("state", "=", "pending")
      .execute(),
  ).toHaveLength(1);
  expect(
    await fixture.control
      .selectFrom("paid_groups")
      .select(["id", "access_revision"])
      .orderBy("id")
      .execute(),
  ).toEqual([
    { id: "group-active", access_revision: 1 },
    { id: "group-paused", access_revision: 1 },
  ]);
  expect(resultKinds.sort()).toEqual(["busy", "prepared"]);
});

test("writer-first ordering leaves a receipt that settles after fencing", async () => {
  const fixture = await openFixture();
  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change,
    ),
  ).toEqual({ kind: "prepared" });

  expect(await fixture.writer.commitSourceChange(fixture.change)).toMatchObject(
    { kind: "committed", sourceRefId: "source-ref-b" },
  );
  await fixture.tenant
    .transaction()
    .execute(async (transaction: wr<Kysely<TenantSchema>>) => {
      const advanced = await transaction
        .updateTable("worker_fence")
        .set({ generation: 1 })
        .where("id", "=", 1)
        .where("generation", "=", 0)
        .executeTakeFirst();
      expect(advanced.numUpdatedRows).toBe(1n);
    });

  expect(
    await fixture.tenant
      .selectFrom("source_change_intents")
      .select(["id", "result_ref_id"])
      .where("id", "=", fixture.change.operationId)
      .executeTakeFirst(),
  ).toMatchObject({
    id: fixture.change.operationId,
    result_ref_id: "source-ref-b",
  });
  expect(
    await settleSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change.tenantId,
      fixture.change.operationId,
    ),
  ).toEqual({ kind: "settled" });
});

test("fence-first ordering leaves no receipt and a pending barrier after restart", async () => {
  const fixture = await openFixture();
  expect(
    await prepareSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change,
    ),
  ).toEqual({ kind: "prepared" });

  await fixture.tenant
    .transaction()
    .execute(async (transaction: wr<Kysely<TenantSchema>>) => {
      const advanced = await transaction
        .updateTable("worker_fence")
        .set({ generation: 1 })
        .where("id", "=", 1)
        .where("generation", "=", 0)
        .executeTakeFirst();
      expect(advanced.numUpdatedRows).toBe(1n);
    });
  expect(await fixture.writer.commitSourceChange(fixture.change)).toEqual({
    kind: "stale_fence",
  });
  expect(
    await fixture.tenant
      .selectFrom("source_change_intents")
      .select("id")
      .where("id", "=", fixture.change.operationId)
      .executeTakeFirst(),
  ).toBeUndefined();
  expect(
    await settleSourceCacheBarrier(
      fixture.control,
      fixture.tenant,
      fixture.change.tenantId,
      fixture.change.operationId,
    ),
  ).toEqual({ kind: "receipt_missing" });
  expect(
    await fixture.control
      .selectFrom("source_cache_barriers")
      .select("state")
      .where("owner_tenant_id", "=", fixture.change.tenantId)
      .where("operation_id", "=", fixture.change.operationId)
      .executeTakeFirst(),
  ).toEqual({ state: "pending" });

  await fixture.writer.close();
  await fixture.tenant.destroy();
  await fixture.control.destroy();
  tenantWriters.splice(tenantWriters.indexOf(fixture.writer), 1);
  tenantDatabases.splice(tenantDatabases.indexOf(fixture.tenant), 1);
  controlDatabases.splice(controlDatabases.indexOf(fixture.control), 1);

  const control = await openControlDatabase(
    `file:${join(fixture.directory, "control.db")}`,
  );
  controlDatabases.push(control);
  await migrateControl(control);
  const competingControl = await openControlDatabase(
    `file:${join(fixture.directory, "control.db")}`,
  );
  controlDatabases.push(competingControl);
  const tenant = await openTenantDatabase(
    `file:${join(fixture.directory, "owner.db")}`,
  );
  tenantDatabases.push(tenant);
  await migrateTenant(tenant);

  expect(
    await settleSourceCacheBarrier(
      control,
      tenant,
      fixture.change.tenantId,
      fixture.change.operationId,
    ),
  ).toEqual({ kind: "receipt_missing" });
  expect(
    await settleSourceCacheBarrier(
      competingControl,
      tenant,
      fixture.change.tenantId,
      fixture.change.operationId,
    ),
  ).toEqual({ kind: "receipt_missing" });
  expect(
    await control
      .selectFrom("source_cache_barriers")
      .select("state")
      .where("owner_tenant_id", "=", fixture.change.tenantId)
      .where("operation_id", "=", fixture.change.operationId)
      .executeTakeFirst(),
  ).toEqual({ state: "pending" });
});
