import {
  OpaqueId,
  SourceMessageRef,
  canonicalChatKey,
  sourceParentKey,
  sourcePartKey,
} from "@telephone/contracts/source";
import {
  exactOriginalInstant,
  firstOriginalIdentity,
} from "./source-original-identity.js";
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
        | "parent_deleted"
        | "generation_exhausted";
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

export interface NormalizedSourceChange {
  kind: ConditionalSourceChange["kind"];
  workerFence: number;
  expectedParentGeneration: number;
  source: SourceMessageRef;
  operationId: string;
  tenantId: string;
  connectionId: string;
  sourceRefId: string | null;
  expectedPart: string | null;
  observedAt: string;
  originalMessageAt: string | null;
  originalMessageAtExact: string | null;
  parentKey: string;
  partKey: string;
  chatKey: string;
  payload: string;
}

export function normalizeConditionalSourceChange(
  proposed: r<ConditionalSourceChange>,
): NormalizedSourceChange {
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
    originalMessageAtExact = exactOriginalInstant(owned.originalMessageAt);
    originalMessageAt = new Date(owned.originalMessageAt).toISOString();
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
  const change = normalizeConditionalSourceChange(proposed);
  if (
    await db
      .selectFrom("source_admission_proposals")
      .select("operation_id")
      .where("operation_id", "=", change.operationId)
      .executeTakeFirst()
  )
    return { kind: "operation_conflict" };
  const outcome = await readSourceChangeOutcome(db, change.operationId);
  if (outcome.kind === "operation_conflict") return outcome;
  if (outcome.kind !== "missing") {
    if (
      outcome.payload !== change.payload ||
      outcome.exactTime !== change.originalMessageAtExact
    )
      return { kind: "operation_conflict" };
    if (outcome.kind === "committed")
      return { kind: "duplicate", ...outcome.result };
    if (outcome.kind === "rejected") return { kind: outcome.reason };
    return { kind: "operation_conflict" };
  }
  return db
    .transaction()
    .execute(async (trx: wr<Transaction<TenantSchema>>) => {
      if (
        await trx
          .selectFrom("source_admission_proposals")
          .select("operation_id")
          .where("operation_id", "=", change.operationId)
          .executeTakeFirst()
      )
        return { kind: "operation_conflict" };
      return commitSourceChangeInTransaction(trx, change);
    });
}

// Shared decisive CAS body; the admission caller adds claims/links in this same transaction.
export async function commitSourceChangeInTransaction(
  trx: wr<Transaction<TenantSchema>>,
  change: r<NormalizedSourceChange>,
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
  } = change;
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
  const fence = await trx
    .updateTable("worker_fence")
    .set({ generation: workerFence })
    .where("id", "=", 1)
    .where("generation", "=", workerFence)
    .where(
      sql<boolean>`NOT EXISTS (SELECT 1 FROM ingest_fence_terminals WHERE generation=${workerFence})`,
    )
    .executeTakeFirst();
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

  if (expectedParentGeneration === Number.MAX_SAFE_INTEGER)
    return { kind: "generation_exhausted" };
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
        original_message_at: parent.original_message_at ?? originalMessageAt,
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
}

export type SourceChangeOutcome =
  | { kind: "missing" }
  | { kind: "operation_conflict" }
  | {
      kind: "committed" | "referenced_replay";
      payload: string;
      exactTime: string | null;
      result: {
        parentGeneration: number;
        sourceRefId: string | null;
        invalidatedMemories: number;
      };
    }
  | {
      kind: "rejected";
      payload: string;
      exactTime: string | null;
      reason: TenantSchema["source_change_rejections"]["reason"];
    }
  | { kind: "semantic_conflict"; payload: string; exactTime: string };

