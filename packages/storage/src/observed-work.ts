export interface ObservedAttempt {
  attempt_id: string;
  work_key: string;
  attempt_ordinal: 1;
  funding_claim_id: string;
  provider: "openai";
  model_revision: string;
  prompt_revision: string;
  input_digest: string;
  reserved_at: string;
  deadline_at: string;
  state: "reserved" | "known" | "unknown" | "failed";
  input_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
  result_kind: string | null;
  settled_at: string | null;
}

interface ObservedOwner {
  tenant_id: string;
  database_name: string;
}
interface ObservedMember extends ObservedOwner {
  batch_id: string;
  member_index: number;
}

export interface ObservedWorkTables {
  received_batch_continuations: ObservedMember & {
    continuation_id: string;
    reservation_id: string;
    resource_payload: string;
    original_worker_fence: number;
    execution_reservation_id: string;
    execution_resource_payload: string;
    execution_worker_fence: number;
    original_scope_digest: string;
    window_identity_digest: string;
    body_sha256: string;
    member_digest: string;
    snapshot_id: string;
    work_key: string;
    extraction_receipt_id: string;
    classification_receipt_id: string;
    actor_id: string;
    group_id: string;
    assignment_id: string;
    assignment_epoch: number;
    access_revision: number;
    rule_revision: number;
    source_cache_revision: number;
    created_at: string;
  };
  received_batch_continuation_sockets: {
    continuation_id: string;
    grant_id: string;
    socket_id: string;
    lease_id: string;
    lease_generation: number;
    created_at: string;
  };
  received_batch_continuation_context_proofs: ObservedMember & {
    continuation_id: string;
    snapshot_id: string;
    work_key: string;
    grant_id: string;
    socket_id: string;
    call_id: string;
    ordinal: number;
    request_digest: string;
    result_digest: string;
    semantic_digest: string;
    found_row_digest: string;
    proof_digest: string;
    created_at: string;
  };
  observed_snapshot_context_proofs: StoredObservedContextProof;
  observed_snapshots: ObservedOwner & {
    snapshot_id: string;
    owner_connection_id: string;
    link_epoch: string;
    chat_key: string;
    source_day: string;
    scope_id: string;
    window_id: string;
    window_identity_digest: string;
    batch_id: string;
    body_sha256: string;
    member_count: number;
    member_digest: string;
    source_head_digest: string;
    context_proof_payload: string;
    created_at: string;
  };
  observed_snapshot_members: ObservedMember & {
    snapshot_id: string;
    ordinal: number;
    item_disposition: "admitted" | "unsupported" | "unavailable";
  };
  observed_snapshot_admitted_sources: ObservedMember & {
    snapshot_id: string;
    ordinal: number;
    item_disposition: "admitted";
    operation_id: string;
    claim_id: string;
    winning_operation_id: string;
    source_ref_id: string;
    message_key: string;
    semantic_digest: string;
    parent_generation: number;
    original_message_at_exact: string;
  };
  observed_snapshot_gaps: {
    snapshot_id: string;
    gap_ordinal: number;
    member_ordinal: number | null;
    reason:
      | "unsupported"
      | "unavailable"
      | "over_budget"
      | "missing_part"
      | "missing_context";
    blocks_job: 0 | 1;
  };
  extraction_work_seals: ObservedOwner & {
    work_key: string;
    base_key: string;
    owner_connection_id: string;
    chat_key: string;
    source_start_at: string;
    source_end_at: string;
    time_zone: "UTC";
    source_set_digest: string;
    context_material_digest: string;
    prior_head_digest: string;
    model_revision: string;
    prompt_revision: string;
    extraction_version: string;
    created_at: string;
  };
  extraction_work_sources: {
    work_key: string;
    ordinal: number;
    source_ref_id: string;
    message_key: string;
    parent_generation: number;
    revision_id: string | null;
    normalized_content_digest: string;
    role: "source" | "context";
  };
  extraction_work_heads: {
    work_key: string;
    ordinal: number;
    kind: "memory" | "calendar";
    head_id: string;
    memory_id: string | null;
    calendar_id: string | null;
    head_digest: string;
  };
  snapshot_work_uses: ObservedMember & {
    snapshot_id: string;
    snapshot_ordinal: number;
    work_key: string;
  };
  extraction_attempts: ObservedAttempt;
  extraction_outcomes: {
    work_key: string;
    attempt_id: string;
    disposition: "memory" | "no_candidate";
    parsed_result_digest: string;
    processing_receipt_id: string;
    created_at: string;
  };
  classification_attempts: ObservedAttempt & {
    source_ref_id: string;
    classification_revision: string;
  };
  classification_receipts: {
    receipt_id: string;
    source_ref_id: string;
    classification_revision: string;
    model_revision: string;
    prompt_revision: string;
    input_digest: string;
    replyable: 0 | 1;
    output_digest: string;
    attempt_id: string;
    created_at: string;
  };
  observation_terminals: ObservedMember & {
    terminal_id: string;
    work_key: string;
    classification_receipt_id: string;
    group_receipt_id: string;
    disposition: "published" | "no_suggestion";
    terminal_digest: string;
    created_at: string;
  };
  batch_terminals: ObservedOwner & {
    candidate_id: string;
    batch_id: string;
    snapshot_id: string;
    candidate_digest: string;
    member_digest: string;
    member_count: number;
    created_at: string;
  };
}

import { createHash } from "node:crypto";
import { sql, type Kysely, type Selectable, type Transaction } from "kysely";
import {
  OpaqueId,
  SourceNetwork,
  canonicalChatKey,
  CanonicalChatRef,
} from "@telephone/contracts/source";
import { HexSha256 } from "@telephone/contracts/upload";
import { IngestScope, ingestResourceKey } from "@telephone/contracts/control";
import {
  receivedScopeKey,
  type IngestSocketGrant,
  type IngestLease,
} from "@telephone/contracts/ingest";
import { MAX_CONTEXT_CALLS } from "@telephone/contracts/context";
import {
  ObservedPriorHeads,
  type AcceptedPaidChatTerminal,
  type ObservedMemberCommitted,
  type ObservedContextProof,
  type ObservedGroupMaterial,
} from "@telephone/contracts/observed-work";
import { CalendarCandidate } from "@telephone/contracts/memory";
import { MAX_EXTRACTION_PACKET_BYTES } from "../../memory/src/extraction-packet.js";
import type {
  TenantSchema,
  CommitMemoryInput,
  CommitNoMemoryInput,
} from "./tenant.js";

export type { ObservedContextProof } from "@telephone/contracts/observed-work";
import {
  observedContextProofPayload,
  readObservedContextProof,
  observedContextProofDigest,
  observedContextProofSetDigest,
  type StoredObservedContextProof,
} from "./observed-context-proof.js";

export interface ObservedChatMemoryHead {
  chat: CanonicalChatRef;
  memories: {
    memoryId: string;
    projectionDigest: string;
    headDigest: string;
  }[];
}

export function observedMemoryProjectionDigest(
  memory: r<ObservedGroupMaterial["window"]["candidates"][number]["memory"]>,
): string {
  return observedDigest("telephone.observed-memory-projection.v1", [
    memory.id,
    memory.content,
    memory.recordedAt,
    memory.sourceStartAt,
    memory.sourceEndAt,
    memory.extractionVersion,
    [...memory.sourceRefIds].sort(utf8Order),
  ]);
}
export interface FinalizeObservedWorkInput {
  tenantId: string;
  databaseName: string;
  batchId: string;
  memberIndex: number;
  workKey: string;
  workerFence: number;
  classificationReceiptId: string;
  heads: readonly ObservedChatMemoryHead[];
}
export interface ObservedFinalProof {
  workKey: string;
  sourceRefId: string;
  extractionReceiptId: string;
  classificationReceiptId: string;
  effectiveReplyable: boolean;
  snapshotId: string;
}
export interface ObservedGroupReceipt {
  kind: "group_receipt";
  receiptId: string;
  attemptId: string;
  disposition: "published" | "no_suggestion";
  resultDigest: string;
}
export interface ObservedTerminalCandidate {
  candidate: ObservedWorkTables["batch_terminals"];
  snapshot: ObservedWorkTables["observed_snapshots"];
  contextProofs: StoredObservedContextProof[];
  batch: TenantSchema["received_batches"];
  members: TenantSchema["received_batch_members"][];
  observationTerminals: ObservedWorkTables["observation_terminals"][];
}
export interface ContinuedObservedFinalization {
  continuationId: string;
  contextProofDigest: string;
  continuationProofDigest: string;
  grant: IngestSocketGrant;
}
type ObservedFinalizationAuthority =
  | { kind: "original" }
  | (ContinuedObservedFinalization & {
      kind: "continued";
      current: () => boolean;
    });

export interface KnownAdmittedBatch {
  batch: TenantSchema["received_batches"];
  member: TenantSchema["received_batch_members"];
  snapshot: ObservedWorkTables["observed_snapshots"];
  use: ObservedWorkTables["snapshot_work_uses"];
  work: ObservedWorkTables["extraction_work_seals"];
  classification: ObservedWorkTables["classification_receipts"];
  admitted: ObservedWorkTables["observed_snapshot_admitted_sources"];
  effectiveReplyable: boolean;
  extractionReceiptId: string;
  semanticDigest: string;
}

// One fully admitted, known original member is the supported continuation unit.
// The ordinary seal path still enforces its original transport independently.
export async function readKnownAdmittedBatch(
  trx: wr<Transaction<TenantSchema>>,
  tenantId: string,
  databaseName: string,
  batchId: string,
  executionWorkerFence: number,
): Promise<KnownAdmittedBatch | null> {
  const batch = await trx
    .selectFrom("received_batches")
    .selectAll()
    .where("tenant_id", "=", tenantId)
    .where("database_name", "=", databaseName)
    .where("batch_id", "=", batchId)
    .executeTakeFirst();
  if (
    batch === undefined ||
    batch.observation_count !== 1 ||
    batch.worker_fence >= executionWorkerFence
  )
    return null;
  const members = await trx
    .selectFrom("received_batch_members")
    .selectAll()
    .where("tenant_id", "=", tenantId)
    .where("database_name", "=", databaseName)
    .where("batch_id", "=", batchId)
    .orderBy("member_index")
    .limit(2)
    .execute();
  const member = members[0];
  const use = await trx
    .selectFrom("snapshot_work_uses")
    .selectAll()
    .where("tenant_id", "=", tenantId)
    .where("database_name", "=", databaseName)
    .where("batch_id", "=", batchId)
    .where("member_index", "=", 0)
    .executeTakeFirst();
  if (
    members.length !== 1 ||
    member === undefined ||
    member.member_index !== 0 ||
    member.kind !== "message" ||
    member.original_message_at === null ||
    member.original_message_at !== member.source_timestamp ||
    use === undefined ||
    use.snapshot_ordinal !== 0
  )
    return null;
  const snapshot = await trx
    .selectFrom("observed_snapshots")
    .selectAll()
    .where("snapshot_id", "=", use.snapshot_id)
    .executeTakeFirst();
  const admitted = await trx
    .selectFrom("observed_snapshot_admitted_sources")
    .selectAll()
    .where("snapshot_id", "=", use.snapshot_id)
    .where("ordinal", "=", 0)
    .executeTakeFirst();
  const work = await trx
    .selectFrom("extraction_work_seals")
    .selectAll()
    .where("work_key", "=", use.work_key)
    .executeTakeFirst();
  const oldTerminal = await trx
    .selectFrom("ingest_fence_terminals")
    .selectAll()
    .where("reservation_id", "=", batch.reservation_id)
    .executeTakeFirst();
  if (
    snapshot === undefined ||
    admitted === undefined ||
    work === undefined ||
    oldTerminal === undefined ||
    oldTerminal.tenant_id !== tenantId ||
    oldTerminal.database_name !== databaseName ||
    oldTerminal.resource_payload !== batch.resource_payload ||
    oldTerminal.generation !== batch.worker_fence ||
    snapshot.tenant_id !== tenantId ||
    snapshot.database_name !== databaseName ||
    snapshot.batch_id !== batchId ||
    snapshot.body_sha256 !== batch.body_sha256 ||
    snapshot.scope_id !== batch.scope_id ||
    snapshot.window_id !== batch.window_id ||
    snapshot.window_identity_digest !== batch.window_identity_digest ||
    snapshot.member_count !== 1 ||
    admitted.tenant_id !== tenantId ||
    admitted.database_name !== databaseName ||
    admitted.batch_id !== batchId ||
    admitted.member_index !== 0 ||
    work.tenant_id !== tenantId ||
    work.database_name !== databaseName
  )
    return null;
  const classificationAttempts = await trx
    .selectFrom("classification_attempts")
    .selectAll()
    .where("work_key", "=", use.work_key)
    .limit(2)
    .execute();
  const classificationAttempt = classificationAttempts[0];
  if (
    classificationAttempts.length !== 1 ||
    classificationAttempt === undefined ||
    classificationAttempt.state !== "known" ||
    classificationAttempt.result_kind !== "ready"
  )
    return null;
  const classifications = await trx
    .selectFrom("classification_receipts as receipt")
    .innerJoin(
      "classification_attempts as attempt",
      "attempt.attempt_id",
      "receipt.attempt_id",
    )
    .selectAll("receipt")
    .where("attempt.work_key", "=", use.work_key)
    .where("attempt.attempt_id", "=", classificationAttempt.attempt_id)
    .where("attempt.state", "=", "known")
    .where("attempt.result_kind", "=", "ready")
    .where("receipt.source_ref_id", "=", admitted.source_ref_id)
    .orderBy("receipt.receipt_id")
    .limit(2)
    .execute();
  const classification = classifications[0];
  if (classifications.length !== 1 || classification === undefined) return null;
  const proof = await readObservedKnownProof(trx, {
    tenantId,
    databaseName,
    batchId,
    memberIndex: 0,
    workKey: use.work_key,
    workerFence: executionWorkerFence,
    classificationReceiptId: classification.receipt_id,
  });
  if (
    proof === null ||
    proof.snapshotId !== snapshot.snapshot_id ||
    proof.sourceRefId !== admitted.source_ref_id
  )
    return null;
  return {
    batch,
    member,
    snapshot,
    use,
    work,
    classification,
    admitted,
    effectiveReplyable: proof.effectiveReplyable,
    extractionReceiptId: proof.extractionReceiptId,
    semanticDigest: admitted.semantic_digest,
  };
}

