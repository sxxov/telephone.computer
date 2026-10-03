import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { sql, type Kysely } from "kysely";
import {
  IngestResource,
  type IngestScope,
} from "../../packages/contracts/src/control.js";
import type {
  ReceivedMember,
  StageDeclaration,
  IngestSocketGrant,
} from "../../packages/contracts/src/ingest.js";
import {
  canonicalChatKey,
  type SourceMessageRef,
} from "../../packages/contracts/src/source.js";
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
  type FinalizeObservedWorkInput,
  type ObservedFinalProof,
  type ObservedGroupReceipt,
  type ObservedTerminalCandidate,
} from "../../packages/storage/src/observed-work.js";
import type { AcceptedPaidChatTerminal } from "@telephone/contracts/observed-work";

const dbs: Kysely<TenantSchema>[] = [];
const writers: TenantWriter[] = [];
const dirs: string[] = [];
const tenantId = "tenant-observed-work-a";
const databaseName = "tenant-observed-work-a-db";
const reservationId = "reservation-observed-work-a";
const ownerConnectionId = "owner-observed-work-a";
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
  const dir = mkdtempSync(join("/private/tmp", "telephone-observed-work-"));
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
  const chat = args.chat ?? {
    network: "whatsapp",
    accountId: "account-a",
    conversationId: "chat-a",
  };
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
): Promise<void> {
  const chat = {
    network: "whatsapp",
    accountId: "account-a",
    conversationId: "chat-a",
  } as const;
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
) {
  const captured = await received(f, { batchId, device });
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

async function prepareFinalization(
  f: wr<Awaited<ReturnType<typeof fixture>>>,
  batchId: string,
  replyable: boolean,
  includePriorHeads = false,
): Promise<{
  input: FinalizeObservedWorkInput;
  workKey: string;
  groupReceipt: ObservedGroupReceipt;
  grant: IngestSocketGrant;
}> {
  const admitted = await admitCaptured(f, batchId);
  if (includePriorHeads) await seedPriorHeads(f, admitted.sourceRefId, 1);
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
  await expect(
    f.writer.resolveOrSealRequiredWork({
      ...resolveInput(f, input.batchId, batch.grant.scope, 2),
      eligibleMemberIndices: [1, 2],
    }),
  ).rejects.toThrow("Invalid observed work identity");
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

test("multi-member batch stays pending until each admitted member has a terminal", async () => {
  const f = await fixture();
  const chat = {
    network: "whatsapp",
    accountId: "account-a",
    conversationId: "chat-a",
  } as const;
  const batch = await received(f, {
    batchId: "batch-final-two-members",
    device: "a",
    members: [
      {
        kind: "message",
        sequence: "1",
        eventId: "member-a",
        observedAt,
        source: { chat, messageId: "message-a", partId: "part-a" },
        sourceTimestamp: originalAt,
        originalMessageAt: originalAt,
      },
      {
        kind: "message",
        sequence: "2",
        eventId: "member-b",
        observedAt,
        source: { chat, messageId: "message-b", partId: "part-b" },
        sourceTimestamp: originalAt,
        originalMessageAt: originalAt,
      },
    ],
  });
  const firstInput = { ...batch.input, memberIndex: 0 };
  const secondInput = {
    ...batch.input,
    memberIndex: 1,
    semanticDigest: "f".repeat(64),
  };
  const firstProposal = await freezeFirstOriginalProposal(f.db, firstInput);
  const secondProposal = await freezeFirstOriginalProposal(f.db, secondInput);
  if (firstProposal.kind !== "frozen" || secondProposal.kind !== "frozen")
    throw new Error("Expected both source proposals");
  expect((await commitClaimedFirstOriginal(f.db, firstProposal)).kind).toBe(
    "committed",
  );
  expect((await commitClaimedFirstOriginal(f.db, secondProposal)).kind).toBe(
    "committed",
  );
  const resolved = await f.writer.resolveOrSealRequiredWork({
    ...resolveInput(f, firstInput.batchId, batch.grant.scope),
    eligibleMemberIndices: [0, 1],
  });
  if (resolved.kind !== "new_sealed")
    throw new Error(`Expected first work seal, got ${resolved.kind}`);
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
  const exactSourceTime = await f.db
    .selectFrom("source_parent_heads")
    .select("original_message_at")
    .where("generation", "=", 1)
    .executeTakeFirstOrThrow();
  if (exactSourceTime.original_message_at === null)
    throw new Error("Expected source timestamp");
  const noMemory = noMemoryOutcomeInput(
    resolved.work.work_key,
    resolved.sourceRefId,
    exactSourceTime.original_message_at,
  );
  expect(
    await f.writer.commitNoMemoryOutcome(noMemory, {
      workKey: resolved.work.work_key,
      attemptId: extraction.attemptId,
      parsedResultDigest: "a".repeat(64),
    }),
  ).toMatchObject({ kind: "committed" });
  const digest = "b".repeat(64);
  const revision = "class-batch-final-member-a";
  const classificationAttempt = await f.writer.reserveClassificationAttempt({
    ...extractionAttempt(resolved.work.work_key, digest),
    sourceRefId: resolved.sourceRefId,
    classificationRevision: revision,
  });
  if (classificationAttempt.kind !== "reserved")
    throw new Error(
      `Expected classifier attempt, got ${classificationAttempt.kind}`,
    );
  expect(
    await f.writer.settleClassificationAttempt(
      settlement(
        classificationAttempt.attemptId,
        resolved.work.work_key,
        "ready",
        { kind: "known", inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        digest,
      ),
    ),
  ).toBe("settled");
  const classificationReceipt = await f.writer.recordClassificationReceipt(
    { tenantId, workerFence: 1 },
    {
      workKey: resolved.work.work_key,
      attemptId: classificationAttempt.attemptId,
      inputDigest: digest,
      modelRevision: "gpt-6-luna-v1",
      promptRevision: "prompt-v1",
    },
    {
      sourceRefId: resolved.sourceRefId,
      classificationRevision: revision,
      replyable: false,
    },
  );
  if (classificationReceipt.kind !== "recorded")
    throw new Error(
      `Expected classification receipt, got ${classificationReceipt.kind}`,
    );
  const heads = await readObservedChatMemoryHeads(f.db, [chat]);
  if (heads === null) throw new Error("Expected chat head result");
  let acceptedCalls = 0;
  const pending = await f.writer.finalizeObservedWork(
    {
      tenantId,
      databaseName,
      batchId: firstInput.batchId,
      memberIndex: 0,
      workKey: resolved.work.work_key,
      workerFence: 1,
      classificationReceiptId: classificationReceipt.receiptId,
      heads,
    },
    async (_proof: r<ObservedFinalProof>) => ({
      kind: "group_receipt",
      receiptId: "c".repeat(64),
      attemptId: "d".repeat(64),
      disposition: "no_suggestion",
      resultDigest: "e".repeat(64),
    }),
    async (candidate: r<ObservedTerminalCandidate>) => {
      acceptedCalls++;
      return accepted(candidate);
    },
  );
  expect(pending).toEqual({ kind: "pending" });
  expect(acceptedCalls).toBe(0);
  expect(
    await f.db
      .selectFrom("observation_terminals")
      .selectAll()
      .where("batch_id", "=", firstInput.batchId)
      .execute(),
  ).toHaveLength(1);
  expect(
    await f.db
      .selectFrom("batch_terminals")
      .selectAll()
      .where("batch_id", "=", firstInput.batchId)
      .execute(),
  ).toEqual([]);
});

test("multi-member finalization rejects sibling terminals from mixed snapshots", async () => {
  const f = await fixture();
  const chat = {
    network: "whatsapp",
    accountId: "account-a",
    conversationId: "chat-a",
  } as const;
  const batch = await received(f, {
    batchId: "batch-final-mixed-snapshots",
    device: "a",
    members: [
      {
        kind: "message",
        sequence: "1",
        eventId: "mixed-a",
        observedAt,
        source: { chat, messageId: "message-a", partId: "part-a" },
        sourceTimestamp: originalAt,
        originalMessageAt: originalAt,
      },
      {
        kind: "message",
        sequence: "2",
        eventId: "mixed-b",
        observedAt,
        source: { chat, messageId: "message-b", partId: "part-b" },
        sourceTimestamp: originalAt,
        originalMessageAt: originalAt,
      },
    ],
  });
  const firstInput = { ...batch.input, memberIndex: 0 };
  const secondInput = {
    ...batch.input,
    memberIndex: 1,
    semanticDigest: "f".repeat(64),
  };
  const firstProposal = await freezeFirstOriginalProposal(f.db, firstInput);
  const secondProposal = await freezeFirstOriginalProposal(f.db, secondInput);
  if (firstProposal.kind !== "frozen" || secondProposal.kind !== "frozen")
    throw new Error("Expected both proposals");
  expect((await commitClaimedFirstOriginal(f.db, firstProposal)).kind).toBe(
    "committed",
  );
  expect((await commitClaimedFirstOriginal(f.db, secondProposal)).kind).toBe(
    "committed",
  );
  const firstWork = await f.writer.resolveOrSealRequiredWork({
    ...resolveInput(f, firstInput.batchId, batch.grant.scope),
    eligibleMemberIndices: [0, 1],
  });
  if (firstWork.kind !== "new_sealed")
    throw new Error(`Expected first work seal, got ${firstWork.kind}`);
  const firstAttempt = await f.writer.reserveExtractionAttempt(
    extractionAttempt(firstWork.work.work_key),
  );
  if (firstAttempt.kind !== "reserved")
    throw new Error(`Expected first attempt, got ${firstAttempt.kind}`);
  expect(
    await f.writer.settleExtractionAttempt(
      settlement(
        firstAttempt.attemptId,
        firstWork.work.work_key,
        "no_candidate",
        { kind: "known", inputTokens: 2, outputTokens: 1, totalTokens: 3 },
      ),
    ),
  ).toBe("settled");
  const exactTime = await f.db
    .selectFrom("source_parent_heads")
    .select("original_message_at")
    .where("generation", "=", 1)
    .executeTakeFirstOrThrow();
  if (exactTime.original_message_at === null)
    throw new Error("Expected first source time");
  const noMemory = noMemoryOutcomeInput(
    firstWork.work.work_key,
    firstWork.sourceRefId,
    exactTime.original_message_at,
  );
  expect(
    await f.writer.commitNoMemoryOutcome(noMemory, {
      workKey: firstWork.work.work_key,
      attemptId: firstAttempt.attemptId,
      parsedResultDigest: "a".repeat(64),
    }),
  ).toMatchObject({ kind: "committed" });
  const digestA = "b".repeat(64);
  const revisionA = "class-mixed-member-a";
  const classificationA = await f.writer.reserveClassificationAttempt({
    ...extractionAttempt(firstWork.work.work_key, digestA),
    sourceRefId: firstWork.sourceRefId,
    classificationRevision: revisionA,
  });
  if (classificationA.kind !== "reserved")
    throw new Error(`Expected classifier A, got ${classificationA.kind}`);
  expect(
    await f.writer.settleClassificationAttempt(
      settlement(
        classificationA.attemptId,
        firstWork.work.work_key,
        "ready",
        { kind: "known", inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        digestA,
      ),
    ),
  ).toBe("settled");
  const receiptA = await f.writer.recordClassificationReceipt(
    { tenantId, workerFence: 1 },
    {
      workKey: firstWork.work.work_key,
      attemptId: classificationA.attemptId,
      inputDigest: digestA,
      modelRevision: "gpt-6-luna-v1",
      promptRevision: "prompt-v1",
    },
    {
      sourceRefId: firstWork.sourceRefId,
      classificationRevision: revisionA,
      replyable: false,
    },
  );
  if (receiptA.kind !== "recorded")
    throw new Error(`Expected receipt A, got ${receiptA.kind}`);
  const heads = await readObservedChatMemoryHeads(f.db, [chat]);
  if (heads === null) throw new Error("Expected memory heads");
  const publishA = async (_proof: r<ObservedFinalProof>) => ({
    kind: "group_receipt" as const,
    receiptId: "c".repeat(64),
    attemptId: "d".repeat(64),
    disposition: "no_suggestion" as const,
    resultDigest: "e".repeat(64),
  });
  const inputA: FinalizeObservedWorkInput = {
    tenantId,
    databaseName,
    batchId: firstInput.batchId,
    memberIndex: 0,
    workKey: firstWork.work.work_key,
    workerFence: 1,
    classificationReceiptId: receiptA.receiptId,
    heads,
  };
  expect(
    await f.writer.finalizeObservedWork(
      inputA,
      publishA,
      async (candidate: r<ObservedTerminalCandidate>) => accepted(candidate),
    ),
  ).toEqual({ kind: "pending" });

  const secondBatch = await received(f, {
    batchId: "batch-final-member-b",
    device: "b",
    members: [
      {
        kind: "message",
        sequence: "9",
        eventId: "member-b-replay",
        observedAt,
        source: { chat, messageId: "message-b", partId: "part-b" },
        sourceTimestamp: originalAt,
        originalMessageAt: originalAt,
      },
    ],
  });
  const secondBatchInput = {
    ...secondBatch.input,
    semanticDigest: "f".repeat(64),
  };
  const replayProposal = await freezeFirstOriginalProposal(
    f.db,
    secondBatchInput,
  );
  if (replayProposal.kind !== "frozen")
    throw new Error(
      `Expected source replay proposal, got ${replayProposal.kind}`,
    );
  expect((await commitClaimedFirstOriginal(f.db, replayProposal)).kind).toBe(
    "referenced_replay",
  );
  const secondWork = await f.writer.resolveOrSealRequiredWork(
    resolveInput(f, secondBatchInput.batchId, secondBatch.grant.scope),
  );
  if (secondWork.kind !== "new_sealed")
    throw new Error(`Expected second work seal, got ${secondWork.kind}`);
  const secondAttempt = await f.writer.reserveExtractionAttempt(
    extractionAttempt(secondWork.work.work_key),
  );
  if (secondAttempt.kind !== "reserved")
    throw new Error(`Expected second attempt, got ${secondAttempt.kind}`);
  expect(
    await f.writer.settleExtractionAttempt(
      settlement(
        secondAttempt.attemptId,
        secondWork.work.work_key,
        "no_candidate",
        { kind: "known", inputTokens: 2, outputTokens: 1, totalTokens: 3 },
      ),
    ),
  ).toBe("settled");
  const noMemoryB = {
    ...noMemoryOutcomeInput(
      secondWork.work.work_key,
      secondWork.sourceRefId,
      exactTime.original_message_at,
    ),
    receiptId: "no-memory-receipt-b",
  };
  expect(
    await f.writer.commitNoMemoryOutcome(noMemoryB, {
      workKey: secondWork.work.work_key,
      attemptId: secondAttempt.attemptId,
      parsedResultDigest: "1".repeat(64),
    }),
  ).toMatchObject({ kind: "committed" });
  const digestB = "2".repeat(64);
  const revisionB = "class-mixed-member-b";
  const classificationB = await f.writer.reserveClassificationAttempt({
    ...extractionAttempt(secondWork.work.work_key, digestB),
    sourceRefId: secondWork.sourceRefId,
    classificationRevision: revisionB,
  });
  if (classificationB.kind !== "reserved")
    throw new Error(`Expected classifier B, got ${classificationB.kind}`);
  expect(
    await f.writer.settleClassificationAttempt(
      settlement(
        classificationB.attemptId,
        secondWork.work.work_key,
        "ready",
        { kind: "known", inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        digestB,
      ),
    ),
  ).toBe("settled");
  const receiptB = await f.writer.recordClassificationReceipt(
    { tenantId, workerFence: 1 },
    {
      workKey: secondWork.work.work_key,
      attemptId: classificationB.attemptId,
      inputDigest: digestB,
      modelRevision: "gpt-6-luna-v1",
      promptRevision: "prompt-v1",
    },
    {
      sourceRefId: secondWork.sourceRefId,
      classificationRevision: revisionB,
      replyable: false,
    },
  );
  if (receiptB.kind !== "recorded")
    throw new Error(`Expected receipt B, got ${receiptB.kind}`);

  const useA = await f.db
    .selectFrom("snapshot_work_uses")
    .selectAll()
    .where("batch_id", "=", firstInput.batchId)
    .where("member_index", "=", 0)
    .executeTakeFirstOrThrow();
  const snapshot = await f.db
    .selectFrom("observed_snapshots")
    .selectAll()
    .where("snapshot_id", "=", useA.snapshot_id)
    .executeTakeFirstOrThrow();
  const siblings = await f.db
    .selectFrom("observed_snapshot_members")
    .selectAll()
    .where("snapshot_id", "=", useA.snapshot_id)
    .execute();
  const admitted = await f.db
    .selectFrom("observed_snapshot_admitted_sources")
    .selectAll()
    .where("snapshot_id", "=", useA.snapshot_id)
    .execute();
  const secondSnapshotId = "8".repeat(64);
  await f.db
    .insertInto("observed_snapshots")
    .values({ ...snapshot, snapshot_id: secondSnapshotId })
    .execute();
  for (const row of siblings)
    await f.db
      .insertInto("observed_snapshot_members")
      .values({ ...row, snapshot_id: secondSnapshotId })
      .execute();
  for (const row of admitted)
    await f.db
      .insertInto("observed_snapshot_admitted_sources")
      .values({ ...row, snapshot_id: secondSnapshotId })
      .execute();
  await f.db
    .insertInto("snapshot_work_uses")
    .values({
      tenant_id: tenantId,
      database_name: databaseName,
      batch_id: firstInput.batchId,
      member_index: 1,
      snapshot_id: secondSnapshotId,
      snapshot_ordinal: 1,
      work_key: secondWork.work.work_key,
    })
    .execute();
  const inputB: FinalizeObservedWorkInput = {
    tenantId,
    databaseName,
    batchId: firstInput.batchId,
    memberIndex: 1,
    workKey: secondWork.work.work_key,
    workerFence: 1,
    classificationReceiptId: receiptB.receiptId,
    heads,
  };
  let acceptedCalls = 0;
  expect(
    await f.writer.finalizeObservedWork(
      inputB,
      publishA,
      async (candidate: r<ObservedTerminalCandidate>) => {
        acceptedCalls++;
        return accepted(candidate);
      },
    ),
  ).toEqual({ kind: "pending" });
  expect(acceptedCalls).toBe(0);
  expect(
    await f.db
      .selectFrom("observation_terminals")
      .selectAll()
      .where("batch_id", "=", firstInput.batchId)
      .execute(),
  ).toHaveLength(2);
  expect(
    await f.db
      .selectFrom("batch_terminals")
      .selectAll()
      .where("batch_id", "=", firstInput.batchId)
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
    true,
  );
  const memoryId = memoryPrepared.input.heads[0]?.memoryId;
  if (memoryId === null || memoryId === undefined)
    throw new Error("Expected observed memory head");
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
    true,
  );
  const calendarMemory = calendarPrepared.input.heads[0]?.memoryId;
  if (calendarMemory === null || calendarMemory === undefined)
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
