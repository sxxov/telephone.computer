import {
  OpaqueId,
  SourceMessageRef,
  canonicalChatKey,
  sourceParentKey,
  sourcePartKey,
} from "@telephone/contracts/source";
import { NativeUtcInstant } from "@telephone/contracts/ingest";
import { sql, type Kysely, type Transaction } from "kysely";

import type { TenantSchema } from "./tenant.js";

interface ChangeBase {
  operationId: string;
  tenantId: string;
  connectionId: string;
  workerFence: number;
  source: SourceMessageRef;
  expectedParentGeneration: number;
  observedAt: string;
}

export type ConditionalSourceChange = ChangeBase &
  (
    | {
        kind: "upsert";
        originalMessageAt: string | null;
        sourceRefId: string;
        expectedPartSourceRefId: string | null;
      }
    | {
        kind: "delete_part";
        originalMessageAt?: never;
        sourceRefId: string;
        expectedPartSourceRefId: string | null;
      }
    | {
        kind: "delete_message";
        sourceRefId?: never;
        expectedPartSourceRefId?: never;
      }
  );

export type SourceChangeResult =
  | {
      kind: "committed" | "duplicate";
      parentGeneration: number;
      sourceRefId: string | null;
      invalidatedMemories: number;
    }
  | {
      kind:
        | "operation_conflict"
        | "tenant_mismatch"
        | "stale_fence"
        | "head_conflict"
        | "source_time_conflict"
        | "parent_deleted";
    };

interface PriorChange {
  operation_payload: string;
  original_message_at_exact: string | null;
  result_ref_id: string | null;
  parent_generation: number;
  invalidated_memories: number;
}

async function readPrior(
  db: r<Kysely<TenantSchema>>,
  operationId: string,
): Promise<PriorChange | undefined> {
  return db
    .selectFrom("source_change_intents")
    .select([
      "operation_payload",
      "original_message_at_exact",
      "result_ref_id",
      "parent_generation",
      "invalidated_memories",
    ])
    .where("id", "=", operationId)
    .executeTakeFirst();
}

export function normalizeConditionalSourceChange(
  proposed: r<ConditionalSourceChange>,
) {
  const validatedSource = SourceMessageRef.assert(proposed.source);
  const owned: ConditionalSourceChange = {
    ...proposed,
    source: { ...validatedSource, chat: { ...validatedSource.chat } },
  };
  const source = owned.source;
  const operationId = OpaqueId.assert(owned.operationId);
  const tenantId = OpaqueId.assert(owned.tenantId);
  const connectionId = OpaqueId.assert(owned.connectionId);
  const sourceRefId =
    owned.kind === "delete_message" ? null : OpaqueId.assert(owned.sourceRefId);
  const expectedPart =
    owned.kind === "delete_message"
      ? null
      : owned.expectedPartSourceRefId === null
        ? null
        : OpaqueId.assert(owned.expectedPartSourceRefId);
  if (
    !Number.isSafeInteger(owned.workerFence) ||
    owned.workerFence < 0 ||
    !Number.isSafeInteger(owned.expectedParentGeneration) ||
    owned.expectedParentGeneration < 0 ||
    (owned.kind === "delete_message" && source.partId !== undefined)
  ) {
    throw new Error("Invalid conditional source change");
  }
  const observedAt = new Date(owned.observedAt).toISOString();
  let originalMessageAt: string | null = null;
  let originalMessageAtExact: string | null = null;
  if (owned.kind === "upsert" && owned.originalMessageAt !== null) {
    const instant = NativeUtcInstant.assert(owned.originalMessageAt);
    originalMessageAtExact = `${instant.slice(0, 19)}.${instant.slice(20, -1).padEnd(9, "0")}Z`;
    originalMessageAt = new Date(instant).toISOString();
  }
  const parentKey = sourceParentKey(source);
  const partKey = sourcePartKey(source);
  const chatKey = canonicalChatKey(source.chat);
  const payload = JSON.stringify([
    tenantId,
    connectionId,
    owned.workerFence,
    owned.kind,
    parentKey,
    owned.kind === "delete_message" ? null : partKey,
    source.revisionId ?? null,
    sourceRefId,
    owned.expectedParentGeneration,
    expectedPart,
    observedAt,
    ...(originalMessageAt === null ? [] : [originalMessageAt]),
  ]);
  return {
    kind: owned.kind,
    workerFence: owned.workerFence,
    expectedParentGeneration: owned.expectedParentGeneration,
    source,
    operationId,
    tenantId,
    connectionId,
    sourceRefId,
    expectedPart,
    observedAt,
    originalMessageAt,
    originalMessageAtExact,
    parentKey,
    partKey,
    chatKey,
    payload,
  };
}