export async function recordKnownBatchContinuation(
  db: wr<Kysely<TenantSchema>>,
  proposed: r<ObservedWorkTables["received_batch_continuations"]>,
  originalScope: r<IngestScope>,
  current: r<() => boolean>,
): Promise<{ kind: "recorded" | "duplicate" | "conflict" }> {
  const input = { ...proposed };
  const scope = IngestScope.assert({
    ...originalScope,
    chat: { ...originalScope.chat },
  });
  return db
    .transaction()
    .execute(async (trx: wr<Transaction<TenantSchema>>) => {
      if (!current()) return { kind: "conflict" } as const;
      const fenced = await trx
        .updateTable("worker_fence")
        .set({ generation: input.execution_worker_fence })
        .where("id", "=", 1)
        .where("generation", "=", input.execution_worker_fence)
        .where(
          sql<boolean>`NOT EXISTS(SELECT 1 FROM ingest_fence_terminals WHERE generation=${input.execution_worker_fence})`,
        )
        .executeTakeFirst();
      if (fenced.numUpdatedRows !== 1n) return { kind: "conflict" } as const;
      if (!current()) throw new Error("Continuation execution expired");
      const known = await readKnownAdmittedBatch(
        trx,
        input.tenant_id,
        input.database_name,
        input.batch_id,
        input.execution_worker_fence,
      );
      const execution = await trx
        .selectFrom("ingest_fence_claims")
        .selectAll()
        .where("reservation_id", "=", input.execution_reservation_id)
        .executeTakeFirst();
      const terminal = await trx
        .selectFrom("batch_terminals")
        .select("candidate_id")
        .where("tenant_id", "=", input.tenant_id)
        .where("database_name", "=", input.database_name)
        .where("batch_id", "=", input.batch_id)
        .executeTakeFirst();
      const memberTerminal = await trx
        .selectFrom("observation_terminals")
        .select("terminal_id")
        .where("tenant_id", "=", input.tenant_id)
        .where("database_name", "=", input.database_name)
        .where("batch_id", "=", input.batch_id)
        .limit(1)
        .executeTakeFirst();
      if (
        known === null ||
        execution === undefined ||
        terminal !== undefined ||
        memberTerminal !== undefined ||
        execution.tenant_id !== input.tenant_id ||
        execution.database_name !== input.database_name ||
        execution.resource_payload !== input.execution_resource_payload ||
        execution.generation !== input.execution_worker_fence ||
        input.actor_id !== input.tenant_id ||
        scope.actorId !== input.actor_id ||
        scope.groupId !== input.group_id ||
        scope.assignmentId !== input.assignment_id ||
        scope.assignmentEpoch !== input.assignment_epoch ||
        scope.accessRevision !== input.access_revision ||
        scope.ruleRevision !== input.rule_revision ||
        receivedScopeKey(scope) !== known.batch.scope_payload ||
        input.member_index !== 0 ||
        known.batch.reservation_id !== input.reservation_id ||
        known.batch.resource_payload !== input.resource_payload ||
        known.batch.worker_fence !== input.original_worker_fence ||
        known.batch.window_identity_digest !== input.window_identity_digest ||
        known.batch.body_sha256 !== input.body_sha256 ||
        observedDigest("telephone.continuation-original-scope.v1", [
          known.batch.scope_payload,
        ]) !== input.original_scope_digest ||
        known.snapshot.member_digest !== input.member_digest ||
        known.use.snapshot_id !== input.snapshot_id ||
        known.use.work_key !== input.work_key ||
        known.extractionReceiptId !== input.extraction_receipt_id ||
        known.classification.receipt_id !== input.classification_receipt_id
      )
        return { kind: "conflict" } as const;
      const prior = await trx
        .selectFrom("received_batch_continuations")
        .selectAll()
        .where("tenant_id", "=", input.tenant_id)
        .where("database_name", "=", input.database_name)
        .where("batch_id", "=", input.batch_id)
        .executeTakeFirst();
      if (!current()) throw new Error("Continuation execution expired");
      if (prior !== undefined) {
        const a = Object.entries(prior).sort(
          (
            [a]: r<readonly [string, unknown]>,
            [b]: r<readonly [string, unknown]>,
          ) => utf8Order(a, b),
        );
        const b = Object.entries(input).sort(
          (
            [a]: r<readonly [string, unknown]>,
            [b]: r<readonly [string, unknown]>,
          ) => utf8Order(a, b),
        );
        return {
          kind:
            JSON.stringify(a) === JSON.stringify(b) ? "duplicate" : "conflict",
        } as const;
      }
      await trx
        .insertInto("received_batch_continuations")
        .values(input)
        .execute();
      if (!current()) throw new Error("Continuation execution expired");
      return { kind: "recorded" } as const;
    });
}

export async function checkKnownBatchContinuation(
  trx: wr<Transaction<TenantSchema>>,
  continuationId: string,
  grant: r<IngestSocketGrant>,
): Promise<{
  link: ObservedWorkTables["received_batch_continuations"];
  known: KnownAdmittedBatch;
} | null> {
  const link = await trx
    .selectFrom("received_batch_continuations")
    .selectAll()
    .where("continuation_id", "=", continuationId)
    .executeTakeFirst();
  if (
    link === undefined ||
    link.tenant_id !== grant.scope.actorId ||
    link.actor_id !== grant.scope.actorId ||
    link.execution_reservation_id !== grant.reservationId
  )
    return null;
  if (
    link.execution_resource_payload !== ingestResourceKey(grant.resource) ||
    link.execution_worker_fence !== grant.workerFence ||
    link.group_id !== grant.scope.groupId ||
    link.assignment_id !== grant.scope.assignmentId ||
    link.assignment_epoch !== grant.scope.assignmentEpoch ||
    link.access_revision !== grant.scope.accessRevision ||
    link.rule_revision !== grant.scope.ruleRevision ||
    link.member_index !== 0
  )
    return null;
  const execution = await trx
    .selectFrom("ingest_fence_claims")
    .selectAll()
    .where("reservation_id", "=", grant.reservationId)
    .executeTakeFirst();
  if (
    execution === undefined ||
    execution.tenant_id !== link.tenant_id ||
    execution.database_name !== link.database_name ||
    execution.resource_payload !== link.execution_resource_payload ||
    execution.generation !== link.execution_worker_fence
  )
    return null;
  const known = await readKnownAdmittedBatch(
    trx,
    link.tenant_id,
    link.database_name,
    link.batch_id,
    grant.workerFence,
  );
  if (
    known === null ||
    known.batch.reservation_id !== link.reservation_id ||
    known.batch.resource_payload !== link.resource_payload ||
    known.batch.worker_fence !== link.original_worker_fence ||
    known.batch.body_sha256 !== link.body_sha256 ||
    known.batch.window_identity_digest !== link.window_identity_digest ||
    observedDigest("telephone.continuation-original-scope.v1", [
      known.batch.scope_payload,
    ]) !== link.original_scope_digest ||
    known.snapshot.member_digest !== link.member_digest ||
    known.snapshot.snapshot_id !== link.snapshot_id ||
    known.use.work_key !== link.work_key ||
    known.extractionReceiptId !== link.extraction_receipt_id ||
    known.classification.receipt_id !== link.classification_receipt_id ||
    known.snapshot.owner_connection_id !== grant.scope.ownerConnectionId ||
    known.snapshot.link_epoch !== grant.scope.linkEpoch ||
    known.work.chat_key !== canonicalChatKey(grant.scope.chat)
  )
    return null;
  return { link, known };
}

export async function recordBatchContinuationSocket(
  db: wr<Kysely<TenantSchema>>,
  continuationId: string,
  grant: r<IngestSocketGrant>,
  lease: r<IngestLease>,
  createdAt: string,
  current: r<() => boolean>,
): Promise<{ kind: "recorded" | "duplicate" | "conflict" }> {
  return db
    .transaction()
    .execute(async (trx: wr<Transaction<TenantSchema>>) => {
      if (!current()) return { kind: "conflict" } as const;
      const fenced = await trx
        .updateTable("worker_fence")
        .set({ generation: grant.workerFence })
        .where("id", "=", 1)
        .where("generation", "=", grant.workerFence)
        .where(
          sql<boolean>`NOT EXISTS(SELECT 1 FROM ingest_fence_terminals WHERE generation=${grant.workerFence})`,
        )
        .executeTakeFirst();
      if (fenced.numUpdatedRows !== 1n) return { kind: "conflict" } as const;
      if (!current()) throw new Error("Continuation execution expired");
      const checked = await checkKnownBatchContinuation(
        trx,
        continuationId,
        grant,
      );
      if (checked === null) return { kind: "conflict" } as const;
      const prior = await trx
        .selectFrom("received_batch_continuation_sockets")
        .selectAll()
        .where("continuation_id", "=", continuationId)
        .executeTakeFirst();
      if (!current()) throw new Error("Continuation execution expired");
      if (prior !== undefined)
        return {
          kind:
            prior.grant_id === grant.grantId &&
            prior.socket_id === grant.socketId &&
            prior.lease_id === lease.leaseId &&
            prior.lease_generation === lease.generation
              ? "duplicate"
              : "conflict",
        } as const;
      await trx
        .insertInto("received_batch_continuation_sockets")
        .values({
          continuation_id: continuationId,
          grant_id: grant.grantId,
          socket_id: grant.socketId,
          lease_id: lease.leaseId,
          lease_generation: lease.generation,
          created_at: createdAt,
        })
        .execute();
      if (!current()) throw new Error("Continuation execution expired");
      return { kind: "recorded" } as const;
    });
}

export function continuationContextProofDigest(
  proof: r<ObservedWorkTables["received_batch_continuation_context_proofs"]>,
): string {
  return observedDigest("telephone.continuation-context-proof.v1", [
    proof.continuation_id,
    proof.tenant_id,
    proof.database_name,
    proof.batch_id,
    proof.member_index,
    proof.snapshot_id,
    proof.work_key,
    proof.semantic_digest,
    proof.grant_id,
    proof.socket_id,
    proof.call_id,
    proof.ordinal,
    proof.request_digest,
    proof.result_digest,
    proof.found_row_digest,
  ]);
}

export async function recordContinuationContextProof(
  db: wr<Kysely<TenantSchema>>,
  proposed: r<ObservedWorkTables["received_batch_continuation_context_proofs"]>,
  grant: r<IngestSocketGrant>,
  current: r<() => boolean>,
): Promise<{ kind: "recorded" | "duplicate" | "conflict" }> {
  const input = { ...proposed };
  return db
    .transaction()
    .execute(async (trx: wr<Transaction<TenantSchema>>) => {
      if (!current()) return { kind: "conflict" } as const;
      const fenced = await trx
        .updateTable("worker_fence")
        .set({ generation: grant.workerFence })
        .where("id", "=", 1)
        .where("generation", "=", grant.workerFence)
        .where(
          sql<boolean>`NOT EXISTS(SELECT 1 FROM ingest_fence_terminals WHERE generation=${grant.workerFence})`,
        )
        .executeTakeFirst();
      if (fenced.numUpdatedRows !== 1n) return { kind: "conflict" } as const;
      if (!current()) throw new Error("Continuation execution expired");
      const checked = await checkKnownBatchContinuation(
        trx,
        input.continuation_id,
        grant,
      );
      const socket = await trx
        .selectFrom("received_batch_continuation_sockets")
        .selectAll()
        .where("continuation_id", "=", input.continuation_id)
        .executeTakeFirst();
      if (!current()) throw new Error("Continuation execution expired");
      if (
        checked === null ||
        socket === undefined ||
        input.tenant_id !== checked.link.tenant_id ||
        input.database_name !== checked.link.database_name ||
        input.batch_id !== checked.link.batch_id ||
        input.member_index !== checked.link.member_index ||
        input.snapshot_id !== checked.link.snapshot_id ||
        input.work_key !== checked.link.work_key ||
        input.semantic_digest !== checked.known.semanticDigest ||
        input.grant_id !== grant.grantId ||
        input.socket_id !== grant.socketId ||
        socket.grant_id !== input.grant_id ||
        socket.socket_id !== input.socket_id ||
        input.proof_digest !== continuationContextProofDigest(input)
      )
        return { kind: "conflict" } as const;
      const prior = await trx
        .selectFrom("received_batch_continuation_context_proofs")
        .selectAll()
        .where("continuation_id", "=", input.continuation_id)
        .executeTakeFirst();
      if (!current()) throw new Error("Continuation execution expired");
      if (prior !== undefined)
        return {
          kind:
            prior.proof_digest === input.proof_digest &&
            prior.semantic_digest === input.semantic_digest &&
            continuationContextProofDigest(prior) === input.proof_digest
              ? "duplicate"
              : "conflict",
        } as const;
      await trx
        .insertInto("received_batch_continuation_context_proofs")
        .values(input)
        .execute();
      if (!current()) throw new Error("Continuation execution expired");
      return { kind: "recorded" } as const;
    });
}

// Every visited chat has an explicit ordered set. Overflow remains unavailable;
// an empty set is produced only after a successful eligible-memory read.
export async function readObservedChatMemoryHeads(
  db: r<Kysely<TenantSchema> | Transaction<TenantSchema>>,
  chats: r<readonly CanonicalChatRef[]>,
): Promise<ObservedChatMemoryHead[] | null> {
  if (
    chats.length < 1 ||
    chats.length > 8 ||
    new Set(chats.map((chat: r<CanonicalChatRef>) => canonicalChatKey(chat)))
      .size !== chats.length
  )
    return null;
  const result: ObservedChatMemoryHead[] = [];
  let memoryCount = 0;
  for (const proposed of chats) {
    const chat = CanonicalChatRef.assert(proposed);
    const memories = await db
      .selectFrom("memory_events as memory")
      .innerJoin("memory_active as active", "active.memory_id", "memory.id")
      .selectAll("memory")
      .where("memory.network", "=", chat.network)
      .where("memory.account_id", "=", chat.accountId)
      .where("memory.realm_id", "is", chat.realmId ?? null)
      .where("memory.conversation_id", "=", chat.conversationId)
      .where(
        sql<boolean>`NOT EXISTS (
        SELECT 1 FROM memory_citations AS citation
        JOIN source_refs AS source ON source.id=citation.source_ref_id
        LEFT JOIN source_heads AS head ON head.message_key=source.message_key
        LEFT JOIN source_parent_heads AS parent ON parent.parent_key=source.parent_key
        WHERE citation.memory_id=memory.id AND
          (parent.status IS NOT 'active' OR source.status IS NOT 'present'
           OR head.current_source_ref_id IS NOT citation.source_ref_id)
      )`,
      )
      .orderBy("memory.source_start_at", "desc")
      .orderBy("memory.recorded_at", "desc")
      .orderBy("memory.id", "desc")
      .limit(8 - memoryCount + 1)
      .execute();
    if (memories.length > 8 - memoryCount) return null;
    memoryCount += memories.length;
    const head: ObservedChatMemoryHead = { chat: { ...chat }, memories: [] };
    for (const memory of memories) {
      const citations = await db
        .selectFrom("memory_citations")
        .select("source_ref_id")
        .where("memory_id", "=", memory.id)
        .orderBy("source_ref_id")
        .limit(9)
        .execute();
      if (citations.length < 1 || citations.length > 8) return null;
      const calendars = await db
        .selectFrom("calendar_entries as calendar")
        .selectAll("calendar")
        .where("calendar.memory_id", "=", memory.id)
        .where(
          sql<boolean>`NOT EXISTS(SELECT 1 FROM calendar_entries AS successor WHERE successor.previous_entry_id=calendar.id)`,
        )
        .orderBy("calendar.id")
        .limit(101)
        .execute();
      if (calendars.length > 100) return null;
      const headDigest = observedDigest(
        "telephone.observed-chat-memory-head.v1",
        [
          memory.id,
          memory.connection_id,
          canonicalChatKey(chat),
          memory.content,
          memory.recorded_at,
          memory.source_start_at,
          memory.source_end_at,
          memory.extraction_version,
          citations
            .map(
              (citation: r<(typeof citations)[number]>) =>
                citation.source_ref_id,
            )
            .sort(utf8Order),
          calendars.map((calendar: r<(typeof calendars)[number]>) => [
            calendar.id,
            calendar.memory_id,
            calendar.previous_entry_id,
            calendar.connection_id,
            calendar.chat_key,
            calendar.recorded_at,
            calendar.kind,
            calendar.from_at,
            calendar.to_at,
            calendar.from_date,
            calendar.to_date,
            calendar.time_zone,
            calendar.time_zone_source_ref_id,
          ]),
        ],
      );
      head.memories.push({
        memoryId: memory.id,
        projectionDigest: observedMemoryProjectionDigest({
          id: memory.id,
          content: memory.content,
          recordedAt: memory.recorded_at,
          sourceStartAt: memory.source_start_at,
          sourceEndAt: memory.source_end_at,
          extractionVersion: memory.extraction_version,
          sourceRefIds: citations.map(
            (citation: r<(typeof citations)[number]>) => citation.source_ref_id,
          ),
        }),
        headDigest,
      });
    }
    result.push(head);
  }
  return result;
}

