import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import {
  sql,
  type Kysely,
  type KyselyPlugin,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
} from "kysely";
import {
  sourceParentKey,
  sourcePartKey,
  type SourceMessageRef,
} from "../../../packages/contracts/src/source.js";
import { migrateTenant } from "../../packages/storage/src/migrate.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
  TenantWriter,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";
import {
  commitConditionalSourceChange,
  normalizeConditionalSourceChange,
  type ConditionalSourceChange,
} from "../../packages/storage/src/source-change.js";

const directories: string[] = [];
const writers: TenantWriter[] = [];
const source: SourceMessageRef = {
  chat: {
    network: "whatsapp",
    accountId: "account-a",
    conversationId: "chat-a",
  },
  messageId: "message-a",
};
const at = "2026-09-29T00:00:00.000Z";

afterEach(async () => {
  for (const writer of writers) await writer.close();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
  writers.length = 0;
  directories.length = 0;
});

async function setup(): Promise<{
  db: Kysely<TenantSchema>;
  writer: TenantWriter;
  databasePath: string;
}> {
  const directory = await makeTempDir("telephone-source-change-");
  directories.push(directory);
  const databasePath = join(directory, "tenant.db");
  const db = await openTenantDatabase(`file:${databasePath}`);
  await migrateTenant(db);
  await claimTenantIdentity(db, "tenant-a", "tenant-a-db");
  const writer = new TenantWriter(db);
  writers.push(writer);
  return { db, writer, databasePath };
}

function upsert(
  operationId: string,
  sourceRefId: string,
  expectedParentGeneration: number,
  expectedPartSourceRefId: string | null,
  ref: r<SourceMessageRef> = source,
): ConditionalSourceChange & { kind: "upsert" } {
  return {
    kind: "upsert",
    operationId,
    tenantId: "tenant-a",
    connectionId: "connection-a",
    workerFence: 0,
    source: ref,
    sourceRefId,
    expectedParentGeneration,
    expectedPartSourceRefId,
    observedAt: at,
    originalMessageAt: at,
  };
}

test("exact part heads distinguish absent and explicit-empty parts", async () => {
  const { db, writer } = await setup();
  const empty = { ...source, partId: "" };
  expect(
    await writer.commitSourceChange(upsert("op-a", "ref-a", 0, null)),
  ).toEqual({
    kind: "committed",
    parentGeneration: 1,
    sourceRefId: "ref-a",
    invalidatedMemories: 0,
  });
  expect(
    await writer.commitSourceChange(upsert("op-b", "ref-b", 1, null, empty)),
  ).toMatchObject({ kind: "committed", parentGeneration: 2 });
  expect(sourcePartKey(source)).not.toBe(sourcePartKey(empty));
  expect(
    await db.selectFrom("source_heads").selectAll().execute(),
  ).toHaveLength(2);
  expect(
    await db
      .selectFrom("source_refs")
      .select(["part_present", "part_id"])
      .where("id", "=", "ref-a")
      .executeTakeFirst(),
  ).toEqual({ part_present: 0, part_id: null });
  expect(
    await db
      .selectFrom("source_refs")
      .select(["part_present", "part_id"])
      .where("id", "=", "ref-b")
      .executeTakeFirst(),
  ).toEqual({ part_present: 1, part_id: "" });
  expect(
    await writer.commitSourceChange(upsert("op-c", "ref-c", 1, "ref-a")),
  ).toEqual({ kind: "head_conflict" });
  expect(
    await db.selectFrom("source_change_intents").select("id").execute(),
  ).toHaveLength(2);
});

test("a verified original message time binds once across edits and conflicting replay", async () => {
  const { db, writer } = await setup();
  const originalTime = "2026-09-28T23:30:00.000Z";
  const first = {
    ...upsert("time-op-a", "time-ref-a", 0, null),
    originalMessageAt: originalTime,
  };
  expect(await writer.commitSourceChange(first)).toMatchObject({
    kind: "committed",
    parentGeneration: 1,
  });
  expect(await writer.commitSourceChange(first)).toMatchObject({
    kind: "duplicate",
    parentGeneration: 1,
  });
  expect(
    await writer.commitSourceChange({
      ...first,
      originalMessageAt: "2026-09-29T00:00:00.000Z",
    }),
  ).toEqual({ kind: "operation_conflict" });
  const otherPart = { ...source, partId: "caption" };
  expect(
    await writer.commitSourceChange({
      ...upsert("time-op-b", "time-ref-b", 1, null, otherPart),
      originalMessageAt: "2026-09-29T00:00:00.000Z",
    }),
  ).toEqual({ kind: "source_time_conflict" });
  expect(
    await db.selectFrom("source_change_intents").select("id").execute(),
  ).toEqual([{ id: "time-op-a" }]);
  expect(
    await db
      .selectFrom("source_parent_heads")
      .select([
        "generation",
        "original_message_at",
        "original_message_at_exact",
      ])
      .where("parent_key", "=", sourceParentKey(source))
      .executeTakeFirst(),
  ).toEqual({
    generation: 1,
    original_message_at: originalTime,
    original_message_at_exact: "2026-09-28T23:30:00.000000000Z",
  });
  expect(
    await writer.commitSourceChange({
      ...upsert("time-op-c", "time-ref-c", 1, null, otherPart),
      originalMessageAt: null,
    }),
  ).toMatchObject({ kind: "committed", parentGeneration: 2 });
  expect(
    await db
      .selectFrom("source_parent_heads")
      .select(["original_message_at", "original_message_at_exact"])
      .where("parent_key", "=", sourceParentKey(source))
      .executeTakeFirst(),
  ).toEqual({
    original_message_at: originalTime,
    original_message_at_exact: "2026-09-28T23:30:00.000000000Z",
  });
  expect(
    await db
      .selectFrom("source_change_intents")
      .select(["id", "original_message_at_exact"])
      .where("id", "=", "time-op-c")
      .executeTakeFirst(),
  ).toEqual({ id: "time-op-c", original_message_at_exact: null });
});

