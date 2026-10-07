import type { ReplyabilityAdmission } from "../../suggest/src/replyable.js";
import type { ReplyabilityClassification } from "@telephone/contracts/suggestions";
import {
  resolveOrSealRequiredWork,
  reserveExtractionAttempt,
  reserveClassificationAttempt,
  settleExtractionAttempt,
  settleClassificationAttempt,
  checkExtractionOutcomeCommit,
  checkSealedExtractionInput,
  recordClassificationReceipt,
  readSealedPriorHeads,
  finalizeObservedWork,
  finalizeContinuedObservedWork,
  recordKnownBatchContinuation,
  recordBatchContinuationSocket,
  recordContinuationContextProof,
  publishContinuationSuggestion,
  validateObservedFinalization,
  type FinalizeObservedWorkInput,
  type ContinuedObservedFinalization,
  type ObservedFinalProof,
  type ObservedGroupReceipt,
  type ObservedTerminalCandidate,
  type ClassificationReceiptInput,
  type ClassificationReceiptResult,
  type ExtractionOutcomeInput,
  type ReserveExtractionAttemptInput,
  type ReserveClassificationAttemptInput,
  type ReserveObservedAttemptResult,
  type ObservedAttemptSettlement,
  type ObservedSettlementResult,
  type ObservedWorkTables,
  type ResolveRequiredWorkInput,
  type RequiredWorkResult,
} from "./observed-work.js";
import { Kysely, sql, type Transaction } from "kysely";
import { LibsqlDialect } from "kysely-libsql";
import { createHash } from "node:crypto";
import {
  CanonicalUtcInstant,
  MemoryExtractionCandidate,
  MAX_CALENDAR_CANDIDATES,
  MAX_MEMORY_SOURCE_REFS,
  MAX_MEMORY_SUPERSESSIONS,
  type CalendarCandidate,
} from "@telephone/contracts/memory";
import {
  CanonicalChatRef,
  OpaqueId,
  canonicalChatKey,
  SafeNonnegativeRevision,
} from "@telephone/contracts/source";
import {
  RecordReceivedManifest,
  type IngestSocketGrant,
  type IngestLease,
} from "@telephone/contracts/ingest";
import type { IngestScope } from "@telephone/contracts/control";
import type { AcceptedPaidChatTerminal } from "@telephone/contracts/observed-work";
import {
  IngestResource,
  ingestResourceKey,
} from "@telephone/contracts/control";

import {
  commitConditionalSourceChange,
  type ConditionalSourceChange,
  type SourceChangeResult,
} from "./source-change.js";
import {
  freezeFirstOriginalProposal,
  commitClaimedFirstOriginal,
  type FirstOriginalInput,
  type FrozenFirstOriginal,
} from "./source-admission.js";
import {
  recordReceivedManifest,
  type OwnedReceivedManifest,
} from "./received-manifests.js";

interface SourceAdmissionMember {
  tenant_id: string;
  database_name: string;
  batch_id: string;
  member_index: number;
}
interface SourceAdmissionReceipt extends SourceAdmissionMember {
  operation_id: string;
  claim_id: string;
  semantic_digest: string;
  operation_payload: string;
  original_message_at_exact: string;
}

export interface TenantSchema extends ObservedWorkTables {
  ingest_fence_terminals: {
    reservation_id: string;
    tenant_id: string;
    database_name: string;
    resource_payload: string;
    generation: number | null;
    terminalized_at: string;
  };
  source_admission_proposals: SourceAdmissionReceipt & {
    reservation_id: string;
    resource_payload: string;
    worker_fence: number;
    owner_connection_id: string;
    key_payload: string;
    expected_parent_generation: number;
    source_ref_id: string;
    observed_at: string;
  };
  source_revision_claims: {
    claim_id: string;
    tenant_id: string;
    database_name: string;
    key_payload: string;
    semantic_digest: string;
    winning_operation_id: string;
    source_ref_id: string;
    parent_generation: number;
  };
  source_claim_replay_receipts: SourceAdmissionReceipt & {
    winning_operation_id: string;
    source_ref_id: string;
    parent_generation: number;
  };
  source_admission_conflicts: SourceAdmissionReceipt & {
    winning_digest: string;
    reason: "semantic_conflict";
  };
  source_admission_observations: SourceAdmissionMember & {
    operation_id: string;
    claim_id: string;
    winning_operation_id: string | null;
    replay_operation_id: string | null;
  };
  received_batches: {
    batch_id: string;
    tenant_id: string;
    database_name: string;
    reservation_id: string;
    resource_payload: string;
    worker_fence: number;
    scope_payload: string;
    scope_id: string;
    window_id: string;
    window_after: string;
    window_through: string;
    window_identity_digest: string;
    subset_after: string;
    subset_through: string;
    encoder_version: number;
    body_sha256: string;
    body_bytes: number;
    observation_count: number;
    lease_id: string;
    lease_generation: number;
    recorded_at: string;
  };
  received_batch_members: {
    tenant_id: string;
    database_name: string;
    batch_id: string;
    member_index: number;
    sequence: string;
    kind: "message" | "edit" | "delete_part" | "delete_message";
    event_id: string;
    source_payload: string;
    observed_at: string | null;
    source_timestamp: string | null;
    original_message_at: string | null;
  };
  received_stage_attempts: {
    claim_id: string;
    tenant_id: string;
    database_name: string;
    batch_id: string;
    grant_id: string;
    socket_id: string;
    operation_id: string;
    grant_payload: string;
    declaration_payload: string;
    recorded_at: string;
  };
  ingest_fence_claims: {
    reservation_id: string;
    tenant_id: string;
    database_name: string;
    resource_payload: string;
    generation: number;
    recorded_at: string;
  };
  tenant_identity: {
    id: number;
    tenant_id: string;
    database_name: string;
    created_at: string;
  };
  replyable_messages: {
    message_key: string;
    classified_source_ref_id: string;
    source_timestamp: string;
    classification_revision: string;
    replyable: 0 | 1;
    classified_at: string;
  };
  worker_fence: {
    id: number;
    generation: number;
  };
  source_refs: {
    id: string;
    message_key: string;
    parent_key: string;
    part_present: 0 | 1;
    part_id: string | null;
    status: "present" | "deleted";
    connection_id: string;
    network: string;
    account_id: string;
    realm_id: string | null;
    conversation_id: string;
    message_id: string;
    revision_id: string | null;
    observed_at: string;
  };
  source_heads: {
    message_key: string;
    current_source_ref_id: string;
  };
  source_parent_heads: {
    parent_key: string;
    status: "active" | "deleted";
    generation: number;
    revision_id: string | null;
    changed_at: string;
    original_message_at: string | null;
    original_message_at_exact: string | null;
  };
  source_change_intents: {
    id: string;
    parent_key: string;
    kind: "upsert" | "delete_part" | "delete_message";
    operation_payload: string;
    original_message_at_exact: string | null;
    result_ref_id: string | null;
    parent_generation: number;
    invalidated_memories: number;
    created_at: string;
    processed_at: string | null;
  };
  source_change_rejections: {
    id: string;
    operation_payload: string;
    original_message_at_exact: string | null;
    reason: "head_conflict" | "source_time_conflict" | "parent_deleted";
    created_at: string;
  };
  memory_events: {
    id: string;
    connection_id: string;
    network: string;
    account_id: string;
    realm_id: string | null;
    conversation_id: string;
    content: string;
    recorded_at: string;
    source_start_at: string;
    source_end_at: string;
    extraction_version: string;
  };
  memory_citations: {
    memory_id: string;
    source_ref_id: string;
  };
  memory_supersessions: {
    old_memory_id: string;
    new_memory_id: string;
  };
  memory_invalidations: {
    id: string;
    memory_id: string;
    source_ref_id: string;
    reason: "source_deleted" | "source_edited";
    invalidated_at: string;
  };
  memory_active: {
    memory_id: string;
  };
  calendar_entries: {
    id: string;
    memory_id: string;
    previous_entry_id: string | null;
    connection_id: string;
    chat_key: string;
    recorded_at: string;
    kind: "date" | "instant" | "range" | "cancel";
    from_at: string | null;
    to_at: string | null;
    from_date: string | null;
    to_date: string | null;
    time_zone: string | null;
    time_zone_source_ref_id: string | null;
  };
  processing_receipts: {
    job_key: string;
    receipt_id: string;
    funding_group_id: string;
    worker_fence: number;
    memory_id: string | null;
    committed_at: string | null;
    semantic_digest: string;
    outcome: "pending" | "memory" | "no_candidate";
  };
}