export function validateObservedFinalization(
  input: r<FinalizeObservedWorkInput>,
): void {
  OpaqueId.assert(input.tenantId);
  OpaqueId.assert(input.batchId);
  HexSha256.assert(input.workKey);
  HexSha256.assert(input.classificationReceiptId);
  if (
    input.databaseName.length < 1 ||
    input.databaseName.length > 64 ||
    !Number.isSafeInteger(input.workerFence) ||
    input.workerFence < 1 ||
    !Number.isInteger(input.memberIndex) ||
    input.memberIndex < 0 ||
    input.memberIndex >= 100 ||
    input.heads.length < 1 ||
    input.heads.length > 8
  )
    throw new Error("Invalid observed finalization");
  const chats = new Set<string>();
  const memories = new Set<string>();
  for (const head of input.heads) {
    CanonicalChatRef.assert(head.chat);
    const key = canonicalChatKey(head.chat);
    if (chats.has(key) || head.memories.length > 8)
      throw new Error("Invalid observed finalization heads");
    chats.add(key);
    for (const memory of head.memories) {
      OpaqueId.assert(memory.memoryId);
      HexSha256.assert(memory.projectionDigest);
      HexSha256.assert(memory.headDigest);
      if (memories.has(memory.memoryId))
        throw new Error("Invalid observed finalization heads");
      memories.add(memory.memoryId);
    }
  }
  if (memories.size > 8) throw new Error("Invalid observed finalization heads");
  if (Buffer.byteLength(JSON.stringify(input), "utf8") > 8192)
    throw new Error("Observed finalization exceeds limit");
}

async function readObservedKnownProof(
  trx: wr<Transaction<TenantSchema>>,
  input: r<Omit<FinalizeObservedWorkInput, "heads">>,
): Promise<ObservedFinalProof | null> {
  if (!(await checkObservedWorkSources(trx, input.workKey, input.workerFence)))
    return null;
  const use = await trx
    .selectFrom("snapshot_work_uses")
    .selectAll()
    .where("tenant_id", "=", input.tenantId)
    .where("database_name", "=", input.databaseName)
    .where("batch_id", "=", input.batchId)
    .where("member_index", "=", input.memberIndex)
    .where("work_key", "=", input.workKey)
    .executeTakeFirst();
  if (use === undefined) return null;
  const admitted = await trx
    .selectFrom("observed_snapshot_admitted_sources")
    .selectAll()
    .where("snapshot_id", "=", use.snapshot_id)
    .where("ordinal", "=", use.snapshot_ordinal)
    .executeTakeFirst();
  if (admitted === undefined) return null;
  const snapshot = await trx
    .selectFrom("observed_snapshots")
    .selectAll()
    .where("snapshot_id", "=", use.snapshot_id)
    .executeTakeFirst();
  const saved = await trx
    .selectFrom("observed_snapshot_context_proofs")
    .selectAll()
    .where("tenant_id", "=", input.tenantId)
    .where("database_name", "=", input.databaseName)
    .where("batch_id", "=", input.batchId)
    .where("member_index", "=", input.memberIndex)
    .executeTakeFirst();
  const anchor = await trx
    .selectFrom("observed_snapshot_context_proofs")
    .selectAll()
    .where("snapshot_id", "=", use.snapshot_id)
    .orderBy("member_index")
    .limit(1)
    .executeTakeFirst();
  const firstAdmitted = await trx
    .selectFrom("observed_snapshot_admitted_sources")
    .select("member_index")
    .where("snapshot_id", "=", use.snapshot_id)
    .orderBy("member_index")
    .limit(1)
    .executeTakeFirst();
  const context =
    saved === undefined ? null : readObservedContextProof(saved.proof_payload);
  if (
    snapshot === undefined ||
    saved === undefined ||
    context === null ||
    anchor?.proof_payload !== snapshot.context_proof_payload ||
    anchor.member_index !== firstAdmitted?.member_index ||
    readObservedContextProof(snapshot.context_proof_payload) === null ||
    saved.snapshot_id !== use.snapshot_id ||
    saved.snapshot_ordinal !== use.snapshot_ordinal ||
    saved.work_key !== input.workKey ||
    saved.proof_digest !==
      observedContextProofDigest(
        {
          tenantId: input.tenantId,
          databaseName: input.databaseName,
          batchId: input.batchId,
          snapshotId: use.snapshot_id,
        },
        input.memberIndex,
        input.workKey,
        context,
      )
  )
    return null;
  const outcome = await readVerifiedExtractionOutcome(trx, input.workKey);
  if (outcome.kind !== "complete") return null;
  const receipt = await trx
    .selectFrom("classification_receipts as receipt")
    .innerJoin(
      "classification_attempts as attempt",
      "attempt.attempt_id",
      "receipt.attempt_id",
    )
    .selectAll("receipt")
    .where("receipt.receipt_id", "=", input.classificationReceiptId)
    .where("receipt.source_ref_id", "=", admitted.source_ref_id)
    .where("attempt.state", "=", "known")
    .where("attempt.result_kind", "=", "ready")
    .whereRef("receipt.source_ref_id", "=", "attempt.source_ref_id")
    .whereRef(
      "receipt.classification_revision",
      "=",
      "attempt.classification_revision",
    )
    .whereRef("receipt.model_revision", "=", "attempt.model_revision")
    .whereRef("receipt.prompt_revision", "=", "attempt.prompt_revision")
    .whereRef("receipt.input_digest", "=", "attempt.input_digest")
    .executeTakeFirst();
  if (receipt === undefined) return null;
  const tuple = [
    receipt.source_ref_id,
    receipt.classification_revision,
    receipt.model_revision,
    receipt.prompt_revision,
    receipt.input_digest,
  ];
  if (
    createHash("sha256")
      .update("telephone.classification-receipt.v1\0")
      .update(JSON.stringify(tuple))
      .digest("hex") !== receipt.receipt_id ||
    createHash("sha256")
      .update("telephone.classification-output.v1\0")
      .update(JSON.stringify([...tuple, receipt.replyable === 1]))
      .digest("hex") !== receipt.output_digest
  )
    return null;
  const effective = await trx
    .selectFrom("replyable_messages as replyable")
    .innerJoin(
      "source_refs as source",
      "source.parent_key",
      "replyable.message_key",
    )
    .select("replyable.replyable")
    .where("source.id", "=", admitted.source_ref_id)
    .executeTakeFirst();
  if (effective === undefined) return null;
  return {
    workKey: input.workKey,
    sourceRefId: admitted.source_ref_id,
    extractionReceiptId: outcome.outcome.processing_receipt_id,
    classificationReceiptId: receipt.receipt_id,
    effectiveReplyable: effective.replyable === 1,
    snapshotId: use.snapshot_id,
  };
}

async function readObservedFinalProof(
  trx: wr<Transaction<TenantSchema>>,
  input: r<FinalizeObservedWorkInput>,
): Promise<ObservedFinalProof | null> {
  const proof = await readObservedKnownProof(trx, input);
  if (proof === null) return null;
  const heads = await readObservedChatMemoryHeads(
    trx,
    input.heads.map((head: r<ObservedChatMemoryHead>) => head.chat),
  );
  if (
    heads === null ||
    heads.length !== input.heads.length ||
    heads.some((head: r<ObservedChatMemoryHead>, index: number) => {
      const expected = input.heads[index];
      return (
        expected === undefined ||
        head.memories.length !== expected.memories.length ||
        head.memories.some(
          (memory: r<(typeof head.memories)[number]>, memoryIndex: number) => {
            const prior = expected.memories[memoryIndex];
            return (
              prior === undefined ||
              memory.memoryId !== prior.memoryId ||
              memory.projectionDigest !== prior.projectionDigest ||
              memory.headDigest !== prior.headDigest
            );
          },
        )
      );
    })
  )
    return null;
  return proof;
}

async function readContinuationFinalProof(
  trx: wr<Transaction<TenantSchema>>,
  input: r<FinalizeObservedWorkInput>,
  continuationId: string,
  contextProofDigest: string,
  grant: r<IngestSocketGrant>,
): Promise<ObservedFinalProof | null> {
  const checked = await checkKnownBatchContinuation(trx, continuationId, grant);
  const context = await trx
    .selectFrom("received_batch_continuation_context_proofs")
    .selectAll()
    .where("continuation_id", "=", continuationId)
    .executeTakeFirst();
  if (
    checked === null ||
    context === undefined ||
    checked.link.tenant_id !== input.tenantId ||
    checked.link.database_name !== input.databaseName ||
    checked.link.batch_id !== input.batchId ||
    checked.link.member_index !== input.memberIndex ||
    checked.link.work_key !== input.workKey ||
    checked.link.execution_worker_fence !== input.workerFence ||
    checked.link.classification_receipt_id !== input.classificationReceiptId ||
    context.proof_digest !== contextProofDigest ||
    continuationContextProofDigest(context) !== contextProofDigest ||
    context.tenant_id !== input.tenantId ||
    context.database_name !== input.databaseName ||
    context.batch_id !== input.batchId ||
    context.member_index !== input.memberIndex ||
    context.snapshot_id !== checked.link.snapshot_id ||
    context.work_key !== input.workKey ||
    context.semantic_digest !== checked.known.semanticDigest ||
    context.grant_id !== grant.grantId ||
    context.socket_id !== grant.socketId
  )
    return null;
  return readObservedFinalProof(trx, input);
}

export async function publishContinuationSuggestion(
  db: wr<Kysely<TenantSchema>>,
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
): Promise<ObservedGroupReceipt | { kind: "pending" }> {
  validateObservedFinalization(input);
  HexSha256.assert(continuationId);
  HexSha256.assert(contextProofDigest);
  return db
    .transaction()
    .execute(async (trx: wr<Transaction<TenantSchema>>) => {
      if (!current()) return { kind: "pending" };
      const fenced = await trx
        .updateTable("worker_fence")
        .set({ generation: input.workerFence })
        .where("id", "=", 1)
        .where("generation", "=", input.workerFence)
        .where(
          sql<boolean>`NOT EXISTS(SELECT 1 FROM ingest_fence_terminals WHERE generation=${input.workerFence})`,
        )
        .executeTakeFirst();
      if (fenced.numUpdatedRows !== 1n) return { kind: "pending" };
      if (!current()) throw new Error("Continuation execution expired");
      const proof = await readContinuationFinalProof(
        trx,
        input,
        continuationId,
        contextProofDigest,
        grant,
      );
      if (proof === null) return { kind: "pending" };
      if (!current()) throw new Error("Continuation execution expired");
      const receipt = await publish(proof);
      if (!current()) throw new Error("Continuation execution expired");
      if (receipt.kind !== "group_receipt") return receipt;
      if (
        (await readContinuationFinalProof(
          trx,
          input,
          continuationId,
          contextProofDigest,
          grant,
        )) === null ||
        !current()
      )
        throw new Error("Continuation publication authority changed");
      return receipt;
    });
}

export async function finalizeObservedWork(
  db: wr<Kysely<TenantSchema>>,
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
): Promise<
  | AcceptedPaidChatTerminal
  | ObservedMemberCommitted
  | { kind: "pending" | "conflict" }
> {
  return finalizeObservedWorkWithAuthority(
    db,
    input,
    { kind: "original" },
    publish,
    accept,
  );
}

export async function finalizeContinuedObservedWork(
  db: wr<Kysely<TenantSchema>>,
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
): Promise<AcceptedPaidChatTerminal | { kind: "pending" | "conflict" }> {
  HexSha256.assert(continuation.continuationId);
  HexSha256.assert(continuation.contextProofDigest);
  HexSha256.assert(continuation.continuationProofDigest);
  const result = await finalizeObservedWorkWithAuthority(
    db,
    input,
    { ...continuation, kind: "continued", current },
    publish,
    accept,
  );
  return result.kind === "member_committed" ? { kind: "conflict" } : result;
}

async function finalizeObservedWorkWithAuthority(
  db: wr<Kysely<TenantSchema>>,
  input: r<FinalizeObservedWorkInput>,
  authority: r<ObservedFinalizationAuthority>,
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
): Promise<
  | AcceptedPaidChatTerminal
  | ObservedMemberCommitted
  | { kind: "pending" | "conflict" }