test("same operation with different nanoseconds conflicts", async () => {
  const { db, writer } = await setup();
  const original = {
    ...upsert("nanos-op", "nanos-ref", 0, null),
    originalMessageAt: "2026-09-29T00:00:00.123456789Z",
  };
  expect(await writer.commitSourceChange(original)).toMatchObject({
    kind: "committed",
  });
  expect(
    await writer.commitSourceChange({
      ...original,
      originalMessageAt: "2026-09-29T00:00:00.123456780Z",
    }),
  ).toEqual({ kind: "operation_conflict" });
  expect(
    await db.selectFrom("source_change_intents").selectAll().execute(),
  ).toHaveLength(1);
  expect(await db.selectFrom("source_refs").select("id").execute()).toEqual([
    { id: "nanos-ref" },
  ]);
  expect(
    await db
      .selectFrom("source_parent_heads")
      .select([
        "generation",
        "original_message_at",
        "original_message_at_exact",
      ])
      .where("parent_key", "=", sourceParentKey(source))
      .executeTakeFirst(),
  ).toEqual({
    generation: 1,
    original_message_at: "2026-09-29T00:00:00.123Z",
    original_message_at_exact: "2026-09-29T00:00:00.123456789Z",
  });
  expect(
    await db.selectFrom("memory_invalidations").selectAll().execute(),
  ).toEqual([]);
  expect(
    await db.selectFrom("replyable_messages").selectAll().execute(),
  ).toEqual([]);
});

test("in-transaction prior read rejects exact mismatch after a stale fast read", async () => {
  const { db } = await setup();
  const first = {
    ...upsert("concurrent-time-op", "concurrent-time-ref-a", 0, null),
    originalMessageAt: "2026-09-29T00:00:00.123456789Z",
  };
  const second = {
    ...first,
    originalMessageAt: "2026-09-29T00:00:00.123456780Z",
  };
  let enterSecondRead: (() => void) | undefined;
  let releaseSecondRead: (() => void) | undefined;
  const secondReadReached = new Promise<void>((resolve: r<() => void>) => {
    enterSecondRead = resolve;
  });
  const secondReadGate = new Promise<void>((resolve: r<() => void>) => {
    releaseSecondRead = resolve;
  });
  const gatedReads = new Set<PluginTransformResultArgs["queryId"]>();
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      const query = db.getExecutor().compileQuery(args.node, args.queryId);
      if (
        query.sql.includes('from "source_change_intents"') &&
        query.parameters.includes(second.operationId)
      ) {
        gatedReads.add(args.queryId);
      }
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      if (gatedReads.delete(args.queryId)) {
        enterSecondRead?.();
        await secondReadGate;
      }
      return args.result;
    },
  };

  const staleFastRead = commitConditionalSourceChange(
    db.withPlugin(plugin),
    second,
  );
  await secondReadReached;
  expect(await commitConditionalSourceChange(db, first)).toMatchObject({
    kind: "committed",
  });
  releaseSecondRead?.();
  expect(await staleFastRead).toEqual({ kind: "operation_conflict" });
  expect(
    await db.selectFrom("source_change_intents").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await db.selectFrom("source_refs").select("id").execute(),
  ).toHaveLength(1);
});

test("different operations with different nanoseconds conflict at one parent", async () => {
  const { db, writer } = await setup();
  expect(
    await writer.commitSourceChange({
      ...upsert("nanos-parent-op-a", "nanos-parent-ref-a", 0, null),
      originalMessageAt: "2026-09-29T00:00:00.123456789Z",
    }),
  ).toMatchObject({ kind: "committed", parentGeneration: 1 });
  expect(
    await writer.commitSourceChange({
      ...upsert("nanos-parent-op-b", "nanos-parent-ref-b", 1, null, {
        ...source,
        partId: "caption",
      }),
      originalMessageAt: "2026-09-29T00:00:00.123456780Z",
    }),
  ).toEqual({ kind: "source_time_conflict" });
  expect(
    await db.selectFrom("source_change_intents").select("id").execute(),
  ).toEqual([{ id: "nanos-parent-op-a" }]);
  expect(await db.selectFrom("source_refs").select("id").execute()).toEqual([
    { id: "nanos-parent-ref-a" },
  ]);
  expect(
    await db.selectFrom("memory_invalidations").selectAll().execute(),
  ).toEqual([]);
  expect(
    await db.selectFrom("replyable_messages").selectAll().execute(),
  ).toEqual([]);
});