export interface CommitCalendarEntry {
  id: string;
  value: CalendarCandidate;
}

export interface CommitMemoryInput {
  jobKey: string;
  receiptId: string;
  fundingGroupId: string;
  workerFence: number;
  memory: {
    id: string;
    connectionId: string;
    network: string;
    accountId: string;
    realmId: string | null;
    conversationId: string;
    content: string;
    recordedAt: string;
    sourceStartAt: string;
    sourceEndAt: string;
    extractionVersion: string;
  };
  sourceRefIds: readonly string[];
  supersedesIds?: readonly string[];
  calendarEntries: readonly CommitCalendarEntry[];
}

export type CommitMemoryResult =
  | { kind: "committed"; receiptId: string }
  | { kind: "duplicate"; receiptId: string }
  | { kind: "stale_fence" }
  | { kind: "stale_source" }
  | { kind: "chat_mismatch" }
  | { kind: "invalid_supersession" }
  | { kind: "invalid_calendar" }
  | { kind: "calendar_head_conflict" }
  | { kind: "receipt_conflict" };

export const MAX_NO_MEMORY_COMMIT_BYTES = 64 * 1024;

export interface CommitNoMemoryInput {
  jobKey: string;
  receiptId: string;
  fundingGroupId: string;
  workerFence: number;
  connectionId: string;
  chat: CanonicalChatRef;
  sourceStartAt: string;
  sourceEndAt: string;
  sources: readonly {
    sourceRefId: string;
    occurredAt: string | null;
    primary: boolean;
  }[];
  model: string;
  promptVersion: string;
  extractionVersion: string;
  completedAt: string;
}

export type CommitNoMemoryResult =
  | { kind: "committed" | "duplicate"; receiptId: string }
  | {
      kind:
        "stale_fence" | "stale_source" | "chat_mismatch" | "receipt_conflict";
    };

function replayProcessingReceipt(
  receipt:
    | r<
        Pick<
          TenantSchema["processing_receipts"],
          "receipt_id" | "outcome" | "semantic_digest"
        >
      >
    | undefined,
  outcome: "memory" | "no_candidate",
  digest: string,
):
  | { kind: "duplicate"; receiptId: string }
  | { kind: "receipt_conflict" }
  | undefined {
  if (receipt === undefined || receipt.outcome === "pending") return undefined;
  return receipt.outcome === outcome && receipt.semantic_digest === digest
    ? { kind: "duplicate", receiptId: receipt.receipt_id }
    : { kind: "receipt_conflict" };
}

export async function openTenantDatabase(
  trustedUrl: string,
  trustedAuthToken: string | undefined = undefined,
): Promise<Kysely<TenantSchema>> {
  const db = new Kysely<TenantSchema>({
    dialect: new LibsqlDialect({
      url: trustedUrl,
      ...(trustedAuthToken === undefined
        ? {}
        : { authToken: trustedAuthToken }),
    }),
  });
  try {
    await sql`PRAGMA foreign_keys = ON`.execute(db);
    await sql`PRAGMA busy_timeout = 250`.execute(db);
    return db;
  } catch (error: unknown) {
    await db.destroy();
    throw error;
  }
}

export async function claimTenantIdentity(
  db: wr<Kysely<TenantSchema>>,
  tenantId: string,
  databaseName: string,
): Promise<void> {
  if (tenantId.length === 0 || databaseName.length === 0) {
    throw new Error("Tenant identity requires nonempty identifiers");
  }
  await db.transaction().execute(async (trx: wr<Transaction<TenantSchema>>) => {
    await sql`INSERT OR IGNORE INTO tenant_identity
      (id, tenant_id, database_name, created_at)
      VALUES (1, ${tenantId}, ${databaseName}, ${new Date().toISOString()})`.execute(
      trx,
    );
    const identity = await trx
      .selectFrom("tenant_identity")
      .select(["tenant_id", "database_name"])
      .where("id", "=", 1)
      .executeTakeFirstOrThrow();
    if (
      identity.tenant_id !== tenantId ||
      identity.database_name !== databaseName
    ) {
      throw new Error("Tenant database identity mismatch");
    }
  });
}

type MemoryCommitPreparation =
  | {
      kind: "ready";
      digest: string;
      chatKey: string;
      memory: CommitMemoryInput["memory"];
      supersedesIds: readonly string[];
    }
  | { kind: "invalid_supersession" | "invalid_calendar" };