// Verify the historical winner, without requiring its reference to remain the current head.
export async function readVerifiedSourceClaim(
  db: r<Kysely<TenantSchema>>,
  claimId: string,
): Promise<TenantSchema["source_revision_claims"] | null> {
  const claim = await db
    .selectFrom("source_revision_claims")
    .selectAll()
    .where("claim_id", "=", claimId)
    .executeTakeFirst();
  if (claim === undefined) return null;
  const proposal = await db
    .selectFrom("source_admission_proposals")
    .selectAll()
    .where("operation_id", "=", claim.winning_operation_id)
    .executeTakeFirst();
  const intent = await db
    .selectFrom("source_change_intents")
    .selectAll()
    .where("id", "=", claim.winning_operation_id)
    .executeTakeFirst();
  const rejection = await db
    .selectFrom("source_change_rejections")
    .select("id")
    .where("id", "=", claim.winning_operation_id)
    .executeTakeFirst();
  const replay = await db
    .selectFrom("source_claim_replay_receipts")
    .select("operation_id")
    .where("operation_id", "=", claim.winning_operation_id)
    .executeTakeFirst();
  const conflict = await db
    .selectFrom("source_admission_conflicts")
    .select("operation_id")
    .where("operation_id", "=", claim.winning_operation_id)
    .executeTakeFirst();
  const ref = await db
    .selectFrom("source_refs")
    .selectAll()
    .where("id", "=", claim.source_ref_id)
    .executeTakeFirst();
  const link = await db
    .selectFrom("source_admission_observations")
    .selectAll()
    .where("operation_id", "=", claim.winning_operation_id)
    .executeTakeFirst();
  if (
    proposal === undefined ||
    intent === undefined ||
    ref === undefined ||
    link === undefined ||
    rejection !== undefined ||
    replay !== undefined ||
    conflict !== undefined ||
    proposal.claim_id !== claim.claim_id ||
    proposal.tenant_id !== claim.tenant_id ||
    proposal.database_name !== claim.database_name ||
    proposal.key_payload !== claim.key_payload ||
    proposal.semantic_digest !== claim.semantic_digest ||
    proposal.source_ref_id !== claim.source_ref_id ||
    intent.kind !== "upsert" ||
    intent.operation_payload !== proposal.operation_payload ||
    intent.original_message_at_exact !== proposal.original_message_at_exact ||
    intent.result_ref_id !== claim.source_ref_id ||
    intent.parent_generation !== claim.parent_generation ||
    claim.parent_generation !== proposal.expected_parent_generation + 1 ||
    ref.status !== "present" ||
    ref.connection_id !== proposal.owner_connection_id ||
    ref.revision_id !== null ||
    link.claim_id !== claim.claim_id ||
    link.tenant_id !== proposal.tenant_id ||
    link.database_name !== proposal.database_name ||
    link.batch_id !== proposal.batch_id ||
    link.member_index !== proposal.member_index ||
    link.winning_operation_id !== intent.id ||
    link.replay_operation_id !== null
  )
    return null;
  const source = SourceMessageRef.assert({
    chat: {
      network: ref.network,
      accountId: ref.account_id,
      ...(ref.realm_id === null ? {} : { realmId: ref.realm_id }),
      conversationId: ref.conversation_id,
    },
    messageId: ref.message_id,
    ...(ref.part_present === 0 ? {} : { partId: ref.part_id }),
  });
  if (
    source.chat.network !== "whatsapp" ||
    source.chat.realmId !== undefined ||
    source.partId === undefined
  )
    return null;
  const normalized = normalizeConditionalSourceChange({
    kind: "upsert",
    operationId: proposal.operation_id,
    tenantId: proposal.tenant_id,
    connectionId: proposal.owner_connection_id,
    workerFence: proposal.worker_fence,
    source,
    expectedParentGeneration: proposal.expected_parent_generation,
    observedAt: proposal.observed_at,
    sourceRefId: proposal.source_ref_id,
    expectedPartSourceRefId: null,
    originalMessageAt: proposal.original_message_at_exact,
  });
  const canonical = firstOriginalIdentity(
    proposal.owner_connection_id,
    source,
    proposal.batch_id,
    proposal.member_index,
  );
  const member = await db
    .selectFrom("received_batch_members")
    .selectAll()
    .where("tenant_id", "=", proposal.tenant_id)
    .where("database_name", "=", proposal.database_name)
    .where("batch_id", "=", proposal.batch_id)
    .where("member_index", "=", proposal.member_index)
    .executeTakeFirst();
  const sourcePayload = JSON.stringify([
    source.chat.network,
    source.chat.accountId,
    source.chat.realmId ?? null,
    source.chat.conversationId,
    source.messageId,
    source.partId === undefined ? [0] : [1, source.partId],
    [0],
  ]);
  if (
    member === undefined ||
    member.kind !== "message" ||
    member.source_payload !== sourcePayload ||
    member.original_message_at === null ||
    member.observed_at === null ||
    member.source_timestamp !== member.original_message_at ||
    exactOriginalInstant(member.original_message_at) !==
      proposal.original_message_at_exact ||
    new Date(member.observed_at).toISOString() !== proposal.observed_at ||
    canonical.keyPayload !== proposal.key_payload ||
    canonical.claimId !== claim.claim_id ||
    canonical.sourceRefId !== proposal.source_ref_id ||
    canonical.operationId !== proposal.operation_id
  )
    return null;
  if (
    normalized.payload !== proposal.operation_payload ||
    ref.parent_key !== normalized.parentKey ||
    ref.message_key !== normalized.partKey ||
    intent.parent_key !== normalized.parentKey ||
    ref.observed_at !== normalized.observedAt
  )
    return null;
  return claim;
}