test("canonical fractions preserve nanoseconds while the payload stays millisecond based", async () => {
  const { db, writer } = await setup();
  const first = {
    ...upsert("canonical-time-op", "canonical-time-ref", 0, null),
    originalMessageAt: "2026-09-29T00:00:00.1Z",
  };
  const equivalent = {
    ...first,
    originalMessageAt: "2026-09-29T00:00:00.100Z",
  };
  const nineDigitEquivalent = {
    ...first,
    originalMessageAt: "2026-09-29T00:00:00.100000000Z",
  };
  expect(normalizeConditionalSourceChange(first)).toMatchObject({
    originalMessageAt: "2026-09-29T00:00:00.100Z",
    originalMessageAtExact: "2026-09-29T00:00:00.100000000Z",
  });
  expect(normalizeConditionalSourceChange(first).payload).toBe(
    normalizeConditionalSourceChange(equivalent).payload,
  );
  expect(normalizeConditionalSourceChange(first).originalMessageAtExact).toBe(
    normalizeConditionalSourceChange(equivalent).originalMessageAtExact,
  );
  expect(normalizeConditionalSourceChange(first).payload).toBe(
    normalizeConditionalSourceChange(nineDigitEquivalent).payload,
  );
  expect(
    normalizeConditionalSourceChange(nineDigitEquivalent)
      .originalMessageAtExact,
  ).toBe("2026-09-29T00:00:00.100000000Z");
  expect(await writer.commitSourceChange(first)).toMatchObject({
    kind: "committed",
  });
  expect(await writer.commitSourceChange(equivalent)).toMatchObject({
    kind: "duplicate",
  });
  expect(
    await db
      .selectFrom("source_change_intents")
      .select(["operation_payload", "original_message_at_exact"])
      .where("id", "=", first.operationId)
      .executeTakeFirst(),
  ).toEqual({
    operation_payload: normalizeConditionalSourceChange(first).payload,
    original_message_at_exact: "2026-09-29T00:00:00.100000000Z",
  });
});

test("legacy unknown receipt replay is denied without filling its exact time", async () => {
  const { db, writer } = await setup();
  const original = {
    ...upsert("legacy-time-op", "legacy-time-ref", 0, null),
    originalMessageAt: "2026-09-29T00:00:00.123456789Z",
  };
  expect(await writer.commitSourceChange(original)).toMatchObject({
    kind: "committed",
  });
  await db
    .updateTable("source_change_intents")
    .set({ original_message_at_exact: null })
    .where("id", "=", original.operationId)
    .execute();
  await db
    .updateTable("source_parent_heads")
    .set({ original_message_at_exact: null })
    .where("parent_key", "=", sourceParentKey(source))
    .execute();

  expect(await writer.commitSourceChange(original)).toEqual({
    kind: "operation_conflict",
  });
  expect(
    await db
      .selectFrom("source_change_intents")
      .select(["original_message_at_exact", "parent_generation"])
      .where("id", "=", original.operationId)
      .executeTakeFirst(),
  ).toEqual({ original_message_at_exact: null, parent_generation: 1 });
  expect(
    await db
      .selectFrom("source_parent_heads")
      .select([
        "generation",
        "original_message_at",
        "original_message_at_exact",
      ])
      .where("parent_key", "=", sourceParentKey(source))
      .executeTakeFirst(),
  ).toEqual({
    generation: 1,
    original_message_at: "2026-09-29T00:00:00.123Z",
    original_message_at_exact: null,
  });
  expect(await db.selectFrom("source_refs").select("id").execute()).toEqual([
    { id: original.sourceRefId },
  ]);
});

test("a trusted upsert binds legacy parent precision when its millisecond value agrees", async () => {
  const { db, writer } = await setup();
  expect(
    await writer.commitSourceChange({
      ...upsert("legacy-parent-op-a", "legacy-parent-ref-a", 0, null),
      originalMessageAt: "2026-09-29T00:00:00.123Z",
    }),
  ).toMatchObject({ kind: "committed", parentGeneration: 1 });
  await db
    .updateTable("source_parent_heads")
    .set({ original_message_at_exact: null })
    .where("parent_key", "=", sourceParentKey(source))
    .execute();

  expect(
    await writer.commitSourceChange({
      ...upsert("legacy-parent-op-b", "legacy-parent-ref-b", 1, null, {
        ...source,
        partId: "caption",
      }),
      originalMessageAt: "2026-09-29T00:00:00.123456789Z",
    }),
  ).toMatchObject({ kind: "committed", parentGeneration: 2 });
  expect(
    await db
      .selectFrom("source_parent_heads")
      .select(["original_message_at", "original_message_at_exact"])
      .where("parent_key", "=", sourceParentKey(source))
      .executeTakeFirst(),
  ).toEqual({
    original_message_at: "2026-09-29T00:00:00.123Z",
    original_message_at_exact: "2026-09-29T00:00:00.123456789Z",
  });
});