function prepareMemoryCommit(
  input: r<CommitMemoryInput>,
): MemoryCommitPreparation {
  if (input.sourceRefIds.length === 0) {
    throw new Error("Memory commit requires a citation");
  }
  const supersedesIds = input.supersedesIds ?? [];
  if (
    supersedesIds.length > 100 ||
    new Set(supersedesIds).size !== supersedesIds.length ||
    supersedesIds.includes(input.memory.id)
  ) {
    return { kind: "invalid_supersession" };
  }

  const memory = input.memory;
  const chat = {
    network: memory.network,
    accountId: memory.accountId,
    conversationId: memory.conversationId,
    ...(memory.realmId === null ? {} : { realmId: memory.realmId }),
  };
  if (
    !CanonicalChatRef.allows(chat) ||
    !CanonicalUtcInstant.allows(memory.sourceStartAt) ||
    !CanonicalUtcInstant.allows(memory.sourceEndAt) ||
    memory.sourceStartAt >= memory.sourceEndAt ||
    !CanonicalUtcInstant.allows(memory.recordedAt) ||
    ![
      memory.id,
      memory.connectionId,
      input.jobKey,
      input.receiptId,
      input.fundingGroupId,
      memory.extractionVersion,
    ].every((value: string) => OpaqueId.allows(value)) ||
    !MemoryExtractionCandidate.allows({
      content: memory.content,
      sourceRefIds: [...input.sourceRefIds],
      supersedesIds: [...supersedesIds],
      calendar: input.calendarEntries.map(
        (entry: r<CommitCalendarEntry>) => entry.value,
      ),
    })
  ) {
    throw new Error("Invalid memory commit input");
  }
  const chatKey = canonicalChatKey(chat);
  const entryIds = new Set<string>();
  const previousIds = new Set<string>();
  const operations: string[] = [];
  for (const entry of input.calendarEntries) {
    const value = entry.value;
    if (!OpaqueId.allows(entry.id) || entryIds.has(entry.id)) {
      return { kind: "invalid_calendar" };
    }
    entryIds.add(entry.id);
    if (value.previousEntryId !== null) {
      if (previousIds.has(value.previousEntryId))
        return { kind: "invalid_calendar" };
      previousIds.add(value.previousEntryId);
    }
    if (
      (value.kind === "instant" || value.kind === "range") &&
      !input.sourceRefIds.includes(value.timeZoneSourceRefId)
    ) {
      return { kind: "invalid_calendar" };
    }
    operations.push(
      JSON.stringify([
        value.kind,
        value.previousEntryId,
        value.kind === "instant" || value.kind === "range"
          ? value.fromAt
          : null,
        value.kind === "instant" || value.kind === "range" ? value.toAt : null,
        value.kind === "date" ? value.fromDate : null,
        value.kind === "date" ? value.toDate : null,
        value.kind === "instant" || value.kind === "range"
          ? value.timeZone
          : null,
        value.kind === "instant" || value.kind === "range"
          ? value.timeZoneSourceRefId
          : null,
      ]),
    );
  }
  for (const previousId of previousIds) {
    if (entryIds.has(previousId)) return { kind: "invalid_calendar" };
  }
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        1,
        memory.connectionId,
        chatKey,
        memory.content,
        memory.sourceStartAt,
        memory.sourceEndAt,
        memory.extractionVersion,
        [...input.sourceRefIds].sort(),
        [...supersedesIds].sort(),
        operations.sort(),
      ]),
    )
    .digest("hex");

  return { kind: "ready", digest, chatKey, memory, supersedesIds };
}
export async function commitMemoryInTransaction(
  trx: wr<Transaction<TenantSchema>>,
  input: r<CommitMemoryInput>,
): Promise<CommitMemoryResult> {
  const prepared = prepareMemoryCommit(input);
  if (prepared.kind !== "ready") return prepared;
  const { digest, chatKey, memory, supersedesIds } = prepared;

  await sql`PRAGMA busy_timeout = 250`.execute(trx);
  const replay = await trx
    .selectFrom("processing_receipts")
    .select(["receipt_id", "outcome", "semantic_digest"])
    .where("job_key", "=", input.jobKey)
    .executeTakeFirst();
  const replayResult = replayProcessingReceipt(replay, "memory", digest);
  if (replayResult !== undefined) return replayResult;
  const fence = await trx
    .updateTable("worker_fence")
    .set({ generation: input.workerFence })
    .where("id", "=", 1)
    .where("generation", "=", input.workerFence)
    .where(
      sql<boolean>`NOT EXISTS (SELECT 1 FROM ingest_fence_terminals WHERE generation=${input.workerFence})`,
    )
    .executeTakeFirst();
  const committed = await trx
    .selectFrom("processing_receipts")
    .select(["receipt_id", "outcome", "semantic_digest"])
    .where("job_key", "=", input.jobKey)
    .executeTakeFirst();
  const committedResult = replayProcessingReceipt(committed, "memory", digest);
  if (committedResult !== undefined) return committedResult;
  if (fence.numUpdatedRows !== 1n) return { kind: "stale_fence" };

  for (const sourceRefId of input.sourceRefIds) {
    const source = await trx
      .selectFrom("source_refs")
      .innerJoin(
        "source_heads",
        "source_heads.current_source_ref_id",
        "source_refs.id",
      )
      .innerJoin(
        "source_parent_heads",
        "source_parent_heads.parent_key",
        "source_refs.parent_key",
      )
      .select([
        "source_refs.connection_id",
        "source_refs.network",
        "source_refs.account_id",
        "source_refs.realm_id",
        "source_refs.conversation_id",
      ])
      .where("source_refs.id", "=", sourceRefId)
      .where("source_refs.status", "=", "present")
      .where("source_parent_heads.status", "=", "active")
      .executeTakeFirst();
    if (source === undefined) return { kind: "stale_source" };
    if (
      source.connection_id !== input.memory.connectionId ||
      source.network !== input.memory.network ||
      source.account_id !== input.memory.accountId ||
      source.realm_id !== input.memory.realmId ||
      source.conversation_id !== input.memory.conversationId
    ) {
      return { kind: "chat_mismatch" };
    }
  }

  for (const oldMemoryId of supersedesIds) {
    const old = await trx
      .selectFrom("memory_events")
      .select([
        "connection_id",
        "network",
        "account_id",
        "realm_id",
        "conversation_id",
      ])
      .where("id", "=", oldMemoryId)
      .executeTakeFirst();
    if (
      old === undefined ||
      old.connection_id !== input.memory.connectionId ||
      old.network !== input.memory.network ||
      old.account_id !== input.memory.accountId ||
      old.realm_id !== input.memory.realmId ||
      old.conversation_id !== input.memory.conversationId
    ) {
      return { kind: "invalid_supersession" };
    }
  }

  for (const entry of input.calendarEntries) {
    const previousId = entry.value.previousEntryId;
    if (previousId === null) continue;
    const previous = await trx
      .selectFrom("calendar_entries as calendar")
      .innerJoin("memory_events as memory", "memory.id", "calendar.memory_id")
      .select([
        "calendar.memory_id",
        "calendar.kind",
        "calendar.connection_id",
        "calendar.chat_key",
        "calendar.recorded_at",
        "memory.connection_id as memory_connection",
        "memory.network",
        "memory.account_id",
        "memory.realm_id",
        "memory.conversation_id",
        "memory.recorded_at as memory_recorded_at",
      ])
      .where("calendar.id", "=", previousId)
      .executeTakeFirst();
    if (
      previous === undefined ||
      previous.connection_id !== memory.connectionId ||
      previous.memory_connection !== memory.connectionId ||
      previous.chat_key !== chatKey ||
      previous.recorded_at !== previous.memory_recorded_at ||
      previous.network !== memory.network ||
      previous.account_id !== memory.accountId ||
      previous.realm_id !== memory.realmId ||
      previous.conversation_id !== memory.conversationId ||
      !supersedesIds.includes(previous.memory_id) ||
      (entry.value.kind === "cancel" && previous.kind === "cancel")
    )
      return { kind: "invalid_calendar" };
    const successor = await trx
      .selectFrom("calendar_entries")
      .select("id")
      .where("previous_entry_id", "=", previousId)
      .executeTakeFirst();
    if (successor !== undefined) return { kind: "calendar_head_conflict" };
  }

  const claim = await sql`INSERT OR IGNORE INTO processing_receipts
      (job_key, receipt_id, funding_group_id, worker_fence, memory_id, committed_at, semantic_digest, outcome)
      VALUES (${input.jobKey}, ${input.receiptId}, ${input.fundingGroupId},
        ${input.workerFence}, NULL, NULL, ${digest}, 'pending')`.execute(trx);
  if (claim.numAffectedRows !== 1n) {
    const existing = await trx
      .selectFrom("processing_receipts")
      .select(["receipt_id", "outcome", "semantic_digest"])
      .where("job_key", "=", input.jobKey)
      .executeTakeFirst();
    const existingResult = replayProcessingReceipt(existing, "memory", digest);
    if (existingResult !== undefined) return existingResult;
    throw new Error("Receipt claim conflict");
  }

  await trx
    .insertInto("memory_events")
    .values({
      id: input.memory.id,
      connection_id: input.memory.connectionId,
      network: input.memory.network,
      account_id: input.memory.accountId,
      realm_id: input.memory.realmId,
      conversation_id: input.memory.conversationId,
      content: input.memory.content,
      recorded_at: input.memory.recordedAt,
      source_start_at: input.memory.sourceStartAt,
      source_end_at: input.memory.sourceEndAt,
      extraction_version: input.memory.extractionVersion,
    })
    .execute();
  for (const sourceRefId of input.sourceRefIds) {
    await trx
      .insertInto("memory_citations")
      .values({
        memory_id: input.memory.id,
        source_ref_id: sourceRefId,
      })
      .execute();
  }
  for (const oldMemoryId of supersedesIds) {
    await trx
      .insertInto("memory_supersessions")
      .values({
        old_memory_id: oldMemoryId,
        new_memory_id: input.memory.id,
      })
      .execute();
    await trx
      .deleteFrom("memory_active")
      .where("memory_id", "=", oldMemoryId)
      .execute();
  }
  for (const entry of input.calendarEntries) {
    const value = entry.value;
    await trx
      .insertInto("calendar_entries")
      .values({
        id: entry.id,
        memory_id: memory.id,
        previous_entry_id: value.previousEntryId,
        connection_id: memory.connectionId,
        chat_key: chatKey,
        recorded_at: memory.recordedAt,
        kind: value.kind,
        from_at:
          value.kind === "instant" || value.kind === "range"
            ? value.fromAt
            : null,
        to_at:
          value.kind === "instant" || value.kind === "range"
            ? value.toAt
            : null,
        from_date: value.kind === "date" ? value.fromDate : null,
        to_date: value.kind === "date" ? value.toDate : null,
        time_zone:
          value.kind === "instant" || value.kind === "range"
            ? value.timeZone
            : null,
        time_zone_source_ref_id:
          value.kind === "instant" || value.kind === "range"
            ? value.timeZoneSourceRefId
            : null,
      })
      .execute();
  }
  await trx
    .insertInto("memory_active")
    .values({ memory_id: input.memory.id })
    .execute();
  await trx
    .updateTable("processing_receipts")
    .set({
      memory_id: input.memory.id,
      committed_at: input.memory.recordedAt,
      outcome: "memory",
    })
    .where("job_key", "=", input.jobKey)
    .execute();

  return { kind: "committed", receiptId: input.receiptId };
}