> {
  validateObservedFinalization(input);
  if (authority.kind === "continued" && !authority.current())
    return { kind: "pending" };
  const proof = await db
    .transaction()
    .execute((trx: wr<Transaction<TenantSchema>>) =>
      authority.kind === "original"
        ? readObservedFinalProof(trx, input)
        : readContinuationFinalProof(
            trx,
            input,
            authority.continuationId,
            authority.contextProofDigest,
            authority.grant,
          ),
    );
  if (proof === null) return { kind: "pending" };
  if (authority.kind === "continued" && !authority.current())
    return { kind: "pending" };
  const group = await publish(proof);
  if (authority.kind === "continued" && !authority.current())
    return { kind: "pending" };
  if (group.kind !== "group_receipt") return { kind: "pending" };
  HexSha256.assert(group.receiptId);
  HexSha256.assert(group.attemptId);
  HexSha256.assert(group.resultDigest);
  if (
    group.disposition !== "published" &&
    group.disposition !== "no_suggestion"
  )
    return { kind: "conflict" };
  if (!proof.effectiveReplyable && group.disposition !== "no_suggestion")
    return { kind: "conflict" };
  if (proof.effectiveReplyable && group.disposition !== "published")
    return { kind: "conflict" };
  const terminalDigest = observedDigest("telephone.observation-terminal.v1", [
    input.tenantId,
    input.databaseName,
    input.batchId,
    input.memberIndex,
    input.workKey,
    proof.sourceRefId,
    proof.extractionReceiptId,
    proof.classificationReceiptId,
    group.receiptId,
    group.attemptId,
    group.disposition,
    group.resultDigest,
  ]);
  const terminalId = observedDigest("telephone.observation-terminal.v1", [
    terminalDigest,
  ]);
  const candidate = await db
    .transaction()
    .execute(
      async (
        trx: wr<Transaction<TenantSchema>>,
      ): Promise<
        ObservedTerminalCandidate | ObservedMemberCommitted | null
      > => {
        try {
          if (authority.kind === "continued" && !authority.current())
            return null;
          const fenced = await trx
            .updateTable("worker_fence")
            .set({ generation: input.workerFence })
            .where("id", "=", 1)
            .where("generation", "=", input.workerFence)
            .where(
              sql<boolean>`NOT EXISTS (SELECT 1 FROM ingest_fence_terminals WHERE generation=${input.workerFence})`,
            )
            .executeTakeFirst();
          if (fenced.numUpdatedRows !== 1n) return null;
          if (authority.kind === "continued" && !authority.current())
            throw new Error("Continuation execution expired");
          const checked = await (authority.kind === "original"
            ? readObservedFinalProof(trx, input)
            : readContinuationFinalProof(
                trx,
                input,
                authority.continuationId,
                authority.contextProofDigest,
                authority.grant,
              ));
          if (
            checked === null ||
            JSON.stringify(checked) !== JSON.stringify(proof)
          )
            return null;
          const prior = await trx
            .selectFrom("observation_terminals")
            .selectAll()
            .where("tenant_id", "=", input.tenantId)
            .where("database_name", "=", input.databaseName)
            .where("batch_id", "=", input.batchId)
            .where("member_index", "=", input.memberIndex)
            .executeTakeFirst();
          if (
            prior !== undefined &&
            (prior.terminal_id !== terminalId ||
              prior.terminal_digest !== terminalDigest ||
              prior.work_key !== input.workKey ||
              prior.classification_receipt_id !==
                proof.classificationReceiptId ||
              prior.group_receipt_id !== group.receiptId ||
              prior.disposition !== group.disposition)
          )
            return null;
          if (prior === undefined)
            await trx
              .insertInto("observation_terminals")
              .values({
                terminal_id: terminalId,
                tenant_id: input.tenantId,
                database_name: input.databaseName,
                batch_id: input.batchId,
                member_index: input.memberIndex,
                work_key: input.workKey,
                classification_receipt_id: proof.classificationReceiptId,
                group_receipt_id: group.receiptId,
                disposition: group.disposition,
                terminal_digest: terminalDigest,
                created_at: new Date().toISOString(),
              })
              .execute();
          const batch = await trx
            .selectFrom("received_batches")
            .selectAll()
            .where("tenant_id", "=", input.tenantId)
            .where("database_name", "=", input.databaseName)
            .where("batch_id", "=", input.batchId)
            .executeTakeFirst();
          const snapshot = await trx
            .selectFrom("observed_snapshots")
            .selectAll()
            .where("snapshot_id", "=", proof.snapshotId)
            .executeTakeFirst();
          if (
            batch === undefined ||
            snapshot === undefined ||
            snapshot.member_count !== batch.observation_count
          )
            return null;
          const members = await trx
            .selectFrom("received_batch_members")
            .selectAll()
            .where("tenant_id", "=", input.tenantId)
            .where("database_name", "=", input.databaseName)
            .where("batch_id", "=", input.batchId)
            .orderBy("member_index")
            .limit(101)
            .execute();
          const snapshotMembers = await trx
            .selectFrom("observed_snapshot_members")
            .selectAll()
            .where("snapshot_id", "=", snapshot.snapshot_id)
            .orderBy("ordinal")
            .limit(101)
            .execute();
          const uses = await trx
            .selectFrom("snapshot_work_uses")
            .selectAll()
            .where("snapshot_id", "=", snapshot.snapshot_id)
            .orderBy("member_index")
            .limit(101)
            .execute();
          const contextProofs = await trx
            .selectFrom("observed_snapshot_context_proofs")
            .selectAll()
            .where("snapshot_id", "=", snapshot.snapshot_id)
            .orderBy("member_index")
            .limit(101)
            .execute();
          const proofSetDigest = observedContextProofSetDigest(
            {
              tenantId: input.tenantId,
              databaseName: input.databaseName,
              batchId: input.batchId,
              snapshotId: snapshot.snapshot_id,
            },
            members.length,
            snapshot.context_proof_payload,
            uses,
            contextProofs,
          );
          const admitted = await trx
            .selectFrom("observed_snapshot_admitted_sources")
            .selectAll()
            .where("snapshot_id", "=", snapshot.snapshot_id)
            .orderBy("member_index")
            .limit(101)
            .execute();
          if (
            proofSetDigest === null ||
            admitted.length !== members.length ||
            admitted.some(
              (source: r<(typeof admitted)[number]>, index: number) =>
                source.member_index !== index ||
                source.original_message_at_exact.slice(0, 10) !==
                  snapshot.source_day,
            )
          )
            return null;
          for (const use of uses) {
            const work = await trx
              .selectFrom("extraction_work_seals")
              .selectAll()
              .where("work_key", "=", use.work_key)
              .executeTakeFirst();
            if (
              work === undefined ||
              work.source_start_at !== `${snapshot.source_day}T00:00:00.000Z` ||
              work.source_end_at !==
                new Date(
                  Date.parse(work.source_start_at) + 86_400_000,
                ).toISOString() ||
              !(await checkObservedWorkSources(
                trx,
                use.work_key,
                input.workerFence,
              )) ||
              (await readVerifiedExtractionOutcome(trx, use.work_key)).kind !==
                "complete"
            )
              return null;
          }
          const terminals = await trx
            .selectFrom("observation_terminals")
            .selectAll()
            .where("tenant_id", "=", input.tenantId)
            .where("database_name", "=", input.databaseName)
            .where("batch_id", "=", input.batchId)
            .orderBy("member_index")
            .limit(101)
            .execute();
          const selectedTerminal = terminals.find(
            (terminal: r<(typeof terminals)[number]>) =>
              terminal.member_index === input.memberIndex,
          );
          if (
            selectedTerminal?.terminal_id !== terminalId ||
            selectedTerminal.terminal_digest !== terminalDigest ||
            selectedTerminal.work_key !== input.workKey ||
            selectedTerminal.classification_receipt_id !==
              proof.classificationReceiptId ||
            selectedTerminal.group_receipt_id !== group.receiptId ||
            members.length !== batch.observation_count ||
            snapshotMembers.length !== members.length ||
            terminals.length > members.length ||
            members.some(
              (member: r<(typeof members)[number]>, index: number) =>
                member.member_index !== index ||
                snapshotMembers[index]?.ordinal !== index ||
                snapshotMembers[index]?.member_index !== index ||
                snapshotMembers[index]?.item_disposition !== "admitted",
            )
          )
            return null;
          for (const terminal of terminals) {
            const use = await trx
              .selectFrom("snapshot_work_uses")
              .selectAll()
              .where("tenant_id", "=", input.tenantId)
              .where("database_name", "=", input.databaseName)
              .where("batch_id", "=", input.batchId)
              .where("member_index", "=", terminal.member_index)
              .executeTakeFirst();
            if (
              use === undefined ||
              use.snapshot_id !== snapshot.snapshot_id ||
              use.snapshot_ordinal !== terminal.member_index ||
              use.work_key !== terminal.work_key
            )
              return null;
            if (
              !(await checkObservedWorkSources(
                trx,
                terminal.work_key,
                input.workerFence,
              ))
            )
              return null;
            const completed = await readVerifiedExtractionOutcome(
              trx,
              terminal.work_key,
            );
            if (completed.kind !== "complete") return null;
            const siblingProof = await readObservedFinalProof(trx, {
              ...input,
              memberIndex: terminal.member_index,
              workKey: terminal.work_key,
              classificationReceiptId: terminal.classification_receipt_id,
            });
            if (
              siblingProof === null ||
              siblingProof.snapshotId !== snapshot.snapshot_id ||
              (siblingProof.effectiveReplyable
                ? "published"
                : "no_suggestion") !== terminal.disposition
            )
              return null;
          }
          if (terminals.length < members.length)
            return {
              kind: "member_committed",
              batchId: input.batchId,
              memberIndex: input.memberIndex,
              workKey: input.workKey,
              snapshotId: snapshot.snapshot_id,
              terminalId,
            };
          if (
            terminals.some(
              (terminal: r<(typeof terminals)[number]>, index: number) =>
                terminal.member_index !== index,
            )
          )
            return null;
          const candidateDomain =
            authority.kind === "continued"
              ? "telephone.batch-terminal-candidate.v3"
              : members.length === 1
                ? "telephone.batch-terminal-candidate.v1"
                : "telephone.batch-terminal-candidate.v2";
          const candidateDigest = observedDigest(candidateDomain, [
            input.tenantId,
            input.databaseName,
            input.batchId,
            snapshot.snapshot_id,
            snapshot.member_digest,
            snapshot.source_head_digest,
            batch.scope_payload,
            batch.body_sha256,
            batch.observation_count,
            terminals.map((terminal: r<(typeof terminals)[number]>) => [
              terminal.member_index,
              terminal.terminal_id,
              terminal.terminal_digest,
            ]),
            ...(authority.kind === "continued"
              ? [
                  proofSetDigest,
                  authority.contextProofDigest,
                  authority.continuationProofDigest,
                ]
              : members.length === 1
                ? []
                : [proofSetDigest]),
          ]);
          const candidateId = observedDigest(candidateDomain, [
            candidateDigest,
          ]);
          let saved = await trx
            .selectFrom("batch_terminals")
            .selectAll()
            .where("tenant_id", "=", input.tenantId)
            .where("database_name", "=", input.databaseName)
            .where("batch_id", "=", input.batchId)
            .executeTakeFirst();
          if (
            saved !== undefined &&
            (saved.candidate_id !== candidateId ||
              saved.candidate_digest !== candidateDigest ||
              saved.snapshot_id !== snapshot.snapshot_id ||
              saved.member_digest !== snapshot.member_digest ||
              saved.member_count !== members.length)
          )
            return null;
          if (saved === undefined) {
            saved = {
              candidate_id: candidateId,
              tenant_id: input.tenantId,
              database_name: input.databaseName,
              batch_id: input.batchId,
              snapshot_id: snapshot.snapshot_id,
              candidate_digest: candidateDigest,
              member_digest: snapshot.member_digest,
              member_count: members.length,
              created_at: new Date().toISOString(),
            };
            await trx.insertInto("batch_terminals").values(saved).execute();
          }
          if (
            authority.kind === "continued" &&
            (!authority.current() ||
              (await readContinuationFinalProof(
                trx,
                input,
                authority.continuationId,
                authority.contextProofDigest,
                authority.grant,
              )) === null ||
              !authority.current())
          )
            throw new Error("Continuation terminal authority changed");
          return {
            candidate: saved,
            snapshot,
            contextProofs,
            batch,
            members,
            observationTerminals: terminals,
          };
        } finally {
          if (authority.kind === "continued" && !authority.current())
            throw new Error("Continuation execution expired");
        }
      },
    );
  if (candidate === null) return { kind: "pending" };
  const checked = await db
    .transaction()
    .execute((trx: wr<Transaction<TenantSchema>>) =>
      authority.kind === "original"
        ? readObservedFinalProof(trx, input)
        : readContinuationFinalProof(
            trx,
            input,
            authority.continuationId,
            authority.contextProofDigest,
            authority.grant,
          ),
    );
  if (checked === null || JSON.stringify(checked) !== JSON.stringify(proof))
    return { kind: "pending" };
  if ("kind" in candidate) {
    const terminal = await db
      .selectFrom("observation_terminals")
      .selectAll()
      .where("tenant_id", "=", input.tenantId)
      .where("database_name", "=", input.databaseName)
      .where("batch_id", "=", input.batchId)
      .where("member_index", "=", input.memberIndex)
      .executeTakeFirst();
    if (
      terminal?.terminal_id !== terminalId ||
      terminal.terminal_digest !== terminalDigest ||
      terminal.work_key !== input.workKey ||
      terminal.classification_receipt_id !== proof.classificationReceiptId ||
      terminal.group_receipt_id !== group.receiptId ||
      terminal.disposition !== group.disposition
    )
      return { kind: "pending" };
    return candidate;
  }
  if (authority.kind === "continued" && !authority.current())
    return { kind: "pending" };
  return accept(candidate, group);
}
export interface ResolveRequiredWorkInput {
  tenantId: string;
  databaseName: string;
  reservationId: string;
  resourcePayload: string;
  workerFence: number;
  batchId: string;
  memberIndex: number;
  eligibleMemberIndices: readonly number[];
  scope: IngestScope;
  context: ObservedContextProof;
  modelRevision: string;
  promptRevision: string;
  extractionVersion: string;
}
export type RequiredWorkResult =
  | {
      kind: "new_sealed" | "existing_pending" | "reused_complete";
      work: Selectable<ObservedWorkTables["extraction_work_seals"]>;
      snapshotId: string;
      sourceRefId: string;
      semanticDigest: string;
      parentGeneration: number;
      originalMessageAtExact: string;
    }
  | { kind: "unavailable" | "conflict" | "stale_source" | "over_budget" };

type ObservedDigestDomain =
  | "telephone.continuation-context-proof.v1"
  | "telephone.continuation-original-scope.v1"
  | "telephone.observed-memory-projection.v1"
  | "telephone.observed-snapshot.v1"
  | "telephone.observed-members.v1"
  | "telephone.observed-source-heads.v1"
  | "telephone.extraction-base.v1"
  | "telephone.extraction-work.v1"
  | "telephone.extraction-prior-heads.v1"
  | "telephone.extraction-memory-head.v1"
  | "telephone.extraction-calendar-head.v1"
  | "telephone.extraction-context.v1"
  | "telephone.observed-chat-memory-head.v1"
  | "telephone.observation-terminal.v1"
  | "telephone.batch-terminal-candidate.v1"
  | "telephone.batch-terminal-candidate.v2"
  | "telephone.batch-terminal-candidate.v3";
type DigestValue = string | number | boolean | null | readonly DigestValue[];

function observedDigest(
  domain: ObservedDigestDomain,
  tuple: r<readonly DigestValue[]>,
): string {
  return createHash("sha256")
    .update(domain)
    .update("\0")
    .update(JSON.stringify(tuple), "utf8")
    .digest("hex");
}
function utf8Order(left: string, right: string): number {
  return Buffer.compare(Buffer.from(left, "utf8"), Buffer.from(right, "utf8"));
}