test("upsert source times reject non-UTC, invalid Gregorian dates and excess precision", async () => {
  const invalidTimes = [
    "2026-09-29T00:00:00.000+00:00",
    "2026-02-29T00:00:00Z",
    "2026-09-29T00:00:00.1234567890Z",
  ];
  for (const [index, originalMessageAt] of invalidTimes.entries()) {
    expect(() =>
      normalizeConditionalSourceChange({
        ...upsert(
          `invalid-time-op-${index}`,
          `invalid-time-ref-${index}`,
          0,
          null,
        ),
        originalMessageAt,
      }),
    ).toThrow();
  }
});

test("edit invalidates cited memory and retry is idempotent", async () => {
  const { db, writer } = await setup();
  const initial = upsert("op-a", "ref-a", 0, null);
  expect((await writer.commitSourceChange(initial)).kind).toBe("committed");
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
        content: "Synthetic memory",
        recordedAt: at,
        sourceStartAt: at,
        sourceEndAt: "2026-09-30T00:00:00.000Z",
        extractionVersion: "test-v1",
      },
      sourceRefIds: ["ref-a"],
      calendarEntries: [],
    }),
  ).toEqual({ kind: "committed", receiptId: "receipt-a" });
  const edit = upsert("op-b", "ref-b", 1, "ref-a", {
    ...source,
    revisionId: "revision-b",
  });
  expect(await writer.commitSourceChange(edit)).toEqual({
    kind: "committed",
    parentGeneration: 2,
    sourceRefId: "ref-b",
    invalidatedMemories: 1,
  });
  expect(await writer.commitSourceChange(edit)).toEqual({
    kind: "duplicate",
    parentGeneration: 2,
    sourceRefId: "ref-b",
    invalidatedMemories: 1,
  });
  expect(
    await writer.commitSourceChange({ ...edit, sourceRefId: "other-ref" }),
  ).toEqual({ kind: "operation_conflict" });
  expect(await db.selectFrom("memory_active").selectAll().execute()).toEqual(
    [],
  );
  expect(
    await db
      .selectFrom("memory_invalidations")
      .select(["memory_id", "source_ref_id", "reason"])
      .execute(),
  ).toEqual([
    {
      memory_id: "memory-a",
      source_ref_id: "ref-a",
      reason: "source_edited",
    },
  ]);
  expect(
    await db.selectFrom("source_refs").select("id").execute(),
  ).toHaveLength(2);
});

test("part deletion and whole-message tombstone reject stale writes", async () => {
  const { db, writer } = await setup();
  const part = { ...source, partId: "part-a" };
  expect(
    (await writer.commitSourceChange(upsert("op-a", "ref-a", 0, null, part)))
      .kind,
  ).toBe("committed");
  expect(
    await writer.commitSourceChange({
      kind: "delete_part",
      operationId: "op-b",
      tenantId: "tenant-a",
      connectionId: "connection-a",
      workerFence: 0,
      source: part,
      sourceRefId: "ref-b",
      expectedParentGeneration: 1,
      expectedPartSourceRefId: "ref-a",
      observedAt: at,
    }),
  ).toMatchObject({ kind: "committed", parentGeneration: 2 });
  expect(
    await db
      .selectFrom("source_parent_heads")
      .select(["original_message_at", "original_message_at_exact"])
      .where("parent_key", "=", sourceParentKey(part))
      .executeTakeFirst(),
  ).toEqual({
    original_message_at: at,
    original_message_at_exact: "2026-09-29T00:00:00.000000000Z",
  });
  expect(
    await db
      .selectFrom("source_change_intents")
      .select(["id", "original_message_at_exact"])
      .where("id", "=", "op-b")
      .executeTakeFirst(),
  ).toEqual({ id: "op-b", original_message_at_exact: null });
  expect(
    await writer.commitSourceChange(upsert("op-c", "ref-c", 2, "ref-a", part)),
  ).toEqual({ kind: "head_conflict" });
  const deleted = await writer.commitSourceChange({
    kind: "delete_message",
    operationId: "op-d",
    tenantId: "tenant-a",
    connectionId: "connection-a",
    workerFence: 0,
    source,
    expectedParentGeneration: 2,
    observedAt: at,
  });
  expect(deleted).toEqual({
    kind: "committed",
    parentGeneration: 3,
    sourceRefId: null,
    invalidatedMemories: 0,
  });
  expect(
    await writer.commitSourceChange(upsert("op-e", "ref-e", 3, "ref-b", part)),
  ).toEqual({ kind: "parent_deleted" });
  expect(
    await db
      .selectFrom("source_parent_heads")
      .select(["status", "original_message_at", "original_message_at_exact"])
      .where("parent_key", "=", sourceParentKey(source))
      .executeTakeFirst(),
  ).toEqual({
    status: "deleted",
    original_message_at: at,
    original_message_at_exact: "2026-09-29T00:00:00.000000000Z",
  });
  expect(
    await db
      .selectFrom("source_change_intents")
      .select(["id", "original_message_at_exact"])
      .where("id", "=", "op-d")
      .executeTakeFirst(),
  ).toEqual({ id: "op-d", original_message_at_exact: null });
});