async function commitMemory(
  db: wr<Kysely<TenantSchema>>,
  input: r<CommitMemoryInput>,
): Promise<CommitMemoryResult> {
  const prepared = prepareMemoryCommit(input);
  if (prepared.kind !== "ready") return prepared;
  const { digest } = prepared;

  const prior = await db
    .selectFrom("processing_receipts")
    .select(["receipt_id", "outcome", "semantic_digest"])
    .where("job_key", "=", input.jobKey)
    .executeTakeFirst();
  const priorResult = replayProcessingReceipt(prior, "memory", digest);
  if (priorResult !== undefined) return priorResult;

  for (let attempt = 0; ; attempt++) {
    try {
      return await db
        .transaction()
        .execute((trx: wr<Transaction<TenantSchema>>) =>
          commitMemoryInTransaction(trx, input),
        );
    } catch (error) {
      if (
        error !== null &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "SQLITE_BUSY" &&
        attempt < 4
      ) {
        await Bun.sleep(25 * (attempt + 1));
        continue;
      }
      if (
        error instanceof Error &&
        error.message.includes("calendar_entries.previous_entry_id") &&
        "code" in error &&
        error.code === "SQLITE_CONSTRAINT_UNIQUE"
      ) {
        return { kind: "calendar_head_conflict" };
      }
      throw error;
    }
  }
}

function validateNoMemoryCommit(input: r<CommitNoMemoryInput>): void {
  if (
    !CanonicalChatRef.allows(input.chat) ||
    !CanonicalUtcInstant.allows(input.sourceStartAt) ||
    !CanonicalUtcInstant.allows(input.sourceEndAt) ||
    input.sourceStartAt >= input.sourceEndAt ||
    !CanonicalUtcInstant.allows(input.completedAt) ||
    !Number.isSafeInteger(input.workerFence) ||
    input.workerFence < 0 ||
    ![
      input.jobKey,
      input.receiptId,
      input.fundingGroupId,
      input.connectionId,
      input.model,
      input.promptVersion,
      input.extractionVersion,
    ].every((id: r<string>) => OpaqueId.allows(id)) ||
    !Array.isArray(input.sources) ||
    input.sources.length === 0 ||
    input.sources.length > MAX_MEMORY_SOURCE_REFS
  )
    throw new Error("Invalid no-memory commit input");
  const ids = new Set<string>();
  let primaries = 0;
  for (const source of input.sources) {
    if (
      !OpaqueId.allows(source.sourceRefId) ||
      ids.has(source.sourceRefId) ||
      typeof source.primary !== "boolean" ||
      (source.occurredAt !== null &&
        !CanonicalUtcInstant.allows(source.occurredAt))
    )
      throw new Error("Invalid no-memory commit input");
    ids.add(source.sourceRefId);
    if (source.primary) {
      if (
        source.occurredAt === null ||
        source.occurredAt < input.sourceStartAt ||
        source.occurredAt >= input.sourceEndAt
      )
        throw new Error("Invalid no-memory commit input");
      primaries++;
    }
  }
  if (primaries === 0) throw new Error("Invalid no-memory commit input");
  if (
    Buffer.byteLength(JSON.stringify(input), "utf8") >
    MAX_NO_MEMORY_COMMIT_BYTES
  )
    throw new Error("No-memory commit exceeds work budget");
}

