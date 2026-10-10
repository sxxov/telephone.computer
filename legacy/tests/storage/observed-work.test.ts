import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  sql,
  type Kysely,
  type KyselyPlugin,
  type PluginTransformQueryArgs,
  type PluginTransformResultArgs,
  type Transaction,
} from "kysely";
import {
  IngestResource,
  ingestResourceKey,
  type IngestScope,
} from "../../../packages/contracts/src/control.js";
import {
  IngestLease,
  type ReceivedMember,
  type StageDeclaration,
  type IngestSocketGrant,
} from "../../../packages/contracts/src/ingest.js";
import {
  canonicalChatKey,
  type SourceMessageRef,
} from "../../../packages/contracts/src/source.js";
import { establishIngestFence } from "../../packages/control/src/tenants.js";
import {
  commitClaimedFirstOriginal,
  freezeFirstOriginalProposal,
  type FirstOriginalInput,
} from "../../packages/storage/src/source-admission.js";
import { commitConditionalSourceChange } from "../../packages/storage/src/source-change.js";
import { firstOriginalIdentity } from "../../packages/storage/src/source-original-identity.js";
import { recordReceivedManifest } from "../../packages/storage/src/received-manifests.js";
import { migrateTenant } from "../../packages/storage/src/migrate.js";
import {
  openTenantDatabase,
  claimTenantIdentity,
  TenantWriter,
  type CommitMemoryInput,
  type CommitNoMemoryInput,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";
import type {
  ObservedAttemptSettlement,
  ReserveClassificationAttemptInput,
  ReserveExtractionAttemptInput,
} from "../../packages/storage/src/observed-work.js";
import type { ReplyabilityClassification } from "@telephone/contracts/suggestions";
import {
  readObservedChatMemoryHeads,
  readKnownAdmittedBatch,
  checkKnownBatchContinuation,
  checkObservedWorkSources,
  readVerifiedExtractionOutcome,
  continuationContextProofDigest,
  type ContinuedObservedFinalization,
  type ObservedWorkTables,
  type FinalizeObservedWorkInput,
  type ObservedFinalProof,
  type ObservedGroupReceipt,
  type ObservedTerminalCandidate,
} from "../../packages/storage/src/observed-work.js";
import type { AcceptedPaidChatTerminal } from "@telephone/contracts/observed-work";
import { observedContextProofSetDigest } from "../../packages/storage/src/observed-context-proof.js";

const dbs: Kysely<TenantSchema>[] = [];
const writers: TenantWriter[] = [];
const dirs: string[] = [];
const tenantId = "tenant-observed-work-a";
const databaseName = "tenant-observed-work-a-db";
const reservationId = "reservation-observed-work-a";
const ownerConnectionId = "owner-observed-work-a";
const chatA = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-a",
} as const;
const chatB = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-b",
} as const;
const resource = IngestResource.assert({
  slotId: "slot-a",
  workerId: "worker-a",
  machineId: "machine-a",
  volumeId: "volume-a",
  resourceGeneration: 1,
});
const originalAt = "2026-10-02T05:00:00.123456789Z";
const observedAt = "2026-10-02T05:01:00.987654321Z";
const contextProof = {
  grantId: "context-grant-a",
  socketId: "context-socket-a",
  callId: "context-call-a",
  ordinal: 1,
  requestDigest: "a".repeat(64),
  resultDigest: "b".repeat(64),
} as const;

afterEach(async () => {
  for (const writer of writers) await writer.close();
  for (const db of dbs) await db.destroy();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  dbs.length = 0;
  writers.length = 0;
  dirs.length = 0;
});

async function fixture() {
  const dir = await makeTempDir("telephone-observed-work-");
  dirs.push(dir);
  const db = await openTenantDatabase(`file:${join(dir, "tenant.db")}`);
  dbs.push(db);
  await migrateTenant(db);
  await claimTenantIdentity(db, tenantId, databaseName);
  const fence = await establishIngestFence(db, {
    tenantId,
    databaseName,
    reservationId,
    resource,
  });
  if (fence.kind !== "claimed")
    throw new Error(`Expected claimed fence, got ${fence.kind}`);
  const claim = await db
    .selectFrom("ingest_fence_claims")
    .select("resource_payload")
    .where("reservation_id", "=", reservationId)
    .executeTakeFirstOrThrow();
  const writer = new TenantWriter(db);
  writers.push(writer);
  return {
    db,
    writer,
    resourcePayload: claim.resource_payload,
    workerFence: fence.workerFence,
  };
}

function deferredContinuationInsert(
  db: r<Kysely<TenantSchema>>,
  table: string,
): {
  plugin: KyselyPlugin;
  reached: Promise<void>;
  release: () => void;
} {
  let resolveReached: (() => void) | undefined;
  let releaseResult: (() => void) | undefined;
  const reached = new Promise<void>((resolve: r<() => void>) => {
    resolveReached = resolve;
  });
  const resultGate = new Promise<void>((resolve: r<() => void>) => {
    releaseResult = resolve;
  });
  const gatedInserts = new Set<PluginTransformResultArgs["queryId"]>();
  const plugin: KyselyPlugin = {
    transformQuery(args: re<PluginTransformQueryArgs>) {
      const query = db.getExecutor().compileQuery(args.node, args.queryId);
      if (query.sql.includes(`insert into "${table}"`))
        gatedInserts.add(args.queryId);
      return args.node;
    },
    async transformResult(args: re<PluginTransformResultArgs>) {
      if (gatedInserts.delete(args.queryId)) {
        resolveReached?.();
        await resultGate;
      }
      return args.result;
    },
  };
  return {
    plugin,
    reached,
    release: () => releaseResult?.(),
  };
}

function replaceWriterDatabase(
  f: wr<Awaited<ReturnType<typeof fixture>>>,
  db: wr<Kysely<TenantSchema>>,
): TenantWriter {
  const index = writers.indexOf(f.writer);
  if (index < 0) throw new Error("Expected fixture writer to be registered");
  writers.splice(index, 1);
  const writer = new TenantWriter(db);
  writers.push(writer);
  return writer;
}

async function continuationHistory(
  db: r<Kysely<TenantSchema>>,
): Promise<unknown[]> {
  return Promise.all(
    continuationHistoryTables.map(
      (table: r<(typeof continuationHistoryTables)[number]>) =>
        sql`SELECT * FROM ${sql.table(table)} ORDER BY rowid`.execute(db),
    ),
  );
}

async function preparedKnownContinuation(batchId: string, priorHeadCount = 0) {
  const f = await fixture();
  const prepared = await prepareFinalization(f, batchId, false, priorHeadCount);
  const saved = await advanceContinuationFence(f, prepared);
  return { f, prepared, saved };
}

async function preparedContinuationPublication(
  batchId: string,
  priorHeadCount = 0,
) {
  const known = await preparedKnownContinuation(batchId, priorHeadCount);
  expect(
    await known.f.writer.recordKnownBatchContinuation(
      known.saved.input,
      known.prepared.grant.scope,
      () => true,
    ),
  ).toEqual({ kind: "recorded" });
  expect(
    await known.f.writer.recordBatchContinuationSocket(
      continuationId,
      known.saved.grant,
      known.saved.lease,
      "2026-10-03T00:00:00.000Z",
      () => true,
    ),
  ).toEqual({ kind: "recorded" });
  const proof = continuationProofFor(known.saved);
  expect(
    await known.f.writer.recordContinuationContextProof(
      proof,
      known.saved.grant,
      () => true,
    ),
  ).toEqual({ kind: "recorded" });
  return {
    ...known,
    input: {
      ...known.prepared.input,
      workerFence: known.saved.grant.workerFence,
    },
    proof,
    continuation: {
      continuationId,
      contextProofDigest: proof.proof_digest,
      continuationProofDigest: "f".repeat(64),
      grant: known.saved.grant,
    } satisfies ContinuedObservedFinalization,
  };
}

async function expectExpiredContinuationInsert(
  f: wr<Awaited<ReturnType<typeof fixture>>>,
  table: string,
  record: r<
    (writer: wr<TenantWriter>, current: r<() => boolean>) => Promise<unknown>
  >,
): Promise<void> {
  const before = await continuationHistory(f.db);
  const gate = deferredContinuationInsert(f.db, table);
  const writer = replaceWriterDatabase(f, f.db.withPlugin(gate.plugin));
  let current = true;
  const pending = record(writer, () => current);
  await gate.reached;
  current = false;
  gate.release();
  await expect(pending).rejects.toThrow("Continuation execution expired");
  expect(await continuationHistory(f.db)).toEqual(before);
}

function local(device: "a" | "b"): string {
  return device === "a"
    ? "0123456789abcdef0123456789abcdef0123456789abcdef"
    : "abcdef0123456789abcdef0123456789abcdef0123456789";
}

function grantFor(
  device: "a" | "b",
  batchId: string,
  chat: r<IngestScope["chat"]>,
): IngestSocketGrant {
  const connectionId = local(device);
  return {
    scope: {
      actorId: tenantId,
      sessionId: `session-${device}`,
      registrationId: `registration-${device}`,
      sourceLinkId: `link-${device}`,
      ownerConnectionId,
      connectionId,
      connectionGeneration: local(device === "a" ? "b" : "a"),
      linkEpoch: local(device === "a" ? "b" : "a"),
      groupId: "group-a",
      chat,
      accessRevision: 1,
      ruleRevision: 1,
      assignmentId: "assignment-a",
      assignmentEpoch: 1,
    },
    resource,
    reservationId,
    reservationUntil: "2026-10-03T05:00:00.000Z",
    workerFence: 1,
    grantId: `grant-${batchId}`,
    socketId: `socket-${batchId}`,
    socketUntil: "2026-10-02T06:00:00.000Z",
  };
}

async function received(
  f: wr<Awaited<ReturnType<typeof fixture>>>,
  args: r<{
    batchId: string;
    device: "a" | "b";
    members?: ReceivedMember[];
    chat?: IngestScope["chat"];
  }>,
): Promise<{ grant: IngestSocketGrant; input: FirstOriginalInput }> {
  const batchId = args.batchId;
  const chat = args.chat ?? chatA;
  const grant = grantFor(args.device, batchId, chat);
  const members = args.members ?? [
    {
      kind: "message",
      sequence: "1",
      eventId: `event-${batchId}`,
      observedAt,
      source: { chat, messageId: "message-a", partId: "part-a" },
      sourceTimestamp: originalAt,
      originalMessageAt: originalAt,
    },
  ];
  const digest = createHash("sha256").update(batchId).digest("hex");
  const windowAfter = String(BigInt(members[0]?.sequence ?? "1") - 1n);
  const windowThrough = members[members.length - 1]?.sequence ?? "1";
  const declaration: StageDeclaration = {
    version: 1,
    kind: "declare",
    operationId: `stage-op-${batchId}`,
    batchId,
    leaseId: `lease-${batchId}`,
    leaseGeneration: 0,
    scopeId: "1",
    windowId: "1",
    windowAfter,
    windowThrough,
    windowIdentityDigest: digest,
    subsetAfter: windowAfter,
    subsetThrough: windowThrough,
    encoderVersion: 1,
    bodySha256: digest,
    bodyBytes: 512,
    observationCount: members.length,
  };
  const claimId = `stage-claim-${batchId}`;
  const recorded = await recordReceivedManifest(f.db, {
    tenantId,
    databaseName,
    reservationId,
    resourcePayload: f.resourcePayload,
    workerFence: f.workerFence,
    claimId,
    grant,
    declaration,
    members,
  });
  if (recorded.kind !== "recorded" && recorded.kind !== "duplicate")
    throw new Error(`Could not record: ${recorded.kind}`);
  return {
    grant,
    input: {
      databaseName,
      grant,
      reservationId,
      grantId: grant.grantId,
      socketId: grant.socketId,
      claimId,
      batchId,
      memberIndex: 0,
      digestVersion: 1,
      semanticDigest: "e".repeat(64),
    },
  };
}

async function admit(
  db: wr<Kysely<TenantSchema>>,
  input: r<FirstOriginalInput>,
) {
  const frozen = await freezeFirstOriginalProposal(db, input);
  if (frozen.kind !== "frozen")
    throw new Error(`Expected frozen, got ${frozen.kind}`);
  const committed = await commitClaimedFirstOriginal(db, frozen);
  if (committed.kind !== "committed" && committed.kind !== "referenced_replay")
    throw new Error(`Expected committed source, got ${committed.kind}`);
  return frozen;
}

async function seedPriorHeads(
  f: wr<Awaited<ReturnType<typeof fixture>>>,
  sourceRefId: string,
  count: number,
  contentLength = 32,
  startIndex = 0,
  chat: r<IngestScope["chat"]> = chatA,
): Promise<void> {
  for (let offset = 0; offset < count; offset++) {
    const index = startIndex + offset;
    const id = `prior-memory-${String(index).padStart(3, "0")}`;
    await f.db
      .insertInto("memory_events")
      .values({
        id,
        connection_id: ownerConnectionId,
        network: chat.network,
        account_id: chat.accountId,
        realm_id: null,
        conversation_id: chat.conversationId,
        content: "x".repeat(contentLength),
        recorded_at: "2026-10-02T05:02:00.000Z",
        source_start_at: "2026-10-02T00:00:00.000Z",
        source_end_at: "2026-10-03T00:00:00.000Z",
        extraction_version: "extract-v1",
      })
      .execute();
    await f.db.insertInto("memory_active").values({ memory_id: id }).execute();
    await f.db
      .insertInto("memory_citations")
      .values({ memory_id: id, source_ref_id: sourceRefId })
      .execute();
    const calendarId = `prior-calendar-${String(index).padStart(3, "0")}`;
    await f.db
      .insertInto("calendar_entries")
      .values({
        id: calendarId,
        memory_id: id,
        previous_entry_id: null,
        connection_id: ownerConnectionId,
        chat_key: canonicalChatKey(chat),
        recorded_at: "2026-10-02T05:02:00.000Z",
        kind: "date",
        from_at: null,
        to_at: null,
        from_date: "2026-10-02",
        to_date: "2026-10-03",
        time_zone: null,
        time_zone_source_ref_id: null,
      })
      .execute();
  }
}

async function admitCaptured(
  f: wr<Awaited<ReturnType<typeof fixture>>>,
  batchId: string,
  device: "a" | "b" = "a",
  chat: r<IngestScope["chat"]> = chatA,
) {
  const captured = await received(f, { batchId, device, chat });
  const frozen = await freezeFirstOriginalProposal(f.db, captured.input);
  if (frozen.kind !== "frozen")
    throw new Error(`Expected proposal, got ${frozen.kind}`);
  const result = await commitClaimedFirstOriginal(f.db, frozen);
  if (result.kind !== "committed" && result.kind !== "referenced_replay")
    throw new Error(`Expected admitted source, got ${result.kind}`);
  return {
    grant: captured.grant,
    sourceRefId: frozen.proposal.source_ref_id,
    input: captured.input,
  };
}