export async function readSealedPriorHeads(
  db: wr<Kysely<TenantSchema>>,
  workKey: string,
  workerFence: number,
  proposedChat: r<CanonicalChatRef>,
): Promise<ObservedPriorHeads | { kind: "pending" }> {
  const chat = CanonicalChatRef.assert(proposedChat);
  return db
    .transaction()
    .execute(async (trx: wr<Transaction<TenantSchema>>) => {
      if (!(await checkObservedWorkSources(trx, workKey, workerFence)))
        return { kind: "pending" };
      const work = await trx
        .selectFrom("extraction_work_seals")
        .selectAll()
        .where("work_key", "=", workKey)
        .executeTakeFirstOrThrow();
      if (canonicalChatKey(chat) !== work.chat_key) return { kind: "pending" };
      const heads = await trx
        .selectFrom("extraction_work_heads")
        .selectAll()
        .where("work_key", "=", workKey)
        .orderBy("ordinal")
        .limit(201)
        .execute();
      if (heads.length > 200) return { kind: "pending" };
      if (
        heads.some(
          (head: r<(typeof heads)[number]>, ordinal: number) =>
            head.ordinal !== ordinal,
        ) ||
        observedDigest(
          "telephone.extraction-prior-heads.v1",
          heads.map((head: r<(typeof heads)[number]>) => [
            head.kind,
            head.head_id,
            head.head_digest,
          ]),
        ) !== work.prior_head_digest
      )
        return { kind: "pending" };
      const result: ObservedPriorHeads = {
        kind: "prior_heads",
        workKey,
        memories: [],
        calendarEntries: [],
      };
      for (const head of heads) {
        if (head.kind !== "calendar") continue;
        const row = await trx
          .selectFrom("calendar_entries")
          .selectAll()
          .where("id", "=", head.head_id)
          .executeTakeFirst();
        if (
          row === undefined ||
          head.calendar_id !== row.id ||
          head.memory_id !== null ||
          row.connection_id !== work.owner_connection_id ||
          row.chat_key !== work.chat_key
        )
          return { kind: "pending" };
        if (
          observedDigest("telephone.extraction-calendar-head.v1", [
            row.id,
            row.memory_id,
            row.previous_entry_id === null ? [0] : [1, row.previous_entry_id],
            row.connection_id,
            row.chat_key,
            row.recorded_at,
            row.kind,
            row.from_at === null ? [0] : [1, row.from_at],
            row.to_at === null ? [0] : [1, row.to_at],
            row.from_date === null ? [0] : [1, row.from_date],
            row.to_date === null ? [0] : [1, row.to_date],
            row.time_zone === null ? [0] : [1, row.time_zone],
            row.time_zone_source_ref_id === null
              ? [0]
              : [1, row.time_zone_source_ref_id],
          ]) !== head.head_digest
        )
          return { kind: "pending" };
        const successor = await trx
          .selectFrom("calendar_entries")
          .select("id")
          .where("previous_entry_id", "=", row.id)
          .executeTakeFirst();
        if (successor !== undefined) return { kind: "pending" };
        const value = CalendarCandidate.assert({
          kind: row.kind,
          previousEntryId: row.previous_entry_id,
          ...(row.kind === "date"
            ? { fromDate: row.from_date, toDate: row.to_date }
            : row.kind === "cancel"
              ? {}
              : {
                  fromAt: row.from_at,
                  toAt: row.to_at,
                  timeZone: row.time_zone,
                  timeZoneSourceRefId: row.time_zone_source_ref_id,
                }),
        });
        result.calendarEntries.push({
          id: row.id,
          memoryId: row.memory_id,
          connectionId: row.connection_id,
          chat: { ...chat },
          value,
        });
      }
      for (const head of heads) {
        if (head.kind !== "memory") continue;
        const row = await trx
          .selectFrom("memory_events as memory")
          .innerJoin("memory_active as active", "active.memory_id", "memory.id")
          .selectAll("memory")
          .where("memory.id", "=", head.head_id)
          .where(
            sql<boolean>`NOT EXISTS (
            SELECT 1 FROM memory_citations AS citation
            JOIN source_refs AS source ON source.id=citation.source_ref_id
            LEFT JOIN source_heads AS source_head ON source_head.message_key=source.message_key
            LEFT JOIN source_parent_heads AS parent ON parent.parent_key=source.parent_key
            WHERE citation.memory_id=memory.id AND
              (parent.status IS NOT 'active' OR source.status IS NOT 'present'
               OR source_head.current_source_ref_id IS NOT citation.source_ref_id)
          )`,
          )
          .executeTakeFirst();
        if (
          row === undefined ||
          head.memory_id !== row.id ||
          head.calendar_id !== null ||
          row.connection_id !== work.owner_connection_id ||
          row.network !== chat.network ||
          row.account_id !== chat.accountId ||
          row.realm_id !== (chat.realmId ?? null) ||
          row.conversation_id !== chat.conversationId
        )
          return { kind: "pending" };
        const citations = await trx
          .selectFrom("memory_citations")
          .select("source_ref_id")
          .where("memory_id", "=", row.id)
          .limit(101)
          .execute();
        if (citations.length === 0 || citations.length > 100)
          return { kind: "pending" };
        const sources = citations
          .map(
            (citation: r<(typeof citations)[number]>) => citation.source_ref_id,
          )
          .sort(utf8Order);
        if (
          observedDigest("telephone.extraction-memory-head.v1", [
            row.id,
            work.owner_connection_id,
            work.chat_key,
            row.content,
            row.recorded_at,
            row.source_start_at,
            row.source_end_at,
            row.extraction_version,
            sources,
          ]) !== head.head_digest
        )
          return { kind: "pending" };
        result.memories.push({
          id: row.id,
          connectionId: row.connection_id,
          chat: { ...chat },
          content: row.content,
          recordedAt: row.recorded_at,
          sourceStartAt: row.source_start_at,
          sourceEndAt: row.source_end_at,
          extractionVersion: row.extraction_version,
          sourceRefIds: sources,
          superseded: false,
          sourceInvalid: false,
          calendarHeadIds: result.calendarEntries
            .filter(
              (entry: r<ObservedPriorHeads["calendarEntries"][number]>) =>
                entry.memoryId === row.id,
            )
            .map(
              (entry: r<ObservedPriorHeads["calendarEntries"][number]>) =>
                entry.id,
            ),
        });
      }
      return ObservedPriorHeads.assert(result);
    });
}

interface ObservedAdmittedSource {
  member_index: number;
  operation_id: string;
  claim_id: string;
  winning_operation_id: string;
  source_ref_id: string;
  semantic_digest: string;
  parent_generation: number;
  original_message_at_exact: string;
  message_key: string;
  revision_id: string | null;
}
interface PriorWorkHeads {
  memories: Selectable<TenantSchema["memory_events"]>[];
  calendars: Selectable<TenantSchema["calendar_entries"]>[];
  citations: { memory_id: string; source_ref_id: string }[];
  rows: Omit<ObservedWorkTables["extraction_work_heads"], "work_key">[];
  digest: string;
}

async function freezePriorWorkHeads(
  trx: wr<Transaction<TenantSchema>>,
  ownerConnectionId: string,
  chat: r<CanonicalChatRef>,
): Promise<PriorWorkHeads | { kind: "over_budget" | "conflict" }> {
  const memories = await trx
    .selectFrom("memory_events as memory")
    .innerJoin("memory_active as active", "active.memory_id", "memory.id")
    .selectAll("memory")
    .where("memory.connection_id", "=", ownerConnectionId)
    .where("memory.network", "=", chat.network)
    .where("memory.account_id", "=", chat.accountId)
    .where("memory.realm_id", "is", chat.realmId ?? null)
    .where("memory.conversation_id", "=", chat.conversationId)
    .where(
      sql<boolean>`NOT EXISTS (
      SELECT 1 FROM memory_citations AS citation
      JOIN source_refs AS source ON source.id=citation.source_ref_id
      LEFT JOIN source_heads AS head ON head.message_key=source.message_key
      LEFT JOIN source_parent_heads AS parent ON parent.parent_key=source.parent_key
      WHERE citation.memory_id=memory.id AND
        (parent.status IS NOT 'active' OR source.status IS NOT 'present'
         OR head.current_source_ref_id IS NOT citation.source_ref_id)
    )`,
    )
    .orderBy("memory.id")
    .limit(101)
    .execute();
  if (memories.length > 100) return { kind: "over_budget" };
  const memoryIds = memories.map(
    (memory: r<TenantSchema["memory_events"]>) => memory.id,
  );
  const citations =
    memoryIds.length === 0
      ? []
      : await trx
          .selectFrom("memory_citations")
          .selectAll()
          .where("memory_id", "in", memoryIds)
          .orderBy("memory_id")
          .orderBy("source_ref_id")
          .limit(10001)
          .execute();
  if (citations.length > 10000) return { kind: "over_budget" };
  const calendars =
    memoryIds.length === 0
      ? []
      : await trx
          .selectFrom("calendar_entries as calendar")
          .selectAll("calendar")
          .where("calendar.memory_id", "in", memoryIds)
          .where("calendar.connection_id", "=", ownerConnectionId)
          .where("calendar.chat_key", "=", canonicalChatKey(chat))
          .where(
            sql<boolean>`NOT EXISTS(SELECT 1 FROM calendar_entries AS successor WHERE successor.previous_entry_id=calendar.id)`,
          )
          .orderBy("calendar.id")
          .limit(101)
          .execute();
  if (calendars.length > 100) return { kind: "over_budget" };
  if (
    Buffer.byteLength(
      JSON.stringify([memories, calendars, citations]),
      "utf8",
    ) > MAX_EXTRACTION_PACKET_BYTES
  )
    return { kind: "over_budget" };
  const rows: PriorWorkHeads["rows"] = [];
  memories.sort(
    (
      left: r<TenantSchema["memory_events"]>,
      right: r<TenantSchema["memory_events"]>,
    ) => utf8Order(left.id, right.id),
  );
  calendars.sort(
    (
      left: r<TenantSchema["calendar_entries"]>,
      right: r<TenantSchema["calendar_entries"]>,
    ) => utf8Order(left.id, right.id),
  );
  for (const memory of memories) {
    const sources = citations
      .filter(
        (citation: r<TenantSchema["memory_citations"]>) =>
          citation.memory_id === memory.id,
      )
      .map(
        (citation: r<TenantSchema["memory_citations"]>) =>
          citation.source_ref_id,
      )
      .sort(utf8Order);
    if (sources.length === 0 || sources.length > 100)
      return { kind: "conflict" };
    rows.push({
      ordinal: rows.length,
      kind: "memory",
      head_id: memory.id,
      memory_id: memory.id,
      calendar_id: null,
      head_digest: observedDigest("telephone.extraction-memory-head.v1", [
        memory.id,
        ownerConnectionId,
        canonicalChatKey(chat),
        memory.content,
        memory.recorded_at,
        memory.source_start_at,
        memory.source_end_at,
        memory.extraction_version,
        sources,
      ]),
    });
  }
  for (const calendar of calendars)
    rows.push({
      ordinal: rows.length,
      kind: "calendar",
      head_id: calendar.id,
      memory_id: null,
      calendar_id: calendar.id,
      head_digest: observedDigest("telephone.extraction-calendar-head.v1", [
        calendar.id,
        calendar.memory_id,
        calendar.previous_entry_id === null
          ? [0]
          : [1, calendar.previous_entry_id],
        calendar.connection_id,
        calendar.chat_key,
        calendar.recorded_at,
        calendar.kind,
        calendar.from_at === null ? [0] : [1, calendar.from_at],
        calendar.to_at === null ? [0] : [1, calendar.to_at],
        calendar.from_date === null ? [0] : [1, calendar.from_date],
        calendar.to_date === null ? [0] : [1, calendar.to_date],
        calendar.time_zone === null ? [0] : [1, calendar.time_zone],
        calendar.time_zone_source_ref_id === null
          ? [0]
          : [1, calendar.time_zone_source_ref_id],
      ]),
    });
  return {
    memories,
    calendars,
    citations,
    rows,
    digest: observedDigest(
      "telephone.extraction-prior-heads.v1",
      rows.map((head: r<PriorWorkHeads["rows"][number]>) => [
        head.kind,
        head.head_id,
        head.head_digest,
      ]),
    ),
  };
}