test("writer owns the original source change before queueing the caller object", async () => {
  const { db, writer } = await setup();
  const input = upsert("owned-writer-op", "owned-writer-ref", 0, null, {
    ...source,
    chat: { ...source.chat },
  });
  const original: ConditionalSourceChange = {
    ...input,
    source: { ...input.source, chat: { ...input.source.chat } },
  };
  const originalPayload = normalizeConditionalSourceChange(original).payload;

  const pending = writer.commitSourceChange(input);
  Object.assign(input, {
    operationId: "mutated-operation",
    tenantId: "tenant-foreign",
    connectionId: "connection-foreign",
    workerFence: 1,
    expectedParentGeneration: 9,
    kind: "delete_message",
    sourceRefId: "mutated-ref",
    expectedPartSourceRefId: "mutated-expected-ref",
    observedAt: "2026-10-01T00:00:00.000Z",
    originalMessageAt: "2026-10-01T00:00:00.000Z",
  });
  Object.assign(input.source, { messageId: "mutated-message" });
  Object.assign(input.source.chat, {
    accountId: "account-foreign",
    conversationId: "conversation-foreign",
  });
  const mutationSnapshot = JSON.stringify(input);

  expect(await pending).toEqual({
    kind: "committed",
    parentGeneration: 1,
    sourceRefId: "owned-writer-ref",
    invalidatedMemories: 0,
  });
  expect(JSON.stringify(input)).toBe(mutationSnapshot);
  expect(
    await db
      .selectFrom("source_change_intents")
      .select(["id", "kind", "operation_payload", "result_ref_id"])
      .where("id", "=", original.operationId)
      .executeTakeFirst(),
  ).toEqual({
    id: "owned-writer-op",
    kind: "upsert",
    operation_payload: originalPayload,
    result_ref_id: "owned-writer-ref",
  });
  expect(
    await db
      .selectFrom("source_parent_heads")
      .select([
        "status",
        "generation",
        "revision_id",
        "changed_at",
        "original_message_at",
      ])
      .where("parent_key", "=", sourceParentKey(original.source))
      .executeTakeFirst(),
  ).toEqual({
    status: "active",
    generation: 1,
    revision_id: null,
    changed_at: at,
    original_message_at: at,
  });
  expect(
    await db
      .selectFrom("source_refs")
      .select([
        "id",
        "connection_id",
        "network",
        "account_id",
        "conversation_id",
        "message_id",
        "observed_at",
      ])
      .where("id", "=", "owned-writer-ref")
      .executeTakeFirst(),
  ).toEqual({
    id: "owned-writer-ref",
    connection_id: "connection-a",
    network: "whatsapp",
    account_id: "account-a",
    conversation_id: "chat-a",
    message_id: "message-a",
    observed_at: at,
  });
  expect(await writer.commitSourceChange(original)).toMatchObject({
    kind: "duplicate",
    sourceRefId: "owned-writer-ref",
  });
  expect(
    await db.selectFrom("source_change_intents").select("id").execute(),
  ).toEqual([{ id: "owned-writer-op" }]);
});

test("direct source change uses its normalized input after the receipt read yields", async () => {
  const { db } = await setup();
  const input = upsert("owned-direct-op", "owned-direct-ref", 0, null, {
    ...source,
    chat: { ...source.chat },
  });
  const original: ConditionalSourceChange = {
    ...input,
    source: { ...input.source, chat: { ...input.source.chat } },
  };
  const originalPayload = normalizeConditionalSourceChange(original).payload;
  let waitingOnPrior = false;
  let enteredPriorRead: (() => void) | undefined;
  let releasePriorRead: (() => void) | undefined;
  const priorRead = new Promise<void>((resolve: r<() => void>) => {
    enteredPriorRead = resolve;
  });
  const priorReadGate = new Promise<void>((resolve: r<() => void>) => {
    releasePriorRead = resolve;
  });
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      const query = db.getExecutor().compileQuery(args.node, args.queryId);
      waitingOnPrior = query.sql.includes('from "source_change_intents"');
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      if (waitingOnPrior) {
        waitingOnPrior = false;
        enteredPriorRead?.();
        await priorReadGate;
      }
      return args.result;
    },
  };

  const pending = commitConditionalSourceChange(db.withPlugin(plugin), input);
  await priorRead;
  Object.assign(input, {
    operationId: "mutated-direct-operation",
    tenantId: "tenant-foreign",
    connectionId: "connection-foreign",
    workerFence: 1,
    expectedParentGeneration: 9,
    kind: "delete_message",
    sourceRefId: "mutated-direct-ref",
    expectedPartSourceRefId: "mutated-direct-expected-ref",
    observedAt: "2026-10-01T00:00:00.000Z",
    originalMessageAt: "2026-10-01T00:00:00.000Z",
  });
  Object.assign(input.source, { messageId: "mutated-direct-message" });
  Object.assign(input.source.chat, {
    accountId: "account-direct-foreign",
    conversationId: "conversation-direct-foreign",
  });
  const mutationSnapshot = JSON.stringify(input);
  releasePriorRead?.();

  expect(await pending).toEqual({
    kind: "committed",
    parentGeneration: 1,
    sourceRefId: "owned-direct-ref",
    invalidatedMemories: 0,
  });
  expect(JSON.stringify(input)).toBe(mutationSnapshot);
  expect(
    await db
      .selectFrom("source_change_intents")
      .select(["id", "kind", "operation_payload", "result_ref_id"])
      .where("id", "=", original.operationId)
      .executeTakeFirst(),
  ).toEqual({
    id: "owned-direct-op",
    kind: "upsert",
    operation_payload: originalPayload,
    result_ref_id: "owned-direct-ref",
  });
  expect(
    await db
      .selectFrom("source_parent_heads")
      .select(["status", "generation", "original_message_at"])
      .where("parent_key", "=", sourceParentKey(original.source))
      .executeTakeFirst(),
  ).toEqual({
    status: "active",
    generation: 1,
    original_message_at: at,
  });
  expect(
    await db
      .selectFrom("source_refs")
      .select([
        "id",
        "connection_id",
        "account_id",
        "conversation_id",
        "message_id",
      ])
      .where("id", "=", "owned-direct-ref")
      .executeTakeFirst(),
  ).toEqual({
    id: "owned-direct-ref",
    connection_id: "connection-a",
    account_id: "account-a",
    conversation_id: "chat-a",
    message_id: "message-a",
  });
  expect(await commitConditionalSourceChange(db, original)).toMatchObject({
    kind: "duplicate",
    sourceRefId: "owned-direct-ref",
  });
});