// All replay/settlement callers use this discriminator; contradictory receipts fail closed.
export async function readSourceChangeOutcome(
  db: r<Kysely<TenantSchema>>,
  operationId: string,
): Promise<SourceChangeOutcome> {
  const committed = await db
    .selectFrom("source_change_intents")
    .selectAll()
    .where("id", "=", operationId)
    .executeTakeFirst();
  const rejected = await db
    .selectFrom("source_change_rejections")
    .selectAll()
    .where("id", "=", operationId)
    .executeTakeFirst();
  const replay = await db
    .selectFrom("source_claim_replay_receipts")
    .selectAll()
    .where("operation_id", "=", operationId)
    .executeTakeFirst();
  const conflict = await db
    .selectFrom("source_admission_conflicts")
    .selectAll()
    .where("operation_id", "=", operationId)
    .executeTakeFirst();
  const proposal = await db
    .selectFrom("source_admission_proposals")
    .selectAll()
    .where("operation_id", "=", operationId)
    .executeTakeFirst();
  const link = await db
    .selectFrom("source_admission_observations")
    .selectAll()
    .where("operation_id", "=", operationId)
    .executeTakeFirst();
  const count =
    Number(committed !== undefined) +
    Number(rejected !== undefined) +
    Number(replay !== undefined) +
    Number(conflict !== undefined);
  if (count > 1) return { kind: "operation_conflict" };
  if (count === 0)
    return link === undefined
      ? { kind: "missing" }
      : { kind: "operation_conflict" };
  const receipt = committed ?? rejected ?? replay ?? conflict;
  if (receipt === undefined) return { kind: "operation_conflict" };
  if (proposal === undefined) {
    if (replay !== undefined || conflict !== undefined || link !== undefined)
      return { kind: "operation_conflict" };
    const claimed = await db
      .selectFrom("source_revision_claims")
      .select("claim_id")
      .where("winning_operation_id", "=", operationId)
      .executeTakeFirst();
    if (claimed !== undefined) return { kind: "operation_conflict" };
  } else {
    if (
      proposal.operation_payload !== receipt.operation_payload ||
      proposal.original_message_at_exact !== receipt.original_message_at_exact
    )
      return { kind: "operation_conflict" };
    if (rejected !== undefined) {
      if (link !== undefined) return { kind: "operation_conflict" };
    } else {
      const claim = await readVerifiedSourceClaim(db, proposal.claim_id);
      if (
        claim === null ||
        claim.key_payload !== proposal.key_payload ||
        claim.tenant_id !== proposal.tenant_id ||
        claim.database_name !== proposal.database_name
      )
        return { kind: "operation_conflict" };
      if (conflict !== undefined) {
        if (
          link !== undefined ||
          conflict.semantic_digest !== proposal.semantic_digest ||
          conflict.winning_digest !== claim.semantic_digest ||
          conflict.semantic_digest === claim.semantic_digest ||
          conflict.claim_id !== claim.claim_id ||
          conflict.tenant_id !== proposal.tenant_id ||
          conflict.database_name !== proposal.database_name ||
          conflict.batch_id !== proposal.batch_id ||
          conflict.member_index !== proposal.member_index
        )
          return { kind: "operation_conflict" };
      } else if (
        claim.semantic_digest !== proposal.semantic_digest ||
        link === undefined ||
        link.claim_id !== claim.claim_id ||
        link.tenant_id !== proposal.tenant_id ||
        link.database_name !== proposal.database_name ||
        link.batch_id !== proposal.batch_id ||
        link.member_index !== proposal.member_index ||
        (committed !== undefined &&
          (claim.winning_operation_id !== operationId ||
            link.winning_operation_id !== operationId ||
            link.replay_operation_id !== null)) ||
        (replay !== undefined &&
          (link.winning_operation_id !== null ||
            link.replay_operation_id !== operationId ||
            replay.winning_operation_id !== claim.winning_operation_id ||
            replay.source_ref_id !== claim.source_ref_id ||
            replay.parent_generation !== claim.parent_generation ||
            replay.claim_id !== claim.claim_id ||
            replay.semantic_digest !== claim.semantic_digest ||
            replay.tenant_id !== proposal.tenant_id ||
            replay.database_name !== proposal.database_name ||
            replay.batch_id !== proposal.batch_id ||
            replay.member_index !== proposal.member_index))
      )
        return { kind: "operation_conflict" };
    }
  }
  const base = {
    payload: receipt.operation_payload,
    exactTime: receipt.original_message_at_exact,
  };
  if (committed !== undefined)
    return {
      kind: "committed",
      ...base,
      result: {
        parentGeneration: committed.parent_generation,
        sourceRefId: committed.result_ref_id,
        invalidatedMemories: committed.invalidated_memories,
      },
    };
  if (rejected !== undefined)
    return { kind: "rejected", ...base, reason: rejected.reason };
  if (replay !== undefined)
    return {
      kind: "referenced_replay",
      ...base,
      result: {
        parentGeneration: replay.parent_generation,
        sourceRefId: replay.source_ref_id,
        invalidatedMemories: 0,
      },
    };
  if (conflict !== undefined)
    return {
      kind: "semantic_conflict",
      payload: conflict.operation_payload,
      exactTime: conflict.original_message_at_exact,
    };
  return { kind: "operation_conflict" };
}