export async function resolveOrSealRequiredWork(
  db: wr<Kysely<TenantSchema>>,
  input: r<ResolveRequiredWorkInput>,
): Promise<RequiredWorkResult> {
  if (
    ![
      input.tenantId,
      input.reservationId,
      input.batchId,
      input.modelRevision,
      input.promptRevision,
      input.extractionVersion,
      input.context.grantId,
      input.context.socketId,
      input.context.callId,
    ].every((value: r<string>) => OpaqueId.allows(value)) ||
    !HexSha256.allows(input.context.requestDigest) ||
    !HexSha256.allows(input.context.resultDigest) ||
    !Number.isInteger(input.context.ordinal) ||
    input.context.ordinal < 1 ||
    input.context.ordinal > MAX_CONTEXT_CALLS ||
    input.eligibleMemberIndices.length === 0 ||
    input.eligibleMemberIndices.length > 100 ||
    input.eligibleMemberIndices.some(
      (ordinal: number, index: number) =>
        !Number.isInteger(ordinal) ||
        ordinal < 0 ||
        ordinal > 99 ||
        (index > 0 &&
          ordinal <= (input.eligibleMemberIndices[index - 1] ?? -1)),
    ) ||
    !input.eligibleMemberIndices.includes(input.memberIndex) ||
    !Number.isInteger(input.memberIndex) ||
    input.memberIndex < 0 ||
    input.memberIndex > 99
  )
    throw new Error("Invalid observed work identity");
  return db
    .transaction()
    .execute(
      async (
        trx: wr<Transaction<TenantSchema>>,
      ): Promise<RequiredWorkResult> => {
        const fenced = await trx
          .updateTable("worker_fence")
          .set({ generation: input.workerFence })
          .where("id", "=", 1)
          .where("generation", "=", input.workerFence)
          .where(
            sql<boolean>`NOT EXISTS (SELECT 1 FROM ingest_fence_terminals WHERE generation=${input.workerFence})`,
          )
          .executeTakeFirst();
        if (fenced.numUpdatedRows !== 1n) return { kind: "unavailable" };
        const identity = await trx
          .selectFrom("tenant_identity")
          .selectAll()
          .where("id", "=", 1)
          .executeTakeFirst();
        const fence = await trx
          .selectFrom("worker_fence")
          .select("generation")
          .where("id", "=", 1)
          .executeTakeFirst();
        const batch = await trx
          .selectFrom("received_batches")
          .selectAll()
          .where("batch_id", "=", input.batchId)
          .executeTakeFirst();
        if (
          identity?.tenant_id !== input.tenantId ||
          identity.database_name !== input.databaseName ||
          fence?.generation !== input.workerFence ||
          batch?.tenant_id !== input.tenantId ||
          batch.database_name !== input.databaseName ||
          batch.reservation_id !== input.reservationId ||
          batch.resource_payload !== input.resourcePayload ||
          batch.worker_fence !== input.workerFence
        )
          return { kind: "unavailable" };
        const scope = IngestScope.assert(input.scope);
        if (
          scope.actorId !== input.tenantId ||
          receivedScopeKey(scope) !== batch.scope_payload
        )
          return { kind: "conflict" };
        const members = await trx
          .selectFrom("received_batch_members")
          .selectAll()
          .where("tenant_id", "=", input.tenantId)
          .where("database_name", "=", input.databaseName)
          .where("batch_id", "=", input.batchId)
          .orderBy("member_index")
          .limit(101)
          .execute();
        if (
          members.length !== batch.observation_count ||
          members.some(
            (
              member: r<TenantSchema["received_batch_members"]>,
              index: number,
            ) => member.member_index !== index,
          )
        )
          return { kind: "conflict" };
        const admitted =
          await sql<ObservedAdmittedSource>`SELECT observation.member_index,observation.operation_id,observation.claim_id,
      claim.winning_operation_id,claim.source_ref_id,claim.semantic_digest,claim.parent_generation,proposal.original_message_at_exact,
      source.message_key,source.revision_id FROM source_admission_observations AS observation
      JOIN source_admission_proposals AS proposal ON proposal.operation_id=observation.operation_id
        AND proposal.tenant_id=observation.tenant_id AND proposal.database_name=observation.database_name
        AND proposal.batch_id=observation.batch_id AND proposal.member_index=observation.member_index AND proposal.claim_id=observation.claim_id
      JOIN source_revision_claims AS claim ON claim.claim_id=observation.claim_id
        AND claim.tenant_id=observation.tenant_id AND claim.database_name=observation.database_name AND claim.semantic_digest=proposal.semantic_digest
      JOIN source_refs AS source ON source.id=claim.source_ref_id
      JOIN source_heads AS head ON head.message_key=source.message_key AND head.current_source_ref_id=source.id
      JOIN source_parent_heads AS parent ON parent.parent_key=source.parent_key AND parent.status='active'
        AND parent.generation=claim.parent_generation AND parent.original_message_at_exact=proposal.original_message_at_exact
      WHERE observation.tenant_id=${input.tenantId} AND observation.database_name=${input.databaseName} AND observation.batch_id=${input.batchId}
        AND source.status='present' AND source.connection_id=${scope.ownerConnectionId}
        AND source.network=${scope.chat.network} AND source.account_id=${scope.chat.accountId}
        AND source.realm_id IS ${scope.chat.realmId ?? null} AND source.conversation_id=${scope.chat.conversationId}
      ORDER BY observation.member_index LIMIT 101`.execute(trx);
        const selected = admitted.rows.find(
          (source: r<ObservedAdmittedSource>) =>
            source.member_index === input.memberIndex,
        );
        if (selected === undefined) return { kind: "stale_source" };
        if (
          input.eligibleMemberIndices.some(
            (index: number) =>
              !admitted.rows.some(
                (source: r<ObservedAdmittedSource>) =>
                  source.member_index === index,
              ),
          )
        )
          return { kind: "unavailable" };
        if (
          admitted.rows.some(
            (source: r<ObservedAdmittedSource>) =>
              !input.eligibleMemberIndices.includes(source.member_index),
          )
        )
          return { kind: "conflict" };
        const memberTuple = members.map(
          (member: r<TenantSchema["received_batch_members"]>) => {
            const source = admitted.rows.find(
              (admission: r<ObservedAdmittedSource>) =>
                admission.member_index === member.member_index,
            );
            return [
              member.member_index,
              member.sequence,
              member.kind,
              member.event_id,
              member.source_payload,
              source === undefined
                ? [0, "unsupported"]
                : [
                    1,
                    source.operation_id,
                    source.claim_id,
                    source.winning_operation_id,
                    source.source_ref_id,
                    source.parent_generation,
                    source.semantic_digest,
                  ],
            ];
          },
        );
        const memberDigest = observedDigest(
          "telephone.observed-members.v1",
          memberTuple,
        );
        const sourceHeadDigest = observedDigest(
          "telephone.observed-source-heads.v1",
          admitted.rows.map((source: r<ObservedAdmittedSource>) => [
            source.member_index,
            source.source_ref_id,
            source.parent_generation,
            source.revision_id === null ? [0] : [1, source.revision_id],
            source.semantic_digest,
          ]),
        );
        const root = await trx
          .selectFrom("observed_snapshots")
          .selectAll()
          .where("tenant_id", "=", input.tenantId)
          .where("database_name", "=", input.databaseName)
          .where("batch_id", "=", input.batchId)
          .executeTakeFirst();
        let capturedContext = input.context;
        if (root === undefined) {
          if (input.memberIndex !== input.eligibleMemberIndices[0])
            return { kind: "conflict" };
        } else {
          const anchor = readObservedContextProof(root.context_proof_payload);
          if (
            anchor === null ||
            root.member_digest !== memberDigest ||
            root.source_head_digest !== sourceHeadDigest ||
            root.member_count !== members.length ||
            root.owner_connection_id !== scope.ownerConnectionId ||
            root.link_epoch !== scope.linkEpoch ||
            root.chat_key !== canonicalChatKey(scope.chat) ||
            root.scope_id !== batch.scope_id ||
            root.window_id !== batch.window_id ||
            root.window_identity_digest !== batch.window_identity_digest ||
            root.body_sha256 !== batch.body_sha256 ||
            root.source_day !==
              admitted.rows[0]?.original_message_at_exact.slice(0, 10)
          )
            return { kind: "conflict" };
          const anchorUse = await trx
            .selectFrom("snapshot_work_uses")
            .selectAll()
            .where("snapshot_id", "=", root.snapshot_id)
            .where("member_index", "=", input.eligibleMemberIndices[0] ?? -1)
            .executeTakeFirst();
          const anchorProof = await trx
            .selectFrom("observed_snapshot_context_proofs")
            .selectAll()
            .where("snapshot_id", "=", root.snapshot_id)
            .where("member_index", "=", input.eligibleMemberIndices[0] ?? -1)
            .executeTakeFirst();
          if (
            anchorUse === undefined ||
            anchorProof === undefined ||
            anchorProof.proof_payload !== root.context_proof_payload ||
            anchorProof.work_key !== anchorUse.work_key ||
            anchorProof.snapshot_ordinal !== anchorUse.snapshot_ordinal ||
            anchorProof.proof_digest !==
              observedContextProofDigest(
                {
                  tenantId: input.tenantId,
                  databaseName: input.databaseName,
                  batchId: input.batchId,
                  snapshotId: root.snapshot_id,
                },
                anchorUse.member_index,
                anchorUse.work_key,
                anchor,
              )
          )
            return { kind: "conflict" };
          if (
            input.memberIndex !== input.eligibleMemberIndices[0] &&
            (admitted.rows.length !== members.length ||
              admitted.rows.some(
                (source: r<ObservedAdmittedSource>) =>
                  source.original_message_at_exact.slice(0, 10) !==
                  root.source_day,
              ))
          )
            return { kind: "conflict" };
          capturedContext = anchor;
        }
        const capturedProof: DigestValue[] = [
          capturedContext.grantId,
          capturedContext.socketId,
          capturedContext.callId,
          capturedContext.ordinal,
          capturedContext.requestDigest,
          capturedContext.resultDigest,
        ];
        const snapshotId = observedDigest("telephone.observed-snapshot.v1", [
          input.tenantId,
          input.databaseName,
          batch.batch_id,
          scope.ownerConnectionId,
          scope.registrationId,
          scope.sourceLinkId,
          scope.connectionId,
          scope.connectionGeneration,
          scope.linkEpoch,
          canonicalChatKey(scope.chat),
          batch.scope_id,
          batch.window_id,
          batch.window_after,
          batch.window_through,
          batch.window_identity_digest,
          batch.subset_after,
          batch.subset_through,
          batch.body_sha256,
          memberTuple,
          capturedProof,
        ]);
        if (root !== undefined && root.snapshot_id !== snapshotId)
          return { kind: "conflict" };
        const sourceDay = selected.original_message_at_exact.slice(0, 10);
        const sourceStart = `${sourceDay}T00:00:00.000Z`;
        const sourceEnd = new Date(
          Date.parse(sourceStart) + 86_400_000,
        ).toISOString();
        const sourceTuple: DigestValue[] = [
          selected.source_ref_id,
          selected.parent_generation,
          selected.revision_id === null ? [0] : [1, selected.revision_id],
          selected.semantic_digest,
        ];
        const sourceSetDigest = observedDigest(
          "telephone.observed-source-heads.v1",
          [sourceTuple],
        );
        const contextMaterialDigest = observedDigest(
          "telephone.extraction-context.v1",
          ["first_original_content_v1", sourceTuple],
        );
        const baseTuple: DigestValue[] = [
          input.tenantId,
          scope.ownerConnectionId,
          canonicalChatKey(scope.chat),
          sourceStart,
          sourceEnd,
          "UTC",
          [sourceTuple],
          [sourceTuple],
          input.modelRevision,
          input.promptRevision,
          input.extractionVersion,
        ];
        const baseKey = observedDigest(
          "telephone.extraction-base.v1",
          baseTuple,
        );
        // Resolve the immutable semantic base before reading now-mutable prior heads.
        const matches = await trx
          .selectFrom("extraction_work_seals")
          .selectAll()
          .where("base_key", "=", baseKey)
          .limit(2)
          .execute();
        if (matches.length > 1) return { kind: "conflict" };
        let work = matches[0];
        let newSeal = false;
        if (
          work !== undefined &&
          (work.tenant_id !== input.tenantId ||
            work.database_name !== input.databaseName ||
            work.owner_connection_id !== scope.ownerConnectionId ||
            work.chat_key !== canonicalChatKey(scope.chat) ||
            work.source_start_at !== sourceStart ||
            work.source_end_at !== sourceEnd ||
            work.time_zone !== "UTC" ||
            work.source_set_digest !== sourceSetDigest ||
            work.context_material_digest !== contextMaterialDigest ||
            work.model_revision !== input.modelRevision ||
            work.prompt_revision !== input.promptRevision ||
            work.extraction_version !== input.extractionVersion)
        )
          return { kind: "conflict" };
        const oldUse = await trx
          .selectFrom("snapshot_work_uses")
          .selectAll()
          .where("tenant_id", "=", input.tenantId)
          .where("database_name", "=", input.databaseName)
          .where("batch_id", "=", input.batchId)
          .where("member_index", "=", input.memberIndex)
          .executeTakeFirst();
        if (oldUse !== undefined && oldUse.work_key !== work?.work_key)
          return { kind: "conflict" };
        const savedContext = await trx
          .selectFrom("observed_snapshot_context_proofs")
          .selectAll()
          .where("tenant_id", "=", input.tenantId)
          .where("database_name", "=", input.databaseName)
          .where("batch_id", "=", input.batchId)
          .where("member_index", "=", input.memberIndex)
          .executeTakeFirst();
        if (oldUse !== undefined) {
          const savedProof =
            savedContext === undefined
              ? null
              : readObservedContextProof(savedContext.proof_payload);
          if (
            savedContext === undefined ||
            savedProof === null ||
            oldUse.snapshot_id !== snapshotId ||
            oldUse.snapshot_ordinal !== input.memberIndex ||
            savedContext.snapshot_id !== snapshotId ||
            savedContext.snapshot_ordinal !== input.memberIndex ||
            savedContext.work_key !== oldUse.work_key ||
            savedContext.proof_digest !==
              observedContextProofDigest(
                {
                  tenantId: input.tenantId,
                  databaseName: input.databaseName,
                  batchId: input.batchId,
                  snapshotId,
                },
                input.memberIndex,
                oldUse.work_key,
                savedProof,
              )
          )
            return { kind: "conflict" };
        } else if (savedContext !== undefined) return { kind: "conflict" };
        if (work === undefined) {
          const prior = await freezePriorWorkHeads(
            trx,
            scope.ownerConnectionId,
            scope.chat,
          );
          if ("kind" in prior) return prior;
          const headTuple = prior.rows.map(
            (head: r<PriorWorkHeads["rows"][number]>) => [
              head.kind,
              head.head_id,
              head.head_digest,
            ],
          );
          const workKey = observedDigest("telephone.extraction-work.v1", [
            ...baseTuple,
            headTuple,
          ]);
          work = {
            work_key: workKey,
            base_key: baseKey,
            tenant_id: input.tenantId,
            database_name: input.databaseName,
            owner_connection_id: scope.ownerConnectionId,
            chat_key: canonicalChatKey(scope.chat),
            source_start_at: sourceStart,
            source_end_at: sourceEnd,
            time_zone: "UTC",
            source_set_digest: sourceSetDigest,
            context_material_digest: contextMaterialDigest,
            prior_head_digest: prior.digest,
            model_revision: input.modelRevision,
            prompt_revision: input.promptRevision,
            extraction_version: input.extractionVersion,
            created_at: new Date().toISOString(),
          };
          await trx.insertInto("extraction_work_seals").values(work).execute();
          await trx
            .insertInto("extraction_work_sources")
            .values([
              {
                work_key: workKey,
                ordinal: 0,
                source_ref_id: selected.source_ref_id,
                message_key: selected.message_key,
                parent_generation: selected.parent_generation,
                revision_id: selected.revision_id,
                normalized_content_digest: selected.semantic_digest,
                role: "source",
              },
              {
                work_key: workKey,
                ordinal: 1,
                source_ref_id: selected.source_ref_id,
                message_key: selected.message_key,
                parent_generation: selected.parent_generation,
                revision_id: selected.revision_id,
                normalized_content_digest: selected.semantic_digest,
                role: "context",
              },
            ])
            .execute();
          if (prior.rows.length !== 0)
            await trx
              .insertInto("extraction_work_heads")
              .values(
                prior.rows.map((head: r<PriorWorkHeads["rows"][number]>) => ({
                  ...head,
                  work_key: workKey,
                })),
              )
              .execute();
          newSeal = true;
        }
        const sealedSources = await trx
          .selectFrom("extraction_work_sources")
          .selectAll()
          .where("work_key", "=", work.work_key)
          .orderBy("ordinal")
          .limit(101)
          .execute();
        if (
          sealedSources.length !== 2 ||
          sealedSources.some(
            (
              source: r<ObservedWorkTables["extraction_work_sources"]>,
              index: number,
            ) =>
              source.ordinal !== index ||
              source.role !== (index === 0 ? "source" : "context") ||
              source.source_ref_id !== selected.source_ref_id ||
              source.message_key !== selected.message_key ||
              source.parent_generation !== selected.parent_generation ||
              source.revision_id !== selected.revision_id ||
              source.normalized_content_digest !== selected.semantic_digest,
          )
        )
          throw new Error("Observed source seal conflict");
        const sealedHeads = await trx
          .selectFrom("extraction_work_heads")
          .selectAll()
          .where("work_key", "=", work.work_key)
          .orderBy("ordinal")
          .limit(201)
          .execute();
        if (
          sealedHeads.length > 200 ||
          sealedHeads.some(
            (
              head: r<ObservedWorkTables["extraction_work_heads"]>,
              index: number,
            ) => head.ordinal !== index,
          )
        )
          throw new Error("Observed head seal conflict");
        const sealedHeadTuple = sealedHeads.map(
          (head: r<ObservedWorkTables["extraction_work_heads"]>) => [
            head.kind,
            head.head_id,
            head.head_digest,
          ],
        );
        if (
          observedDigest(
            "telephone.extraction-prior-heads.v1",
            sealedHeadTuple,
          ) !== work.prior_head_digest ||
          observedDigest("telephone.extraction-work.v1", [
            ...baseTuple,
            sealedHeadTuple,
          ]) !== work.work_key
        )
          throw new Error("Observed work seal conflict");
        if (oldUse !== undefined) {
          if (
            oldUse.work_key !== work.work_key ||
            oldUse.snapshot_id !== snapshotId
          )
            return { kind: "conflict" };
        } else {
          if (root === undefined) {
            await trx
              .insertInto("observed_snapshots")
              .values({
                snapshot_id: snapshotId,
                tenant_id: input.tenantId,
                database_name: input.databaseName,
                owner_connection_id: scope.ownerConnectionId,
                link_epoch: scope.linkEpoch,
                chat_key: canonicalChatKey(scope.chat),
                source_day: sourceDay,
                scope_id: batch.scope_id,
                window_id: batch.window_id,
                window_identity_digest: batch.window_identity_digest,
                batch_id: batch.batch_id,
                body_sha256: batch.body_sha256,
                member_count: members.length,
                member_digest: memberDigest,
                source_head_digest: sourceHeadDigest,
                context_proof_payload: JSON.stringify(capturedProof),
                created_at: new Date().toISOString(),
              })
              .execute();
            for (const member of members) {
              const source = admitted.rows.find(
                (admission: r<ObservedAdmittedSource>) =>
                  admission.member_index === member.member_index,
              );
              const disposition =
                source === undefined ? "unsupported" : "admitted";
              await trx
                .insertInto("observed_snapshot_members")
                .values({
                  snapshot_id: snapshotId,
                  ordinal: member.member_index,
                  tenant_id: input.tenantId,
                  database_name: input.databaseName,
                  batch_id: input.batchId,
                  member_index: member.member_index,
                  item_disposition: disposition,
                })
                .execute();
              if (source !== undefined)
                await trx
                  .insertInto("observed_snapshot_admitted_sources")
                  .values({
                    member_index: source.member_index,
                    operation_id: source.operation_id,
                    claim_id: source.claim_id,
                    winning_operation_id: source.winning_operation_id,
                    source_ref_id: source.source_ref_id,
                    semantic_digest: source.semantic_digest,
                    parent_generation: source.parent_generation,
                    original_message_at_exact: source.original_message_at_exact,
                    message_key: source.message_key,
                    snapshot_id: snapshotId,
                    ordinal: member.member_index,
                    item_disposition: "admitted",
                    tenant_id: input.tenantId,
                    database_name: input.databaseName,
                    batch_id: input.batchId,
                  })
                  .execute();
              else
                await trx
                  .insertInto("observed_snapshot_gaps")
                  .values({
                    snapshot_id: snapshotId,
                    gap_ordinal: member.member_index,
                    member_ordinal: member.member_index,
                    reason:
                      disposition === "unsupported"
                        ? "unsupported"
                        : "unavailable",
                    blocks_job: 0,
                  })
                  .execute();
            }
          }
          await trx
            .insertInto("snapshot_work_uses")
            .values({
              tenant_id: input.tenantId,
              database_name: input.databaseName,
              batch_id: input.batchId,
              member_index: input.memberIndex,
              snapshot_id: snapshotId,
              snapshot_ordinal: input.memberIndex,
              work_key: work.work_key,
            })
            .execute();
        }
        if (oldUse === undefined)
          await trx
            .insertInto("observed_snapshot_context_proofs")
            .values({
              tenant_id: input.tenantId,
              database_name: input.databaseName,
              batch_id: input.batchId,
              member_index: input.memberIndex,
              snapshot_id: snapshotId,
              snapshot_ordinal: input.memberIndex,
              work_key: work.work_key,
              proof_payload: observedContextProofPayload(input.context),
              proof_digest: observedContextProofDigest(
                {
                  tenantId: input.tenantId,
                  databaseName: input.databaseName,
                  batchId: input.batchId,
                  snapshotId,
                },
                input.memberIndex,
                work.work_key,
                input.context,
              ),
              created_at: new Date().toISOString(),
            })
            .execute();
        const outcome = await readVerifiedExtractionOutcome(trx, work.work_key);
        if (outcome.kind === "conflict")
          throw new Error("Observed extraction receipt conflict");
        return {
          kind:
            outcome.kind === "pending"
              ? newSeal
                ? "new_sealed"
                : "existing_pending"
              : "reused_complete",
          work,
          snapshotId: oldUse?.snapshot_id ?? snapshotId,
          sourceRefId: selected.source_ref_id,
          semanticDigest: selected.semantic_digest,
          parentGeneration: selected.parent_generation,
          originalMessageAtExact: selected.original_message_at_exact,
        };
      },
    );
}