test("mutating a stale direct-call fence cannot make it current", async () => {
  const { db } = await setup();
  const stale: ConditionalSourceChange = {
    ...upsert("stale-owned-op", "stale-owned-ref", 0, null, {
      ...source,
      chat: { ...source.chat },
    }),
    workerFence: 1,
  };
  let waitingOnPrior = false;
  let enteredPriorRead: (() => void) | undefined;
  let releasePriorRead: (() => void) | undefined;
  const priorRead = new Promise<void>((resolve: r<() => void>) => {
    enteredPriorRead = resolve;
  });
  const priorReadGate = new Promise<void>((resolve: r<() => void>) => {
    releasePriorRead = resolve;
  });
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      const query = db.getExecutor().compileQuery(args.node, args.queryId);
      waitingOnPrior = query.sql.includes('from "source_change_intents"');
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      if (waitingOnPrior) {
        waitingOnPrior = false;
        enteredPriorRead?.();
        await priorReadGate;
      }
      return args.result;
    },
  };

  const pending = commitConditionalSourceChange(db.withPlugin(plugin), stale);
  await priorRead;
  stale.workerFence = 0;
  releasePriorRead?.();

  expect(await pending).toEqual({ kind: "stale_fence" });
  expect(
    await db.selectFrom("source_parent_heads").selectAll().execute(),
  ).toEqual([]);
  expect(await db.selectFrom("source_refs").selectAll().execute()).toEqual([]);
  expect(
    await db.selectFrom("source_change_intents").selectAll().execute(),
  ).toEqual([]);
});

test("tenant and worker fence mismatches leave no mutation", async () => {
  const { db, writer } = await setup();
  expect(
    await writer.commitSourceChange({
      ...upsert("op-a", "ref-a", 0, null),
      tenantId: "tenant-b",
    }),
  ).toEqual({ kind: "tenant_mismatch" });
  expect(
    await writer.commitSourceChange({
      ...upsert("op-b", "ref-b", 0, null),
      workerFence: 1,
    }),
  ).toEqual({ kind: "stale_fence" });
  expect(await db.selectFrom("source_refs").select("id").execute()).toEqual([]);
  expect(
    await db.selectFrom("source_change_intents").select("id").execute(),
  ).toEqual([]);
  expect(
    await db.selectFrom("source_change_rejections").selectAll().execute(),
  ).toEqual([]);
});

async function readSourceMutationState(db: r<Kysely<TenantSchema>>) {
  return {
    parentHeads: await db
      .selectFrom("source_parent_heads")
      .selectAll()
      .execute(),
    partHeads: await db.selectFrom("source_heads").selectAll().execute(),
    sourceRefs: await db.selectFrom("source_refs").selectAll().execute(),
    committed: await db
      .selectFrom("source_change_intents")
      .selectAll()
      .execute(),
    activeMemories: await db.selectFrom("memory_active").selectAll().execute(),
    invalidations: await db
      .selectFrom("memory_invalidations")
      .selectAll()
      .execute(),
    replyability: await db
      .selectFrom("replyable_messages")
      .selectAll()
      .execute(),
  };
}