async function admitAllMembers(
  f: wr<Awaited<ReturnType<typeof fixture>>>,
  batch: r<Awaited<ReturnType<typeof received>>>,
  memberCount: number,
): Promise<FirstOriginalInput[]> {
  const inputs: FirstOriginalInput[] = [];
  for (let memberIndex = 0; memberIndex < memberCount; memberIndex += 1) {
    const input = {
      ...batch.input,
      memberIndex,
      semanticDigest: createHash("sha256")
        .update(`${batch.input.batchId}:${memberIndex}`)
        .digest("hex"),
    };
    await admit(f.db, input);
    inputs.push(input);
  }
  return inputs;
}

function contextProofForMember(memberIndex: number) {
  return {
    ...contextProof,
    callId: `context-call-member-${memberIndex}`,
    ordinal: memberIndex + 1,
    requestDigest: createHash("sha256")
      .update(`request:${memberIndex}`)
      .digest("hex"),
    resultDigest: createHash("sha256")
      .update(`result:${memberIndex}`)
      .digest("hex"),
  };
}

async function receiveTwoMemberSameDay(
  f: wr<Awaited<ReturnType<typeof fixture>>>,
  batchId: string,
  secondOriginalAt = originalAt,
) {
  const chat = {
    network: "whatsapp",
    accountId: "account-a",
    conversationId: "chat-a",
  } as const;
  const members: ReceivedMember[] = [
    {
      kind: "message",
      sequence: "1",
      eventId: `event-${batchId}-a`,
      observedAt,
      source: {
        chat,
        messageId: `message-${batchId}-a`,
        partId: `part-${batchId}-a`,
      },
      sourceTimestamp: originalAt,
      originalMessageAt: originalAt,
    },
    {
      kind: "message",
      sequence: "2",
      eventId: `event-${batchId}-b`,
      observedAt,
      source: {
        chat,
        messageId: `message-${batchId}-b`,
        partId: `part-${batchId}-b`,
      },
      sourceTimestamp: secondOriginalAt,
      originalMessageAt: secondOriginalAt,
    },
  ];
  const batch = await received(f, { batchId, device: "a", members });
  const inputs = await admitAllMembers(f, batch, members.length);
  return { batch, inputs, members };
}