export interface ReserveExtractionAttemptInput {
  workKey: string;
  fundingClaimId: string;
  workerFence: number;
  modelRevision: string;
  promptRevision: string;
  inputDigest: string;
  deadlineAt: string;
}
export interface ReserveClassificationAttemptInput extends ReserveExtractionAttemptInput {
  sourceRefId: string;
  classificationRevision: string;
}
export type ReserveObservedAttemptResult =
  | { kind: "reserved" | "existing_pending"; attemptId: string }
  | { kind: "reused_complete"; attemptId: string; receiptId: string }
  | { kind: "stale_source" | "unavailable" | "conflict" };
export interface ObservedAttemptSettlement {
  workerFence: number;
  attemptId: string;
  workKey: string;
  fundingClaimId: string;
  inputDigest: string;
  resultKind: string;
  usage:
    | {
        kind: "known";
        inputTokens: number;
        outputTokens: number;
        totalTokens: number;
      }
    | { kind: "unknown" | "not_requested" };
}
export type ObservedSettlementResult = "settled" | "duplicate" | "conflict";

export async function checkObservedWorkSources(
  trx: wr<Transaction<TenantSchema>>,
  workKey: string,
  workerFence: number,
): Promise<boolean> {
  const work = await trx
    .selectFrom("extraction_work_seals")
    .selectAll()
    .where("work_key", "=", workKey)
    .executeTakeFirst();
  const identity = await trx
    .selectFrom("tenant_identity")
    .selectAll()
    .where("id", "=", 1)
    .executeTakeFirst();
  const fence = await trx
    .selectFrom("worker_fence")
    .select("generation")
    .where("id", "=", 1)
    .where(
      sql<boolean>`NOT EXISTS (SELECT 1 FROM ingest_fence_terminals WHERE generation=${workerFence})`,
    )
    .executeTakeFirst();
  if (
    work === undefined ||
    identity?.tenant_id !== work.tenant_id ||
    identity.database_name !== work.database_name ||
    fence?.generation !== workerFence
  )
    return false;
  const sources = await trx
    .selectFrom("extraction_work_sources")
    .selectAll()
    .where("work_key", "=", workKey)
    .orderBy("ordinal")
    .limit(101)
    .execute();
  if (sources.length === 0 || sources.length > 100) return false;
  for (const source of sources) {
    const current = await trx
      .selectFrom("source_refs as source")
      .innerJoin(
        "source_heads as head",
        "head.message_key",
        "source.message_key",
      )
      .innerJoin(
        "source_parent_heads as parent",
        "parent.parent_key",
        "source.parent_key",
      )
      .select([
        "source.connection_id",
        "source.network",
        "source.account_id",
        "source.realm_id",
        "source.conversation_id",
        "source.revision_id",
        "source.status",
        "head.current_source_ref_id",
        "parent.status as parent_status",
        "parent.generation",
      ])
      .where("source.id", "=", source.source_ref_id)
      .where("source.message_key", "=", source.message_key)
      .executeTakeFirst();
    if (
      current === undefined ||
      current.current_source_ref_id !== source.source_ref_id ||
      current.parent_status !== "active" ||
      current.status !== "present" ||
      current.generation !== source.parent_generation ||
      current.revision_id !== source.revision_id ||
      current.connection_id !== work.owner_connection_id ||
      !SourceNetwork.allows(current.network) ||
      canonicalChatKey({
        network: current.network,
        accountId: current.account_id,
        conversationId: current.conversation_id,
        ...(current.realm_id === null ? {} : { realmId: current.realm_id }),
      }) !== work.chat_key
    )
      return false;
  }
  return true;
}

function reserveAttemptRow(
  input: r<ReserveExtractionAttemptInput>,
  attemptId: string,
): ObservedAttempt {
  HexSha256.assert(input.workKey);
  HexSha256.assert(input.fundingClaimId);
  HexSha256.assert(input.inputDigest);
  OpaqueId.assert(input.modelRevision);
  OpaqueId.assert(input.promptRevision);
  const reservedAt = new Date().toISOString();
  if (
    new Date(input.deadlineAt).toISOString() !== input.deadlineAt ||
    input.deadlineAt <= reservedAt ||
    Date.parse(input.deadlineAt) - Date.parse(reservedAt) > 20_000
  )
    throw new Error("Invalid observed attempt deadline");
  return {
    attempt_id: attemptId,
    work_key: input.workKey,
    attempt_ordinal: 1,
    funding_claim_id: input.fundingClaimId,
    provider: "openai",
    model_revision: input.modelRevision,
    prompt_revision: input.promptRevision,
    input_digest: input.inputDigest,
    reserved_at: reservedAt,
    deadline_at: input.deadlineAt,
    state: "reserved",
    input_tokens: null,
    output_tokens: null,
    total_tokens: null,
    result_kind: null,
    settled_at: null,
  };
}

export async function reserveExtractionAttempt(
  db: wr<Kysely<TenantSchema>>,
  input: r<ReserveExtractionAttemptInput>,
): Promise<ReserveObservedAttemptResult> {
  const attemptId = createHash("sha256")
    .update("telephone.extraction-attempt.v1\0")
    .update(
      JSON.stringify([
        input.workKey,
        1,
        input.fundingClaimId,
        input.modelRevision,
        input.promptRevision,
        input.inputDigest,
      ]),
    )
    .digest("hex");
  HexSha256.assert(input.workKey);
  HexSha256.assert(input.fundingClaimId);
  HexSha256.assert(input.inputDigest);
  OpaqueId.assert(input.modelRevision);
  OpaqueId.assert(input.promptRevision);
  return db
    .transaction()
    .execute(
      async (
        trx: wr<Transaction<TenantSchema>>,
      ): Promise<ReserveObservedAttemptResult> => {
        const fenced = await trx
          .updateTable("worker_fence")
          .set({ generation: input.workerFence })
          .where("id", "=", 1)
          .where("generation", "=", input.workerFence)
          .where(
            sql<boolean>`NOT EXISTS (SELECT 1 FROM ingest_fence_terminals WHERE generation=${input.workerFence})`,
          )
          .executeTakeFirst();
        if (fenced.numUpdatedRows !== 1n) return { kind: "stale_source" };
        if (
          !(await checkObservedWorkSources(
            trx,
            input.workKey,
            input.workerFence,
          ))
        )
          return { kind: "stale_source" };
        const work = await trx
          .selectFrom("extraction_work_seals")
          .selectAll()
          .where("work_key", "=", input.workKey)
          .executeTakeFirstOrThrow();
        if (
          work.model_revision !== input.modelRevision ||
          work.prompt_revision !== input.promptRevision
        )
          return { kind: "conflict" };
        const prior = await trx
          .selectFrom("extraction_attempts")
          .selectAll()
          .where("work_key", "=", input.workKey)
          .where("attempt_ordinal", "=", 1)
          .executeTakeFirst();
        if (prior !== undefined) {
          if (
            prior.attempt_id !== attemptId ||
            prior.funding_claim_id !== input.fundingClaimId ||
            prior.input_digest !== input.inputDigest ||
            prior.model_revision !== input.modelRevision ||
            prior.prompt_revision !== input.promptRevision
          )
            return { kind: "conflict" };
          const outcome = await readVerifiedExtractionOutcome(
            trx,
            input.workKey,
          );
          if (outcome.kind === "conflict") return { kind: "conflict" };
          if (outcome.kind !== "complete")
            return { kind: "existing_pending", attemptId: prior.attempt_id };
          return {
            kind: "reused_complete",
            attemptId: prior.attempt_id,
            receiptId: outcome.outcome.processing_receipt_id,
          };
        }
        await trx
          .insertInto("extraction_attempts")
          .values(reserveAttemptRow(input, attemptId))
          .execute();
        return { kind: "reserved", attemptId };
      },
    );
}

export async function reserveClassificationAttempt(
  db: wr<Kysely<TenantSchema>>,
  input: r<ReserveClassificationAttemptInput>,
): Promise<ReserveObservedAttemptResult> {
  OpaqueId.assert(input.sourceRefId);
  OpaqueId.assert(input.classificationRevision);
  const attemptId = createHash("sha256")
    .update("telephone.classification-attempt.v1\0")
    .update(
      JSON.stringify([
        input.sourceRefId,
        input.classificationRevision,
        input.modelRevision,
        input.promptRevision,
        input.inputDigest,
        1,
      ]),
    )
    .digest("hex");
  HexSha256.assert(input.workKey);
  HexSha256.assert(input.fundingClaimId);
  HexSha256.assert(input.inputDigest);
  OpaqueId.assert(input.modelRevision);
  OpaqueId.assert(input.promptRevision);
  return db
    .transaction()
    .execute(
      async (
        trx: wr<Transaction<TenantSchema>>,
      ): Promise<ReserveObservedAttemptResult> => {
        const fenced = await trx
          .updateTable("worker_fence")
          .set({ generation: input.workerFence })
          .where("id", "=", 1)
          .where("generation", "=", input.workerFence)
          .where(
            sql<boolean>`NOT EXISTS (SELECT 1 FROM ingest_fence_terminals WHERE generation=${input.workerFence})`,
          )
          .executeTakeFirst();
        if (fenced.numUpdatedRows !== 1n) return { kind: "stale_source" };
        if (
          !(await checkObservedWorkSources(
            trx,
            input.workKey,
            input.workerFence,
          ))
        )
          return { kind: "stale_source" };
        const source = await trx
          .selectFrom("extraction_work_sources")
          .select("source_ref_id")
          .where("work_key", "=", input.workKey)
          .where("source_ref_id", "=", input.sourceRefId)
          .where("role", "=", "source")
          .executeTakeFirst();
        if (source === undefined) return { kind: "conflict" };
        const prior = await trx
          .selectFrom("classification_attempts")
          .selectAll()
          .where("source_ref_id", "=", input.sourceRefId)
          .where("classification_revision", "=", input.classificationRevision)
          .where("model_revision", "=", input.modelRevision)
          .where("prompt_revision", "=", input.promptRevision)
          .where("input_digest", "=", input.inputDigest)
          .where("attempt_ordinal", "=", 1)
          .executeTakeFirst();
        if (prior !== undefined) {
          if (prior.attempt_id !== attemptId) return { kind: "conflict" };
          const receipt = await trx
            .selectFrom("classification_receipts")
            .selectAll()
            .where("attempt_id", "=", attemptId)
            .executeTakeFirst();
          if (
            receipt !== undefined &&
            (prior.state !== "known" ||
              prior.result_kind !== "ready" ||
              receipt.source_ref_id !== input.sourceRefId ||
              receipt.classification_revision !==
                input.classificationRevision ||
              receipt.model_revision !== input.modelRevision ||
              receipt.prompt_revision !== input.promptRevision ||
              receipt.input_digest !== input.inputDigest)
          )
            return { kind: "conflict" };
          return receipt === undefined
            ? { kind: "existing_pending", attemptId }
            : {
                kind: "reused_complete",
                attemptId,
                receiptId: receipt.receipt_id,
              };
        }
        await trx
          .insertInto("classification_attempts")
          .values({
            ...reserveAttemptRow(input, attemptId),
            source_ref_id: input.sourceRefId,
            classification_revision: input.classificationRevision,
          })
          .execute();
        return { kind: "reserved", attemptId };
      },
    );
}

function observedSettlementValues(input: r<ObservedAttemptSettlement>) {
  HexSha256.assert(input.attemptId);
  HexSha256.assert(input.workKey);
  HexSha256.assert(input.fundingClaimId);
  HexSha256.assert(input.inputDigest);
  if (!/^[a-z_]{1,64}$/u.test(input.resultKind))
    throw new Error("Invalid observed attempt result kind");
  const usage = input.usage;
  if (
    usage.kind === "known" &&
    (!Number.isSafeInteger(usage.inputTokens) ||
      !Number.isSafeInteger(usage.outputTokens) ||
      !Number.isSafeInteger(usage.totalTokens) ||
      usage.inputTokens < 0 ||
      usage.outputTokens < 0 ||
      usage.totalTokens < 0 ||
      usage.inputTokens + usage.outputTokens !== usage.totalTokens)
  )
    throw new Error("Invalid observed attempt usage");
  return {
    state:
      usage.kind === "known"
        ? ("known" as const)
        : usage.kind === "unknown"
          ? ("unknown" as const)
          : ("failed" as const),
    input_tokens: usage.kind === "known" ? usage.inputTokens : null,
    output_tokens: usage.kind === "known" ? usage.outputTokens : null,
    total_tokens: usage.kind === "known" ? usage.totalTokens : null,
    result_kind: input.resultKind,
    settled_at: new Date().toISOString(),
  };
}
export async function settleExtractionAttempt(
  db: wr<Kysely<TenantSchema>>,
  input: r<ObservedAttemptSettlement>,
): Promise<ObservedSettlementResult> {
  const values = observedSettlementValues(input);
  return db
    .transaction()
    .execute(async (trx: wr<Transaction<TenantSchema>>) => {
      const row = await trx
        .selectFrom("extraction_attempts")
        .selectAll()
        .where("attempt_id", "=", input.attemptId)
        .executeTakeFirst();
      if (
        row === undefined ||
        row.work_key !== input.workKey ||
        row.funding_claim_id !== input.fundingClaimId ||
        row.input_digest !== input.inputDigest
      )
        return "conflict";
      if (row.state !== "reserved")
        return row.state === values.state &&
          row.input_tokens === values.input_tokens &&
          row.output_tokens === values.output_tokens &&
          row.total_tokens === values.total_tokens &&
          row.result_kind === values.result_kind
          ? "duplicate"
          : "conflict";
      const fenced = await trx
        .updateTable("worker_fence")
        .set({ generation: input.workerFence })
        .where("id", "=", 1)
        .where("generation", "=", input.workerFence)
        .where(
          sql<boolean>`NOT EXISTS (SELECT 1 FROM ingest_fence_terminals WHERE generation=${input.workerFence})`,
        )
        .executeTakeFirst();
      if (fenced.numUpdatedRows !== 1n) return "conflict";
      if (
        !(await checkObservedWorkSources(trx, input.workKey, input.workerFence))
      )
        return "conflict";
      await trx
        .updateTable("extraction_attempts")
        .set(values)
        .where("attempt_id", "=", input.attemptId)
        .where("state", "=", "reserved")
        .executeTakeFirstOrThrow();
      return "settled";
    });
}
export async function settleClassificationAttempt(
  db: wr<Kysely<TenantSchema>>,
  input: r<ObservedAttemptSettlement>,
): Promise<ObservedSettlementResult> {
  const values = observedSettlementValues(input);
  return db
    .transaction()
    .execute(async (trx: wr<Transaction<TenantSchema>>) => {
      const row = await trx
        .selectFrom("classification_attempts")
        .selectAll()
        .where("attempt_id", "=", input.attemptId)
        .executeTakeFirst();
      if (
        row === undefined ||
        row.work_key !== input.workKey ||
        row.funding_claim_id !== input.fundingClaimId ||
        row.input_digest !== input.inputDigest
      )
        return "conflict";
      if (row.state !== "reserved")
        return row.state === values.state &&
          row.input_tokens === values.input_tokens &&
          row.output_tokens === values.output_tokens &&
          row.total_tokens === values.total_tokens &&
          row.result_kind === values.result_kind
          ? "duplicate"
          : "conflict";
      const fenced = await trx
        .updateTable("worker_fence")
        .set({ generation: input.workerFence })
        .where("id", "=", 1)
        .where("generation", "=", input.workerFence)
        .where(
          sql<boolean>`NOT EXISTS (SELECT 1 FROM ingest_fence_terminals WHERE generation=${input.workerFence})`,
        )
        .executeTakeFirst();
      if (fenced.numUpdatedRows !== 1n) return "conflict";
      if (
        !(await checkObservedWorkSources(trx, input.workKey, input.workerFence))
      )
        return "conflict";
      await trx
        .updateTable("classification_attempts")
        .set(values)
        .where("attempt_id", "=", input.attemptId)
        .where("state", "=", "reserved")
        .executeTakeFirstOrThrow();
      return "settled";
    });
}