async function seedMemoryAndReplyability(
  db: r<Kysely<TenantSchema>>,
  writer: r<TenantWriter>,
  sourceRefId: string,
  parent: r<SourceMessageRef>,
): Promise<void> {
  expect(
    await writer.commitMemory({
      jobKey: `job-${sourceRefId}`,
      receiptId: `receipt-${sourceRefId}`,
      fundingGroupId: "group-a",
      workerFence: 0,
      memory: {
        id: `memory-${sourceRefId}`,
        connectionId: "connection-a",
        network: "whatsapp",
        accountId: parent.chat.accountId,
        realmId: null,
        conversationId: parent.chat.conversationId,
        content: "Synthetic source-change test memory",
        recordedAt: at,
        sourceStartAt: at,
        sourceEndAt: "2026-09-30T00:00:00.000Z",
        extractionVersion: "source-change-test-v1",
      },
      sourceRefIds: [sourceRefId],
      calendarEntries: [],
    }),
  ).toMatchObject({ kind: "committed" });
  await sql`INSERT INTO replyable_messages
    (message_key, classified_source_ref_id, source_timestamp,
      classification_revision, replyable, classified_at)
    VALUES (${sourceParentKey(parent)}, ${sourceRefId}, ${at},
      'replyability-test-v1', 1, ${at})`.execute(db);
}

test("only monotone parent, part, deletion and immutable-time denials persist exact receipts", async () => {
  const { db, writer } = await setup();
  const behind = {
    ...source,
    chat: { ...source.chat, conversationId: "behind" },
  };
  const partMismatch = {
    ...source,
    chat: { ...source.chat, conversationId: "part-mismatch" },
  };
  const deleted = {
    ...source,
    chat: { ...source.chat, conversationId: "deleted-parent" },
  };
  const millisecondTime = {
    ...source,
    chat: { ...source.chat, conversationId: "millisecond-time" },
  };
  const nanosecondTime = {
    ...source,
    chat: { ...source.chat, conversationId: "nanosecond-time" },
  };

  expect(
    await writer.commitSourceChange(
      upsert("receipt-seed-behind", "receipt-ref-behind", 0, null, behind),
    ),
  ).toMatchObject({ kind: "committed", parentGeneration: 1 });
  expect(
    await writer.commitSourceChange(
      upsert("receipt-seed-part", "receipt-ref-part", 0, null, partMismatch),
    ),
  ).toMatchObject({ kind: "committed", parentGeneration: 1 });
  expect(
    await writer.commitSourceChange({
      kind: "delete_message",
      operationId: "receipt-seed-deleted",
      tenantId: "tenant-a",
      connectionId: "connection-a",
      workerFence: 0,
      source: deleted,
      expectedParentGeneration: 0,
      observedAt: at,
    }),
  ).toMatchObject({ kind: "committed", parentGeneration: 1 });
  expect(
    await writer.commitSourceChange({
      ...upsert("receipt-seed-ms", "receipt-ref-ms", 0, null, millisecondTime),
      originalMessageAt: "2026-09-29T00:00:00.123Z",
    }),
  ).toMatchObject({ kind: "committed", parentGeneration: 1 });
  expect(
    await writer.commitSourceChange({
      ...upsert("receipt-seed-ns", "receipt-ref-ns", 0, null, nanosecondTime),
      originalMessageAt: "2026-09-29T00:00:00.123456789Z",
    }),
  ).toMatchObject({ kind: "committed", parentGeneration: 1 });
  await seedMemoryAndReplyability(
    db,
    writer,
    "receipt-ref-ms",
    millisecondTime,
  );

  const before = await readSourceMutationState(db);
  const rejected = [
    {
      change: upsert("receipt-parent-behind", "unused-behind", 0, null, behind),
      reason: "head_conflict",
      exact: at.replace(".000Z", ".000000000Z"),
    },
    {
      change: upsert(
        "receipt-part-mismatch",
        "unused-part",
        1,
        null,
        partMismatch,
      ),
      reason: "head_conflict",
      exact: at.replace(".000Z", ".000000000Z"),
    },
    {
      change: {
        ...upsert("receipt-parent-deleted", "unused-deleted", 1, null, deleted),
        originalMessageAt: null,
      },
      reason: "parent_deleted",
      exact: null,
    },
    {
      change: {
        ...upsert("receipt-time-ms", "unused-ms", 1, null, {
          ...millisecondTime,
          partId: "caption",
        }),
        originalMessageAt: "2026-09-29T00:00:00.124Z",
      },
      reason: "source_time_conflict",
      exact: "2026-09-29T00:00:00.124000000Z",
    },
    {
      change: {
        ...upsert("receipt-time-ns", "unused-ns", 1, null, {
          ...nanosecondTime,
          partId: "caption",
        }),
        originalMessageAt: "2026-09-29T00:00:00.123456780Z",
      },
      reason: "source_time_conflict",
      exact: "2026-09-29T00:00:00.123456780Z",
    },
  ] as const;
  for (const entry of rejected) {
    expect(await writer.commitSourceChange(entry.change)).toEqual({
      kind: entry.reason,
    });
  }

  expect(await readSourceMutationState(db)).toEqual(before);
  expect(
    await db
      .selectFrom("source_change_rejections")
      .select([
        "id",
        "operation_payload",
        "original_message_at_exact",
        "reason",
      ])
      .orderBy("id")
      .execute(),
  ).toEqual(
    rejected
      .map((entry: r<(typeof rejected)[number]>) => ({
        id: entry.change.operationId,
        operation_payload: normalizeConditionalSourceChange(entry.change)
          .payload,
        original_message_at_exact: entry.exact,
        reason: entry.reason,
      }))
      .sort((left: r<{ id: string }>, right: r<{ id: string }>) =>
        left.id.localeCompare(right.id),
      ),
  );
});