async function prepareFinalization(
  f: wr<Awaited<ReturnType<typeof fixture>>>,
  batchId: string,
  replyable: boolean,
  priorHeadCount = 0,
): Promise<{
  input: FinalizeObservedWorkInput;
  workKey: string;
  groupReceipt: ObservedGroupReceipt;
  grant: IngestSocketGrant;
}> {
  const admitted = await admitCaptured(f, batchId);
  if (priorHeadCount > 0)
    await seedPriorHeads(f, admitted.sourceRefId, priorHeadCount);
  const resolved = await f.writer.resolveOrSealRequiredWork(
    resolveInput(f, batchId, admitted.grant.scope),
  );
  if (resolved.kind !== "new_sealed")
    throw new Error(`Expected finalization seal, got ${resolved.kind}`);
  const extraction = await f.writer.reserveExtractionAttempt(
    extractionAttempt(resolved.work.work_key),
  );
  if (extraction.kind !== "reserved")
    throw new Error(`Expected extraction attempt, got ${extraction.kind}`);
  expect(
    await f.writer.settleExtractionAttempt(
      settlement(extraction.attemptId, resolved.work.work_key, "no_candidate", {
        kind: "known",
        inputTokens: 2,
        outputTokens: 1,
        totalTokens: 3,
      }),
    ),
  ).toBe("settled");
  const parent = await f.db
    .selectFrom("source_parent_heads")
    .select("original_message_at")
    .executeTakeFirstOrThrow();
  if (parent.original_message_at === null)
    throw new Error("Expected source timestamp");
  const noMemory = noMemoryOutcomeInput(
    resolved.work.work_key,
    resolved.sourceRefId,
    parent.original_message_at,
  );
  expect(
    await f.writer.commitNoMemoryOutcome(noMemory, {
      workKey: resolved.work.work_key,
      attemptId: extraction.attemptId,
      parsedResultDigest: "a".repeat(64),
    }),
  ).toMatchObject({ kind: "committed" });
  const digest = "b".repeat(64);
  const revision = `class-${batchId}`;
  const classAttempt = await f.writer.reserveClassificationAttempt({
    ...extractionAttempt(resolved.work.work_key, digest),
    sourceRefId: resolved.sourceRefId,
    classificationRevision: revision,
  });
  if (classAttempt.kind !== "reserved")
    throw new Error(
      `Expected classification attempt, got ${classAttempt.kind}`,
    );
  expect(
    await f.writer.settleClassificationAttempt(
      settlement(
        classAttempt.attemptId,
        resolved.work.work_key,
        "ready",
        { kind: "known", inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        digest,
      ),
    ),
  ).toBe("settled");
  const classification: ReplyabilityClassification = {
    sourceRefId: resolved.sourceRefId,
    classificationRevision: revision,
    replyable,
  };
  const receipt = await f.writer.recordClassificationReceipt(
    { tenantId, workerFence: 1 },
    {
      workKey: resolved.work.work_key,
      attemptId: classAttempt.attemptId,
      inputDigest: digest,
      modelRevision: "gpt-6-luna-v1",
      promptRevision: "prompt-v1",
    },
    classification,
  );
  if (receipt.kind !== "recorded")
    throw new Error(`Expected classification receipt, got ${receipt.kind}`);
  const heads = await readObservedChatMemoryHeads(f.db, [
    admitted.grant.scope.chat,
  ]);
  if (heads === null) throw new Error("Expected bounded chat memory heads");
  return {
    input: {
      tenantId,
      databaseName,
      batchId,
      memberIndex: 0,
      workKey: resolved.work.work_key,
      workerFence: 1,
      classificationReceiptId: receipt.receiptId,
      heads,
    },
    workKey: resolved.work.work_key,
    grant: admitted.grant,
    groupReceipt: {
      kind: "group_receipt",
      receiptId: "c".repeat(64),
      attemptId: "d".repeat(64),
      disposition: replyable ? "published" : "no_suggestion",
      resultDigest: "e".repeat(64),
    },
  };
}

const continuationResource = IngestResource.assert({
  slotId: "slot-b",
  workerId: "worker-b",
  machineId: "machine-b",
  volumeId: "volume-b",
  resourceGeneration: 2,
});
const continuationReservationId = "reservation-observed-work-b";
const continuationId = "9".repeat(64);
const knownWorkHistoryTables = [
  "received_batches",
  "received_batch_members",
  "received_stage_attempts",
  "observed_snapshots",
  "observed_snapshot_members",
  "observed_snapshot_admitted_sources",
  "snapshot_work_uses",
  "extraction_attempts",
  "extraction_outcomes",
  "classification_attempts",
  "classification_receipts",
  "processing_receipts",
] as const;
const continuationHistoryTables = [
  ...knownWorkHistoryTables,
  "received_batch_continuations",
  "received_batch_continuation_sockets",
  "received_batch_continuation_context_proofs",
  "observation_terminals",
  "batch_terminals",
] as const;

interface KnownContinuationFixture {
  prepared: r<Awaited<ReturnType<typeof prepareFinalization>>>;
  input: ObservedWorkTables["received_batch_continuations"];
  grant: IngestSocketGrant;
  lease: IngestLease;
  semanticDigest: string;
}

function originalScopeDigest(batchScopePayload: string): string {
  return createHash("sha256")
    .update("telephone.continuation-original-scope.v1")
    .update("\0")
    .update(JSON.stringify([batchScopePayload]), "utf8")
    .digest("hex");
}

type TestDigestValue =
  string | number | boolean | null | readonly TestDigestValue[];

function digestForTest(
  domain: string,
  tuple: r<readonly TestDigestValue[]>,
): string {
  return createHash("sha256")
    .update(domain)
    .update("\0")
    .update(JSON.stringify(tuple), "utf8")
    .digest("hex");
}

async function advanceContinuationFence(
  f: wr<Awaited<ReturnType<typeof fixture>>>,
  prepared: r<Awaited<ReturnType<typeof prepareFinalization>>>,
): Promise<KnownContinuationFixture> {
  const terminal = await f.writer.terminalizeIngestFence({
    tenantId,
    databaseName,
    reservationId,
    resource,
    workerFence: f.workerFence,
    terminalizedAt: "2026-10-03T00:00:00.000Z",
  });
  expect(terminal).toMatchObject({
    kind: "terminal",
    generation: f.workerFence,
  });
  const fresh = await f.writer.establishIngestFence({
    tenantId,
    databaseName,
    reservationId: continuationReservationId,
    resource: continuationResource,
  });
  if (fresh.kind !== "claimed")
    throw new Error(`Expected fresh ingest fence, got ${fresh.kind}`);

  const batch = await f.db
    .selectFrom("received_batches")
    .selectAll()
    .where("batch_id", "=", prepared.input.batchId)
    .executeTakeFirstOrThrow();
  const use = await f.db
    .selectFrom("snapshot_work_uses")
    .selectAll()
    .where("batch_id", "=", prepared.input.batchId)
    .where("member_index", "=", 0)
    .executeTakeFirstOrThrow();
  const snapshot = await f.db
    .selectFrom("observed_snapshots")
    .selectAll()
    .where("snapshot_id", "=", use.snapshot_id)
    .executeTakeFirstOrThrow();
  const admitted = await f.db
    .selectFrom("observed_snapshot_admitted_sources")
    .select("semantic_digest")
    .where("snapshot_id", "=", snapshot.snapshot_id)
    .where("ordinal", "=", 0)
    .executeTakeFirstOrThrow();
  const extraction = await f.db
    .selectFrom("extraction_outcomes")
    .select("processing_receipt_id")
    .where("work_key", "=", prepared.workKey)
    .executeTakeFirstOrThrow();
  const originalScope = prepared.grant.scope;
  const input: ObservedWorkTables["received_batch_continuations"] = {
    continuation_id: continuationId,
    tenant_id: tenantId,
    database_name: databaseName,
    batch_id: batch.batch_id,
    reservation_id: batch.reservation_id,
    resource_payload: batch.resource_payload,
    original_worker_fence: batch.worker_fence,
    execution_reservation_id: continuationReservationId,
    execution_resource_payload: ingestResourceKey(continuationResource),
    execution_worker_fence: fresh.workerFence,
    original_scope_digest: originalScopeDigest(batch.scope_payload),
    window_identity_digest: batch.window_identity_digest,
    body_sha256: batch.body_sha256,
    member_digest: snapshot.member_digest,
    snapshot_id: snapshot.snapshot_id,
    member_index: 0,
    work_key: use.work_key,
    extraction_receipt_id: extraction.processing_receipt_id,
    classification_receipt_id: prepared.input.classificationReceiptId,
    actor_id: originalScope.actorId,
    group_id: originalScope.groupId,
    assignment_id: originalScope.assignmentId,
    assignment_epoch: originalScope.assignmentEpoch,
    access_revision: originalScope.accessRevision,
    rule_revision: originalScope.ruleRevision,
    source_cache_revision: 0,
    created_at: "2026-10-03T00:00:00.000Z",
  };
  const grant: IngestSocketGrant = {
    ...prepared.grant,
    scope: { ...originalScope, sessionId: "session-fresh" },
    resource: continuationResource,
    reservationId: continuationReservationId,
    workerFence: fresh.workerFence,
    grantId: "grant-fresh",
    socketId: "socket-fresh",
  };
  return {
    prepared,
    input,
    grant,
    semanticDigest: admitted.semantic_digest,
    lease: IngestLease.assert({
      leaseId: "lease-fresh",
      generation: 1,
      remainingMs: 5_000,
    }),
  };
}

function continuationProofFor(
  saved: r<KnownContinuationFixture>,
): ObservedWorkTables["received_batch_continuation_context_proofs"] {
  const proof: ObservedWorkTables["received_batch_continuation_context_proofs"] =
    {
      continuation_id: saved.input.continuation_id,
      tenant_id: saved.input.tenant_id,
      database_name: saved.input.database_name,
      batch_id: saved.input.batch_id,
      member_index: saved.input.member_index,
      snapshot_id: saved.input.snapshot_id,
      work_key: saved.input.work_key,
      grant_id: saved.grant.grantId,
      socket_id: saved.grant.socketId,
      call_id: "context-call-fresh",
      ordinal: 1,
      request_digest: "a".repeat(64),
      result_digest: "b".repeat(64),
      semantic_digest: saved.semanticDigest,
      found_row_digest: "c".repeat(64),
      proof_digest: "0".repeat(64),
      created_at: "2026-10-03T00:00:00.000Z",
    };
  return { ...proof, proof_digest: continuationContextProofDigest(proof) };
}

test("known admitted continuation records an exact fresh chain without changing saved work", async () => {
  const f = await fixture();
  const prepared = await prepareFinalization(
    f,
    "batch-known-continuation",
    false,
  );
  const saved = await advanceContinuationFence(f, prepared);
  const before = await Promise.all(
    knownWorkHistoryTables.map(
      (table: r<(typeof knownWorkHistoryTables)[number]>) =>
        sql`SELECT * FROM ${sql.table(table)} ORDER BY rowid`.execute(f.db),
    ),
  );

  expect(
    await f.db
      .transaction()
      .execute((trx: wr<Transaction<TenantSchema>>) =>
        checkObservedWorkSources(
          trx,
          prepared.workKey,
          saved.grant.workerFence,
        ),
      ),
  ).toBe(true);
  expect(
    await f.db
      .transaction()
      .execute((trx: wr<Transaction<TenantSchema>>) =>
        readVerifiedExtractionOutcome(trx, prepared.workKey),
      ),
  ).toMatchObject({ kind: "complete" });

  const known = await f.db
    .transaction()
    .execute((trx: wr<Transaction<TenantSchema>>) =>
      readKnownAdmittedBatch(
        trx,
        tenantId,
        databaseName,
        prepared.input.batchId,
        saved.grant.workerFence,
      ),
    );
  expect(known).toMatchObject({
    batch: { batch_id: prepared.input.batchId, worker_fence: f.workerFence },
    use: { work_key: prepared.workKey },
    extractionReceiptId: saved.input.extraction_receipt_id,
    classification: { receipt_id: saved.input.classification_receipt_id },
    semanticDigest: saved.semanticDigest,
  });
  expect(
    await f.db
      .transaction()
      .execute((trx: wr<Transaction<TenantSchema>>) =>
        readKnownAdmittedBatch(
          trx,
          tenantId,
          databaseName,
          prepared.input.batchId,
          f.workerFence,
        ),
      ),
  ).toBeNull();

  const mismatches: ObservedWorkTables["received_batch_continuations"][] = [
    { ...saved.input, tenant_id: "tenant-other" },
    { ...saved.input, group_id: "group-other" },
    { ...saved.input, work_key: "f".repeat(64) },
    { ...saved.input, extraction_receipt_id: "0".repeat(64) },
    { ...saved.input, classification_receipt_id: "1".repeat(64) },
    { ...saved.input, execution_worker_fence: saved.grant.workerFence + 1 },
  ];
  for (const mismatch of mismatches) {
    expect(
      await f.writer.recordKnownBatchContinuation(
        mismatch,
        prepared.grant.scope,
        () => true,
      ),
    ).toEqual({ kind: "conflict" });
  }

  expect(
    await f.writer.recordKnownBatchContinuation(
      saved.input,
      prepared.grant.scope,
      () => true,
    ),
  ).toEqual({ kind: "recorded" });
  expect(
    await f.writer.recordKnownBatchContinuation(
      saved.input,
      prepared.grant.scope,
      () => true,
    ),
  ).toEqual({ kind: "duplicate" });
  expect(
    await f.db
      .transaction()
      .execute((trx: wr<Transaction<TenantSchema>>) =>
        checkKnownBatchContinuation(trx, continuationId, saved.grant),
      ),
  ).toMatchObject({
    link: saved.input,
    known: { semanticDigest: saved.semanticDigest },
  });
  expect(
    await f.db.transaction().execute((trx: wr<Transaction<TenantSchema>>) =>
      checkKnownBatchContinuation(trx, continuationId, {
        ...saved.grant,
        scope: { ...saved.grant.scope, groupId: "group-other" },
      }),
    ),
  ).toBeNull();

  expect(
    await f.writer.recordBatchContinuationSocket(
      continuationId,
      saved.grant,
      saved.lease,
      "2026-10-03T00:00:00.000Z",
      () => true,
    ),
  ).toEqual({ kind: "recorded" });
  expect(
    await f.writer.recordBatchContinuationSocket(
      continuationId,
      saved.grant,
      saved.lease,
      "2026-10-03T00:00:00.000Z",
      () => true,
    ),
  ).toEqual({ kind: "duplicate" });
  expect(
    await f.writer.recordBatchContinuationSocket(
      continuationId,
      { ...saved.grant, socketId: "socket-other" },
      saved.lease,
      "2026-10-03T00:00:00.000Z",
      () => true,
    ),
  ).toEqual({ kind: "conflict" });

  const proof = continuationProofFor(saved);
  expect(
    await f.writer.recordContinuationContextProof(
      proof,
      saved.grant,
      () => true,
    ),
  ).toEqual({
    kind: "recorded",
  });
  expect(
    await f.writer.recordContinuationContextProof(
      proof,
      saved.grant,
      () => true,
    ),
  ).toEqual({
    kind: "duplicate",
  });
  const alteredProof = {
    ...proof,
    result_digest: "d".repeat(64),
    proof_digest: "0".repeat(64),
  };
  expect(
    await f.writer.recordContinuationContextProof(
      alteredProof,
      saved.grant,
      () => true,
    ),
  ).toEqual({ kind: "conflict" });

  expect(
    await Promise.all(
      knownWorkHistoryTables.map(
        (table: r<(typeof knownWorkHistoryTables)[number]>) =>
          sql`SELECT * FROM ${sql.table(table)} ORDER BY rowid`.execute(f.db),
      ),
    ),
  ).toEqual(before);
  expect(
    await f.db.selectFrom("received_batch_continuations").selectAll().execute(),
  ).toEqual([saved.input]);
});

test("expired known continuation insert rolls back its transaction", async () => {
  const { f, prepared, saved } = await preparedKnownContinuation(
    "batch-expired-continuation-link",
  );
  await expectExpiredContinuationInsert(
    f,
    "received_batch_continuations",
    (writer: wr<TenantWriter>, current: r<() => boolean>) =>
      writer.recordKnownBatchContinuation(
        saved.input,
        prepared.grant.scope,
        current,
      ),
  );
  expect(
    await f.db.selectFrom("received_batch_continuations").selectAll().execute(),
  ).toEqual([]);
});

test("expired continuation socket insert rolls back its transaction", async () => {
  const { f, prepared, saved } = await preparedKnownContinuation(
    "batch-expired-continuation-socket",
  );
  expect(
    await f.writer.recordKnownBatchContinuation(
      saved.input,
      prepared.grant.scope,
      () => true,
    ),
  ).toEqual({ kind: "recorded" });
  await expectExpiredContinuationInsert(
    f,
    "received_batch_continuation_sockets",
    (writer: wr<TenantWriter>, current: r<() => boolean>) =>
      writer.recordBatchContinuationSocket(
        continuationId,
        saved.grant,
        saved.lease,
        "2026-10-03T00:00:00.000Z",
        current,
      ),
  );
  expect(
    await f.db
      .selectFrom("received_batch_continuation_sockets")
      .selectAll()
      .execute(),
  ).toEqual([]);
  expect(
    await f.db.selectFrom("received_batch_continuations").selectAll().execute(),
  ).toEqual([saved.input]);
});

test("expired continuation context proof insert rolls back its transaction", async () => {
  const { f, prepared, saved } = await preparedKnownContinuation(
    "batch-expired-continuation-proof",
  );
  expect(
    await f.writer.recordKnownBatchContinuation(
      saved.input,
      prepared.grant.scope,
      () => true,
    ),
  ).toEqual({ kind: "recorded" });
  expect(
    await f.writer.recordBatchContinuationSocket(
      continuationId,
      saved.grant,
      saved.lease,
      "2026-10-03T00:00:00.000Z",
      () => true,
    ),
  ).toEqual({ kind: "recorded" });
  const proof = continuationProofFor(saved);
  await expectExpiredContinuationInsert(
    f,
    "received_batch_continuation_context_proofs",
    (writer: wr<TenantWriter>, current: r<() => boolean>) =>
      writer.recordContinuationContextProof(proof, saved.grant, current),
  );
  expect(
    await f.db
      .selectFrom("received_batch_continuation_context_proofs")
      .selectAll()
      .execute(),
  ).toEqual([]);
  expect(
    await f.db
      .selectFrom("received_batch_continuation_sockets")
      .selectAll()
      .execute(),
  ).toHaveLength(1);
});

test("queued continuation proof rejects expiry before its transaction begins", async () => {
  const { f, prepared, saved } = await preparedKnownContinuation(
    "batch-queued-continuation-proof",
  );
  expect(
    await f.writer.recordKnownBatchContinuation(
      saved.input,
      prepared.grant.scope,
      () => true,
    ),
  ).toEqual({ kind: "recorded" });
  const gate = deferredContinuationInsert(
    f.db,
    "received_batch_continuation_sockets",
  );
  const writer = replaceWriterDatabase(f, f.db.withPlugin(gate.plugin));
  const socket = writer.recordBatchContinuationSocket(
    continuationId,
    saved.grant,
    saved.lease,
    "2026-10-03T00:00:00.000Z",
    () => true,
  );
  await gate.reached;
  let queuedCurrent = true;
  const proof = writer.recordContinuationContextProof(
    continuationProofFor(saved),
    saved.grant,
    () => queuedCurrent,
  );
  queuedCurrent = false;
  gate.release();

  expect(await socket).toEqual({ kind: "recorded" });
  expect(await proof).toEqual({ kind: "conflict" });
  expect(
    await f.db
      .selectFrom("received_batch_continuation_sockets")
      .selectAll()
      .execute(),
  ).toHaveLength(1);
  expect(
    await f.db
      .selectFrom("received_batch_continuation_context_proofs")
      .selectAll()
      .execute(),
  ).toEqual([]);
});

test("continuation publication holds source authority while its callback is pending", async () => {
  const saved = await preparedContinuationPublication(
    "batch-continuation-publication-lock",
    1,
  );
  expect(saved.input.heads[0]?.memories).toHaveLength(1);
  let enteredCallback: (() => void) | undefined;
  let releaseCallback: (() => void) | undefined;
  const callbackEntered = new Promise<void>((resolve: r<() => void>) => {
    enteredCallback = resolve;
  });
  const callbackGate = new Promise<void>((resolve: r<() => void>) => {
    releaseCallback = resolve;
  });
  const publication = saved.f.writer.publishContinuationSuggestion(
    saved.input,
    saved.continuation.continuationId,
    saved.continuation.contextProofDigest,
    saved.continuation.grant,
    () => true,
    async (proof: r<ObservedFinalProof>) => {
      expect(proof).toMatchObject({
        workKey: saved.prepared.workKey,
        snapshotId: saved.saved.input.snapshot_id,
      });
      enteredCallback?.();
      await callbackGate;
      return { kind: "pending" };
    },
  );
  await callbackEntered;
  let sourceMutationFinished = false;
  const sourceMutation = saved.f.writer.commitSourceChange({
    kind: "delete_message",
    operationId: "delete-after-continuation-publication",
    tenantId,
    connectionId: ownerConnectionId,
    workerFence: saved.saved.grant.workerFence,
    source: { chat: saved.saved.grant.scope.chat, messageId: "message-a" },
    expectedParentGeneration: 1,
    observedAt,
  });
  const sourceMutationComplete = sourceMutation.then(() => {
    sourceMutationFinished = true;
  });
  await Promise.resolve();
  expect(sourceMutationFinished).toBe(false);
  releaseCallback?.();
  expect(await publication).toEqual({ kind: "pending" });
  await sourceMutationComplete;
  expect(await sourceMutation).toMatchObject({ kind: "committed" });
  expect(
    await saved.f.db
      .selectFrom("observation_terminals")
      .where("batch_id", "=", saved.input.batchId)
      .selectAll()
      .execute(),
  ).toEqual([]);
  expect(
    await saved.f.db
      .selectFrom("batch_terminals")
      .where("batch_id", "=", saved.input.batchId)
      .selectAll()
      .execute(),
  ).toEqual([]);
});

test("continuation publication rolls back late expiry and skips a queued expired callback", async () => {
  const saved = await preparedContinuationPublication(
    "batch-continuation-publication-late-expiry",
  );
  const before = await continuationHistory(saved.f.db);
  let enteredCallback: (() => void) | undefined;
  let releaseCallback: (() => void) | undefined;
  const callbackEntered = new Promise<void>((resolve: r<() => void>) => {
    enteredCallback = resolve;
  });
  const callbackGate = new Promise<void>((resolve: r<() => void>) => {
    releaseCallback = resolve;
  });
  let current = true;
  let firstPublishCalls = 0;
  const first = saved.f.writer.publishContinuationSuggestion(
    saved.input,
    saved.continuation.continuationId,
    saved.continuation.contextProofDigest,
    saved.continuation.grant,
    () => current,
    async () => {
      firstPublishCalls++;
      enteredCallback?.();
      await callbackGate;
      return saved.prepared.groupReceipt;
    },
  );
  await callbackEntered;
  let queuedCurrent = true;
  let queuedPublishCalls = 0;
  const queued = saved.f.writer.publishContinuationSuggestion(
    saved.input,
    saved.continuation.continuationId,
    saved.continuation.contextProofDigest,
    saved.continuation.grant,
    () => queuedCurrent,
    async () => {
      queuedPublishCalls++;
      return saved.prepared.groupReceipt;
    },
  );
  current = false;
  queuedCurrent = false;
  releaseCallback?.();

  await expect(first).rejects.toThrow("Continuation execution expired");
  expect(await queued).toEqual({ kind: "pending" });
  expect(firstPublishCalls).toBe(1);
  expect(queuedPublishCalls).toBe(0);
  expect(await continuationHistory(saved.f.db)).toEqual(before);
});

test("continuation suggestion publication refuses stale source or memory heads", async () => {
  const source = await preparedContinuationPublication(
    "batch-continuation-publication-stale-source",
  );
  expect(
    await source.f.writer.commitSourceChange({
      kind: "delete_message",
      operationId: "delete-before-continuation-suggestion",
      tenantId,
      connectionId: ownerConnectionId,
      workerFence: source.saved.grant.workerFence,
      source: { chat: source.saved.grant.scope.chat, messageId: "message-a" },
      expectedParentGeneration: 1,
      observedAt,
    }),
  ).toMatchObject({ kind: "committed" });
  let publishCalls = 0;
  expect(
    await source.f.writer.publishContinuationSuggestion(
      source.input,
      source.continuation.continuationId,
      source.continuation.contextProofDigest,
      source.continuation.grant,
      () => true,
      async () => {
        publishCalls++;
        return source.prepared.groupReceipt;
      },
    ),
  ).toEqual({ kind: "pending" });
  expect(publishCalls).toBe(0);

  const head = await preparedContinuationPublication(
    "batch-continuation-publication-stale-head",
    1,
  );
  await head.f.db
    .deleteFrom("memory_active")
    .where("memory_id", "=", "prior-memory-000")
    .execute();
  expect(
    await head.f.writer.publishContinuationSuggestion(
      head.input,
      head.continuation.continuationId,
      head.continuation.contextProofDigest,
      head.continuation.grant,
      () => true,
      async () => {
        publishCalls++;
        return head.prepared.groupReceipt;
      },
    ),
  ).toEqual({ kind: "pending" });
  expect(publishCalls).toBe(0);
});

test("continued finalization uses a v3 candidate while preserving v1 terminal and original batch binding", async () => {
  const saved = await preparedContinuationPublication(
    "batch-continued-finalization-v3",
  );
  const originalBatch = await saved.f.db
    .selectFrom("received_batches")
    .selectAll()
    .where("batch_id", "=", saved.input.batchId)
    .executeTakeFirstOrThrow();
  let capturedCandidate: r<ObservedTerminalCandidate> | undefined;
  let publishedProof: ObservedFinalProof | undefined;
  const result = await saved.f.writer.finalizeContinuedObservedWork(
    saved.input,
    saved.continuation,
    () => true,
    async (proof: r<ObservedFinalProof>) => {
      publishedProof = { ...proof };
      return saved.prepared.groupReceipt;
    },
    async (candidate: r<ObservedTerminalCandidate>) => {
      capturedCandidate = candidate;
      return accepted(candidate);
    },
  );
  expect(result).toMatchObject({ kind: "committed" });
  const acceptedCandidate = capturedCandidate;
  if (acceptedCandidate === undefined || publishedProof === undefined)
    throw new Error("Expected continued candidate and publication proof");

  const uses = await saved.f.db
    .selectFrom("snapshot_work_uses")
    .selectAll()
    .where("snapshot_id", "=", acceptedCandidate.snapshot.snapshot_id)
    .orderBy("member_index")
    .execute();
  const contextProofs = await saved.f.db
    .selectFrom("observed_snapshot_context_proofs")
    .selectAll()
    .where("snapshot_id", "=", acceptedCandidate.snapshot.snapshot_id)
    .orderBy("member_index")
    .execute();
  const proofSetDigest = observedContextProofSetDigest(
    {
      tenantId,
      databaseName,
      batchId: saved.input.batchId,
      snapshotId: acceptedCandidate.snapshot.snapshot_id,
    },
    acceptedCandidate.members.length,
    acceptedCandidate.snapshot.context_proof_payload,
    uses,
    contextProofs,
  );
  if (proofSetDigest === null)
    throw new Error("Expected verified snapshot context proof set");
  const candidateDomain = "telephone.batch-terminal-candidate.v3";
  const expectedCandidateDigest = digestForTest(candidateDomain, [
    tenantId,
    databaseName,
    saved.input.batchId,
    acceptedCandidate.snapshot.snapshot_id,
    acceptedCandidate.snapshot.member_digest,
    acceptedCandidate.snapshot.source_head_digest,
    acceptedCandidate.batch.scope_payload,
    acceptedCandidate.batch.body_sha256,
    acceptedCandidate.batch.observation_count,
    acceptedCandidate.observationTerminals.map(
      (
        terminal: r<(typeof acceptedCandidate.observationTerminals)[number]>,
      ) => [
        terminal.member_index,
        terminal.terminal_id,
        terminal.terminal_digest,
      ],
    ),
    proofSetDigest,
    saved.continuation.contextProofDigest,
    saved.continuation.continuationProofDigest,
  ]);
  expect(acceptedCandidate.candidate.candidate_digest).toBe(
    expectedCandidateDigest,
  );
  expect(acceptedCandidate.candidate.candidate_id).toBe(
    digestForTest(candidateDomain, [expectedCandidateDigest]),
  );

  const terminal = await saved.f.db
    .selectFrom("observation_terminals")
    .selectAll()
    .where("batch_id", "=", saved.input.batchId)
    .where("member_index", "=", 0)
    .executeTakeFirstOrThrow();
  const expectedTerminalDigest = digestForTest(
    "telephone.observation-terminal.v1",
    [
      tenantId,
      databaseName,
      saved.input.batchId,
      saved.input.memberIndex,
      saved.input.workKey,
      publishedProof.sourceRefId,
      publishedProof.extractionReceiptId,
      publishedProof.classificationReceiptId,
      saved.prepared.groupReceipt.receiptId,
      saved.prepared.groupReceipt.attemptId,
      saved.prepared.groupReceipt.disposition,
      saved.prepared.groupReceipt.resultDigest,
    ],
  );
  expect(terminal.terminal_digest).toBe(expectedTerminalDigest);
  expect(terminal.terminal_id).toBe(
    digestForTest("telephone.observation-terminal.v1", [
      expectedTerminalDigest,
    ]),
  );

  const currentOriginalBatch = await saved.f.db
    .selectFrom("received_batches")
    .selectAll()
    .where("batch_id", "=", saved.input.batchId)
    .executeTakeFirstOrThrow();
  expect(currentOriginalBatch).toEqual(originalBatch);
  expect(currentOriginalBatch).toMatchObject({
    reservation_id: reservationId,
    resource_payload: saved.f.resourcePayload,
    worker_fence: saved.f.workerFence,
  });
});

test("continued finalization rolls back observation and batch terminals when authority expires after inserts", async () => {
  const saved = await preparedContinuationPublication(
    "batch-continued-finalization-late-expiry",
  );
  const before = await continuationHistory(saved.f.db);
  const gate = deferredContinuationInsert(saved.f.db, "batch_terminals");
  const writer = replaceWriterDatabase(
    saved.f,
    saved.f.db.withPlugin(gate.plugin),
  );
  let current = true;
  let publishCalls = 0;
  let acceptCalls = 0;
  const finalizing = writer.finalizeContinuedObservedWork(
    saved.input,
    saved.continuation,
    () => current,
    async () => {
      publishCalls++;
      return saved.prepared.groupReceipt;
    },
    async (candidate: r<ObservedTerminalCandidate>) => {
      acceptCalls++;
      return accepted(candidate);
    },
  );
  await gate.reached;
  current = false;
  gate.release();
  await expect(finalizing).rejects.toThrow("Continuation execution expired");
  expect(publishCalls).toBe(1);
  expect(acceptCalls).toBe(0);
  expect(await continuationHistory(saved.f.db)).toEqual(before);
});

test("queued continued finalization skips publication after its authority expires", async () => {
  const saved = await preparedContinuationPublication(
    "batch-continued-finalization-queued-expiry",
  );
  const gate = deferredContinuationInsert(saved.f.db, "batch_terminals");
  const writer = replaceWriterDatabase(
    saved.f,
    saved.f.db.withPlugin(gate.plugin),
  );
  let firstPublishCalls = 0;
  const first = writer.finalizeContinuedObservedWork(
    saved.input,
    saved.continuation,
    () => true,
    async () => {
      firstPublishCalls++;
      return saved.prepared.groupReceipt;
    },
    async (candidate: r<ObservedTerminalCandidate>) => accepted(candidate),
  );
  await gate.reached;
  let queuedCurrent = true;
  let queuedPublishCalls = 0;
  const queued = writer.finalizeContinuedObservedWork(
    saved.input,
    saved.continuation,
    () => queuedCurrent,
    async () => {
      queuedPublishCalls++;
      return saved.prepared.groupReceipt;
    },
    async (candidate: r<ObservedTerminalCandidate>) => accepted(candidate),
  );
  queuedCurrent = false;
  gate.release();
  expect(await first).toMatchObject({ kind: "committed" });
  expect(await queued).toEqual({ kind: "pending" });
  expect(firstPublishCalls).toBe(1);
  expect(queuedPublishCalls).toBe(0);
  expect(
    await saved.f.db
      .selectFrom("observation_terminals")
      .where("batch_id", "=", saved.input.batchId)
      .selectAll()
      .execute(),
  ).toHaveLength(1);
  expect(
    await saved.f.db
      .selectFrom("batch_terminals")
      .where("batch_id", "=", saved.input.batchId)
      .selectAll()
      .execute(),
  ).toHaveLength(1);
});

test("continued finalization refuses wrong link, context proof, source, and memory head", async () => {
  const link = await preparedContinuationPublication(
    "batch-continued-finalization-wrong-link",
  );
  let publishCalls = 0;
  expect(
    await link.f.writer.finalizeContinuedObservedWork(
      link.input,
      { ...link.continuation, continuationId: "8".repeat(64) },
      () => true,
      async () => {
        publishCalls++;
        return link.prepared.groupReceipt;
      },
      async (candidate: r<ObservedTerminalCandidate>) => accepted(candidate),
    ),
  ).toEqual({ kind: "pending" });
  expect(publishCalls).toBe(0);

  const context = await preparedContinuationPublication(
    "batch-continued-finalization-wrong-context",
  );
  expect(
    await context.f.writer.finalizeContinuedObservedWork(
      context.input,
      {
        ...context.continuation,
        contextProofDigest: "0".repeat(64),
      },
      () => true,
      async () => {
        publishCalls++;
        return context.prepared.groupReceipt;
      },
      async (candidate: r<ObservedTerminalCandidate>) => accepted(candidate),
    ),
  ).toEqual({ kind: "pending" });
  expect(publishCalls).toBe(0);

  const source = await preparedContinuationPublication(
    "batch-continued-finalization-stale-source",
  );
  expect(
    await source.f.writer.commitSourceChange({
      kind: "delete_message",
      operationId: "delete-before-continued-finalization",
      tenantId,
      connectionId: ownerConnectionId,
      workerFence: source.saved.grant.workerFence,
      source: { chat: source.saved.grant.scope.chat, messageId: "message-a" },
      expectedParentGeneration: 1,
      observedAt,
    }),
  ).toMatchObject({ kind: "committed" });
  expect(
    await source.f.writer.finalizeContinuedObservedWork(
      source.input,
      source.continuation,
      () => true,
      async () => {
        publishCalls++;
        return source.prepared.groupReceipt;
      },
      async (candidate: r<ObservedTerminalCandidate>) => accepted(candidate),
    ),
  ).toEqual({ kind: "pending" });
  expect(publishCalls).toBe(0);

  const head = await preparedContinuationPublication(
    "batch-continued-finalization-stale-head",
    1,
  );
  await head.f.db
    .deleteFrom("memory_active")
    .where("memory_id", "=", "prior-memory-000")
    .execute();
  expect(
    await head.f.writer.finalizeContinuedObservedWork(
      head.input,
      head.continuation,
      () => true,
      async () => {
        publishCalls++;
        return head.prepared.groupReceipt;
      },
      async (candidate: r<ObservedTerminalCandidate>) => accepted(candidate),
    ),
  ).toEqual({ kind: "pending" });
  expect(publishCalls).toBe(0);
});

test("known admitted reader rejects an unresolved classification attempt", async () => {
  const f = await fixture();
  const prepared = await prepareFinalization(
    f,
    "batch-continuation-unresolved-classification",
    false,
  );
  const readyReceipt = await f.db
    .selectFrom("classification_receipts")
    .select("source_ref_id")
    .where("receipt_id", "=", prepared.input.classificationReceiptId)
    .executeTakeFirstOrThrow();
  const pending = await f.writer.reserveClassificationAttempt({
    ...extractionAttempt(prepared.workKey, "f".repeat(64)),
    sourceRefId: readyReceipt.source_ref_id,
    classificationRevision: "class-pending-extra",
  });
  expect(pending.kind).toBe("reserved");
  const saved = await advanceContinuationFence(f, prepared);
  expect(
    await f.db
      .transaction()
      .execute((trx: wr<Transaction<TenantSchema>>) =>
        readKnownAdmittedBatch(
          trx,
          tenantId,
          databaseName,
          prepared.input.batchId,
          saved.grant.workerFence,
        ),
      ),
  ).toBeNull();
});

test("continuation refuses changed source, missing known work, and an already-terminal batch", async () => {
  const changedSource = await fixture();
  const changedPrepared = await prepareFinalization(
    changedSource,
    "batch-continuation-changed-source",
    false,
  );
  const changed = await advanceContinuationFence(
    changedSource,
    changedPrepared,
  );
  expect(
    await changedSource.writer.commitSourceChange({
      kind: "delete_message",
      operationId: "delete-before-known-continuation",
      tenantId,
      connectionId: ownerConnectionId,
      workerFence: changed.grant.workerFence,
      source: { chat: changed.grant.scope.chat, messageId: "message-a" },
      expectedParentGeneration: 1,
      observedAt,
    }),
  ).toMatchObject({ kind: "committed" });
  expect(
    await changedSource.writer.recordKnownBatchContinuation(
      changed.input,
      changedPrepared.grant.scope,
      () => true,
    ),
  ).toEqual({ kind: "conflict" });

  const missing = await fixture();
  const admitted = await admitCaptured(
    missing,
    "batch-continuation-missing-known",
  );
  expect(
    await missing.writer.terminalizeIngestFence({
      tenantId,
      databaseName,
      reservationId,
      resource,
      workerFence: missing.workerFence,
      terminalizedAt: "2026-10-03T00:00:00.000Z",
    }),
  ).toMatchObject({ kind: "terminal" });
  const missingFresh = await missing.writer.establishIngestFence({
    tenantId,
    databaseName,
    reservationId: continuationReservationId,
    resource: continuationResource,
  });
  if (missingFresh.kind !== "claimed")
    throw new Error(`Expected fresh fence, got ${missingFresh.kind}`);
  expect(
    await missing.db
      .transaction()
      .execute((trx: wr<Transaction<TenantSchema>>) =>
        readKnownAdmittedBatch(
          trx,
          tenantId,
          databaseName,
          "batch-continuation-missing-known",
          missingFresh.workerFence,
        ),
      ),
  ).toBeNull();
  expect(admitted.input.memberIndex).toBe(0);

  const terminal = await fixture();
  const terminalPrepared = await prepareFinalization(
    terminal,
    "batch-continuation-terminal",
    false,
  );
  expect(
    await terminal.writer.finalizeObservedWork(
      terminalPrepared.input,
      async () => terminalPrepared.groupReceipt,
      async (candidate: r<ObservedTerminalCandidate>) => accepted(candidate),
    ),
  ).toMatchObject({ kind: "committed" });
  const terminalSaved = await advanceContinuationFence(
    terminal,
    terminalPrepared,
  );
  expect(
    await terminal.writer.recordKnownBatchContinuation(
      terminalSaved.input,
      terminalPrepared.grant.scope,
      () => true,
    ),
  ).toEqual({ kind: "conflict" });
});

async function expectPendingFinalization(
  f: wr<Awaited<ReturnType<typeof fixture>>>,
  prepared: r<Awaited<ReturnType<typeof prepareFinalization>>>,
): Promise<void> {
  let publishCalls = 0;
  expect(
    await f.writer.finalizeObservedWork(
      prepared.input,
      async (_proof: r<ObservedFinalProof>) => {
        publishCalls++;
        return prepared.groupReceipt;
      },
      async (candidate: r<ObservedTerminalCandidate>) => accepted(candidate),
    ),
  ).toEqual({ kind: "pending" });
  expect(publishCalls).toBe(0);
}

function accepted(
  candidate: r<ObservedTerminalCandidate>,
): AcceptedPaidChatTerminal {
  return {
    version: 1,
    kind: "committed",
    disposition: "complete_for_job",
    historyCoverage: "local_partial",
    lookupDigest: "1".repeat(64),
    bindingDigest: "2".repeat(64),
    observationCount: candidate.members.length,
    memberDigest: candidate.candidate.member_digest,
    candidateId: candidate.candidate.candidate_id,
    candidateDigest: candidate.candidate.candidate_digest,
    acceptanceId: "3".repeat(64),
    acceptanceDigest: "4".repeat(64),
    acceptedAt: "2026-10-03T00:00:00.000Z",
  };
}

function resolveInput(
  f: r<Awaited<ReturnType<typeof fixture>>>,
  batchId: string,
  scope: r<IngestScope>,
  memberIndex = 0,
) {
  return {
    tenantId,
    databaseName,
    reservationId,
    resourcePayload: f.resourcePayload,
    workerFence: f.workerFence,
    batchId,
    memberIndex,
    eligibleMemberIndices: [memberIndex],
    scope,
    context: contextProof,
    modelRevision: "gpt-6-luna-v1",
    promptRevision: "prompt-v1",
    extractionVersion: "extract-v1",
  };
}

async function seal(
  f: wr<Awaited<ReturnType<typeof fixture>>>,
  batchId: string,
  device: "a" | "b" = "a",
) {
  const captured = await received(f, { batchId, device });
  const frozen = await freezeFirstOriginalProposal(f.db, captured.input);
  if (frozen.kind !== "frozen")
    throw new Error(`Expected proposal, got ${frozen.kind}`);
  const admission = await commitClaimedFirstOriginal(f.db, frozen);
  if (admission.kind !== "committed")
    throw new Error(`Expected source admission, got ${admission.kind}`);
  const work = await f.writer.resolveOrSealRequiredWork(
    resolveInput(f, batchId, captured.grant.scope),
  );
  if (work.kind !== "new_sealed")
    throw new Error(`Expected new seal, got ${work.kind}`);
  return { ...work, grant: captured.grant };
}

function extractionAttempt(
  workKey: string,
  inputDigest = "1".repeat(64),
): ReserveExtractionAttemptInput {
  return {
    workKey,
    fundingClaimId: "2".repeat(64),
    workerFence: 1,
    modelRevision: "gpt-6-luna-v1",
    promptRevision: "prompt-v1",
    inputDigest,
    deadlineAt: new Date(Date.now() + 15_000).toISOString(),
  };
}

function settlement(
  attemptId: string,
  workKey: string,
  resultKind: string,
  usage: r<ObservedAttemptSettlement["usage"]>,
  inputDigest = "1".repeat(64),
): ObservedAttemptSettlement {
  return {
    workerFence: 1,
    attemptId,
    workKey,
    fundingClaimId: "2".repeat(64),
    inputDigest,
    resultKind,
    usage,
  };
}

function memoryOutcomeInput(
  workKey: string,
  sourceRefId: string,
): CommitMemoryInput {
  return {
    jobKey: workKey,
    receiptId: "memory-receipt-a",
    fundingGroupId: "group-funded-a",
    workerFence: 1,
    memory: {
      id: "observed-memory-a",
      connectionId: ownerConnectionId,
      network: "whatsapp",
      accountId: "account-a",
      realmId: null,
      conversationId: "chat-a",
      content: "A synthetic remembered fact",
      recordedAt: "2026-10-02T05:02:00.000Z",
      sourceStartAt: "2026-10-02T00:00:00.000Z",
      sourceEndAt: "2026-10-03T00:00:00.000Z",
      extractionVersion: "extract-v1",
    },
    sourceRefIds: [sourceRefId],
    calendarEntries: [],
  };
}

function noMemoryOutcomeInput(
  workKey: string,
  sourceRefId: string,
  occurredAt: string,
): CommitNoMemoryInput {
  return {
    jobKey: workKey,
    receiptId: "no-memory-receipt-a",
    fundingGroupId: "group-funded-a",
    workerFence: 1,
    connectionId: ownerConnectionId,
    chat: {
      network: "whatsapp",
      accountId: "account-a",
      conversationId: "chat-a",
    },
    sourceStartAt: "2026-10-02T00:00:00.000Z",
    sourceEndAt: "2026-10-03T00:00:00.000Z",
    sources: [{ sourceRefId, occurredAt, primary: true }],
    model: "gpt-6-luna-v1",
    promptVersion: "prompt-v1",
    extractionVersion: "extract-v1",
    completedAt: "2026-10-02T05:03:00.000Z",
  };
}

test("semantic source replay across batches and devices reuses its immutable work before reading newer heads", async () => {
  const f = await fixture();
  const first = await received(f, { batchId: "batch-device-a", device: "a" });
  await admit(f.db, first.input);
  const sealed = await f.writer.resolveOrSealRequiredWork(
    resolveInput(f, first.input.batchId, first.grant.scope),
  );
  expect(sealed.kind).toBe("new_sealed");
  if (sealed.kind !== "new_sealed") throw new Error("Expected new work");
  await f.db
    .insertInto("memory_events")
    .values({
      id: "later-memory",
      connection_id: ownerConnectionId,
      network: "whatsapp",
      account_id: "account-a",
      realm_id: null,
      conversation_id: "chat-a",
      content: "later",
      recorded_at: "2026-10-02T06:00:00.000Z",
      source_start_at: "2026-10-02T00:00:00.000Z",
      source_end_at: "2026-10-03T00:00:00.000Z",
      extraction_version: "test-v1",
    })
    .execute();
  await f.db
    .insertInto("memory_active")
    .values({ memory_id: "later-memory" })
    .execute();
  const second = await received(f, {
    batchId: "batch-device-b",
    device: "b",
    members: [
      {
        kind: "message",
        sequence: "91",
        eventId: "event-b",
        observedAt,
        source: {
          chat: first.grant.scope.chat,
          messageId: "message-a",
          partId: "part-a",
        },
        sourceTimestamp: originalAt,
        originalMessageAt: originalAt,
      },
    ],
  });
  await admit(f.db, second.input);
  const replay = await f.writer.resolveOrSealRequiredWork(
    resolveInput(f, second.input.batchId, second.grant.scope),
  );
  expect(replay.kind).toBe("existing_pending");
  if (replay.kind !== "existing_pending")
    throw new Error("Expected existing pending work");
  expect(replay.work.base_key).toBe(sealed.work.base_key);
  expect(replay.work.work_key).toBe(sealed.work.work_key);
  expect(
    await f.db
      .selectFrom("extraction_work_heads")
      .selectAll()
      .where("work_key", "=", sealed.work.work_key)
      .execute(),
  ).toHaveLength(0);
});

test("a batch snapshot preserves unsupported and admitted member dispositions", async () => {
  const f = await fixture();
  const chat = {
    network: "whatsapp",
    accountId: "account-a",
    conversationId: "chat-a",
  } as const;
  const batch = await received(f, {
    batchId: "batch-mixed",
    device: "a",
    members: [
      {
        kind: "delete_message",
        sequence: "4",
        eventId: "delete-event",
        observedAt,
        source: { chat, messageId: "message-deleted" },
      },
      {
        kind: "message",
        sequence: "5",
        eventId: "message-event-a",
        observedAt,
        source: { chat, messageId: "message-a", partId: "part-a" },
        sourceTimestamp: originalAt,
        originalMessageAt: originalAt,
      },
      {
        kind: "message",
        sequence: "6",
        eventId: "message-event-b",
        observedAt,
        source: { chat, messageId: "message-b", partId: "part-b" },
        sourceTimestamp: originalAt,
        originalMessageAt: originalAt,
      },
    ],
  });
  const input = { ...batch.input, memberIndex: 1 };
  const secondInput = {
    ...batch.input,
    memberIndex: 2,
    semanticDigest: "f".repeat(64),
  };
  await admit(f.db, input);
  await admit(f.db, secondInput);
  expect(
    await f.writer.resolveOrSealRequiredWork({
      ...resolveInput(f, input.batchId, batch.grant.scope, 2),
      eligibleMemberIndices: [1, 2],
    }),
  ).toEqual({ kind: "conflict" });
  const result = await f.writer.resolveOrSealRequiredWork({
    ...resolveInput(f, input.batchId, batch.grant.scope, 1),
    eligibleMemberIndices: [1, 2],
  });
  expect(result.kind).toBe("new_sealed");
  const snapshot = await f.db
    .selectFrom("observed_snapshots")
    .selectAll()
    .executeTakeFirstOrThrow();
  expect(snapshot.context_proof_payload).toContain("context-grant-a");
  expect(
    await f.db
      .selectFrom("observed_snapshot_members")
      .select(["ordinal", "item_disposition"])
      .orderBy("ordinal")
      .execute(),
  ).toEqual([
    { ordinal: 0, item_disposition: "unsupported" },
    { ordinal: 1, item_disposition: "admitted" },
    { ordinal: 2, item_disposition: "admitted" },
  ]);
  expect(
    await f.db
      .selectFrom("observed_snapshot_gaps")
      .select(["gap_ordinal", "reason", "blocks_job"])
      .execute(),
  ).toEqual([{ gap_ordinal: 0, reason: "unsupported", blocks_job: 0 }]);
});

test("a source without a part is distinct from an explicitly empty part", async () => {
  const chat = {
    network: "whatsapp",
    accountId: "account-a",
    conversationId: "chat-a",
  } as const;
  const absent: SourceMessageRef = { chat, messageId: "message-a" };
  const empty: SourceMessageRef = { chat, messageId: "message-a", partId: "" };
  const a = firstOriginalIdentity(ownerConnectionId, absent, "batch-a", 0);
  const b = firstOriginalIdentity(ownerConnectionId, empty, "batch-a", 0);
  expect(a.claimId).not.toBe(b.claimId);
  const f = await fixture();
  const batch = await received(f, {
    batchId: "batch-empty-part",
    device: "a",
    members: [
      {
        kind: "message",
        sequence: "1",
        eventId: "event-a",
        observedAt,
        source: empty,
        sourceTimestamp: originalAt,
        originalMessageAt: originalAt,
      },
    ],
  });
  expect((await freezeFirstOriginalProposal(f.db, batch.input)).kind).toBe(
    "frozen",
  );
  const absentBatch = await received(f, {
    batchId: "batch-absent-part",
    device: "b",
    members: [
      {
        kind: "message",
        sequence: "1",
        eventId: "event-absent",
        observedAt,
        source: absent,
        sourceTimestamp: originalAt,
        originalMessageAt: originalAt,
      },
    ],
  });
  expect(
    (await freezeFirstOriginalProposal(f.db, absentBatch.input)).kind,
  ).toBe("unqualified");
});

test("a source changed through the conditional source kernel is stale for work sealing", async () => {
  const f = await fixture();
  const source: SourceMessageRef = {
    chat: {
      network: "whatsapp",
      accountId: "account-a",
      conversationId: "chat-a",
    },
    messageId: "message-a",
  };
  const batch = await received(f, {
    batchId: "batch-stale-source",
    device: "a",
  });
  await admit(f.db, batch.input);
  const deleted = await commitConditionalSourceChange(f.db, {
    kind: "delete_message",
    operationId: "delete-stale-source",
    tenantId,
    connectionId: ownerConnectionId,
    workerFence: f.workerFence,
    source,
    expectedParentGeneration: 1,
    observedAt,
  });
  expect(deleted.kind).toBe("committed");
  expect(
    await f.writer.resolveOrSealRequiredWork(
      resolveInput(f, batch.input.batchId, batch.grant.scope),
    ),
  ).toEqual({ kind: "stale_source" });
});

test("extraction reservation replays one attempt and known settlement is immutable", async () => {
  const f = await fixture();
  const work = await seal(f, "batch-attempt-replay");
  const input = extractionAttempt(work.work.work_key);
  const reserved = await f.writer.reserveExtractionAttempt(input);
  expect(reserved.kind).toBe("reserved");
  if (reserved.kind !== "reserved")
    throw new Error("Expected first reservation");
  const replay = await f.writer.reserveExtractionAttempt({
    ...input,
    deadlineAt: new Date(Date.now() + 18_000).toISOString(),
  });
  expect(replay).toEqual({
    kind: "existing_pending",
    attemptId: reserved.attemptId,
  });
  const settled = settlement(
    reserved.attemptId,
    work.work.work_key,
    "candidate",
    { kind: "known", inputTokens: 4, outputTokens: 3, totalTokens: 7 },
  );
  expect(await f.writer.settleExtractionAttempt(settled)).toBe("settled");
  expect(await f.writer.settleExtractionAttempt(settled)).toBe("duplicate");
  expect(
    await f.writer.settleExtractionAttempt({
      ...settled,
      resultKind: "no_candidate",
      usage: { kind: "known", inputTokens: 4, outputTokens: 4, totalTokens: 8 },
    }),
  ).toBe("conflict");
  expect(
    await f.db
      .selectFrom("extraction_attempts")
      .selectAll()
      .where("work_key", "=", work.work.work_key)
      .execute(),
  ).toMatchObject([
    {
      attempt_ordinal: 1,
      state: "known",
      input_tokens: 4,
      output_tokens: 3,
      total_tokens: 7,
    },
  ]);
  expect(
    await f.db
      .selectFrom("snapshot_work_uses")
      .selectAll()
      .where("work_key", "=", work.work.work_key)
      .execute(),
  ).toHaveLength(1);
});

test("unknown usage remains immutable and known usage survives stale-source outcome rejection", async () => {
  const f = await fixture();
  const work = await seal(f, "batch-unknown-attempt");
  const reserved = await f.writer.reserveExtractionAttempt(
    extractionAttempt(work.work.work_key),
  );
  if (reserved.kind !== "reserved")
    throw new Error(`Expected reserved attempt, got ${reserved.kind}`);
  const unknown = settlement(
    reserved.attemptId,
    work.work.work_key,
    "candidate",
    { kind: "unknown" },
  );
  expect(await f.writer.settleExtractionAttempt(unknown)).toBe("settled");
  expect(await f.writer.settleExtractionAttempt(unknown)).toBe("duplicate");
  expect(
    await f.writer.settleExtractionAttempt({
      ...unknown,
      resultKind: "no_candidate",
    }),
  ).toBe("conflict");

  const second = await fixture();
  const sealed = await seal(second, "batch-known-stale");
  const attempt = await second.writer.reserveExtractionAttempt(
    extractionAttempt(sealed.work.work_key),
  );
  if (attempt.kind !== "reserved")
    throw new Error(`Expected reserved attempt, got ${attempt.kind}`);
  const known = settlement(
    attempt.attemptId,
    sealed.work.work_key,
    "candidate",
    { kind: "known", inputTokens: 2, outputTokens: 1, totalTokens: 3 },
  );
  expect(await second.writer.settleExtractionAttempt(known)).toBe("settled");
  const removed = await second.writer.commitSourceChange({
    kind: "delete_message",
    operationId: "delete-before-outcome",
    tenantId,
    connectionId: ownerConnectionId,
    workerFence: 1,
    source: { chat: sealed.grant.scope.chat, messageId: "message-a" },
    expectedParentGeneration: 1,
    observedAt,
  });
  expect(removed.kind).toBe("committed");
  const rejected = await second.writer.commitMemoryOutcome(
    memoryOutcomeInput(sealed.work.work_key, sealed.sourceRefId),
    {
      workKey: sealed.work.work_key,
      attemptId: attempt.attemptId,
      parsedResultDigest: "3".repeat(64),
    },
  );
  expect(rejected).toEqual({ kind: "stale_source" });
  expect(
    await second.db
      .selectFrom("extraction_attempts")
      .select(["state", "input_tokens", "output_tokens", "total_tokens"])
      .where("attempt_id", "=", attempt.attemptId)
      .executeTakeFirst(),
  ).toEqual({
    state: "known",
    input_tokens: 2,
    output_tokens: 1,
    total_tokens: 3,
  });
  expect(
    await second.db
      .selectFrom("extraction_outcomes")
      .selectAll()
      .where("work_key", "=", sealed.work.work_key)
      .execute(),
  ).toEqual([]);
});

test("no-memory commit and extraction receipt are atomic", async () => {
  const f = await fixture();
  const work = await seal(f, "batch-no-memory-outcome");
  const attempt = await f.writer.reserveExtractionAttempt(
    extractionAttempt(work.work.work_key),
  );
  if (attempt.kind !== "reserved")
    throw new Error(`Expected reserved attempt, got ${attempt.kind}`);
  const known = settlement(
    attempt.attemptId,
    work.work.work_key,
    "no_candidate",
    { kind: "known", inputTokens: 2, outputTokens: 0, totalTokens: 2 },
  );
  expect(await f.writer.settleExtractionAttempt(known)).toBe("settled");
  const parent = await f.db
    .selectFrom("source_parent_heads")
    .select("original_message_at")
    .executeTakeFirstOrThrow();
  if (parent.original_message_at === null)
    throw new Error("Admitted source should have an original timestamp");
  const input = noMemoryOutcomeInput(
    work.work.work_key,
    work.sourceRefId,
    parent.original_message_at,
  );
  const outcome = {
    workKey: work.work.work_key,
    attemptId: attempt.attemptId,
    parsedResultDigest: "4".repeat(64),
  };
  expect(await f.writer.commitNoMemoryOutcome(input, outcome)).toEqual({
    kind: "committed",
    receiptId: input.receiptId,
  });
  expect(
    await f.db
      .selectFrom("extraction_outcomes")
      .selectAll()
      .where("work_key", "=", work.work.work_key)
      .execute(),
  ).toMatchObject([
    {
      disposition: "no_candidate",
      attempt_id: attempt.attemptId,
      processing_receipt_id: input.receiptId,
    },
  ]);
  expect(
    await f.db
      .selectFrom("processing_receipts")
      .selectAll()
      .where("job_key", "=", work.work.work_key)
      .execute(),
  ).toMatchObject([{ outcome: "no_candidate", memory_id: null }]);
  expect(
    await f.writer.reserveExtractionAttempt({
      ...extractionAttempt(work.work.work_key),
      deadlineAt: "2000-01-01T00:00:00.000Z",
    }),
  ).toMatchObject({
    kind: "reused_complete",
    attemptId: attempt.attemptId,
    receiptId: input.receiptId,
  });
});

test("memory outcome rolls back on a mismatched source and completed work reuses its original seal", async () => {
  const f = await fixture();
  const work = await seal(f, "batch-memory-outcome");
  const attempt = await f.writer.reserveExtractionAttempt(
    extractionAttempt(work.work.work_key),
  );
  if (attempt.kind !== "reserved")
    throw new Error(`Expected reserved attempt, got ${attempt.kind}`);
  expect(
    await f.writer.settleExtractionAttempt(
      settlement(attempt.attemptId, work.work.work_key, "candidate", {
        kind: "known",
        inputTokens: 3,
        outputTokens: 2,
        totalTokens: 5,
      }),
    ),
  ).toBe("settled");
  const outcome = {
    workKey: work.work.work_key,
    attemptId: attempt.attemptId,
    parsedResultDigest: "5".repeat(64),
  };
  const mismatch = memoryOutcomeInput(work.work.work_key, work.sourceRefId);
  expect(
    await f.writer.commitMemoryOutcome(
      { ...mismatch, sourceRefIds: ["f".repeat(64)] },
      outcome,
    ),
  ).toEqual({ kind: "receipt_conflict" });
  expect(
    await f.db
      .selectFrom("extraction_outcomes")
      .selectAll()
      .where("work_key", "=", work.work.work_key)
      .execute(),
  ).toEqual([]);
  expect(
    await f.db
      .selectFrom("processing_receipts")
      .selectAll()
      .where("job_key", "=", work.work.work_key)
      .execute(),
  ).toEqual([]);
  expect(await f.writer.commitMemoryOutcome(mismatch, outcome)).toEqual({
    kind: "committed",
    receiptId: mismatch.receiptId,
  });
  expect(
    await f.db
      .selectFrom("memory_events")
      .select("id")
      .where("id", "=", mismatch.memory.id)
      .execute(),
  ).toEqual([{ id: mismatch.memory.id }]);
  const later = await received(f, {
    batchId: "batch-memory-replay-device-b",
    device: "b",
    members: [
      {
        kind: "message",
        sequence: "77",
        eventId: "replayed-source",
        observedAt,
        source: {
          chat: work.grant.scope.chat,
          messageId: "message-a",
          partId: "part-a",
        },
        sourceTimestamp: originalAt,
        originalMessageAt: originalAt,
      },
    ],
  });
  const frozen = await freezeFirstOriginalProposal(f.db, later.input);
  if (frozen.kind !== "frozen")
    throw new Error(`Expected replay proposal, got ${frozen.kind}`);
  expect((await commitClaimedFirstOriginal(f.db, frozen)).kind).toBe(
    "referenced_replay",
  );
  const complete = await f.writer.resolveOrSealRequiredWork(
    resolveInput(f, later.input.batchId, later.grant.scope),
  );
  expect(complete.kind).toBe("reused_complete");
  if (complete.kind !== "reused_complete")
    throw new Error("Expected completed reuse");
  expect(complete.work).toEqual(work.work);
  expect(
    await f.db
      .selectFrom("extraction_work_heads")
      .selectAll()
      .where("work_key", "=", work.work.work_key)
      .execute(),
  ).toEqual([]);
});

test("classification receipts preserve positive replyability across revisions and receipt replay", async () => {
  const f = await fixture();
  const work = await seal(f, "batch-classification");
  async function classify(
    revision: string,
    replyable: boolean,
    digest: string,
  ) {
    const reserve: ReserveClassificationAttemptInput = {
      ...extractionAttempt(work.work.work_key, digest),
      sourceRefId: work.sourceRefId,
      classificationRevision: revision,
    };
    const attempt = await f.writer.reserveClassificationAttempt(reserve);
    if (attempt.kind !== "reserved")
      throw new Error(`Expected classification reserve, got ${attempt.kind}`);
    const settled = settlement(
      attempt.attemptId,
      work.work.work_key,
      "ready",
      { kind: "known", inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      digest,
    );
    expect(await f.writer.settleClassificationAttempt(settled)).toBe("settled");
    const input = {
      workKey: work.work.work_key,
      attemptId: attempt.attemptId,
      inputDigest: digest,
      modelRevision: reserve.modelRevision,
      promptRevision: reserve.promptRevision,
    };
    const classification: ReplyabilityClassification = {
      sourceRefId: work.sourceRefId,
      classificationRevision: revision,
      replyable,
    };
    return {
      attemptId: attempt.attemptId,
      input,
      classification,
      result: await f.writer.recordClassificationReceipt(
        { tenantId, workerFence: 1 },
        input,
        classification,
      ),
    };
  }
  const negative = await classify(
    "classification-negative",
    false,
    "6".repeat(64),
  );
  expect(negative.result).toMatchObject({
    kind: "recorded",
    effectiveReplyable: false,
  });
  const positive = await classify(
    "classification-positive",
    true,
    "7".repeat(64),
  );
  expect(positive.result).toMatchObject({
    kind: "recorded",
    effectiveReplyable: true,
  });
  const latestNegative = await classify(
    "classification-latest-negative",
    false,
    "8".repeat(64),
  );
  expect(latestNegative.result).toMatchObject({
    kind: "recorded",
    effectiveReplyable: true,
  });
  const projectionBeforeReplay = await f.db
    .selectFrom("replyable_messages")
    .select(["replyable", "classification_revision", "classified_at"])
    .executeTakeFirstOrThrow();
  const replay = await f.writer.recordClassificationReceipt(
    { tenantId, workerFence: 1 },
    negative.input,
    negative.classification,
  );
  expect(replay).toMatchObject({ kind: "duplicate", effectiveReplyable: true });
  expect(
    await f.db
      .selectFrom("classification_receipts")
      .selectAll()
      .where("source_ref_id", "=", work.sourceRefId)
      .execute(),
  ).toHaveLength(3);
  expect(
    await f.db
      .selectFrom("replyable_messages")
      .select(["replyable", "classification_revision", "classified_at"])
      .executeTakeFirst(),
  ).toEqual(projectionBeforeReplay);
});

test("corrupt extraction and classification receipt references attached to reserved attempts are conflicts", async () => {
  const f = await fixture();
  const work = await seal(f, "batch-corrupt-receipts");
  const extraction = extractionAttempt(work.work.work_key);
  const extractionReservation =
    await f.writer.reserveExtractionAttempt(extraction);
  if (extractionReservation.kind !== "reserved")
    throw new Error(
      `Expected extraction reservation, got ${extractionReservation.kind}`,
    );
  const processingReceiptId = "9".repeat(64);
  await f.db
    .insertInto("processing_receipts")
    .values({
      job_key: work.work.work_key,
      receipt_id: processingReceiptId,
      funding_group_id: "group-funded-a",
      worker_fence: 1,
      memory_id: null,
      committed_at: "2026-10-02T05:03:00.000Z",
      semantic_digest: "a".repeat(64),
      outcome: "no_candidate",
    })
    .execute();
  await f.db
    .insertInto("extraction_outcomes")
    .values({
      work_key: work.work.work_key,
      attempt_id: extractionReservation.attemptId,
      disposition: "no_candidate",
      parsed_result_digest: "b".repeat(64),
      processing_receipt_id: processingReceiptId,
      created_at: "2026-10-02T05:03:00.000Z",
    })
    .execute();
  expect(await f.writer.reserveExtractionAttempt(extraction)).toEqual({
    kind: "conflict",
  });

  const classificationInput: ReserveClassificationAttemptInput = {
    ...extractionAttempt(work.work.work_key, "c".repeat(64)),
    sourceRefId: work.sourceRefId,
    classificationRevision: "corrupt-receipt-revision",
  };
  const classification =
    await f.writer.reserveClassificationAttempt(classificationInput);
  if (classification.kind !== "reserved")
    throw new Error(
      `Expected classification reservation, got ${classification.kind}`,
    );
  await f.db
    .insertInto("classification_receipts")
    .values({
      receipt_id: "d".repeat(64),
      source_ref_id: work.sourceRefId,
      classification_revision: classificationInput.classificationRevision,
      model_revision: classificationInput.modelRevision,
      prompt_revision: classificationInput.promptRevision,
      input_digest: classificationInput.inputDigest,
      replyable: 0,
      output_digest: "e".repeat(64),
      attempt_id: classification.attemptId,
      created_at: "2026-10-02T05:03:00.000Z",
    })
    .execute();
  expect(
    await f.writer.reserveClassificationAttempt(classificationInput),
  ).toEqual({ kind: "conflict" });
});

test("sealed prior memory and calendar material is immutable across work replay", async () => {
  const f = await fixture();
  const first = await admitCaptured(f, "batch-prior-heads-a");
  await seedPriorHeads(f, first.sourceRefId, 1);
  const sealed = await f.writer.resolveOrSealRequiredWork(
    resolveInput(f, first.input.batchId, first.grant.scope),
  );
  if (sealed.kind !== "new_sealed")
    throw new Error(`Expected seal, got ${sealed.kind}`);
  const before = await f.writer.readSealedPriorHeads(
    sealed.work.work_key,
    f.workerFence,
    first.grant.scope.chat,
  );
  expect(before).toMatchObject({
    kind: "prior_heads",
    workKey: sealed.work.work_key,
    memories: [
      {
        id: "prior-memory-000",
        content: "x".repeat(32),
        sourceRefIds: [first.sourceRefId],
        calendarHeadIds: ["prior-calendar-000"],
      },
    ],
    calendarEntries: [
      {
        id: "prior-calendar-000",
        memoryId: "prior-memory-000",
        value: {
          kind: "date",
          fromDate: "2026-10-02",
          toDate: "2026-10-03",
          previousEntryId: null,
        },
      },
    ],
  });
  await seedPriorHeads(f, first.sourceRefId, 1, 48, 1);
  const second = await admitCaptured(f, "batch-prior-heads-b", "b");
  const replay = await f.writer.resolveOrSealRequiredWork(
    resolveInput(f, second.input.batchId, second.grant.scope),
  );
  expect(replay.kind).toBe("existing_pending");
  if (replay.kind !== "existing_pending")
    throw new Error("Expected work reuse");
  expect(replay.work).toEqual(sealed.work);
  const after = await f.writer.readSealedPriorHeads(
    replay.work.work_key,
    f.workerFence,
    second.grant.scope.chat,
  );
  expect(after).toEqual(before);
});

test("same-day members share one snapshot root and retain immutable member proofs on replay", async () => {
  const f = await fixture();
  const { batch } = await receiveTwoMemberSameDay(f, "batch-two-member-proof");
  const root = await f.writer.resolveOrSealRequiredWork({
    ...resolveInput(f, batch.input.batchId, batch.grant.scope),
    eligibleMemberIndices: [0, 1],
    context: contextProofForMember(0),
  });
  if (root.kind !== "new_sealed")
    throw new Error(`Expected root seal, got ${root.kind}`);
  const child = await f.writer.resolveOrSealRequiredWork({
    ...resolveInput(f, batch.input.batchId, batch.grant.scope, 1),
    eligibleMemberIndices: [0, 1],
    context: contextProofForMember(1),
  });
  expect(child.kind).toBe("new_sealed");
  if (child.kind !== "new_sealed") throw new Error("Expected child seal");
  const before = await f.db
    .selectFrom("observed_snapshot_context_proofs")
    .selectAll()
    .where("batch_id", "=", batch.input.batchId)
    .orderBy("member_index")
    .execute();
  expect(before).toHaveLength(2);
  expect(
    before.map((proof: r<(typeof before)[number]>) => proof.proof_payload),
  ).toEqual([
    JSON.stringify([
      contextProofForMember(0).grantId,
      contextProofForMember(0).socketId,
      contextProofForMember(0).callId,
      contextProofForMember(0).ordinal,
      contextProofForMember(0).requestDigest,
      contextProofForMember(0).resultDigest,
    ]),
    JSON.stringify([
      contextProofForMember(1).grantId,
      contextProofForMember(1).socketId,
      contextProofForMember(1).callId,
      contextProofForMember(1).ordinal,
      contextProofForMember(1).requestDigest,
      contextProofForMember(1).resultDigest,
    ]),
  ]);
  expect(before[0]?.snapshot_id).toBe(before[1]?.snapshot_id);
  expect(child.work.work_key).not.toBe(root.work.work_key);

  const replay = await f.writer.resolveOrSealRequiredWork({
    ...resolveInput(f, batch.input.batchId, batch.grant.scope, 1),
    eligibleMemberIndices: [0, 1],
    context: {
      ...contextProofForMember(1),
      callId: "fresh-replay-call",
      ordinal: 3,
      resultDigest: "c".repeat(64),
    },
  });
  expect(replay.kind).toBe("existing_pending");
  if (replay.kind !== "existing_pending")
    throw new Error("Expected immutable work replay");
  expect(replay.work).toEqual(child.work);
  expect(
    await f.db
      .selectFrom("observed_snapshot_context_proofs")
      .selectAll()
      .where("batch_id", "=", batch.input.batchId)
      .orderBy("member_index")
      .execute(),
  ).toEqual(before);
  expect(
    await f.db
      .selectFrom("extraction_work_seals")
      .selectAll()
      .where("tenant_id", "=", tenantId)
      .execute(),
  ).toHaveLength(2);

  const snapshot = await f.db
    .selectFrom("observed_snapshots")
    .selectAll()
    .where("snapshot_id", "=", root.snapshotId)
    .executeTakeFirstOrThrow();
  await expect(
    f.db
      .insertInto("observed_snapshots")
      .values({ ...snapshot, snapshot_id: "9".repeat(64) })
      .execute(),
  ).rejects.toThrow();
  expect(
    f.db
      .updateTable("observed_snapshot_context_proofs")
      .set({ proof_payload: before[0]!.proof_payload })
      .where("batch_id", "=", batch.input.batchId)
      .where("member_index", "=", 1)
      .execute(),
  ).rejects.toThrow("Observed work history is immutable");
  expect(
    await f.db
      .selectFrom("observed_snapshot_context_proofs")
      .selectAll()
      .where("batch_id", "=", batch.input.batchId)
      .orderBy("member_index")
      .execute(),
  ).toEqual(before);
});

test("cross-day multi-member proof attachment leaves no child seal or proof", async () => {
  const f = await fixture();
  const { batch } = await receiveTwoMemberSameDay(
    f,
    "batch-cross-day-proof",
    "2026-10-03T05:00:00.123456789Z",
  );
  const root = await f.writer.resolveOrSealRequiredWork({
    ...resolveInput(f, batch.input.batchId, batch.grant.scope),
    eligibleMemberIndices: [0, 1],
    context: contextProofForMember(0),
  });
  if (root.kind !== "new_sealed")
    throw new Error(`Expected first member seal, got ${root.kind}`);
  const before = await f.db
    .selectFrom("extraction_work_seals")
    .selectAll()
    .execute();
  expect(
    await f.writer.resolveOrSealRequiredWork({
      ...resolveInput(f, batch.input.batchId, batch.grant.scope, 1),
      eligibleMemberIndices: [0, 1],
      context: contextProofForMember(1),
    }),
  ).toEqual({ kind: "conflict" });
  expect(
    await f.db.selectFrom("extraction_work_seals").selectAll().execute(),
  ).toEqual(before);
  expect(
    await f.db
      .selectFrom("observed_snapshot_context_proofs")
      .selectAll()
      .where("batch_id", "=", batch.input.batchId)
      .execute(),
  ).toHaveLength(1);
});

test("sealed prior-head reader enforces current source and worker fence", async () => {
  const f = await fixture();
  const admitted = await admitCaptured(f, "batch-prior-heads-stale");
  await seedPriorHeads(f, admitted.sourceRefId, 1);
  const sealed = await f.writer.resolveOrSealRequiredWork(
    resolveInput(f, admitted.input.batchId, admitted.grant.scope),
  );
  if (sealed.kind !== "new_sealed")
    throw new Error(`Expected seal, got ${sealed.kind}`);
  expect(
    (
      await f.writer.readSealedPriorHeads(
        sealed.work.work_key,
        f.workerFence + 1,
        admitted.grant.scope.chat,
      )
    ).kind,
  ).toBe("pending");
  const deleted = await f.writer.commitSourceChange({
    kind: "delete_message",
    operationId: "delete-prior-head-source",
    tenantId,
    connectionId: ownerConnectionId,
    workerFence: f.workerFence,
    source: { chat: admitted.grant.scope.chat, messageId: "message-a" },
    expectedParentGeneration: 1,
    observedAt,
  });
  expect(deleted.kind).toBe("committed");
  expect(
    await f.writer.readSealedPriorHeads(
      sealed.work.work_key,
      f.workerFence,
      admitted.grant.scope.chat,
    ),
  ).toEqual({ kind: "pending" });
});

test("sealed prior-head reader rejects inactive prior memories and calendar heads with successors", async () => {
  const staleMemory = await fixture();
  const memorySource = await admitCaptured(
    staleMemory,
    "batch-inactive-prior-memory",
  );
  await seedPriorHeads(staleMemory, memorySource.sourceRefId, 1);
  const memorySeal = await staleMemory.writer.resolveOrSealRequiredWork(
    resolveInput(
      staleMemory,
      memorySource.input.batchId,
      memorySource.grant.scope,
    ),
  );
  if (memorySeal.kind !== "new_sealed")
    throw new Error(`Expected memory seal, got ${memorySeal.kind}`);
  expect(
    (
      await staleMemory.writer.readSealedPriorHeads(
        memorySeal.work.work_key,
        staleMemory.workerFence,
        memorySource.grant.scope.chat,
      )
    ).kind,
  ).toBe("prior_heads");
  await staleMemory.db
    .deleteFrom("memory_active")
    .where("memory_id", "=", "prior-memory-000")
    .execute();
  expect(
    await staleMemory.writer.readSealedPriorHeads(
      memorySeal.work.work_key,
      staleMemory.workerFence,
      memorySource.grant.scope.chat,
    ),
  ).toEqual({ kind: "pending" });

  const successor = await fixture();
  const calendarSource = await admitCaptured(
    successor,
    "batch-calendar-successor",
  );
  await seedPriorHeads(successor, calendarSource.sourceRefId, 1);
  const calendarSeal = await successor.writer.resolveOrSealRequiredWork(
    resolveInput(
      successor,
      calendarSource.input.batchId,
      calendarSource.grant.scope,
    ),
  );
  if (calendarSeal.kind !== "new_sealed")
    throw new Error(`Expected calendar seal, got ${calendarSeal.kind}`);
  await successor.db
    .insertInto("calendar_entries")
    .values({
      id: "prior-calendar-successor",
      memory_id: "prior-memory-000",
      previous_entry_id: "prior-calendar-000",
      connection_id: ownerConnectionId,
      chat_key: canonicalChatKey(calendarSource.grant.scope.chat),
      recorded_at: "2026-10-02T05:03:00.000Z",
      kind: "date",
      from_at: null,
      to_at: null,
      from_date: "2026-10-03",
      to_date: "2026-10-04",
      time_zone: null,
      time_zone_source_ref_id: null,
    })
    .execute();
  expect(
    await successor.writer.readSealedPriorHeads(
      calendarSeal.work.work_key,
      successor.workerFence,
      calendarSource.grant.scope.chat,
    ),
  ).toEqual({ kind: "pending" });
});

test("sealed prior heads reject digest and calendar-row tampering", async () => {
  const f = await fixture();
  const admitted = await admitCaptured(f, "batch-prior-heads-tamper");
  await seedPriorHeads(f, admitted.sourceRefId, 1);
  const sealed = await f.writer.resolveOrSealRequiredWork(
    resolveInput(f, admitted.input.batchId, admitted.grant.scope),
  );
  if (sealed.kind !== "new_sealed")
    throw new Error(`Expected seal, got ${sealed.kind}`);
  expect(
    (
      await f.writer.readSealedPriorHeads(
        sealed.work.work_key,
        f.workerFence,
        admitted.grant.scope.chat,
      )
    ).kind,
  ).toBe("prior_heads");
  const calendarHead = await f.db
    .selectFrom("extraction_work_heads")
    .select("head_digest")
    .where("work_key", "=", sealed.work.work_key)
    .where("kind", "=", "calendar")
    .executeTakeFirstOrThrow();
  await expect(
    f.db
      .updateTable("extraction_work_heads")
      .set({ head_digest: "f".repeat(64) })
      .where("work_key", "=", sealed.work.work_key)
      .where("kind", "=", "calendar")
      .execute(),
  ).rejects.toThrow("Observed work history is immutable");
  await sql`DROP TRIGGER extraction_work_heads_immutable`.execute(f.db);
  await f.db
    .updateTable("extraction_work_heads")
    .set({ head_digest: "f".repeat(64) })
    .where("work_key", "=", sealed.work.work_key)
    .where("kind", "=", "calendar")
    .execute();
  expect(
    await f.writer.readSealedPriorHeads(
      sealed.work.work_key,
      f.workerFence,
      admitted.grant.scope.chat,
    ),
  ).toEqual({ kind: "pending" });
  await f.db
    .updateTable("extraction_work_heads")
    .set(calendarHead)
    .where("work_key", "=", sealed.work.work_key)
    .where("kind", "=", "calendar")
    .execute();
  expect(
    (
      await f.writer.readSealedPriorHeads(
        sealed.work.work_key,
        f.workerFence,
        admitted.grant.scope.chat,
      )
    ).kind,
  ).toBe("prior_heads");
  await f.db
    .updateTable("calendar_entries")
    .set({ from_date: "2026-10-03", to_date: "2026-10-04" })
    .where("id", "=", "prior-calendar-000")
    .execute();
  expect(
    await f.writer.readSealedPriorHeads(
      sealed.work.work_key,
      f.workerFence,
      admitted.grant.scope.chat,
    ),
  ).toEqual({ kind: "pending" });
});

test("sealed prior-head output stays within 100 rows per kind and 256 KiB", async () => {
  const f = await fixture();
  const admitted = await admitCaptured(f, "batch-prior-heads-bounds");
  await seedPriorHeads(f, admitted.sourceRefId, 100, 1200);
  const sealed = await f.writer.resolveOrSealRequiredWork(
    resolveInput(f, admitted.input.batchId, admitted.grant.scope),
  );
  if (sealed.kind !== "new_sealed")
    throw new Error(`Expected seal, got ${sealed.kind}`);
  const result = await f.writer.readSealedPriorHeads(
    sealed.work.work_key,
    f.workerFence,
    admitted.grant.scope.chat,
  );
  expect(result.kind).toBe("prior_heads");
  if (result.kind !== "prior_heads")
    throw new Error("Expected sealed prior heads");
  expect(result.memories).toHaveLength(100);
  expect(result.calendarEntries).toHaveLength(100);
  expect(Buffer.byteLength(JSON.stringify(result), "utf8")).toBeLessThanOrEqual(
    256 * 1024,
  );
});

test("observed chat memory sets are ordered and bounded across assigned chats", async () => {
  const twoMemories = await fixture();
  const oneChat = await admitCaptured(twoMemories, "batch-observed-heads-two");
  await seedPriorHeads(twoMemories, oneChat.sourceRefId, 2);
  const twoHeads = await readObservedChatMemoryHeads(twoMemories.db, [chatA]);
  if (twoHeads === null) throw new Error("Expected two observed memories");
  expect(twoHeads).toHaveLength(1);
  expect(
    twoHeads[0]?.memories.map(
      (memory: r<{ memoryId: string }>) => memory.memoryId,
    ),
  ).toEqual(["prior-memory-001", "prior-memory-000"]);
  for (const memory of twoHeads[0]!.memories) {
    expect(memory.projectionDigest).toMatch(/^[0-9a-f]{64}$/u);
    expect(memory.headDigest).toMatch(/^[0-9a-f]{64}$/u);
  }

  const eightMemories = await fixture();
  const chatASource = await admitCaptured(
    eightMemories,
    "batch-observed-heads-eight-a",
    "a",
    chatA,
  );
  const chatBSource = await admitCaptured(
    eightMemories,
    "batch-observed-heads-eight-b",
    "b",
    chatB,
  );
  await seedPriorHeads(eightMemories, chatASource.sourceRefId, 4, 32, 0, chatA);
  await seedPriorHeads(eightMemories, chatBSource.sourceRefId, 4, 32, 4, chatB);
  const eightHeads = await readObservedChatMemoryHeads(eightMemories.db, [
    chatA,
    chatB,
  ]);
  if (eightHeads === null) throw new Error("Expected eight observed memories");
  expect(
    eightHeads.map((head: r<(typeof eightHeads)[number]>) => head.chat),
  ).toEqual([chatA, chatB]);
  expect(
    eightHeads.map(
      (head: r<(typeof eightHeads)[number]>) => head.memories.length,
    ),
  ).toEqual([4, 4]);
  expect(
    eightHeads.flatMap((head: r<(typeof eightHeads)[number]>) => head.memories),
  ).toHaveLength(8);

  const nineMemories = await fixture();
  const ninthChatA = await admitCaptured(
    nineMemories,
    "batch-observed-heads-nine-a",
    "a",
    chatA,
  );
  const ninthChatB = await admitCaptured(
    nineMemories,
    "batch-observed-heads-nine-b",
    "b",
    chatB,
  );
  await seedPriorHeads(nineMemories, ninthChatA.sourceRefId, 8, 32, 0, chatA);
  await seedPriorHeads(nineMemories, ninthChatB.sourceRefId, 1, 32, 8, chatB);
  expect(
    await readObservedChatMemoryHeads(nineMemories.db, [chatA, chatB]),
  ).toBeNull();
});

test("no-suggestion finalization commits and exact replay reuses one batch terminal", async () => {
  const f = await fixture();
  const prepared = await prepareFinalization(
    f,
    "batch-final-no-suggestion",
    false,
  );
  let publishCalls = 0;
  let acceptCalls = 0;
  const publish = async (_proof: r<ObservedFinalProof>) => {
    publishCalls++;
    return prepared.groupReceipt;
  };
  const accept = async (candidate: r<ObservedTerminalCandidate>) => {
    acceptCalls++;
    return accepted(candidate);
  };
  const first = await f.writer.finalizeObservedWork(
    prepared.input,
    publish,
    accept,
  );
  expect(first).toMatchObject({
    kind: "committed",
    disposition: "complete_for_job",
    observationCount: 1,
  });
  const replay = await f.writer.finalizeObservedWork(
    prepared.input,
    publish,
    accept,
  );
  expect(replay).toEqual(first);
  expect({ publishCalls, acceptCalls }).toEqual({
    publishCalls: 2,
    acceptCalls: 2,
  });
  expect(
    await f.db
      .selectFrom("observation_terminals")
      .selectAll()
      .where("batch_id", "=", prepared.input.batchId)
      .execute(),
  ).toHaveLength(1);
  expect(
    await f.db
      .selectFrom("batch_terminals")
      .selectAll()
      .where("batch_id", "=", prepared.input.batchId)
      .execute(),
  ).toHaveLength(1);
});

test("multi-member finalization commits a member prefix then accepts the v2 candidate", async () => {
  const f = await fixture();
  const { batch } = await receiveTwoMemberSameDay(f, "batch-final-two-members");
  const works: Array<{
    workKey: string;
    sourceRefId: string;
    receiptId: string;
  }> = [];
  for (let memberIndex = 0; memberIndex < 2; memberIndex += 1) {
    const resolved = await f.writer.resolveOrSealRequiredWork({
      ...resolveInput(f, batch.input.batchId, batch.grant.scope, memberIndex),
      eligibleMemberIndices: [0, 1],
      context: contextProofForMember(memberIndex),
    });
    if (resolved.kind !== "new_sealed")
      throw new Error(`Expected member seal, got ${resolved.kind}`);
    const extraction = await f.writer.reserveExtractionAttempt(
      extractionAttempt(resolved.work.work_key),
    );
    if (extraction.kind !== "reserved")
      throw new Error(`Expected extraction attempt, got ${extraction.kind}`);
    expect(
      await f.writer.settleExtractionAttempt(
        settlement(
          extraction.attemptId,
          resolved.work.work_key,
          "no_candidate",
          {
            kind: "known",
            inputTokens: 2,
            outputTokens: 1,
            totalTokens: 3,
          },
        ),
      ),
    ).toBe("settled");
    const parent = await f.db
      .selectFrom("source_parent_heads")
      .select("original_message_at")
      .where("generation", "=", 1)
      .executeTakeFirstOrThrow();
    if (parent.original_message_at === null)
      throw new Error("Expected source timestamp");
    const outcome = {
      ...noMemoryOutcomeInput(
        resolved.work.work_key,
        resolved.sourceRefId,
        parent.original_message_at,
      ),
      receiptId: `no-memory-member-${memberIndex}`,
    };
    expect(
      await f.writer.commitNoMemoryOutcome(outcome, {
        workKey: resolved.work.work_key,
        attemptId: extraction.attemptId,
        parsedResultDigest: (memberIndex + 1).toString().repeat(64),
      }),
    ).toMatchObject({ kind: "committed" });
    const inputDigest = (memberIndex + 3).toString().repeat(64);
    const classificationRevision = `class-member-${memberIndex}`;
    const classification = await f.writer.reserveClassificationAttempt({
      ...extractionAttempt(resolved.work.work_key, inputDigest),
      sourceRefId: resolved.sourceRefId,
      classificationRevision,
    });
    if (classification.kind !== "reserved")
      throw new Error(
        `Expected classification attempt, got ${classification.kind}`,
      );
    expect(
      await f.writer.settleClassificationAttempt(
        settlement(
          classification.attemptId,
          resolved.work.work_key,
          "ready",
          { kind: "known", inputTokens: 1, outputTokens: 1, totalTokens: 2 },
          inputDigest,
        ),
      ),
    ).toBe("settled");
    const receipt = await f.writer.recordClassificationReceipt(
      { tenantId, workerFence: f.workerFence },
      {
        workKey: resolved.work.work_key,
        attemptId: classification.attemptId,
        inputDigest,
        modelRevision: "gpt-6-luna-v1",
        promptRevision: "prompt-v1",
      },
      {
        sourceRefId: resolved.sourceRefId,
        classificationRevision,
        replyable: false,
      },
    );
    if (receipt.kind !== "recorded")
      throw new Error(`Expected classification receipt, got ${receipt.kind}`);
    works.push({
      workKey: resolved.work.work_key,
      sourceRefId: resolved.sourceRefId,
      receiptId: receipt.receiptId,
    });
  }
  const heads = await readObservedChatMemoryHeads(f.db, [
    batch.grant.scope.chat,
  ]);
  if (heads === null) throw new Error("Expected chat memory heads");
  let acceptCalls = 0;
  const publish = async (_proof: r<ObservedFinalProof>) => ({
    kind: "group_receipt" as const,
    receiptId: "c".repeat(64),
    attemptId: "d".repeat(64),
    disposition: "no_suggestion" as const,
    resultDigest: "e".repeat(64),
  });
  const accept = async (candidate: r<ObservedTerminalCandidate>) => {
    acceptCalls += 1;
    expect(candidate.contextProofs).toHaveLength(2);
    expect(candidate.snapshot.member_count).toBe(2);
    return accepted(candidate);
  };
  const first = await f.writer.finalizeObservedWork(
    {
      tenantId,
      databaseName,
      batchId: batch.input.batchId,
      memberIndex: 0,
      workKey: works[0]!.workKey,
      workerFence: f.workerFence,
      classificationReceiptId: works[0]!.receiptId,
      heads,
    },
    publish,
    accept,
  );
  expect(first.kind).toBe("member_committed");
  expect(acceptCalls).toBe(0);
  const final = await f.writer.finalizeObservedWork(
    {
      tenantId,
      databaseName,
      batchId: batch.input.batchId,
      memberIndex: 1,
      workKey: works[1]!.workKey,
      workerFence: f.workerFence,
      classificationReceiptId: works[1]!.receiptId,
      heads,
    },
    publish,
    accept,
  );
  expect(final).toMatchObject({ kind: "committed", observationCount: 2 });
  expect(acceptCalls).toBe(1);
  expect(
    await f.db
      .selectFrom("batch_terminals")
      .selectAll()
      .where("batch_id", "=", batch.input.batchId)
      .execute(),
  ).toHaveLength(1);
});

test("multi-member child proof cannot be spliced after it is sealed", async () => {
  const f = await fixture();
  const { batch } = await receiveTwoMemberSameDay(
    f,
    "batch-final-spliced-proof",
  );
  const root = await f.writer.resolveOrSealRequiredWork({
    ...resolveInput(f, batch.input.batchId, batch.grant.scope),
    eligibleMemberIndices: [0, 1],
    context: contextProofForMember(0),
  });
  if (root.kind !== "new_sealed")
    throw new Error(`Expected root seal, got ${root.kind}`);
  const child = await f.writer.resolveOrSealRequiredWork({
    ...resolveInput(f, batch.input.batchId, batch.grant.scope, 1),
    eligibleMemberIndices: [0, 1],
    context: contextProofForMember(1),
  });
  if (child.kind !== "new_sealed")
    throw new Error(`Expected child seal, got ${child.kind}`);
  const rootProof = await f.db
    .selectFrom("observed_snapshot_context_proofs")
    .select("proof_payload")
    .where("batch_id", "=", batch.input.batchId)
    .where("member_index", "=", 0)
    .executeTakeFirstOrThrow();
  await expect(
    f.db
      .updateTable("observed_snapshot_context_proofs")
      .set({ proof_payload: rootProof.proof_payload })
      .where("batch_id", "=", batch.input.batchId)
      .where("member_index", "=", 1)
      .execute(),
  ).rejects.toThrow("Observed work history is immutable");
  expect(
    await f.db
      .selectFrom("observation_terminals")
      .selectAll()
      .where("batch_id", "=", batch.input.batchId)
      .execute(),
  ).toEqual([]);
});

test("held publish serializes a source write and a pending publication releases the writer queue", async () => {
  const f = await fixture();
  const prepared = await prepareFinalization(
    f,
    "batch-final-held-publish",
    false,
  );
  const publishStarted = Promise.withResolvers<void>();
  const publishGate = Promise.withResolvers<{ kind: "pending" }>();
  const finalizing = f.writer.finalizeObservedWork(
    prepared.input,
    async (_proof: r<ObservedFinalProof>) => {
      publishStarted.resolve();
      return publishGate.promise;
    },
    async (candidate: r<ObservedTerminalCandidate>) => accepted(candidate),
  );
  await publishStarted;
  let sourceWriteSettled = false;
  const sourceWrite = f.writer.commitSourceChange({
    kind: "delete_message",
    operationId: "queued-after-publish-pending",
    tenantId,
    connectionId: ownerConnectionId,
    workerFence: 1,
    source: { chat: prepared.grant.scope.chat, messageId: "message-a" },
    expectedParentGeneration: 1,
    observedAt,
  });
  void sourceWrite.then(() => {
    sourceWriteSettled = true;
  });
  await Promise.resolve();
  expect(sourceWriteSettled).toBe(false);
  publishGate.resolve({ kind: "pending" });
  expect(await finalizing).toEqual({ kind: "pending" });
  expect((await sourceWrite).kind).toBe("committed");
  expect(sourceWriteSettled).toBe(true);
});

test("publish-time source mutation invalidates proof and prevents terminal acceptance", async () => {
  const f = await fixture();
  const prepared = await prepareFinalization(
    f,
    "batch-final-publish-mutates",
    false,
  );
  let acceptCalls = 0;
  const result = await f.writer.finalizeObservedWork(
    prepared.input,
    async (_proof: r<ObservedFinalProof>) => {
      const mutated = await commitConditionalSourceChange(f.db, {
        kind: "delete_message",
        operationId: "inside-publish-delete",
        tenantId,
        connectionId: ownerConnectionId,
        workerFence: 1,
        source: { chat: prepared.grant.scope.chat, messageId: "message-a" },
        expectedParentGeneration: 1,
        observedAt,
      });
      expect(mutated.kind).toBe("committed");
      return prepared.groupReceipt;
    },
    async (candidate: r<ObservedTerminalCandidate>) => {
      acceptCalls++;
      return accepted(candidate);
    },
  );
  expect(result).toEqual({ kind: "pending" });
  expect(acceptCalls).toBe(0);
  expect(
    await f.db
      .selectFrom("observation_terminals")
      .selectAll()
      .where("batch_id", "=", prepared.input.batchId)
      .execute(),
  ).toEqual([]);
});

test("empty, added, and removed memory sets invalidate finalization before publication", async () => {
  const empty = await fixture();
  const emptyPrepared = await prepareFinalization(
    empty,
    "batch-final-empty-to-nonempty",
    false,
  );
  expect(emptyPrepared.input.heads[0]?.memories).toEqual([]);
  const emptySource = await empty.db
    .selectFrom("extraction_work_sources")
    .select("source_ref_id")
    .where("work_key", "=", emptyPrepared.workKey)
    .where("role", "=", "source")
    .executeTakeFirstOrThrow();
  await seedPriorHeads(empty, emptySource.source_ref_id, 1);
  await expectPendingFinalization(empty, emptyPrepared);

  const added = await fixture();
  const addedPrepared = await prepareFinalization(
    added,
    "batch-final-added-memory",
    false,
    2,
  );
  const firstMemoryId = addedPrepared.input.heads[0]?.memories[0]?.memoryId;
  if (firstMemoryId === undefined)
    throw new Error("Expected observed memory set");
  const citation = await added.db
    .selectFrom("memory_citations")
    .select("source_ref_id")
    .where("memory_id", "=", firstMemoryId)
    .executeTakeFirstOrThrow();
  await seedPriorHeads(added, citation.source_ref_id, 1, 32, 2);
  await expectPendingFinalization(added, addedPrepared);

  const removed = await fixture();
  const removedPrepared = await prepareFinalization(
    removed,
    "batch-final-removed-memory",
    false,
    2,
  );
  const removedMemoryId = removedPrepared.input.heads[0]?.memories[1]?.memoryId;
  if (removedMemoryId === undefined)
    throw new Error("Expected second observed memory");
  await removed.db
    .deleteFrom("memory_active")
    .where("memory_id", "=", removedMemoryId)
    .execute();
  await expectPendingFinalization(removed, removedPrepared);
});

test("memory content and citation drift invalidate finalization before publication", async () => {
  const changedContent = await fixture();
  const contentPrepared = await prepareFinalization(
    changedContent,
    "batch-final-content-drift",
    false,
    1,
  );
  const contentMemoryId = contentPrepared.input.heads[0]?.memories[0]?.memoryId;
  if (contentMemoryId === undefined)
    throw new Error("Expected observed memory for content drift");
  await changedContent.db
    .updateTable("memory_events")
    .set({ content: "x".repeat(48) })
    .where("id", "=", contentMemoryId)
    .execute();
  await expectPendingFinalization(changedContent, contentPrepared);

  const changedCitations = await fixture();
  const citationPrepared = await prepareFinalization(
    changedCitations,
    "batch-final-citation-drift",
    false,
    1,
  );
  const citationMemoryId =
    citationPrepared.input.heads[0]?.memories[0]?.memoryId;
  if (citationMemoryId === undefined)
    throw new Error("Expected observed memory for citation drift");
  await changedCitations.db
    .deleteFrom("memory_citations")
    .where("memory_id", "=", citationMemoryId)
    .execute();
  await expectPendingFinalization(changedCitations, citationPrepared);
});

test("source, memory, and calendar head changes invalidate finalization before publication", async () => {
  const staleSource = await fixture();
  const sourcePrepared = await prepareFinalization(
    staleSource,
    "batch-final-stale-source",
    false,
  );
  await staleSource.writer.commitSourceChange({
    kind: "delete_message",
    operationId: "delete-before-finalize",
    tenantId,
    connectionId: ownerConnectionId,
    workerFence: 1,
    source: { chat: sourcePrepared.grant.scope.chat, messageId: "message-a" },
    expectedParentGeneration: 1,
    observedAt,
  });
  let sourcePublishes = 0;
  expect(
    await staleSource.writer.finalizeObservedWork(
      sourcePrepared.input,
      async (_proof: r<ObservedFinalProof>) => {
        sourcePublishes++;
        return sourcePrepared.groupReceipt;
      },
      async (candidate: r<ObservedTerminalCandidate>) => accepted(candidate),
    ),
  ).toEqual({ kind: "pending" });
  expect(sourcePublishes).toBe(0);

  const staleMemory = await fixture();
  const memoryPrepared = await prepareFinalization(
    staleMemory,
    "batch-final-stale-memory",
    false,
    1,
  );
  const memoryId = memoryPrepared.input.heads[0]?.memories[0]?.memoryId;
  if (memoryId === undefined) throw new Error("Expected observed memory head");
  await staleMemory.db
    .deleteFrom("memory_active")
    .where("memory_id", "=", memoryId)
    .execute();
  let memoryPublishes = 0;
  expect(
    await staleMemory.writer.finalizeObservedWork(
      memoryPrepared.input,
      async (_proof: r<ObservedFinalProof>) => {
        memoryPublishes++;
        return memoryPrepared.groupReceipt;
      },
      async (candidate: r<ObservedTerminalCandidate>) => accepted(candidate),
    ),
  ).toEqual({ kind: "pending" });
  expect(memoryPublishes).toBe(0);

  const staleCalendar = await fixture();
  const calendarPrepared = await prepareFinalization(
    staleCalendar,
    "batch-final-stale-calendar",
    false,
    1,
  );
  const calendarMemory = calendarPrepared.input.heads[0]?.memories[0]?.memoryId;
  if (calendarMemory === undefined)
    throw new Error("Expected observed calendar memory");
  await staleCalendar.db
    .updateTable("calendar_entries")
    .set({ from_date: "2026-10-03", to_date: "2026-10-04" })
    .where("memory_id", "=", calendarMemory)
    .execute();
  let calendarPublishes = 0;
  expect(
    await staleCalendar.writer.finalizeObservedWork(
      calendarPrepared.input,
      async (_proof: r<ObservedFinalProof>) => {
        calendarPublishes++;
        return calendarPrepared.groupReceipt;
      },
      async (candidate: r<ObservedTerminalCandidate>) => accepted(candidate),
    ),
  ).toEqual({ kind: "pending" });
  expect(calendarPublishes).toBe(0);
});

test("finalization close waits for held acceptance and a thrown publisher does not poison queued writes", async () => {
  const held = await fixture();
  const prepared = await prepareFinalization(
    held,
    "batch-final-held-accept",
    true,
  );
  const acceptStarted = Promise.withResolvers<void>();
  const acceptGate = Promise.withResolvers<void>();
  const finalizing = held.writer.finalizeObservedWork(
    prepared.input,
    async (_proof: r<ObservedFinalProof>) => prepared.groupReceipt,
    async (candidate: r<ObservedTerminalCandidate>) => {
      acceptStarted.resolve();
      await acceptGate.promise;
      return accepted(candidate);
    },
  );
  await acceptStarted;
  let closed = false;
  const closing = held.writer.close().then(() => {
    closed = true;
  });
  await Promise.resolve();
  expect(closed).toBe(false);
  acceptGate.resolve();
  expect((await finalizing).kind).toBe("committed");
  await closing;
  expect(closed).toBe(true);

  const thrown = await fixture();
  const failedPreparation = await prepareFinalization(
    thrown,
    "batch-final-throw-publish",
    false,
  );
  const failing = thrown.writer.finalizeObservedWork(
    failedPreparation.input,
    async (_proof: r<ObservedFinalProof>) => {
      throw new Error("synthetic publish failure");
    },
    async (candidate: r<ObservedTerminalCandidate>) => accepted(candidate),
  );
  let queuedSettled = false;
  const queued = thrown.writer.commitSourceChange({
    kind: "delete_message",
    operationId: "after-publisher-throw",
    tenantId,
    connectionId: ownerConnectionId,
    workerFence: 1,
    source: {
      chat: failedPreparation.grant.scope.chat,
      messageId: "message-a",
    },
    expectedParentGeneration: 1,
    observedAt,
  });
  void queued.then(() => {
    queuedSettled = true;
  });
  await expect(failing).rejects.toThrow("synthetic publish failure");
  expect((await queued).kind).toBe("committed");
  expect(queuedSettled).toBe(true);
});