export interface ExtractionOutcomeInput {
  workKey: string;
  attemptId: string;
  parsedResultDigest: string;
}
export type VerifiedExtractionOutcome =
  | { kind: "complete"; outcome: ObservedWorkTables["extraction_outcomes"] }
  | { kind: "pending" | "conflict" };

export async function readVerifiedExtractionOutcome(
  trx: wr<Transaction<TenantSchema>>,
  workKey: string,
): Promise<VerifiedExtractionOutcome> {
  const outcome = await trx
    .selectFrom("extraction_outcomes")
    .selectAll()
    .where("work_key", "=", workKey)
    .executeTakeFirst();
  if (outcome === undefined) return { kind: "pending" };
  const attempt = await trx
    .selectFrom("extraction_attempts")
    .selectAll()
    .where("attempt_id", "=", outcome.attempt_id)
    .executeTakeFirst();
  const work = await trx
    .selectFrom("extraction_work_seals")
    .selectAll()
    .where("work_key", "=", workKey)
    .executeTakeFirst();
  const receipt = await trx
    .selectFrom("processing_receipts")
    .selectAll()
    .where("job_key", "=", workKey)
    .executeTakeFirst();
  if (
    work === undefined ||
    attempt === undefined ||
    receipt === undefined ||
    attempt.work_key !== workKey ||
    attempt.state !== "known" ||
    attempt.model_revision !== work.model_revision ||
    attempt.prompt_revision !== work.prompt_revision ||
    attempt.result_kind !==
      (outcome.disposition === "memory" ? "candidate" : "no_candidate") ||
    receipt.receipt_id !== outcome.processing_receipt_id ||
    receipt.outcome !== outcome.disposition ||
    receipt.committed_at === null ||
    (outcome.disposition === "memory"
      ? receipt.memory_id === null
      : receipt.memory_id !== null)
  )
    return { kind: "conflict" };
  return { kind: "complete", outcome };
}
export async function checkSealedExtractionInput(
  trx: wr<Transaction<TenantSchema>>,
  input: r<CommitMemoryInput | CommitNoMemoryInput>,
): Promise<boolean> {
  const work = await trx
    .selectFrom("extraction_work_seals")
    .selectAll()
    .where("work_key", "=", input.jobKey)
    .executeTakeFirst();
  if (work === undefined) return false;
  const sources = await trx
    .selectFrom("extraction_work_sources as sealed")
    .innerJoin("source_refs as source", "source.id", "sealed.source_ref_id")
    .innerJoin(
      "source_parent_heads as parent",
      "parent.parent_key",
      "source.parent_key",
    )
    .select([
      "sealed.source_ref_id",
      "sealed.role",
      "parent.original_message_at",
    ])
    .where("sealed.work_key", "=", input.jobKey)
    .orderBy("sealed.ordinal")
    .limit(101)
    .execute();
  if (
    sources.length !== 2 ||
    sources[0]?.role !== "source" ||
    sources[1]?.role !== "context" ||
    sources[0].source_ref_id !== sources[1].source_ref_id
  )
    return false;
  if ("memory" in input) {
    const memory = input.memory;
    if (
      !SourceNetwork.allows(memory.network) ||
      memory.connectionId !== work.owner_connection_id ||
      canonicalChatKey({
        network: memory.network,
        accountId: memory.accountId,
        conversationId: memory.conversationId,
        ...(memory.realmId === null ? {} : { realmId: memory.realmId }),
      }) !== work.chat_key ||
      memory.sourceStartAt !== work.source_start_at ||
      memory.sourceEndAt !== work.source_end_at ||
      memory.extractionVersion !== work.extraction_version ||
      input.sourceRefIds.length !== 1 ||
      input.sourceRefIds[0] !== sources[0].source_ref_id
    )
      return false;
    const heads = await trx
      .selectFrom("extraction_work_heads")
      .selectAll()
      .where("work_key", "=", input.jobKey)
      .limit(201)
      .execute();
    if (
      heads.length > 200 ||
      (input.supersedesIds ?? []).some(
        (id: r<string>) =>
          !heads.some(
            (head: r<ObservedWorkTables["extraction_work_heads"]>) =>
              head.kind === "memory" && head.memory_id === id,
          ),
      ) ||
      input.calendarEntries.some(
        (entry: r<CommitMemoryInput["calendarEntries"][number]>) =>
          entry.value.previousEntryId !== null &&
          !heads.some(
            (head: r<ObservedWorkTables["extraction_work_heads"]>) =>
              head.kind === "calendar" &&
              head.calendar_id === entry.value.previousEntryId,
          ),
      )
    )
      return false;
    return true;
  }
  return (
    input.connectionId === work.owner_connection_id &&
    canonicalChatKey(input.chat) === work.chat_key &&
    input.sourceStartAt === work.source_start_at &&
    input.sourceEndAt === work.source_end_at &&
    input.extractionVersion === work.extraction_version &&
    input.model === work.model_revision &&
    input.promptVersion === work.prompt_revision &&
    input.sources.length === 1 &&
    input.sources[0]?.primary === true &&
    input.sources[0].sourceRefId === sources[0].source_ref_id &&
    input.sources[0].occurredAt === sources[0].original_message_at
  );
}

export async function checkExtractionOutcomeCommit(
  trx: wr<Transaction<TenantSchema>>,
  input: r<ExtractionOutcomeInput>,
  workerFence: number,
  disposition: "memory" | "no_candidate",
): Promise<"ready" | "duplicate" | "stale_source" | "receipt_conflict"> {
  HexSha256.assert(input.workKey);
  HexSha256.assert(input.attemptId);
  HexSha256.assert(input.parsedResultDigest);
  if (!(await checkObservedWorkSources(trx, input.workKey, workerFence)))
    return "stale_source";
  const prior = await readVerifiedExtractionOutcome(trx, input.workKey);
  if (prior.kind === "conflict") return "receipt_conflict";
  if (prior.kind === "complete")
    return prior.outcome.attempt_id === input.attemptId &&
      prior.outcome.parsed_result_digest === input.parsedResultDigest &&
      prior.outcome.disposition === disposition
      ? "duplicate"
      : "receipt_conflict";
  const work = await trx
    .selectFrom("extraction_work_seals")
    .selectAll()
    .where("work_key", "=", input.workKey)
    .executeTakeFirstOrThrow();
  const attempt = await trx
    .selectFrom("extraction_attempts")
    .selectAll()
    .where("attempt_id", "=", input.attemptId)
    .executeTakeFirst();
  if (
    attempt === undefined ||
    attempt.work_key !== input.workKey ||
    attempt.state !== "known" ||
    attempt.model_revision !== work.model_revision ||
    attempt.prompt_revision !== work.prompt_revision ||
    attempt.result_kind !==
      (disposition === "memory" ? "candidate" : "no_candidate") ||
    attempt.deadline_at <= new Date().toISOString()
  )
    return "receipt_conflict";
  const heads = await trx
    .selectFrom("extraction_work_heads")
    .selectAll()
    .where("work_key", "=", input.workKey)
    .orderBy("ordinal")
    .limit(201)
    .execute();
  if (heads.length > 200) return "receipt_conflict";
  for (const head of heads) {
    if (head.kind === "memory") {
      if (head.memory_id === null) return "receipt_conflict";
      const active = await trx
        .selectFrom("memory_active")
        .select("memory_id")
        .where("memory_id", "=", head.memory_id)
        .where(
          sql<boolean>`NOT EXISTS (
          SELECT 1 FROM memory_citations AS citation
          JOIN source_refs AS source ON source.id=citation.source_ref_id
          LEFT JOIN source_heads AS current ON current.message_key=source.message_key
          LEFT JOIN source_parent_heads AS parent ON parent.parent_key=source.parent_key
          WHERE citation.memory_id=${head.memory_id} AND
            (parent.status IS NOT 'active' OR source.status IS NOT 'present'
             OR current.current_source_ref_id IS NOT citation.source_ref_id)
        )`,
        )
        .executeTakeFirst();
      if (active === undefined) return "stale_source";
    } else {
      if (head.calendar_id === null) return "receipt_conflict";
      const calendar = await trx
        .selectFrom("calendar_entries as calendar")
        .innerJoin(
          "memory_active as active",
          "active.memory_id",
          "calendar.memory_id",
        )
        .select("calendar.id")
        .where("calendar.id", "=", head.calendar_id)
        .where(
          sql<boolean>`NOT EXISTS(SELECT 1 FROM calendar_entries AS successor WHERE successor.previous_entry_id=calendar.id)`,
        )
        .executeTakeFirst();
      if (calendar === undefined) return "stale_source";
    }
  }
  return "ready";
}

import {
  recordReplyabilityInTransaction,
  type ReplyabilityAdmission,
} from "../../suggest/src/replyable.js";
import { ReplyabilityClassification } from "@telephone/contracts/suggestions";

export interface ClassificationReceiptInput {
  workKey: string;
  attemptId: string;
  inputDigest: string;
  modelRevision: string;
  promptRevision: string;
}
export type ClassificationReceiptResult =
  | {
      kind: "recorded" | "duplicate";
      receiptId: string;
      effectiveReplyable: boolean;
    }
  | {
      kind:
        | "unavailable"
        | "conflict"
        | "stale_source"
        | "stale_fence"
        | "tenant_mismatch"
        | "source_time_unknown";
    };

export async function recordClassificationReceipt(
  db: wr<Kysely<TenantSchema>>,
  admission: r<ReplyabilityAdmission>,
  input: r<ClassificationReceiptInput>,
  classification: r<ReplyabilityClassification>,
): Promise<ClassificationReceiptResult> {
  const parsed = ReplyabilityClassification.assert(classification);
  HexSha256.assert(input.workKey);
  HexSha256.assert(input.attemptId);
  HexSha256.assert(input.inputDigest);
  OpaqueId.assert(input.modelRevision);
  OpaqueId.assert(input.promptRevision);
  const tuple = [
    parsed.sourceRefId,
    parsed.classificationRevision,
    input.modelRevision,
    input.promptRevision,
    input.inputDigest,
  ];
  const receiptId = createHash("sha256")
    .update("telephone.classification-receipt.v1\0")
    .update(JSON.stringify(tuple))
    .digest("hex");
  const outputDigest = createHash("sha256")
    .update("telephone.classification-output.v1\0")
    .update(JSON.stringify([...tuple, parsed.replyable]))
    .digest("hex");
  return db
    .transaction()
    .execute(
      async (
        trx: wr<Transaction<TenantSchema>>,
      ): Promise<ClassificationReceiptResult> => {
        if (
          !(await checkObservedWorkSources(
            trx,
            input.workKey,
            admission.workerFence,
          ))
        )
          return { kind: "stale_source" };
        const work = await trx
          .selectFrom("extraction_work_seals")
          .select("tenant_id")
          .where("work_key", "=", input.workKey)
          .executeTakeFirst();
        if (work?.tenant_id !== admission.tenantId)
          return { kind: "tenant_mismatch" };
        const source = await trx
          .selectFrom("extraction_work_sources")
          .select("source_ref_id")
          .where("work_key", "=", input.workKey)
          .where("source_ref_id", "=", parsed.sourceRefId)
          .where("role", "=", "source")
          .executeTakeFirst();
        if (source === undefined) return { kind: "conflict" };
        const attempt = await trx
          .selectFrom("classification_attempts")
          .selectAll()
          .where("attempt_id", "=", input.attemptId)
          .executeTakeFirst();
        if (
          attempt === undefined ||
          attempt.source_ref_id !== parsed.sourceRefId ||
          attempt.classification_revision !== parsed.classificationRevision ||
          attempt.model_revision !== input.modelRevision ||
          attempt.prompt_revision !== input.promptRevision ||
          attempt.input_digest !== input.inputDigest ||
          attempt.state !== "known" ||
          attempt.result_kind !== "ready"
        )
          return { kind: "unavailable" };
        const prior = await trx
          .selectFrom("classification_receipts")
          .selectAll()
          .where("receipt_id", "=", receiptId)
          .executeTakeFirst();
        if (
          prior !== undefined &&
          (prior.attempt_id !== input.attemptId ||
            prior.replyable !== (parsed.replyable ? 1 : 0) ||
            prior.output_digest !== outputDigest)
        )
          return { kind: "conflict" };
        if (
          prior === undefined &&
          attempt.deadline_at <= new Date().toISOString()
        )
          return { kind: "unavailable" };
        if (prior === undefined) {
          const recorded = await recordReplyabilityInTransaction(
            trx,
            admission,
            parsed,
          );
          if (recorded !== "recorded") return { kind: recorded };
          await trx
            .insertInto("classification_receipts")
            .values({
              receipt_id: receiptId,
              source_ref_id: parsed.sourceRefId,
              classification_revision: parsed.classificationRevision,
              model_revision: input.modelRevision,
              prompt_revision: input.promptRevision,
              input_digest: input.inputDigest,
              replyable: parsed.replyable ? 1 : 0,
              output_digest: outputDigest,
              attempt_id: input.attemptId,
              created_at: new Date().toISOString(),
            })
            .execute();
        }
        const effective = await trx
          .selectFrom("replyable_messages as replyable")
          .innerJoin(
            "source_refs as source",
            "source.parent_key",
            "replyable.message_key",
          )
          .select("replyable.replyable")
          .where("source.id", "=", parsed.sourceRefId)
          .executeTakeFirstOrThrow();
        return {
          kind: prior === undefined ? "recorded" : "duplicate",
          receiptId,
          effectiveReplyable: effective.replyable === 1,
        };
      },
    );
}
