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
  type CanonicalChatRef,
} from "@telephone/contracts/source";
import { HexSha256 } from "@telephone/contracts/upload";
import { IngestScope } from "@telephone/contracts/control";
import { receivedScopeKey } from "@telephone/contracts/ingest";
import { MAX_CONTEXT_CALLS } from "@telephone/contracts/context";
import { MAX_EXTRACTION_PACKET_BYTES } from "../../memory/src/extraction-packet.js";
import type {
  TenantSchema,
  CommitMemoryInput,
  CommitNoMemoryInput,
} from "./tenant.js";

export interface ObservedContextProof {
  grantId: string;
  socketId: string;
  callId: string;
  ordinal: number;
  requestDigest: string;
  resultDigest: string;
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
  | "telephone.observed-snapshot.v1"
  | "telephone.observed-members.v1"
  | "telephone.observed-source-heads.v1"
  | "telephone.extraction-base.v1"
  | "telephone.extraction-work.v1"
  | "telephone.extraction-prior-heads.v1"
  | "telephone.extraction-memory-head.v1"
  | "telephone.extraction-calendar-head.v1"
  | "telephone.extraction-context.v1";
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
    input.eligibleMemberIndices[0] !== input.memberIndex ||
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
        let capturedProof: DigestValue[] = [
          input.context.grantId,
          input.context.socketId,
          input.context.callId,
          input.context.ordinal,
          input.context.requestDigest,
          input.context.resultDigest,
        ];
        if (oldUse !== undefined) {
          const oldSnapshot = await trx
            .selectFrom("observed_snapshots")
            .selectAll()
            .where("snapshot_id", "=", oldUse.snapshot_id)
            .executeTakeFirst();
          if (
            oldSnapshot === undefined ||
            oldSnapshot.tenant_id !== input.tenantId ||
            oldSnapshot.database_name !== input.databaseName ||
            oldSnapshot.batch_id !== batch.batch_id ||
            oldSnapshot.member_digest !== memberDigest ||
            oldSnapshot.member_count !== members.length ||
            oldSnapshot.owner_connection_id !== scope.ownerConnectionId ||
            oldSnapshot.link_epoch !== scope.linkEpoch ||
            oldSnapshot.chat_key !== canonicalChatKey(scope.chat) ||
            oldSnapshot.scope_id !== batch.scope_id ||
            oldSnapshot.window_id !== batch.window_id ||
            oldSnapshot.window_identity_digest !==
              batch.window_identity_digest ||
            oldSnapshot.body_sha256 !== batch.body_sha256
          )
            return { kind: "conflict" };
          const proof: unknown = JSON.parse(oldSnapshot.context_proof_payload);
          if (
            !Array.isArray(proof) ||
            proof.length !== 6 ||
            !Number.isInteger(proof[3]) ||
            proof[3] < 1 ||
            proof[3] > MAX_CONTEXT_CALLS
          )
            return { kind: "conflict" };
          capturedProof = [
            OpaqueId.assert(proof[0]),
            OpaqueId.assert(proof[1]),
            OpaqueId.assert(proof[2]),
            proof[3],
            HexSha256.assert(proof[4]),
            HexSha256.assert(proof[5]),
          ];
        }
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
        if (oldUse !== undefined) {
          if (
            oldUse.work_key !== work.work_key ||
            oldUse.snapshot_id !== snapshotId
          )
            return { kind: "conflict" };
        } else {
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
              source_head_digest: observedDigest(
                "telephone.observed-source-heads.v1",
                admitted.rows.map((source: r<ObservedAdmittedSource>) => [
                  source.member_index,
                  source.source_ref_id,
                  source.parent_generation,
                  source.revision_id === null ? [0] : [1, source.revision_id],
                  source.semantic_digest,
                ]),
              ),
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
    .innerJoin("source_parent_heads as parent", "parent.parent_key", "source.parent_key")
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
