import { createHash, randomUUID } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { ExpressionBuilder, Kysely, Transaction } from "kysely";
import type { Selectable } from "kysely";

import {
  IngestResource,
  ingestResourceKey,
} from "@telephone/contracts/control";
import { IngestResourceTuple } from "@telephone/contracts/ingest-lifecycle";
import {
  IngestSocketGrant,
  StageDeclaration,
  receivedDeclarationKey,
  receivedGrantKey,
  receivedScopeKey,
} from "@telephone/contracts/ingest";
import type { ControlSchema } from "../../packages/storage/src/control.js";
import type { TenantSchema } from "../../packages/storage/src/tenant.js";
import type {
  PlannedLocalWorkerCreatedCandidate,
  PlannedLocalWorkerVerifiedCandidate,
} from "./ingest-local-lifecycle.js";

export interface PlannedLocalUpgradeHandoff {
  version: 1;
  runId: string;
  parentSessionId: string;
  parentExitCode: 0;
  ownerCloseCompleted: true;
  ownerRootPath: string;
  journalPath: string;
  modeMarkerPath: string;
  ownerRootAbsent: true;
  actorId: string;
  groupId: string;
  tenantId: string;
  ownerDatabaseName: string;
  oldResourcePayload: string;
  oldWorkerOrigin: string;
  controlOrigin: string;
  oldWssPath: string;
  oldLifecycleAuthorityId: string;
  oldCredentialDigest: string;
  oldCleanReceiptId: string;
  oldVerifiedAt: string;
  oldOwnerRegistryDigest: string;
  newOwnerRegistryDigest: string;
  unresolvedBatchId: string;
  unresolvedBatchBodySha256: string;
  unresolvedBatchEvidenceSha256: string;
  unresolvedBatchTerminalAbsent: true;
  historicalControlAcceptanceIds: readonly string[];
  historicalControlAcceptanceBindingsSha256: string;
  tlsCaDerSha256: string;
  controlTlsLeafDerSha256: string;
  workerTlsLeafDerSha256: string;
  journalDevice: number;
  journalInode: number;
  journalByteLength: number;
  journalPrefixSha256: string;
  modeMarkerSha256: string;
  knownCalls: number;
  unknownCalls: 0;
  inFlightCalls: 0;
  remainingCalls: number;
  providerCallCap: number;
  handoffSha256: string;
  claimSha256: string;
}

export interface PlannedLocalBatchEvidenceInput {
  tenantId: string;
  databaseName: string;
  batchId: string;
  bodySha256: string;
}

export interface PlannedLocalBatchEvidence {
  projection: JsonObject;
  workKeys: string[];
  scopePayload: string;
  stageBindings: Array<{
    claimId: string;
    grantId: string;
    operationId: string;
    grantPayloadSha256: string;
    declarationPayloadSha256: string;
  }>;
}

type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;
interface JsonObject {
  [key: string]: JsonValue;
}

function sha256(value: re<string | Uint8Array>): string {
  return createHash("sha256").update(value).digest("hex");
}