test("rejection replay after reopen is exact in payload and nine-digit time", async () => {
  const { db, writer, databasePath } = await setup();
  const parent = {
    ...source,
    chat: { ...source.chat, conversationId: "replay-rejection" },
  };
  expect(
    await writer.commitSourceChange(
      upsert("replay-rejection-seed", "replay-rejection-ref", 0, null, parent),
    ),
  ).toMatchObject({ kind: "committed", parentGeneration: 1 });
  const rejected = {
    ...upsert(
      "replay-rejection-op",
      "replay-rejection-unused",
      0,
      null,
      parent,
    ),
    originalMessageAt: "2026-09-29T00:00:00.123456789Z",
  };
  expect(await writer.commitSourceChange(rejected)).toEqual({
    kind: "head_conflict",
  });
  expect(
    await db
      .selectFrom("source_change_rejections")
      .select([
        "id",
        "operation_payload",
        "original_message_at_exact",
        "reason",
      ])
      .where("id", "=", rejected.operationId)
      .executeTakeFirst(),
  ).toEqual({
    id: rejected.operationId,
    operation_payload: normalizeConditionalSourceChange(rejected).payload,
    original_message_at_exact: "2026-09-29T00:00:00.123456789Z",
    reason: "head_conflict",
  });
  const beforeReopen = await readSourceMutationState(db);

  await writer.close();
  const reopened = await openTenantDatabase(`file:${databasePath}`);
  await migrateTenant(reopened);
  const reopenedWriter = new TenantWriter(reopened);
  writers.push(reopenedWriter);
  expect(await reopenedWriter.commitSourceChange(rejected)).toEqual({
    kind: "head_conflict",
  });
  expect(
    await reopenedWriter.commitSourceChange({
      ...rejected,
      originalMessageAt: "2026-09-29T00:00:00.123456780Z",
    }),
  ).toEqual({ kind: "operation_conflict" });
  expect(
    await reopenedWriter.commitSourceChange({
      ...rejected,
      originalMessageAt: null,
    }),
  ).toEqual({ kind: "operation_conflict" });
  expect(
    await reopenedWriter.commitSourceChange({
      ...rejected,
      sourceRefId: "replay-rejection-changed",
    }),
  ).toEqual({ kind: "operation_conflict" });
  expect(
    await reopened
      .selectFrom("source_change_rejections")
      .selectAll()
      .where("id", "=", rejected.operationId)
      .execute(),
  ).toHaveLength(1);
  expect(await readSourceMutationState(reopened)).toEqual(beforeReopen);
});

test("a future-generation conflict has no receipt and the exact CAS succeeds after a tenant advance", async () => {
  const { db, writer } = await setup();
  expect(
    await writer.commitSourceChange(
      upsert("future-seed", "future-ref", 0, null),
    ),
  ).toMatchObject({ kind: "committed", parentGeneration: 1 });
  const future = upsert(
    "future-generation-op",
    "future-generation-ref",
    2,
    null,
    { ...source, partId: "caption" },
  );
  expect(await writer.commitSourceChange(future)).toEqual({
    kind: "head_conflict",
  });
  expect(
    await db
      .selectFrom("source_change_rejections")
      .selectAll()
      .where("id", "=", future.operationId)
      .execute(),
  ).toEqual([]);
  expect(
    await writer.commitSourceChange(
      upsert("future-advance", "future-advance-ref", 1, null, {
        ...source,
        partId: "metadata",
      }),
    ),
  ).toMatchObject({ kind: "committed", parentGeneration: 2 });
  expect(await writer.commitSourceChange(future)).toMatchObject({
    kind: "committed",
    parentGeneration: 3,
    sourceRefId: "future-generation-ref",
  });
  expect(
    await db
      .selectFrom("source_change_rejections")
      .selectAll()
      .where("id", "=", future.operationId)
      .execute(),
  ).toEqual([]);
});

test("a failed AFTER INSERT rejection trigger rolls the receipt and source state back", async () => {
  const { db, writer } = await setup();
  expect(
    await writer.commitSourceChange(
      upsert("rollback-rejection-seed", "rollback-rejection-ref", 0, null),
    ),
  ).toMatchObject({ kind: "committed", parentGeneration: 1 });
  const before = await readSourceMutationState(db);
  await sql`CREATE TRIGGER fail_after_rejection_insert
    AFTER INSERT ON source_change_rejections
    BEGIN SELECT RAISE(ABORT, 'test rejection insert failure'); END`.execute(
    db,
  );
  const rejected = upsert("rollback-rejection-op", "rollback-unused", 0, null);
  await expect(writer.commitSourceChange(rejected)).rejects.toThrow(
    "test rejection insert failure",
  );
  expect(
    await db
      .selectFrom("source_change_rejections")
      .selectAll()
      .where("id", "=", rejected.operationId)
      .execute(),
  ).toEqual([]);
  expect(await readSourceMutationState(db)).toEqual(before);
});