function noMemoryCommitDigest(input: r<CommitNoMemoryInput>): string {
  const sortedSources = [...input.sources].sort(
    (
      left: r<CommitNoMemoryInput["sources"][number]>,
      right: r<CommitNoMemoryInput["sources"][number]>,
    ) =>
      left.sourceRefId < right.sourceRefId
        ? -1
        : left.sourceRefId > right.sourceRefId
          ? 1
          : 0,
  );
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        1,
        "no_candidate",
        input.connectionId,
        canonicalChatKey(input.chat),
        input.sourceStartAt,
        input.sourceEndAt,
        input.model,
        input.promptVersion,
        input.extractionVersion,
        sortedSources.map(
          (source: r<CommitNoMemoryInput["sources"][number]>) => [
            source.sourceRefId,
            source.occurredAt,
            source.primary,
          ],
        ),
      ]),
    )
    .digest("hex");

  return digest;
}
export async function commitNoMemoryInTransaction(
  trx: wr<Transaction<TenantSchema>>,
  input: r<CommitNoMemoryInput>,
): Promise<CommitNoMemoryResult> {
  validateNoMemoryCommit(input);
  const digest = noMemoryCommitDigest(input);

  await sql`PRAGMA busy_timeout = 250`.execute(trx);
  const replay = await trx
    .selectFrom("processing_receipts")
    .select(["receipt_id", "outcome", "semantic_digest"])
    .where("job_key", "=", input.jobKey)
    .executeTakeFirst();
  const replayResult = replayProcessingReceipt(replay, "no_candidate", digest);
  if (replayResult !== undefined) return replayResult;
  const fence = await trx
    .updateTable("worker_fence")
    .set({ generation: input.workerFence })
    .where("id", "=", 1)
    .where("generation", "=", input.workerFence)
    .where(
      sql<boolean>`NOT EXISTS (SELECT 1 FROM ingest_fence_terminals WHERE generation=${input.workerFence})`,
    )
    .executeTakeFirst();
  const committed = await trx
    .selectFrom("processing_receipts")
    .select(["receipt_id", "outcome", "semantic_digest"])
    .where("job_key", "=", input.jobKey)
    .executeTakeFirst();
  const committedResult = replayProcessingReceipt(
    committed,
    "no_candidate",
    digest,
  );
  if (committedResult !== undefined) return committedResult;
  if (fence.numUpdatedRows !== 1n) return { kind: "stale_fence" };
  for (const declared of input.sources) {
    const source = await trx
      .selectFrom("source_refs")
      .innerJoin(
        "source_heads",
        "source_heads.current_source_ref_id",
        "source_refs.id",
      )
      .innerJoin(
        "source_parent_heads",
        "source_parent_heads.parent_key",
        "source_refs.parent_key",
      )
      .select([
        "source_refs.connection_id",
        "source_refs.network",
        "source_refs.account_id",
        "source_refs.realm_id",
        "source_refs.conversation_id",
        "source_parent_heads.original_message_at",
      ])
      .whereRef("source_heads.message_key", "=", "source_refs.message_key")
      .where("source_refs.id", "=", declared.sourceRefId)
      .where("source_refs.status", "=", "present")
      .where("source_parent_heads.status", "=", "active")
      .executeTakeFirst();
    if (source === undefined) return { kind: "stale_source" };
    if (
      source.connection_id !== input.connectionId ||
      source.network !== input.chat.network ||
      source.account_id !== input.chat.accountId ||
      source.realm_id !== (input.chat.realmId ?? null) ||
      source.conversation_id !== input.chat.conversationId
    )
      return { kind: "chat_mismatch" };
    if (source.original_message_at !== declared.occurredAt)
      return { kind: "stale_source" };
  }
  const claim = await sql`INSERT OR IGNORE INTO processing_receipts
          (job_key, receipt_id, funding_group_id, worker_fence, memory_id, committed_at, semantic_digest, outcome)
          VALUES (${input.jobKey}, ${input.receiptId}, ${input.fundingGroupId},
            ${input.workerFence}, NULL, ${input.completedAt}, ${digest}, 'no_candidate')`.execute(
    trx,
  );
  if (claim.numAffectedRows !== 1n) {
    const existing = await trx
      .selectFrom("processing_receipts")
      .select(["receipt_id", "outcome", "semantic_digest"])
      .where("job_key", "=", input.jobKey)
      .executeTakeFirst();
    const existingResult = replayProcessingReceipt(
      existing,
      "no_candidate",
      digest,
    );
    if (existingResult !== undefined) return existingResult;
    throw new Error("Receipt claim conflict");
  }
  return { kind: "committed", receiptId: input.receiptId };
}

async function commitNoMemory(
  db: wr<Kysely<TenantSchema>>,
  input: r<CommitNoMemoryInput>,
): Promise<CommitNoMemoryResult> {
  const digest = noMemoryCommitDigest(input);

  const prior = await db
    .selectFrom("processing_receipts")
    .select(["receipt_id", "outcome", "semantic_digest"])
    .where("job_key", "=", input.jobKey)
    .executeTakeFirst();
  const priorResult = replayProcessingReceipt(prior, "no_candidate", digest);
  if (priorResult !== undefined) return priorResult;

  for (let attempt = 0; ; attempt++) {
    try {
      return await db
        .transaction()
        .execute((trx: wr<Transaction<TenantSchema>>) =>
          commitNoMemoryInTransaction(trx, input),
        );
    } catch (error) {
      if (
        error !== null &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "SQLITE_BUSY" &&
        attempt < 4
      ) {
        await Bun.sleep(25 * (attempt + 1));
        continue;
      }
      throw error;
    }
  }
}

async function invalidateSource(
  db: wr<Kysely<TenantSchema>>,
  sourceRefId: string,
  reason: "source_deleted" | "source_edited",
  invalidatedAt: string,
): Promise<number> {
  return db
    .transaction()
    .execute(async (trx: wr<Transaction<TenantSchema>>) => {
      const citations = await trx
        .selectFrom("memory_citations")
        .select("memory_id")
        .where("source_ref_id", "=", sourceRefId)
        .execute();

      let inserted = 0;
      for (const citation of citations) {
        const result = await sql`INSERT OR IGNORE INTO memory_invalidations
        (id, memory_id, source_ref_id, reason, invalidated_at)
        VALUES (${crypto.randomUUID()}, ${citation.memory_id}, ${sourceRefId},
          ${reason}, ${invalidatedAt})`.execute(trx);
        if (result.numAffectedRows === 1n) inserted++;
        await trx
          .deleteFrom("memory_active")
          .where("memory_id", "=", citation.memory_id)
          .execute();
      }

      return inserted;
    });
}

export interface IngestFenceInput {
  reservationId: string;
  tenantId: string;
  databaseName: string;
  resource: IngestResource;
}

export interface IngestFenceIdentity {
  reservationId: string;
  tenantId: string;
  databaseName: string;
  resourcePayload: string;
  workerFence: number;
}

export interface IngestFenceTerminalInput extends IngestFenceInput {
  workerFence: number | null;
  terminalizedAt: string;
}

export async function terminalizeIngestFence(
  db: wr<Kysely<TenantSchema>>,
  proposed: r<IngestFenceTerminalInput>,
): Promise<
  | { kind: "terminal"; generation: number | null; terminalizedAt: string }
  | { kind: "identity_mismatch" | "fence_conflict" }
> {
  const reservationId = OpaqueId.assert(proposed.reservationId);
  const tenantId = OpaqueId.assert(proposed.tenantId);
  const databaseName = proposed.databaseName;
  if (!/^[a-z0-9-]{1,64}$/u.test(databaseName))
    throw new Error("Invalid owner database identity");
  const resourcePayload = ingestResourceKey(
    IngestResource.assert(proposed.resource),
  );
  const terminalizedAt = CanonicalUtcInstant.assert(proposed.terminalizedAt);
  if (
    proposed.workerFence !== null &&
    (!Number.isSafeInteger(proposed.workerFence) || proposed.workerFence < 1)
  )
    throw new Error("Invalid terminal worker fence");
  return db
    .transaction()
    .execute(async (trx: wr<Transaction<TenantSchema>>) => {
      // Acquire the same SQLite write authority as fenced commits, without incrementing it.
      const locked = await trx
        .updateTable("worker_fence")
        .set({ generation: sql`generation` })
        .where("id", "=", 1)
        .executeTakeFirst();
      const currentFence = await trx
        .selectFrom("worker_fence")
        .select("generation")
        .where("id", "=", 1)
        .executeTakeFirst();
      if (
        locked.numUpdatedRows !== 1n ||
        currentFence === undefined ||
        !SafeNonnegativeRevision.allows(currentFence.generation)
      )
        return { kind: "fence_conflict" };
      const identity = await trx
        .selectFrom("tenant_identity")
        .selectAll()
        .where("id", "=", 1)
        .executeTakeFirst();
      if (
        identity?.tenant_id !== tenantId ||
        identity.database_name !== databaseName
      )
        return { kind: "identity_mismatch" };
      const claim = await trx
        .selectFrom("ingest_fence_claims")
        .selectAll()
        .where("reservation_id", "=", reservationId)
        .executeTakeFirst();
      if (
        claim !== undefined &&
        (claim.tenant_id !== tenantId ||
          claim.database_name !== databaseName ||
          claim.resource_payload !== resourcePayload)
      )
        return { kind: "fence_conflict" };
      if (
        proposed.workerFence !== null &&
        claim?.generation !== proposed.workerFence
      )
        return { kind: "fence_conflict" };
      const generation = claim?.generation ?? null;
      const prior = await trx
        .selectFrom("ingest_fence_terminals")
        .selectAll()
        .where("reservation_id", "=", reservationId)
        .executeTakeFirst();
      if (prior !== undefined) {
        if (
          prior.tenant_id !== tenantId ||
          prior.database_name !== databaseName ||
          prior.resource_payload !== resourcePayload ||
          prior.generation !== generation
        )
          return { kind: "fence_conflict" };
        return {
          kind: "terminal",
          generation,
          terminalizedAt: prior.terminalized_at,
        };
      }
      await trx
        .insertInto("ingest_fence_terminals")
        .values({
          reservation_id: reservationId,
          tenant_id: tenantId,
          database_name: databaseName,
          resource_payload: resourcePayload,
          generation,
          terminalized_at: terminalizedAt,
        })
        .execute();
      return { kind: "terminal", generation, terminalizedAt };
    });
}