// Storage CAS only: the caller must prove source chronology before admission.
export async function commitConditionalSourceChange(
  db: wr<Kysely<TenantSchema>>,
  proposed: r<ConditionalSourceChange>,
): Promise<SourceChangeResult> {
  const {
    kind,
    workerFence,
    expectedParentGeneration,
    source,
    operationId,
    tenantId,
    connectionId,
    sourceRefId,
    expectedPart,
    observedAt,
    originalMessageAt,
    originalMessageAtExact,
    parentKey,
    partKey,
    payload,
  } = normalizeConditionalSourceChange(proposed);
  const previous = await readPrior(db, operationId);
  const previousRejection = await db
    .selectFrom("source_change_rejections")
    .select(["operation_payload", "original_message_at_exact", "reason"])
    .where("id", "=", operationId)
    .executeTakeFirst();
  if (previous !== undefined && previousRejection !== undefined) {
    return { kind: "operation_conflict" };
  }
  if (previous !== undefined) {
    return previous.operation_payload === payload &&
      previous.original_message_at_exact === originalMessageAtExact
      ? {
          kind: "duplicate",
          parentGeneration: previous.parent_generation,
          sourceRefId: previous.result_ref_id,
          invalidatedMemories: previous.invalidated_memories,
        }
      : { kind: "operation_conflict" };
  }
  if (previousRejection !== undefined) {
    return previousRejection.operation_payload === payload &&
      previousRejection.original_message_at_exact === originalMessageAtExact
      ? { kind: previousRejection.reason }
      : { kind: "operation_conflict" };
  }

  return db
    .transaction()
    .execute(async (trx: wr<Transaction<TenantSchema>>) => {
      const fence = await trx
        .updateTable("worker_fence")
        .set({ generation: workerFence })
        .where("id", "=", 1)
        .where("generation", "=", workerFence)
        .executeTakeFirst();
      const committed = await readPrior(trx, operationId);
      const rejected = await trx
        .selectFrom("source_change_rejections")
        .select(["operation_payload", "original_message_at_exact", "reason"])
        .where("id", "=", operationId)
        .executeTakeFirst();
      if (committed !== undefined && rejected !== undefined) {
        return { kind: "operation_conflict" };
      }
      if (committed !== undefined) {
        return committed.operation_payload === payload &&
          committed.original_message_at_exact === originalMessageAtExact
          ? {
              kind: "duplicate",
              parentGeneration: committed.parent_generation,
              sourceRefId: committed.result_ref_id,
              invalidatedMemories: committed.invalidated_memories,
            }
          : { kind: "operation_conflict" };
      }
      if (rejected !== undefined) {
        return rejected.operation_payload === payload &&
          rejected.original_message_at_exact === originalMessageAtExact
          ? { kind: rejected.reason }
          : { kind: "operation_conflict" };
      }
      if (fence.numUpdatedRows !== 1n) return { kind: "stale_fence" };
      const identity = await trx
        .selectFrom("tenant_identity")
        .select("tenant_id")
        .where("id", "=", 1)
        .executeTakeFirst();
      if (identity?.tenant_id !== tenantId) return { kind: "tenant_mismatch" };

      const parent = await trx
        .selectFrom("source_parent_heads")
        .select([
          "generation",
          "status",
          "original_message_at",
          "original_message_at_exact",
        ])
        .where("parent_key", "=", parentKey)
        .executeTakeFirst();
      if ((parent?.generation ?? 0) !== expectedParentGeneration) {
        if ((parent?.generation ?? 0) > expectedParentGeneration) {
          await trx
            .insertInto("source_change_rejections")
            .values({
              id: operationId,
              operation_payload: payload,
              original_message_at_exact: originalMessageAtExact,
              reason: "head_conflict",
              created_at: observedAt,
            })
            .execute();
        }
        return { kind: "head_conflict" };
      }
      if (parent?.status === "deleted") {
        await trx
          .insertInto("source_change_rejections")
          .values({
            id: operationId,
            operation_payload: payload,
            original_message_at_exact: originalMessageAtExact,
            reason: "parent_deleted",
            created_at: observedAt,
          })
          .execute();
        return { kind: "parent_deleted" };
      }
      if (
        kind === "upsert" &&
        ((originalMessageAt !== null &&
          parent?.original_message_at !== null &&
          parent?.original_message_at !== undefined &&
          parent.original_message_at !== originalMessageAt) ||
          (originalMessageAtExact !== null &&
            parent?.original_message_at_exact !== null &&
            parent?.original_message_at_exact !== undefined &&
            parent.original_message_at_exact !== originalMessageAtExact))
      ) {
        await trx
          .insertInto("source_change_rejections")
          .values({
            id: operationId,
            operation_payload: payload,
            original_message_at_exact: originalMessageAtExact,
            reason: "source_time_conflict",
            created_at: observedAt,
          })
          .execute();
        return { kind: "source_time_conflict" };
      }
      let partHead: { current_source_ref_id: string } | undefined;
      if (kind !== "delete_message") {
        partHead = await trx
          .selectFrom("source_heads")
          .select("current_source_ref_id")
          .where("message_key", "=", partKey)
          .executeTakeFirst();
        if ((partHead?.current_source_ref_id ?? null) !== expectedPart) {
          await trx
            .insertInto("source_change_rejections")
            .values({
              id: operationId,
              operation_payload: payload,
              original_message_at_exact: originalMessageAtExact,
              reason: "head_conflict",
              created_at: observedAt,
            })
            .execute();
          return { kind: "head_conflict" };
        }
      }

      const nextGeneration = expectedParentGeneration + 1;
      if (parent === undefined) {
        await trx
          .insertInto("source_parent_heads")
          .values({
            parent_key: parentKey,
            status: kind === "delete_message" ? "deleted" : "active",
            generation: nextGeneration,
            revision_id: source.revisionId ?? null,
            changed_at: observedAt,
            original_message_at: originalMessageAt,
            original_message_at_exact: originalMessageAtExact,
          })
          .execute();
      } else {
        await trx
          .updateTable("source_parent_heads")
          .set({
            status: kind === "delete_message" ? "deleted" : "active",
            generation: nextGeneration,
            revision_id: source.revisionId ?? null,
            changed_at: observedAt,
            original_message_at:
              parent.original_message_at ?? originalMessageAt,
            original_message_at_exact:
              parent.original_message_at_exact ?? originalMessageAtExact,
          })
          .where("parent_key", "=", parentKey)
          .where("generation", "=", expectedParentGeneration)
          .execute();
      }

      if (parent?.original_message_at === null && originalMessageAt !== null) {
        await trx
          .updateTable("replyable_messages")
          .set({ source_timestamp: originalMessageAt })
          .where("message_key", "=", parentKey)
          .execute();
      }

      const affectedRefs =
        kind === "delete_message"
          ? (
              await trx
                .selectFrom("source_refs")
                .select("id")
                .where("parent_key", "=", parentKey)
                .execute()
            ).map((row: r<{ id: string }>) => row.id)
          : partHead === undefined
            ? []
            : [partHead.current_source_ref_id];
      if (kind !== "delete_message" && sourceRefId !== null) {
        await trx
          .insertInto("source_refs")
          .values({
            id: sourceRefId,
            message_key: partKey,
            parent_key: parentKey,
            part_present: source.partId === undefined ? 0 : 1,
            part_id: source.partId ?? null,
            status: kind === "upsert" ? "present" : "deleted",
            connection_id: connectionId,
            network: source.chat.network,
            account_id: source.chat.accountId,
            realm_id: source.chat.realmId ?? null,
            conversation_id: source.chat.conversationId,
            message_id: source.messageId,
            revision_id: source.revisionId ?? null,
            observed_at: observedAt,
          })
          .execute();
        if (partHead === undefined) {
          await trx
            .insertInto("source_heads")
            .values({
              message_key: partKey,
              current_source_ref_id: sourceRefId,
            })
            .execute();
        } else {
          await trx
            .updateTable("source_heads")
            .set({ current_source_ref_id: sourceRefId })
            .where("message_key", "=", partKey)
            .where("current_source_ref_id", "=", partHead.current_source_ref_id)
            .execute();
        }
      }

      let invalidatedMemories = 0;
      if (affectedRefs.length > 0) {
        const citations = await trx
          .selectFrom("memory_citations")
          .select(["memory_id", "source_ref_id"])
          .where("source_ref_id", "in", affectedRefs)
          .execute();
        const memoryIds = new Set<string>();
        for (const citation of citations) {
          memoryIds.add(citation.memory_id);
          await sql`INSERT OR IGNORE INTO memory_invalidations
          (id, memory_id, source_ref_id, reason, invalidated_at)
          VALUES (${crypto.randomUUID()}, ${citation.memory_id},
            ${citation.source_ref_id},
            ${kind === "upsert" ? "source_edited" : "source_deleted"},
            ${observedAt})`.execute(trx);
        }
        if (memoryIds.size > 0) {
          const removed = await trx
            .deleteFrom("memory_active")
            .where("memory_id", "in", [...memoryIds])
            .executeTakeFirst();
          invalidatedMemories = Number(removed.numDeletedRows);
        }
      }
      await trx
        .insertInto("source_change_intents")
        .values({
          id: operationId,
          parent_key: parentKey,
          kind,
          operation_payload: payload,
          original_message_at_exact: originalMessageAtExact,
          result_ref_id: sourceRefId,
          parent_generation: nextGeneration,
          invalidated_memories: invalidatedMemories,
          created_at: observedAt,
          processed_at: null,
        })
        .execute();
      return {
        kind: "committed",
        parentGeneration: nextGeneration,
        sourceRefId,
        invalidatedMemories,
      };
    });
}