function canonical(value: re<unknown>): string {
  if (Array.isArray(value))
    return `[${value.map((entry: r<unknown>) => (entry === null || entry === undefined ? "null" : canonical(entry))).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as JsonObject;
    const keys = Object.keys(record).sort();
    return `{${keys
      .map((key: r<string>) => {
        const entry = record[key];
        return `${JSON.stringify(key)}:${entry === null || entry === undefined ? "null" : canonical(entry)}`;
      })
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function plannedLocalEvidenceSha256(projection: re<unknown>): string {
  return sha256(canonical(projection));
}

function requireText(value: r<string>, label: string): void {
  if (value.trim() === "" || /[\0\r\n]/u.test(value))
    throw new Error(`${label} is invalid`);
}

function requireDigest(value: r<string>, label: string): void {
  if (!/^[a-f0-9]{64}$/u.test(value))
    throw new Error(`${label} must be a SHA-256 digest`);
}

function canonicalUtc(value: r<string>, label: string): void {
  if (
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString() !== value
  )
    throw new Error(`${label} must be canonical ISO UTC`);
}

function normalizedAbsolutePath(value: r<string>, label: string): void {
  if (!isAbsolute(value) || resolve(value) !== value || /[\0\r\n]/u.test(value))
    throw new Error(`${label} must be a normalized absolute path`);
}

function resourceFromPayload(payload: r<string>): IngestResource {
  const tuple = IngestResourceTuple.assert(JSON.parse(payload));
  const resource = IngestResource.assert({
    slotId: tuple[0],
    workerId: tuple[1],
    machineId: tuple[2],
    volumeId: tuple[3],
    resourceGeneration: tuple[4],
  });
  if (ingestResourceKey(resource) !== payload)
    throw new Error("Resource payload is not canonical");
  return resource;
}

function validateHandoff(handoff: r<PlannedLocalUpgradeHandoff>): void {
  for (const [key, value] of Object.entries(handoff)) {
    if (typeof value === "string") requireText(value, key);
  }
  for (const path of [
    handoff.ownerRootPath,
    handoff.journalPath,
    handoff.modeMarkerPath,
  ])
    normalizedAbsolutePath(path, "Plan060 evidence path");
  for (const [key, value] of Object.entries({
    oldCredentialDigest: handoff.oldCredentialDigest,
    oldOwnerRegistryDigest: handoff.oldOwnerRegistryDigest,
    newOwnerRegistryDigest: handoff.newOwnerRegistryDigest,
    unresolvedBatchBodySha256: handoff.unresolvedBatchBodySha256,
    unresolvedBatchEvidenceSha256: handoff.unresolvedBatchEvidenceSha256,
    historicalControlAcceptanceBindingsSha256:
      handoff.historicalControlAcceptanceBindingsSha256,
    tlsCaDerSha256: handoff.tlsCaDerSha256,
    controlTlsLeafDerSha256: handoff.controlTlsLeafDerSha256,
    workerTlsLeafDerSha256: handoff.workerTlsLeafDerSha256,
    journalPrefixSha256: handoff.journalPrefixSha256,
    modeMarkerSha256: handoff.modeMarkerSha256,
    handoffSha256: handoff.handoffSha256,
    claimSha256: handoff.claimSha256,
  }))
    requireDigest(value, key);
  canonicalUtc(handoff.oldVerifiedAt, "Old worker verification time");
  if (
    handoff.version !== 1 ||
    handoff.parentExitCode !== 0 ||
    handoff.ownerCloseCompleted !== true ||
    handoff.ownerRootAbsent !== true ||
    handoff.unresolvedBatchTerminalAbsent !== true ||
    handoff.unknownCalls !== 0 ||
    handoff.inFlightCalls !== 0 ||
    !Number.isSafeInteger(handoff.journalDevice) ||
    handoff.journalDevice < 0 ||
    !Number.isSafeInteger(handoff.journalInode) ||
    handoff.journalInode < 1 ||
    !Number.isSafeInteger(handoff.journalByteLength) ||
    handoff.journalByteLength < 0 ||
    !Number.isSafeInteger(handoff.knownCalls) ||
    handoff.knownCalls < 0 ||
    !Number.isSafeInteger(handoff.remainingCalls) ||
    handoff.remainingCalls < 0 ||
    !Number.isSafeInteger(handoff.providerCallCap) ||
    handoff.providerCallCap < 0 ||
    handoff.knownCalls +
      handoff.unknownCalls +
      handoff.inFlightCalls +
      handoff.remainingCalls !==
      handoff.providerCallCap
  )
    throw new Error("Plan060 handoff evidence is invalid");
  const oldResource = resourceFromPayload(handoff.oldResourcePayload);
  if (oldResource.resourceGeneration < 1)
    throw new Error("Old worker generation is invalid");
  if (
    new URL(handoff.oldWorkerOrigin).protocol !== "https:" ||
    new URL(handoff.controlOrigin).protocol !== "https:"
  )
    throw new Error("Plan060 control and worker origins must use TLS");
  const acceptanceIds = [...handoff.historicalControlAcceptanceIds];
  if (
    acceptanceIds.length > 128 ||
    acceptanceIds.some((id: r<string>) => !/^[a-f0-9]{64}$/u.test(id)) ||
    new Set(acceptanceIds).size !== acceptanceIds.length ||
    !isDeepStrictEqual(acceptanceIds, [...acceptanceIds].sort()) ||
    Buffer.byteLength(canonical(acceptanceIds)) > 16_384
  )
    throw new Error("Historical control acceptance set is not canonical");
}

export function plannedLocalControlAcceptanceEvidence(
  rows: r<SelectableControlAcceptance[]>,
): {
  ids: string[];
  digest: string;
} {
  const ids = rows.map(
    (row: r<SelectableControlAcceptance>) => row.acceptance_id,
  );
  const bindings = rows.map((row: r<SelectableControlAcceptance>) => ({
    acceptanceId: row.acceptance_id,
    ownerTenantId: row.owner_tenant_id,
    databaseName: row.database_name,
    resourcePayload: row.resource_payload,
    batchId: row.batch_id,
    candidateId: row.candidate_id,
    candidateDigest: row.candidate_digest,
    acceptanceDigest: row.acceptance_digest,
    registrationId: row.registration_id,
    sourceLinkId: row.source_link_id,
    ownerConnectionId: row.owner_connection_id,
    localConnectionId: row.local_connection_id,
    connectionGeneration: row.connection_generation,
    linkEpoch: row.link_epoch,
    groupId: row.group_id,
    assignmentId: row.assignment_id,
    assignmentEpoch: row.assignment_epoch,
    accessRevision: row.access_revision,
    ruleRevision: row.rule_revision,
    sourceCacheRevision: row.source_cache_revision,
    reservationId: row.reservation_id,
    workerFence: row.worker_fence,
    terminalPayloadSha256: sha256(row.terminal_payload),
    acceptedAt: row.accepted_at,
  }));
  return { ids, digest: plannedLocalEvidenceSha256(bindings) };
}

type SelectableControlAcceptance = Selectable<
  ControlSchema["batch_terminal_acceptances"]
>;

export async function readPlannedLocalBatchEvidence(
  trx: wr<Transaction<TenantSchema>>,
  input: r<PlannedLocalBatchEvidenceInput>,
): Promise<PlannedLocalBatchEvidence> {
  const batch = await trx
    .selectFrom("received_batches")
    .selectAll()
    .where("tenant_id", "=", input.tenantId)
    .where("database_name", "=", input.databaseName)
    .where("batch_id", "=", input.batchId)
    .executeTakeFirst();
  if (batch === undefined || batch.body_sha256 !== input.bodySha256)
    throw new Error("Plan060 unresolved batch identity changed");
  if (batch.observation_count > 128)
    throw new Error("Plan060 unresolved batch exceeds the evidence bound");
  const memberTerminal = await trx
    .selectFrom("observation_terminals")
    .select("terminal_id")
    .where("tenant_id", "=", input.tenantId)
    .where("database_name", "=", input.databaseName)
    .where("batch_id", "=", input.batchId)
    .limit(1)
    .executeTakeFirst();
  const batchCandidate = await trx
    .selectFrom("batch_terminals")
    .select("candidate_id")
    .where("tenant_id", "=", input.tenantId)
    .where("database_name", "=", input.databaseName)
    .where("batch_id", "=", input.batchId)
    .limit(1)
    .executeTakeFirst();
  if (memberTerminal !== undefined || batchCandidate !== undefined)
    throw new Error("Plan060 unresolved batch already has terminal evidence");
  const members = await trx
    .selectFrom("received_batch_members")
    .selectAll()
    .where("tenant_id", "=", input.tenantId)
    .where("database_name", "=", input.databaseName)
    .where("batch_id", "=", input.batchId)
    .orderBy("member_index")
    .limit(129)
    .execute();
  const stageAttempts = await trx
    .selectFrom("received_stage_attempts")
    .selectAll()
    .where("tenant_id", "=", input.tenantId)
    .where("database_name", "=", input.databaseName)
    .where("batch_id", "=", input.batchId)
    .orderBy("claim_id")
    .limit(129)
    .execute();
  if (members.length !== batch.observation_count)
    throw new Error("Plan060 received member count changed");
  const snapshot = await trx
    .selectFrom("observed_snapshots")
    .selectAll()
    .where("tenant_id", "=", input.tenantId)
    .where("database_name", "=", input.databaseName)
    .where("batch_id", "=", input.batchId)
    .executeTakeFirst();
  if (
    snapshot === undefined ||
    snapshot.body_sha256 !== batch.body_sha256 ||
    snapshot.window_id !== batch.window_id ||
    snapshot.window_identity_digest !== batch.window_identity_digest
  )
    throw new Error("Plan060 admitted snapshot does not match its batch");
  const [snapshotMembers, admittedSources, gaps, workUses] = await Promise.all([
    trx
      .selectFrom("observed_snapshot_members")
      .selectAll()
      .where("snapshot_id", "=", snapshot.snapshot_id)
      .orderBy("ordinal")
      .execute(),
    trx
      .selectFrom("observed_snapshot_admitted_sources")
      .selectAll()
      .where("snapshot_id", "=", snapshot.snapshot_id)
      .orderBy("ordinal")
      .execute(),
    trx
      .selectFrom("observed_snapshot_gaps")
      .selectAll()
      .where("snapshot_id", "=", snapshot.snapshot_id)
      .orderBy("gap_ordinal")
      .execute(),
    trx
      .selectFrom("snapshot_work_uses")
      .selectAll()
      .where("snapshot_id", "=", snapshot.snapshot_id)
      .orderBy("snapshot_ordinal")
      .execute(),
  ]);
  if (
    snapshot.member_count !== snapshotMembers.length ||
    snapshotMembers.length !== members.length ||
    workUses.length !== snapshotMembers.length ||
    admittedSources.length !== snapshotMembers.length ||
    gaps.length !== 0
  )
    throw new Error("Plan060 snapshot membership or work use changed");
  const contextProofs = await trx
    .selectFrom("observed_snapshot_context_proofs")
    .selectAll()
    .where("tenant_id", "=", input.tenantId)
    .where("database_name", "=", input.databaseName)
    .where("batch_id", "=", input.batchId)
    .orderBy("member_index")
    .limit(129)
    .execute();
  if (
    stageAttempts.length === 0 ||
    stageAttempts.length > 128 ||
    contextProofs.length > 128
  )
    throw new Error("Plan060 staged batch evidence is incomplete or oversized");
  const workKeys = [
    ...new Set(
      workUses.map((row: r<(typeof workUses)[number]>) => row.work_key),
    ),
  ].sort();
  const sourceIds = [
    ...new Set(
      admittedSources.map(
        (row: r<(typeof admittedSources)[number]>) => row.source_ref_id,
      ),
    ),
  ].sort();
  if (sourceIds.length === 0)
    throw new Error("Plan060 admitted snapshot has no source evidence");
  if (sourceIds.length > 128 || workKeys.length > 128)
    throw new Error("Plan060 unresolved batch exceeds the evidence bound");
  const [
    workSeals,
    workSources,
    workHeads,
    outcomes,
    extractionAttempts,
    processingReceipts,
  ] = await Promise.all([
    trx
      .selectFrom("extraction_work_seals")
      .selectAll()
      .where("work_key", "in", workKeys)
      .orderBy("work_key")
      .execute(),
    trx
      .selectFrom("extraction_work_sources")
      .selectAll()
      .where("work_key", "in", workKeys)
      .orderBy("work_key")
      .orderBy("ordinal")
      .execute(),
    trx
      .selectFrom("extraction_work_heads")
      .selectAll()
      .where("work_key", "in", workKeys)
      .orderBy("work_key")
      .orderBy("ordinal")
      .execute(),
    trx
      .selectFrom("extraction_outcomes")
      .selectAll()
      .where("work_key", "in", workKeys)
      .orderBy("work_key")
      .execute(),
    trx
      .selectFrom("extraction_attempts")
      .selectAll()
      .where("work_key", "in", workKeys)
      .orderBy("work_key")
      .execute(),
    trx
      .selectFrom("processing_receipts")
      .selectAll()
      .where("job_key", "in", workKeys)
      .orderBy("job_key")
      .execute(),
  ]);
  const seals = new Map(
    workSeals.map((row: r<(typeof workSeals)[number]>) => [row.work_key, row]),
  );
  const outcomeByWork = new Map(
    outcomes.map((row: r<(typeof outcomes)[number]>) => [row.work_key, row]),
  );
  const attemptById = new Map(
    extractionAttempts.map((row: r<(typeof extractionAttempts)[number]>) => [
      row.attempt_id,
      row,
    ]),
  );
  const receiptByWork = new Map(
    processingReceipts.map((row: r<(typeof processingReceipts)[number]>) => [
      row.job_key,
      row,
    ]),
  );
  if (
    workKeys.some((key: r<string>) => {
      const seal = seals.get(key);
      const outcome = outcomeByWork.get(key);
      const attempt =
        outcome === undefined ? undefined : attemptById.get(outcome.attempt_id);
      const receipt = receiptByWork.get(key);
      return (
        seal === undefined ||
        outcome === undefined ||
        attempt === undefined ||
        receipt === undefined ||
        attempt.state !== "known" ||
        attempt.work_key !== key ||
        attempt.model_revision !== seal.model_revision ||
        attempt.prompt_revision !== seal.prompt_revision ||
        attempt.input_digest === "" ||
        attempt.input_tokens === null ||
        attempt.output_tokens === null ||
        attempt.total_tokens === null ||
        attempt.result_kind !==
          (outcome.disposition === "memory" ? "candidate" : "no_candidate") ||
        outcome.attempt_id !== attempt.attempt_id ||
        receipt.receipt_id !== outcome.processing_receipt_id ||
        receipt.committed_at === null ||
        receipt.outcome !== outcome.disposition ||
        (outcome.disposition === "memory"
          ? receipt.memory_id === null
          : receipt.memory_id !== null)
      );
    })
  )
    throw new Error(
      "Plan060 extraction evidence is not a known committed outcome",
    );
  const classificationReceipts = await trx
    .selectFrom("classification_receipts")
    .selectAll()
    .where("source_ref_id", "in", sourceIds)
    .orderBy("source_ref_id")
    .orderBy("created_at")
    .orderBy("receipt_id")
    .limit(129)
    .execute();
  if (
    classificationReceipts.length === 0 ||
    classificationReceipts.length > 128 ||
    sourceIds.some(
      (sourceId: r<string>) =>
        !classificationReceipts.some(
          (row: r<(typeof classificationReceipts)[number]>) =>
            row.source_ref_id === sourceId,
        ),
    )
  )
    throw new Error(
      "Plan060 admitted sources have incomplete classification receipts",
    );
  const classificationAttempts = await trx
    .selectFrom("classification_attempts")
    .selectAll()
    .where("work_key", "in", workKeys)
    .limit(129)
    .orderBy("work_key")
    .orderBy("attempt_id")
    .execute();
  if (
    classificationAttempts.some(
      (attempt: r<(typeof classificationAttempts)[number]>) =>
        attempt.state === "reserved" || attempt.state === "unknown",
    ) ||
    classificationAttempts.length > 128 ||
    classificationReceipts.some(
      (receipt: r<(typeof classificationReceipts)[number]>) =>
        !sourceIds.includes(receipt.source_ref_id),
    )
  )
    throw new Error("Plan060 classification attempts have unresolved work");
  const classAttemptsById = new Map(
    classificationAttempts.map(
      (row: r<(typeof classificationAttempts)[number]>) => [
        row.attempt_id,
        row,
      ],
    ),
  );
  if (
    classificationReceipts.some(
      (receipt: r<(typeof classificationReceipts)[number]>) => {
        const attempt = classAttemptsById.get(receipt.attempt_id);
        return (
          attempt === undefined ||
          attempt.state !== "known" ||
          attempt.result_kind !== "ready" ||
          attempt.input_tokens === null ||
          attempt.output_tokens === null ||
          attempt.total_tokens === null ||
          !workKeys.includes(attempt.work_key) ||
          attempt.source_ref_id !== receipt.source_ref_id ||
          attempt.classification_revision !== receipt.classification_revision ||
          attempt.model_revision !== receipt.model_revision ||
          attempt.prompt_revision !== receipt.prompt_revision ||
          attempt.input_digest !== receipt.input_digest
        );
      },
    )
  )
    throw new Error("Plan060 classification evidence is not a known receipt");
  const groupReceiptDigests = classificationReceipts.map(
    (row: r<(typeof classificationReceipts)[number]>) => ({
      receiptId: row.receipt_id,
      sourceRefId: row.source_ref_id,
      classificationRevision: row.classification_revision,
      modelRevision: row.model_revision,
      promptRevision: row.prompt_revision,
      inputDigest: row.input_digest,
      replyable: row.replyable,
      outputDigest: row.output_digest,
      attemptId: row.attempt_id,
      createdAt: row.created_at,
      inputTokens: classAttemptsById.get(row.attempt_id)?.input_tokens ?? null,
      outputTokens:
        classAttemptsById.get(row.attempt_id)?.output_tokens ?? null,
      totalTokens: classAttemptsById.get(row.attempt_id)?.total_tokens ?? null,
    }),
  );
  return {
    workKeys,
    scopePayload: batch.scope_payload,
    stageBindings: stageAttempts.map(
      (row: r<(typeof stageAttempts)[number]>) => ({
        claimId: row.claim_id,
        grantId: row.grant_id,
        operationId: row.operation_id,
        grantPayloadSha256: sha256(row.grant_payload),
        declarationPayloadSha256: sha256(row.declaration_payload),
      }),
    ),
    projection: {
      batch: [
        batch.batch_id,
        batch.tenant_id,
        batch.database_name,
        batch.reservation_id,
        batch.resource_payload,
        batch.worker_fence,
        sha256(batch.scope_payload),
        batch.scope_id,
        batch.body_sha256,
        batch.body_bytes,
        batch.observation_count,
        batch.window_id,
        batch.window_after,
        batch.window_through,
        batch.window_identity_digest,
        batch.subset_after,
        batch.subset_through,
        batch.lease_generation,
        batch.encoder_version,
        batch.lease_id,
        batch.recorded_at,
      ],
      stageAttempts: stageAttempts.map(
        (row: r<(typeof stageAttempts)[number]>) => [
          row.claim_id,
          row.tenant_id,
          row.database_name,
          row.batch_id,
          row.grant_id,
          row.socket_id,
          row.operation_id,
          sha256(row.grant_payload),
          sha256(row.declaration_payload),
          row.recorded_at,
        ],
      ),
      members: members.map((row: r<(typeof members)[number]>) => [
        row.member_index,
        row.sequence,
        row.kind,
        row.event_id,
        sha256(row.source_payload),
        row.observed_at,
        row.source_timestamp,
        row.original_message_at,
      ]),
      snapshot: [
        snapshot.snapshot_id,
        snapshot.owner_connection_id,
        snapshot.link_epoch,
        snapshot.chat_key,
        snapshot.source_day,
        snapshot.scope_id,
        snapshot.window_id,
        snapshot.window_identity_digest,
        snapshot.batch_id,
        snapshot.body_sha256,
        snapshot.member_count,
        snapshot.member_digest,
        snapshot.source_head_digest,
        sha256(snapshot.context_proof_payload),
        snapshot.created_at,
      ],
      contextProofs: contextProofs.map(
        (row: r<(typeof contextProofs)[number]>) => [
          row.tenant_id,
          row.database_name,
          row.batch_id,
          row.member_index,
          row.snapshot_id,
          row.snapshot_ordinal,
          row.work_key,
          sha256(row.proof_payload),
          row.proof_digest,
          row.created_at,
        ],
      ),
      snapshotMembers: snapshotMembers.map(
        (row: r<(typeof snapshotMembers)[number]>) => [
          row.tenant_id,
          row.database_name,
          row.batch_id,
          row.member_index,
          row.snapshot_id,
          row.ordinal,
          row.item_disposition,
        ],
      ),
      admittedSources: admittedSources.map(
        (row: r<(typeof admittedSources)[number]>) => [
          row.tenant_id,
          row.database_name,
          row.batch_id,
          row.member_index,
          row.snapshot_id,
          row.ordinal,
          row.item_disposition,
          row.operation_id,
          row.claim_id,
          row.winning_operation_id,
          row.source_ref_id,
          row.message_key,
          row.semantic_digest,
          row.parent_generation,
          row.original_message_at_exact,
        ],
      ),
      gaps: gaps.map((row: r<(typeof gaps)[number]>) => [
        row.snapshot_id,
        row.gap_ordinal,
        row.member_ordinal,
        row.reason,
        row.blocks_job,
      ]),
      workUses: workUses.map((row: r<(typeof workUses)[number]>) => [
        row.tenant_id,
        row.database_name,
        row.batch_id,
        row.member_index,
        row.snapshot_id,
        row.snapshot_ordinal,
        row.work_key,
      ]),
      workSeals: workSeals.map((row: r<(typeof workSeals)[number]>) => [
        row.tenant_id,
        row.database_name,
        row.work_key,
        row.base_key,
        row.owner_connection_id,
        row.chat_key,
        row.source_start_at,
        row.source_end_at,
        row.time_zone,
        row.source_set_digest,
        row.context_material_digest,
        row.prior_head_digest,
        row.model_revision,
        row.prompt_revision,
        row.extraction_version,
        row.created_at,
      ]),
      workSources: workSources.map((row: r<(typeof workSources)[number]>) => [
        row.work_key,
        row.ordinal,
        row.source_ref_id,
        row.message_key,
        row.parent_generation,
        row.revision_id,
        row.normalized_content_digest,
        row.role,
      ]),
      workHeads: workHeads.map((row: r<(typeof workHeads)[number]>) => [
        row.work_key,
        row.ordinal,
        row.kind,
        row.head_id,
        row.memory_id,
        row.calendar_id,
        row.head_digest,
      ]),
      outcomes: outcomes.map((row: r<(typeof outcomes)[number]>) => [
        row.work_key,
        row.attempt_id,
        row.disposition,
        row.parsed_result_digest,
        row.processing_receipt_id,
        row.created_at,
      ]),
      extractionAttempts: extractionAttempts.map(
        (row: r<(typeof extractionAttempts)[number]>) => [
          row.attempt_id,
          row.work_key,
          row.attempt_ordinal,
          row.funding_claim_id,
          row.provider,
          row.model_revision,
          row.prompt_revision,
          row.input_digest,
          row.reserved_at,
          row.deadline_at,
          row.state,
          row.result_kind,
          row.input_tokens,
          row.output_tokens,
          row.total_tokens,
          row.settled_at,
        ],
      ),
      processingReceipts: processingReceipts.map(
        (row: r<(typeof processingReceipts)[number]>) => [
          row.job_key,
          row.receipt_id,
          row.funding_group_id,
          row.worker_fence,
          row.memory_id,
          row.committed_at,
          row.semantic_digest,
          row.outcome,
        ],
      ),
      classificationReceipts: groupReceiptDigests,
      classificationAttempts: classificationAttempts.map(
        (row: r<(typeof classificationAttempts)[number]>) => [
          row.attempt_id,
          row.work_key,
          row.attempt_ordinal,
          row.source_ref_id,
          row.classification_revision,
          row.funding_claim_id,
          row.provider,
          row.model_revision,
          row.prompt_revision,
          row.input_digest,
          row.reserved_at,
          row.deadline_at,
          row.state,
          row.result_kind,
          row.input_tokens,
          row.output_tokens,
          row.total_tokens,
          row.settled_at,
        ],
      ),
    },
  };
}

export async function plannedLocalBatchEvidenceSha256(
  trx: wr<Transaction<TenantSchema>>,
  input: r<PlannedLocalBatchEvidenceInput>,
): Promise<string> {
  const evidence = await readPlannedLocalBatchEvidence(trx, input);
  return plannedLocalEvidenceSha256(evidence.projection);
}

export interface PlannedLocalSlotUpgradeOwner {
  startUnreservedSuccessor(
    resource: r<IngestResource>,
  ): Promise<PlannedLocalWorkerCreatedCandidate>;
  verifyUnreservedSuccessor(
    resource: r<IngestResource>,
    candidate: r<PlannedLocalWorkerCreatedCandidate>,
  ): Promise<PlannedLocalWorkerVerifiedCandidate>;
}

export interface PlannedLocalSlotUpgradeCoordinator {
  begin(handoff: r<PlannedLocalUpgradeHandoff>): Promise<{ upgradeId: string }>;
  createAndRecordCandidate(
    upgradeId: r<string>,
  ): Promise<PlannedLocalWorkerCreatedCandidate>;
  verifyCandidate(
    upgradeId: r<string>,
  ): Promise<PlannedLocalWorkerVerifiedCandidate>;
  publish(upgradeId: r<string>): Promise<void>;
}

export function createPlannedLocalSlotUpgradeCoordinator(
  controlDb: wr<Kysely<ControlSchema>>,
  tenantDb: wr<Kysely<TenantSchema>>,
  owner: r<PlannedLocalSlotUpgradeOwner>,
): PlannedLocalSlotUpgradeCoordinator {
  const handoffs = new Map<string, PlannedLocalUpgradeHandoff>();
  return {
    async begin(handoff: r<PlannedLocalUpgradeHandoff>) {
      validateHandoff(handoff);
      const tenantEvidence = await tenantDb
        .transaction()
        .execute((trx: wr<Transaction<TenantSchema>>) =>
          readPlannedLocalBatchEvidence(trx, {
            tenantId: handoff.tenantId,
            databaseName: handoff.ownerDatabaseName,
            batchId: handoff.unresolvedBatchId,
            bodySha256: handoff.unresolvedBatchBodySha256,
          }),
        );
      if (
        plannedLocalEvidenceSha256(tenantEvidence.projection) !==
        handoff.unresolvedBatchEvidenceSha256
      )
        throw new Error("Plan060 unresolved batch evidence changed");
      const oldResource = resourceFromPayload(handoff.oldResourcePayload);
      const upgradeId = randomUUID().replaceAll("-", "");
      const createdAt = new Date().toISOString();
      const acceptanceIdsPayload = canonical(
        handoff.historicalControlAcceptanceIds,
      );
      await controlDb
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const stageAdmissions = await trx
            .selectFrom("ingest_stage_admissions")
            .selectAll()
            .where(
              "id",
              "in",
              tenantEvidence.stageBindings.map(
                (row: r<PlannedLocalBatchEvidence["stageBindings"][number]>) =>
                  row.claimId,
              ),
            )
            .orderBy("id")
            .execute();
          if (stageAdmissions.length !== tenantEvidence.stageBindings.length)
            throw new Error("Plan060 staged grant evidence changed");
          const stageByClaimId = new Map(
            tenantEvidence.stageBindings.map(
              (row: r<PlannedLocalBatchEvidence["stageBindings"][number]>) => [
                row.claimId,
                row,
              ],
            ),
          );
          for (const admission of stageAdmissions) {
            const stage = stageByClaimId.get(admission.id);
            const grant = IngestSocketGrant.assert(
              JSON.parse(admission.grant_payload),
            );
            const declaration = StageDeclaration.assert(
              JSON.parse(admission.declaration_payload),
            );
            if (
              stage === undefined ||
              admission.ticket_id !== stage.grantId ||
              admission.operation_id !== stage.operationId ||
              sha256(receivedGrantKey(grant)) !== stage.grantPayloadSha256 ||
              sha256(receivedDeclarationKey(declaration)) !==
                stage.declarationPayloadSha256 ||
              receivedScopeKey(grant.scope) !== tenantEvidence.scopePayload ||
              grant.scope.actorId !== handoff.actorId ||
              grant.scope.actorId !== handoff.tenantId ||
              grant.scope.groupId !== handoff.groupId
            )
              throw new Error(
                "Plan060 handoff scope does not match staged grant",
              );
          }
          const group = await trx
            .selectFrom("paid_groups")
            .select(["id", "owner_tenant_id"])
            .where("id", "=", handoff.groupId)
            .executeTakeFirst();
          const membership = await trx
            .selectFrom("memberships")
            .select(["active"])
            .where("group_id", "=", handoff.groupId)
            .where("tenant_id", "=", handoff.tenantId)
            .executeTakeFirst();
          if (
            group === undefined ||
            group.owner_tenant_id !== handoff.tenantId ||
            membership === undefined ||
            membership.active !== 1
          )
            throw new Error("Plan060 paid group and owner membership changed");
          const groupAttempts = await trx
            .selectFrom("group_work_attempts")
            .select(["attempt_id"])
            .where("owner_tenant_id", "=", handoff.tenantId)
            .where("work_key", "in", tenantEvidence.workKeys)
            .execute();
          if (groupAttempts.length !== 0)
            throw new Error("Plan060 pending batch has group work attempts");
          const acceptanceRows = await trx
            .selectFrom("batch_terminal_acceptances")
            .selectAll()
            .where("owner_tenant_id", "=", handoff.tenantId)
            .where("database_name", "=", handoff.ownerDatabaseName)
            .orderBy("acceptance_id")
            .execute();
          const acceptanceState =
            plannedLocalControlAcceptanceEvidence(acceptanceRows);
          if (
            !isDeepStrictEqual(
              acceptanceState.ids,
              handoff.historicalControlAcceptanceIds,
            ) ||
            acceptanceState.digest !==
              handoff.historicalControlAcceptanceBindingsSha256 ||
            acceptanceRows.some(
              (row: r<SelectableControlAcceptance>) =>
                row.batch_id === handoff.unresolvedBatchId,
            )
          )
            throw new Error("Control acceptance history changed");
          const registry = await trx
            .selectFrom("tenants as tenant")
            .innerJoin(
              "tenant_operations as operation",
              "operation.tenant_id",
              "tenant.tenant_id",
            )
            .selectAll("operation")
            .select([
              "tenant.database_name",
              "tenant.ready",
              "tenant.schema_version",
            ])
            .where("tenant.tenant_id", "=", handoff.tenantId)
            .executeTakeFirst();
          if (
            registry === undefined ||
            registry.database_name !== handoff.ownerDatabaseName ||
            registry.ready !== 1 ||
            registry.schema_version !== 16 ||
            registry.state !== "ready" ||
            sha256(JSON.stringify(registry)) !== handoff.newOwnerRegistryDigest
          )
            throw new Error(
              "Tenant owner registry is not the verified schema 16 record",
            );
          const slot = await trx
            .selectFrom("ingest_worker_slots")
            .selectAll()
            .where("id", "=", oldResource.slotId)
            .executeTakeFirst();
          if (
            slot === undefined ||
            slot.state !== "available" ||
            ingestResourceKey(
              IngestResource.assert({
                slotId: slot.id,
                workerId: slot.worker_id,
                machineId: slot.machine_id,
                volumeId: slot.volume_id,
                resourceGeneration: slot.resource_generation,
              }),
            ) !== handoff.oldResourcePayload ||
            slot.worker_origin !== handoff.oldWorkerOrigin ||
            slot.wss_path !== handoff.oldWssPath ||
            slot.lifecycle_authority_id !== handoff.oldLifecycleAuthorityId ||
            slot.clean_receipt_id !== handoff.oldCleanReceiptId ||
            slot.verified_at !== handoff.oldVerifiedAt ||
            slot.credential_digest !== handoff.oldCredentialDigest
          )
            throw new Error(
              "Available worker slot no longer matches the handoff",
            );
          const reservations = await trx
            .selectFrom("ingest_reservations")
            .select(["id"])
            .where(
              (
                eb: r<ExpressionBuilder<ControlSchema, "ingest_reservations">>,
              ) =>
                eb.or([
                  eb("slot_id", "=", oldResource.slotId),
                  eb("tenant_id", "=", handoff.tenantId),
                ]),
            )
            .where("state", "in", ["active", "reserving", "quarantined"])
            .execute();
          const replacements = await trx
            .selectFrom("ingest_replacements")
            .select(["id"])
            .where(
              (
                eb: r<ExpressionBuilder<ControlSchema, "ingest_replacements">>,
              ) =>
                eb.or([
                  eb("slot_id", "=", oldResource.slotId),
                  eb("tenant_id", "=", handoff.tenantId),
                ]),
            )
            .where("phase", "!=", "complete")
            .execute();
          const duplicate = await trx
            .selectFrom("planned_local_slot_upgrades")
            .select(["upgrade_id"])
            .where(
              (
                eb: r<
                  ExpressionBuilder<
                    ControlSchema,
                    "planned_local_slot_upgrades"
                  >
                >,
              ) =>
                eb.or([
                  eb("run_id", "=", handoff.runId),
                  eb("slot_id", "=", oldResource.slotId),
                ]),
            )
            .executeTakeFirst();
          if (
            reservations.length !== 0 ||
            replacements.length !== 0 ||
            duplicate !== undefined
          )
            throw new Error(
              "Slot has reservation, replacement, or prior upgrade history",
            );
          const updated = await trx
            .updateTable("ingest_worker_slots")
            .set({ state: "quarantined" })
            .where("id", "=", oldResource.slotId)
            .where("state", "=", "available")
            .where("worker_id", "=", oldResource.workerId)
            .where("machine_id", "=", oldResource.machineId)
            .where("volume_id", "=", oldResource.volumeId)
            .where("resource_generation", "=", oldResource.resourceGeneration)
            .where("worker_origin", "=", handoff.oldWorkerOrigin)
            .where("wss_path", "=", handoff.oldWssPath)
            .where(
              "lifecycle_authority_id",
              "=",
              handoff.oldLifecycleAuthorityId,
            )
            .where("clean_receipt_id", "=", handoff.oldCleanReceiptId)
            .where("verified_at", "=", handoff.oldVerifiedAt)
            .where("credential_digest", "=", handoff.oldCredentialDigest)
            .executeTakeFirst();
          if (updated.numUpdatedRows !== 1n)
            throw new Error("Available slot compare-and-set failed");
          await trx
            .insertInto("planned_local_slot_upgrades")
            .values({
              upgrade_id: upgradeId,
              run_id: handoff.runId,
              actor_id: handoff.actorId,
              group_id: handoff.groupId,
              tenant_id: handoff.tenantId,
              owner_database_name: handoff.ownerDatabaseName,
              slot_id: oldResource.slotId,
              phase: "slot_quarantined",
              old_resource_payload: handoff.oldResourcePayload,
              owner_root_path: handoff.ownerRootPath,
              journal_path: handoff.journalPath,
              mode_marker_path: handoff.modeMarkerPath,
              old_worker_origin: handoff.oldWorkerOrigin,
              control_origin: handoff.controlOrigin,
              old_wss_path: handoff.oldWssPath,
              old_lifecycle_authority_id: handoff.oldLifecycleAuthorityId,
              old_clean_receipt_id: handoff.oldCleanReceiptId,
              parent_session_id: handoff.parentSessionId,
              old_credential_digest: handoff.oldCredentialDigest,
              handoff_sha256: handoff.handoffSha256,
              claim_sha256: handoff.claimSha256,
              tls_ca_der_sha256: handoff.tlsCaDerSha256,
              control_tls_leaf_der_sha256: handoff.controlTlsLeafDerSha256,
              worker_tls_leaf_der_sha256: handoff.workerTlsLeafDerSha256,
              journal_prefix_sha256: handoff.journalPrefixSha256,
              mode_marker_sha256: handoff.modeMarkerSha256,
              historical_acceptance_bindings_sha256:
                handoff.historicalControlAcceptanceBindingsSha256,
              unresolved_batch_body_sha256: handoff.unresolvedBatchBodySha256,
              unresolved_batch_evidence_sha256:
                handoff.unresolvedBatchEvidenceSha256,
              old_owner_registry_digest: handoff.oldOwnerRegistryDigest,
              new_owner_registry_digest: handoff.newOwnerRegistryDigest,
              old_verified_at: handoff.oldVerifiedAt,
              parent_exit_code: 0,
              owner_close_completed: 1,
              owner_root_absent: 1,
              journal_device: handoff.journalDevice,
              journal_inode: handoff.journalInode,
              journal_byte_length: handoff.journalByteLength,
              known_calls: handoff.knownCalls,
              unknown_calls: handoff.unknownCalls,
              in_flight_calls: handoff.inFlightCalls,
              remaining_calls: handoff.remainingCalls,
              provider_call_cap: handoff.providerCallCap,
              historical_acceptance_count:
                handoff.historicalControlAcceptanceIds.length,
              historical_acceptance_ids_payload: acceptanceIdsPayload,
              unresolved_batch_id: handoff.unresolvedBatchId,
              created_at: createdAt,
              candidate_resource_payload: null,
              candidate_worker_origin: null,
              candidate_control_origin: null,
              candidate_wss_path: null,
              candidate_lifecycle_authority_id: null,
              candidate_creation_receipt_id: null,
              candidate_clean_receipt_id: null,
              candidate_credential_digest: null,
              candidate_verification_digest: null,
              candidate_verified_at: null,
              published_at: null,
            })
            .execute();
        });
      handoffs.set(upgradeId, structuredClone(handoff));
      return { upgradeId };
    },
    async createAndRecordCandidate(upgradeId: r<string>) {
      const handoff = handoffs.get(upgradeId);
      if (handoff === undefined)
        throw new Error("Planned upgrade is not owned by this coordinator");
      const oldResource = resourceFromPayload(handoff.oldResourcePayload);
      const nextResource = IngestResource.assert({
        slotId: oldResource.slotId,
        workerId: randomUUID().replaceAll("-", ""),
        machineId: randomUUID().replaceAll("-", ""),
        volumeId: randomUUID().replaceAll("-", ""),
        resourceGeneration: oldResource.resourceGeneration + 1,
      });
      const candidate = await owner.startUnreservedSuccessor(nextResource);
      if (
        !isDeepStrictEqual(candidate.resource, nextResource) ||
        candidate.resourcePayload !== ingestResourceKey(nextResource) ||
        candidate.lifecycleAuthorityId === handoff.oldLifecycleAuthorityId ||
        candidate.credentialDigest === handoff.oldCredentialDigest ||
        candidate.controlOrigin !== handoff.controlOrigin ||
        candidate.tlsCaDerSha256 !== handoff.tlsCaDerSha256 ||
        candidate.controlTlsLeafDerSha256 !== handoff.controlTlsLeafDerSha256 ||
        candidate.workerTlsLeafDerSha256 !== handoff.workerTlsLeafDerSha256
      )
        throw new Error(
          "Successor creation identity does not match the handoff",
        );
      await controlDb
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const row = await trx
            .selectFrom("planned_local_slot_upgrades")
            .selectAll()
            .where("upgrade_id", "=", upgradeId)
            .executeTakeFirst();
          if (row?.phase !== "slot_quarantined")
            throw new Error(
              "Planned upgrade is not awaiting candidate creation",
            );
          const updated = await trx
            .updateTable("planned_local_slot_upgrades")
            .set({
              phase: "candidate_created",
              candidate_resource_payload: candidate.resourcePayload,
              candidate_worker_origin: candidate.workerOrigin,
              candidate_control_origin: candidate.controlOrigin,
              candidate_wss_path: candidate.wssPath,
              candidate_lifecycle_authority_id: candidate.lifecycleAuthorityId,
              candidate_creation_receipt_id: candidate.creationReceiptId,
              candidate_credential_digest: candidate.credentialDigest,
            })
            .where("upgrade_id", "=", upgradeId)
            .where("phase", "=", "slot_quarantined")
            .executeTakeFirst();
          if (updated.numUpdatedRows !== 1n)
            throw new Error("Candidate creation phase compare-and-set failed");
        });
      return structuredClone(candidate);
    },
    async verifyCandidate(upgradeId: r<string>) {
      const handoff = handoffs.get(upgradeId);
      if (handoff === undefined)
        throw new Error("Planned upgrade is not owned by this coordinator");
      const row = await controlDb
        .selectFrom("planned_local_slot_upgrades")
        .selectAll()
        .where("upgrade_id", "=", upgradeId)
        .executeTakeFirst();
      if (
        row?.phase !== "candidate_created" ||
        row.candidate_resource_payload === null
      )
        throw new Error(
          "Planned upgrade is not awaiting candidate verification",
        );
      const resource = resourceFromPayload(row.candidate_resource_payload);
      const created: PlannedLocalWorkerCreatedCandidate = {
        resource,
        resourcePayload: row.candidate_resource_payload,
        workerOrigin: row.candidate_worker_origin!,
        wssPath: row.candidate_wss_path!,
        controlOrigin: row.candidate_control_origin!,
        tlsCaDerSha256: handoff.tlsCaDerSha256,
        controlTlsLeafDerSha256: handoff.controlTlsLeafDerSha256,
        workerTlsLeafDerSha256: handoff.workerTlsLeafDerSha256,
        credentialDigest: row.candidate_credential_digest!,
        lifecycleAuthorityId: row.candidate_lifecycle_authority_id!,
        creationReceiptId: row.candidate_creation_receipt_id!,
      };
      const candidate = await owner.verifyUnreservedSuccessor(
        resource,
        created,
      );
      if (
        !isDeepStrictEqual(candidate.resource, resource) ||
        candidate.resourcePayload !== row.candidate_resource_payload ||
        candidate.lifecycleAuthorityId !==
          row.candidate_lifecycle_authority_id ||
        candidate.workerOrigin !== row.candidate_worker_origin ||
        candidate.controlOrigin !== handoff.controlOrigin ||
        candidate.tlsCaDerSha256 !== handoff.tlsCaDerSha256 ||
        candidate.controlTlsLeafDerSha256 !== handoff.controlTlsLeafDerSha256 ||
        candidate.workerTlsLeafDerSha256 !== handoff.workerTlsLeafDerSha256
      )
        throw new Error("Verified candidate identity changed");
      requireDigest(
        candidate.verificationDigest,
        "Candidate verification digest",
      );
      requireDigest(candidate.credentialDigest, "Candidate credential digest");
      canonicalUtc(candidate.verifiedAt, "Candidate verification time");
      requireText(candidate.cleanReceiptId, "Candidate clean receipt");
      await controlDb
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const updated = await trx
            .updateTable("planned_local_slot_upgrades")
            .set({
              phase: "candidate_verified",
              candidate_clean_receipt_id: candidate.cleanReceiptId,
              candidate_verification_digest: candidate.verificationDigest,
              candidate_verified_at: candidate.verifiedAt,
            })
            .where("upgrade_id", "=", upgradeId)
            .where("phase", "=", "candidate_created")
            .where(
              "candidate_resource_payload",
              "=",
              row.candidate_resource_payload,
            )
            .where(
              "candidate_lifecycle_authority_id",
              "=",
              row.candidate_lifecycle_authority_id,
            )
            .executeTakeFirst();
          if (updated.numUpdatedRows !== 1n)
            throw new Error(
              "Candidate verification phase compare-and-set failed",
            );
        });
      return structuredClone(candidate);
    },
    async publish(upgradeId: r<string>) {
      const handoff = handoffs.get(upgradeId);
      if (handoff === undefined)
        throw new Error("Planned upgrade is not owned by this coordinator");
      await controlDb
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const row = await trx
            .selectFrom("planned_local_slot_upgrades")
            .selectAll()
            .where("upgrade_id", "=", upgradeId)
            .executeTakeFirst();
          if (
            row?.phase !== "candidate_verified" ||
            row.candidate_resource_payload === null ||
            row.candidate_clean_receipt_id === null ||
            row.candidate_credential_digest === null ||
            row.candidate_lifecycle_authority_id === null ||
            row.candidate_verified_at === null
          )
            throw new Error("Planned upgrade is not ready for publication");
          const oldResource = resourceFromPayload(row.old_resource_payload);
          const newResource = resourceFromPayload(
            row.candidate_resource_payload,
          );
          const slot = await trx
            .selectFrom("ingest_worker_slots")
            .selectAll()
            .where("id", "=", row.slot_id)
            .executeTakeFirst();
          if (
            slot === undefined ||
            slot.state !== "quarantined" ||
            ingestResourceKey(
              IngestResource.assert({
                slotId: slot.id,
                workerId: slot.worker_id,
                machineId: slot.machine_id,
                volumeId: slot.volume_id,
                resourceGeneration: slot.resource_generation,
              }),
            ) !== row.old_resource_payload ||
            slot.worker_origin !== row.old_worker_origin ||
            slot.wss_path !== row.old_wss_path ||
            slot.lifecycle_authority_id !== row.old_lifecycle_authority_id ||
            slot.credential_digest !== row.old_credential_digest ||
            slot.clean_receipt_id !== row.old_clean_receipt_id ||
            slot.verified_at !== row.old_verified_at ||
            oldResource.slotId !== newResource.slotId ||
            newResource.resourceGeneration !==
              oldResource.resourceGeneration + 1 ||
            row.candidate_lifecycle_authority_id ===
              row.old_lifecycle_authority_id
          )
            throw new Error(
              "Quarantined slot no longer matches verified successor",
            );
          const updated = await trx
            .updateTable("ingest_worker_slots")
            .set({
              worker_id: newResource.workerId,
              machine_id: newResource.machineId,
              volume_id: newResource.volumeId,
              resource_generation: newResource.resourceGeneration,
              worker_origin: row.candidate_worker_origin!,
              wss_path: row.candidate_wss_path!,
              lifecycle_authority_id: row.candidate_lifecycle_authority_id,
              clean_receipt_id: row.candidate_clean_receipt_id,
              verified_at: row.candidate_verified_at,
              credential_digest: row.candidate_credential_digest,
              state: "available",
            })
            .where("id", "=", row.slot_id)
            .where("state", "=", "quarantined")
            .where("worker_id", "=", oldResource.workerId)
            .where("machine_id", "=", oldResource.machineId)
            .where("volume_id", "=", oldResource.volumeId)
            .where("resource_generation", "=", oldResource.resourceGeneration)
            .where("worker_origin", "=", row.old_worker_origin)
            .where("wss_path", "=", row.old_wss_path)
            .where(
              "lifecycle_authority_id",
              "=",
              row.old_lifecycle_authority_id,
            )
            .where("credential_digest", "=", row.old_credential_digest)
            .where("clean_receipt_id", "=", row.old_clean_receipt_id)
            .where("verified_at", "=", row.old_verified_at)
            .executeTakeFirst();
          if (updated.numUpdatedRows !== 1n)
            throw new Error("Successor publication compare-and-set failed");
          const published = await trx
            .updateTable("planned_local_slot_upgrades")
            .set({ phase: "published", published_at: new Date().toISOString() })
            .where("upgrade_id", "=", upgradeId)
            .where("phase", "=", "candidate_verified")
            .executeTakeFirst();
          if (published.numUpdatedRows !== 1n)
            throw new Error(
              "Planned upgrade publication compare-and-set failed",
            );
        });
      handoffs.delete(upgradeId);
    },
  };
}