export async function establishIngestFence(
  db: wr<Kysely<TenantSchema>>,
  proposed: r<IngestFenceInput>,
): Promise<
  | { kind: "claimed"; workerFence: number }
  | { kind: "identity_mismatch" | "fence_conflict" }
> {
  const reservationId = OpaqueId.assert(proposed.reservationId);
  const tenantId = OpaqueId.assert(proposed.tenantId);
  const databaseName = proposed.databaseName;
  const resourcePayload = ingestResourceKey(
    IngestResource.assert(proposed.resource),
  );
  if (
    !/^[a-z0-9-]{1,64}$/.test(databaseName) ||
    databaseName.trim() !== databaseName
  )
    throw new Error("Invalid owner database identity");
  return db
    .transaction()
    .execute(async (trx: wr<Transaction<TenantSchema>>) => {
      await trx
        .updateTable("worker_fence")
        .set({ generation: sql`generation` })
        .where("id", "=", 1)
        .execute();
      const identity = await trx
        .selectFrom("tenant_identity")
        .select(["tenant_id", "database_name"])
        .where("id", "=", 1)
        .executeTakeFirst();
      if (
        identity?.tenant_id !== tenantId ||
        identity.database_name !== databaseName
      )
        return { kind: "identity_mismatch" };
      const terminal = await trx
        .selectFrom("ingest_fence_terminals")
        .select("reservation_id")
        .where("reservation_id", "=", reservationId)
        .executeTakeFirst();
      if (terminal !== undefined) return { kind: "fence_conflict" };
      const prior = await trx
        .selectFrom("ingest_fence_claims")
        .selectAll()
        .where("reservation_id", "=", reservationId)
        .executeTakeFirst();
      const fence = await trx
        .selectFrom("worker_fence")
        .select("generation")
        .where("id", "=", 1)
        .executeTakeFirst();
      if (
        fence === undefined ||
        !SafeNonnegativeRevision.allows(fence.generation)
      )
        return { kind: "fence_conflict" };
      if (prior !== undefined) {
        if (
          prior.tenant_id !== tenantId ||
          prior.database_name !== databaseName ||
          prior.resource_payload !== resourcePayload ||
          prior.generation !== fence.generation
        )
          return { kind: "fence_conflict" };
        return { kind: "claimed", workerFence: prior.generation };
      }
      if (fence.generation === Number.MAX_SAFE_INTEGER)
        return { kind: "fence_conflict" };
      const next = fence.generation + 1;
      const changed = await trx
        .updateTable("worker_fence")
        .set({ generation: next })
        .where("id", "=", 1)
        .where("generation", "=", fence.generation)
        .executeTakeFirst();
      if (changed.numUpdatedRows !== 1n) return { kind: "fence_conflict" };
      await trx
        .insertInto("ingest_fence_claims")
        .values({
          reservation_id: reservationId,
          tenant_id: tenantId,
          database_name: databaseName,
          resource_payload: resourcePayload,
          generation: next,
          recorded_at: new Date().toISOString(),
        })
        .execute();
      return { kind: "claimed", workerFence: next };
    });
}

export class TenantWriter {
  #db: Kysely<TenantSchema>;
  #tail: Promise<void> = Promise.resolve();
  #closing = false;
  #closePromise?: Promise<void>;

  constructor(db: wr<Kysely<TenantSchema>>) {
    this.#db = db;
  }

  terminalizeIngestFence(
    input: r<IngestFenceTerminalInput>,
  ): ReturnType<typeof terminalizeIngestFence> {
    const owned = { ...input, resource: { ...input.resource } };
    return this.#enqueue(() => terminalizeIngestFence(this.#db, owned));
  }

  establishIngestFence(
    input: r<IngestFenceInput>,
  ): ReturnType<typeof establishIngestFence> {
    const owned: IngestFenceInput = {
      ...input,
      resource: { ...input.resource },
    };
    return this.#enqueue(() => establishIngestFence(this.#db, owned));
  }

  checkIngestFence(input: r<IngestFenceIdentity>): Promise<boolean> {
    const owned = { ...input };
    return this.#enqueue(() =>
      this.#db
        .transaction()
        .execute(async (trx: wr<Transaction<TenantSchema>>) => {
          const identity = await trx
            .selectFrom("tenant_identity")
            .select(["tenant_id", "database_name"])
            .where("id", "=", 1)
            .executeTakeFirst();
          const fence = await trx
            .selectFrom("worker_fence")
            .select("generation")
            .where("id", "=", 1)
            .executeTakeFirst();
          const claim = await trx
            .selectFrom("ingest_fence_claims")
            .selectAll()
            .where("reservation_id", "=", owned.reservationId)
            .executeTakeFirst();
          const terminal = await trx
            .selectFrom("ingest_fence_terminals")
            .select("reservation_id")
            .where("reservation_id", "=", owned.reservationId)
            .executeTakeFirst();
          return (
            terminal === undefined &&
            identity?.tenant_id === owned.tenantId &&
            identity.database_name === owned.databaseName &&
            fence?.generation === owned.workerFence &&
            claim?.generation === owned.workerFence &&
            claim.tenant_id === owned.tenantId &&
            claim.database_name === owned.databaseName &&
            claim.resource_payload === owned.resourcePayload
          );
        }),
    );
  }

  recordReceivedManifest(
    input: r<OwnedReceivedManifest>,
  ): ReturnType<typeof recordReceivedManifest> {
    const manifest = RecordReceivedManifest.assert({
      claimId: input.claimId,
      grant: {
        ...input.grant,
        resource: { ...input.grant.resource },
        scope: { ...input.grant.scope, chat: { ...input.grant.scope.chat } },
      },
      declaration: { ...input.declaration },
      members: input.members.map(
        (member: r<OwnedReceivedManifest["members"][number]>) => ({
          ...member,
          source: { ...member.source, chat: { ...member.source.chat } },
        }),
      ),
    });
    const owned: OwnedReceivedManifest = { ...input, ...manifest };
    return this.#enqueue(() => recordReceivedManifest(this.#db, owned));
  }

  freezeFirstOriginalProposal(
    input: r<FirstOriginalInput>,
  ): ReturnType<typeof freezeFirstOriginalProposal> {
    const owned: FirstOriginalInput = {
      ...input,
      grant: {
        ...input.grant,
        resource: { ...input.grant.resource },
        scope: { ...input.grant.scope, chat: { ...input.grant.scope.chat } },
      },
    };
    return this.#enqueue(() => freezeFirstOriginalProposal(this.#db, owned));
  }

  commitClaimedFirstOriginal(
    input: r<FrozenFirstOriginal>,
  ): ReturnType<typeof commitClaimedFirstOriginal> {
    const owned: FrozenFirstOriginal = {
      kind: "frozen",
      proposal: { ...input.proposal },
      change: {
        ...input.change,
        source: {
          ...input.change.source,
          chat: { ...input.change.source.chat },
        },
      },
    };
    return this.#enqueue(() => commitClaimedFirstOriginal(this.#db, owned));
  }

  resolveOrSealRequiredWork(
    input: r<ResolveRequiredWorkInput>,
  ): Promise<RequiredWorkResult> {
    const owned: ResolveRequiredWorkInput = {
      ...input,
      eligibleMemberIndices: [...input.eligibleMemberIndices],
      scope: { ...input.scope, chat: { ...input.scope.chat } },
      context: { ...input.context },
    };
    return this.#enqueue(() => resolveOrSealRequiredWork(this.#db, owned));
  }

  reserveExtractionAttempt(
    input: r<ReserveExtractionAttemptInput>,
  ): Promise<ReserveObservedAttemptResult> {
    const owned = { ...input };
    return this.#enqueue(() => reserveExtractionAttempt(this.#db, owned));
  }
  reserveClassificationAttempt(
    input: r<ReserveClassificationAttemptInput>,
  ): Promise<ReserveObservedAttemptResult> {
    const owned = { ...input };
    return this.#enqueue(() => reserveClassificationAttempt(this.#db, owned));
  }
  settleExtractionAttempt(
    input: r<ObservedAttemptSettlement>,
  ): Promise<ObservedSettlementResult> {
    const owned = { ...input, usage: { ...input.usage } };
    return this.#enqueue(() => settleExtractionAttempt(this.#db, owned));
  }
  settleClassificationAttempt(
    input: r<ObservedAttemptSettlement>,
  ): Promise<ObservedSettlementResult> {
    const owned = { ...input, usage: { ...input.usage } };
    return this.#enqueue(() => settleClassificationAttempt(this.#db, owned));
  }

  recordClassificationReceipt(
    admission: r<ReplyabilityAdmission>,
    input: r<ClassificationReceiptInput>,
    classification: r<ReplyabilityClassification>,
  ): Promise<ClassificationReceiptResult> {
    const capturedAdmission = { ...admission };
    const capturedInput = { ...input };
    const capturedClassification = { ...classification };
    return this.#enqueue(() =>
      recordClassificationReceipt(
        this.#db,
        capturedAdmission,
        capturedInput,
        capturedClassification,
      ),
    );
  }

  recordKnownBatchContinuation(
    input: r<ObservedWorkTables["received_batch_continuations"]>,
    originalScope: r<IngestScope>,
    current: r<() => boolean>,
  ): ReturnType<typeof recordKnownBatchContinuation> {
    const owned = { ...input };
    const scope = { ...originalScope, chat: { ...originalScope.chat } };
    return this.#enqueue(() =>
      recordKnownBatchContinuation(this.#db, owned, scope, current),
    );
  }

  recordBatchContinuationSocket(
    continuationId: string,
    grant: r<IngestSocketGrant>,
    lease: r<IngestLease>,
    createdAt: string,
    current: r<() => boolean>,
  ): ReturnType<typeof recordBatchContinuationSocket> {
    const ownedGrant = {
      ...grant,
      resource: { ...grant.resource },
      scope: { ...grant.scope, chat: { ...grant.scope.chat } },
    };
    const ownedLease = { ...lease };
    return this.#enqueue(() =>
      recordBatchContinuationSocket(
        this.#db,
        continuationId,
        ownedGrant,
        ownedLease,
        createdAt,
        current,
      ),
    );
  }

  recordContinuationContextProof(
    input: r<ObservedWorkTables["received_batch_continuation_context_proofs"]>,
    grant: r<IngestSocketGrant>,
    current: r<() => boolean>,
  ): ReturnType<typeof recordContinuationContextProof> {
    const owned = { ...input };
    const ownedGrant = {
      ...grant,
      resource: { ...grant.resource },
      scope: { ...grant.scope, chat: { ...grant.scope.chat } },
    };
    return this.#enqueue(() =>
      recordContinuationContextProof(this.#db, owned, ownedGrant, current),
    );
  }

  publishContinuationSuggestion(
    input: r<FinalizeObservedWorkInput>,
    continuationId: string,
    contextProofDigest: string,
    grant: r<IngestSocketGrant>,
    current: r<() => boolean>,
    publish: r<
      (
        proof: r<ObservedFinalProof>,
      ) => Promise<ObservedGroupReceipt | { kind: "pending" }>
    >,
  ): ReturnType<typeof publishContinuationSuggestion> {
    const owned = {
      ...input,
      heads: input.heads.map((head: r<(typeof input.heads)[number]>) => ({
        chat: { ...head.chat },
        memories: head.memories.map(
          (memory: r<(typeof head.memories)[number]>) => ({ ...memory }),
        ),
      })),
    };
    const ownedGrant = {
      ...grant,
      resource: { ...grant.resource },
      scope: { ...grant.scope, chat: { ...grant.scope.chat } },
    };
    return this.#enqueue(() =>
      publishContinuationSuggestion(
        this.#db,
        owned,
        continuationId,
        contextProofDigest,
        ownedGrant,
        current,
        publish,
      ),
    );
  }

  finalizeObservedWork(
    input: r<FinalizeObservedWorkInput>,
    publish: r<
      (
        proof: r<ObservedFinalProof>,
      ) => Promise<ObservedGroupReceipt | { kind: "pending" }>
    >,
    accept: r<
      (
        candidate: r<ObservedTerminalCandidate>,
        receipt: r<ObservedGroupReceipt>,
      ) => Promise<AcceptedPaidChatTerminal | { kind: "pending" | "conflict" }>
    >,
  ): ReturnType<typeof finalizeObservedWork> {
    validateObservedFinalization(input);
    const owned: FinalizeObservedWorkInput = {
      ...input,
      heads: input.heads.map(
        (head: r<FinalizeObservedWorkInput["heads"][number]>) => ({
          ...head,
          chat: { ...head.chat },
          memories: head.memories.map(
            (memory: r<(typeof head.memories)[number]>) => ({ ...memory }),
          ),
        }),
      ),
    };
    return this.#enqueue(() =>
      finalizeObservedWork(this.#db, owned, publish, accept),
    );
  }

  finalizeContinuedObservedWork(
    input: r<FinalizeObservedWorkInput>,
    continuation: r<ContinuedObservedFinalization>,
    current: r<() => boolean>,
    publish: r<
      (
        proof: r<ObservedFinalProof>,
      ) => Promise<ObservedGroupReceipt | { kind: "pending" }>
    >,
    accept: r<
      (
        candidate: r<ObservedTerminalCandidate>,
        receipt: r<ObservedGroupReceipt>,
      ) => Promise<AcceptedPaidChatTerminal | { kind: "pending" | "conflict" }>
    >,
  ): ReturnType<typeof finalizeContinuedObservedWork> {
    validateObservedFinalization(input);
    const owned: FinalizeObservedWorkInput = {
      ...input,
      heads: input.heads.map(
        (head: r<FinalizeObservedWorkInput["heads"][number]>) => ({
          ...head,
          chat: { ...head.chat },
          memories: head.memories.map(
            (memory: r<(typeof head.memories)[number]>) => ({ ...memory }),
          ),
        }),
      ),
    };
    const ownedContinuation = {
      ...continuation,
      grant: {
        ...continuation.grant,
        resource: { ...continuation.grant.resource },
        scope: {
          ...continuation.grant.scope,
          chat: { ...continuation.grant.scope.chat },
        },
      },
    };
    return this.#enqueue(() =>
      finalizeContinuedObservedWork(
        this.#db,
        owned,
        ownedContinuation,
        current,
        publish,
        accept,
      ),
    );
  }

  readSealedPriorHeads(
    workKey: string,
    workerFence: number,
    chat: r<CanonicalChatRef>,
  ): ReturnType<typeof readSealedPriorHeads> {
    const captured = { ...chat };
    return this.#enqueue(() =>
      readSealedPriorHeads(this.#db, workKey, workerFence, captured),
    );
  }

  commitMemoryOutcome(
    input: r<CommitMemoryInput>,
    proposedOutcome: r<ExtractionOutcomeInput>,
  ): Promise<CommitMemoryResult> {
    if (
      input.sourceRefIds.length > MAX_MEMORY_SOURCE_REFS ||
      (input.supersedesIds?.length ?? 0) > MAX_MEMORY_SUPERSESSIONS ||
      input.calendarEntries.length > MAX_CALENDAR_CANDIDATES
    )
      return Promise.reject(new Error("Memory commit exceeds work budget"));
    const owned: CommitMemoryInput = {
      ...input,
      memory: { ...input.memory },
      sourceRefIds: [...input.sourceRefIds],
      supersedesIds: [...(input.supersedesIds ?? [])],
      calendarEntries: input.calendarEntries.map(
        (entry: r<CommitCalendarEntry>) => ({
          id: entry.id,
          value: { ...entry.value },
        }),
      ),
    };
    const outcome = { ...proposedOutcome };
    if (owned.jobKey !== outcome.workKey)
      return Promise.reject(new Error("Observed memory job mismatch"));
    return this.#enqueue(() =>
      this.#db
        .transaction()
        .execute(
          async (
            trx: wr<Transaction<TenantSchema>>,
          ): Promise<CommitMemoryResult> => {
            if (!(await checkSealedExtractionInput(trx, owned)))
              return { kind: "receipt_conflict" };
            const admission = await checkExtractionOutcomeCommit(
              trx,
              outcome,
              owned.workerFence,
              "memory",
            );
            if (admission !== "ready" && admission !== "duplicate")
              return { kind: admission };
            const result = await commitMemoryInTransaction(trx, owned);
            if (result.kind !== "committed" && result.kind !== "duplicate")
              return result;
            if (admission === "ready")
              await trx
                .insertInto("extraction_outcomes")
                .values({
                  work_key: outcome.workKey,
                  attempt_id: outcome.attemptId,
                  disposition: "memory",
                  parsed_result_digest: outcome.parsedResultDigest,
                  processing_receipt_id: result.receiptId,
                  created_at: new Date().toISOString(),
                })
                .execute();
            return result;
          },
        ),
    );
  }
  async commitNoMemoryOutcome(
    input: r<CommitNoMemoryInput>,
    proposedOutcome: r<ExtractionOutcomeInput>,
  ): Promise<CommitNoMemoryResult> {
    validateNoMemoryCommit(input);
    const owned: CommitNoMemoryInput = {
      ...input,
      chat: { ...input.chat },
      sources: input.sources.map(
        (source: r<CommitNoMemoryInput["sources"][number]>) => ({ ...source }),
      ),
    };
    const outcome = { ...proposedOutcome };
    if (owned.jobKey !== outcome.workKey)
      throw new Error("Observed no-memory job mismatch");
    return this.#enqueue(() =>
      this.#db
        .transaction()
        .execute(
          async (
            trx: wr<Transaction<TenantSchema>>,
          ): Promise<CommitNoMemoryResult> => {
            if (!(await checkSealedExtractionInput(trx, owned)))
              return { kind: "receipt_conflict" };
            const admission = await checkExtractionOutcomeCommit(
              trx,
              outcome,
              owned.workerFence,
              "no_candidate",
            );
            if (admission !== "ready" && admission !== "duplicate")
              return { kind: admission };
            const result = await commitNoMemoryInTransaction(trx, owned);
            if (result.kind !== "committed" && result.kind !== "duplicate")
              return result;
            if (admission === "ready")
              await trx
                .insertInto("extraction_outcomes")
                .values({
                  work_key: outcome.workKey,
                  attempt_id: outcome.attemptId,
                  disposition: "no_candidate",
                  parsed_result_digest: outcome.parsedResultDigest,
                  processing_receipt_id: result.receiptId,
                  created_at: new Date().toISOString(),
                })
                .execute();
            return result;
          },
        ),
    );
  }

  commitMemory(input: r<CommitMemoryInput>): Promise<CommitMemoryResult> {
    if (
      input.sourceRefIds.length > MAX_MEMORY_SOURCE_REFS ||
      (input.supersedesIds?.length ?? 0) > MAX_MEMORY_SUPERSESSIONS ||
      input.calendarEntries.length > MAX_CALENDAR_CANDIDATES
    ) {
      return Promise.reject(new Error("Memory commit exceeds work budget"));
    }
    const owned: CommitMemoryInput = {
      ...input,
      memory: { ...input.memory },
      sourceRefIds: [...input.sourceRefIds],
      supersedesIds: [...(input.supersedesIds ?? [])],
      calendarEntries: input.calendarEntries.map(
        (entry: r<CommitCalendarEntry>) => ({
          id: entry.id,
          value: { ...entry.value },
        }),
      ),
    };
    return this.#enqueue(() => commitMemory(this.#db, owned));
  }

  async commitNoMemory(
    input: r<CommitNoMemoryInput>,
  ): Promise<CommitNoMemoryResult> {
    validateNoMemoryCommit(input);
    const owned: CommitNoMemoryInput = {
      jobKey: input.jobKey,
      receiptId: input.receiptId,
      fundingGroupId: input.fundingGroupId,
      workerFence: input.workerFence,
      connectionId: input.connectionId,
      chat: { ...input.chat },
      sourceStartAt: input.sourceStartAt,
      sourceEndAt: input.sourceEndAt,
      sources: input.sources.map(
        (source: r<CommitNoMemoryInput["sources"][number]>) => ({ ...source }),
      ),
      model: input.model,
      promptVersion: input.promptVersion,
      extractionVersion: input.extractionVersion,
      completedAt: input.completedAt,
    };
    return this.#enqueue(() => commitNoMemory(this.#db, owned));
  }

  commitSourceChange(
    input: r<ConditionalSourceChange>,
  ): Promise<SourceChangeResult> {
    const owned: ConditionalSourceChange = {
      ...input,
      source: { ...input.source, chat: { ...input.source.chat } },
    };
    return this.#enqueue(() => commitConditionalSourceChange(this.#db, owned));
  }

  invalidateSource(
    sourceRefId: string,
    reason: "source_deleted" | "source_edited",
    invalidatedAt: string,
  ): Promise<number> {
    return this.#enqueue(() =>
      invalidateSource(this.#db, sourceRefId, reason, invalidatedAt),
    );
  }

  close(): Promise<void> {
    if (this.#closePromise !== undefined) return this.#closePromise;
    this.#closing = true;
    this.#closePromise = this.#tail.then(() => this.#db.destroy());
    return this.#closePromise;
  }

  #enqueue<T>(operation: r<() => Promise<T>>): Promise<T> {
    if (this.#closing) {
      return Promise.reject(new Error("Tenant writer is closed"));
    }
    const result = this.#tail.then(operation);
    this.#tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
