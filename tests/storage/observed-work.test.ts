import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { Kysely } from "kysely";
import { IngestResource, type IngestScope } from "../../packages/contracts/src/control.js";
import type { ReceivedMember, StageDeclaration, IngestSocketGrant } from "../../packages/contracts/src/ingest.js";
import type { SourceMessageRef } from "../../packages/contracts/src/source.js";
import { establishIngestFence } from "../../packages/control/src/tenants.js";
import { commitClaimedFirstOriginal, freezeFirstOriginalProposal, type FirstOriginalInput } from "../../packages/storage/src/source-admission.js";
import { commitConditionalSourceChange } from "../../packages/storage/src/source-change.js";
import { firstOriginalIdentity } from "../../packages/storage/src/source-original-identity.js";
import { recordReceivedManifest } from "../../packages/storage/src/received-manifests.js";
import { migrateTenant } from "../../packages/storage/src/migrate.js";
import { openTenantDatabase, claimTenantIdentity, TenantWriter, type CommitMemoryInput, type CommitNoMemoryInput, type TenantSchema } from "../../packages/storage/src/tenant.js";
import type { ObservedAttemptSettlement, ReserveClassificationAttemptInput, ReserveExtractionAttemptInput } from "../../packages/storage/src/observed-work.js";
import type { ReplyabilityClassification } from "@telephone/contracts/suggestions";

const dbs: Kysely<TenantSchema>[] = [];
const writers: TenantWriter[] = [];
const dirs: string[] = [];
const tenantId = "tenant-observed-work-a";
const databaseName = "tenant-observed-work-a-db";
const reservationId = "reservation-observed-work-a";
const ownerConnectionId = "owner-observed-work-a";
const resource = IngestResource.assert({ slotId: "slot-a", workerId: "worker-a", machineId: "machine-a", volumeId: "volume-a", resourceGeneration: 1 });
const originalAt = "2026-10-02T05:00:00.123456789Z";
const observedAt = "2026-10-02T05:01:00.987654321Z";
const contextProof = { grantId: "context-grant-a", socketId: "context-socket-a", callId: "context-call-a", ordinal: 1, requestDigest: "a".repeat(64), resultDigest: "b".repeat(64) } as const;

afterEach(async () => { for (const writer of writers) await writer.close(); for (const db of dbs) await db.destroy(); for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); dbs.length = 0; writers.length = 0; dirs.length = 0; });

async function fixture() {
  const dir = mkdtempSync(join("/private/tmp", "telephone-observed-work-")); dirs.push(dir);
  const db = await openTenantDatabase(`file:${join(dir, "tenant.db")}`); dbs.push(db); await migrateTenant(db); await claimTenantIdentity(db, tenantId, databaseName);
  const fence = await establishIngestFence(db, { tenantId, databaseName, reservationId, resource });
  if (fence.kind !== "claimed") throw new Error(`Expected claimed fence, got ${fence.kind}`);
  const claim = await db.selectFrom("ingest_fence_claims").select("resource_payload").where("reservation_id", "=", reservationId).executeTakeFirstOrThrow();
  const writer = new TenantWriter(db);
  writers.push(writer);
  return { db, writer, resourcePayload: claim.resource_payload, workerFence: fence.workerFence };
}

function local(device: "a" | "b"): string { return device === "a" ? "0123456789abcdef0123456789abcdef0123456789abcdef" : "abcdef0123456789abcdef0123456789abcdef0123456789"; }

function grantFor(device: "a" | "b", batchId: string, chat: r<IngestScope["chat"]>): IngestSocketGrant {
  const connectionId = local(device);
  return { scope: { actorId: tenantId, sessionId: `session-${device}`, registrationId: `registration-${device}`, sourceLinkId: `link-${device}`, ownerConnectionId, connectionId, connectionGeneration: local(device === "a" ? "b" : "a"), linkEpoch: local(device === "a" ? "b" : "a"), groupId: "group-a", chat, accessRevision: 1, ruleRevision: 1, assignmentId: "assignment-a", assignmentEpoch: 1 }, resource, reservationId, reservationUntil: "2026-10-03T05:00:00.000Z", workerFence: 1, grantId: `grant-${batchId}`, socketId: `socket-${batchId}`, socketUntil: "2026-10-02T06:00:00.000Z" };
}

async function received(f: wr<Awaited<ReturnType<typeof fixture>>>, args: r<{ batchId: string; device: "a" | "b"; members?: ReceivedMember[]; chat?: IngestScope["chat"] }>): Promise<{ grant: IngestSocketGrant; input: FirstOriginalInput }> {
  const batchId = args.batchId; const chat = args.chat ?? { network: "whatsapp", accountId: "account-a", conversationId: "chat-a" };
  const grant = grantFor(args.device, batchId, chat); const members = args.members ?? [{ kind: "message", sequence: "1", eventId: `event-${batchId}`, observedAt, source: { chat, messageId: "message-a", partId: "part-a" }, sourceTimestamp: originalAt, originalMessageAt: originalAt }];
  const digest = createHash("sha256").update(batchId).digest("hex");
  const windowAfter = String(BigInt(members[0]?.sequence ?? "1") - 1n);
  const windowThrough = members[members.length - 1]?.sequence ?? "1";
  const declaration: StageDeclaration = { version: 1, kind: "declare", operationId: `stage-op-${batchId}`, batchId, leaseId: `lease-${batchId}`, leaseGeneration: 0, scopeId: "1", windowId: "1", windowAfter, windowThrough, windowIdentityDigest: digest, subsetAfter: windowAfter, subsetThrough: windowThrough, encoderVersion: 1, bodySha256: digest, bodyBytes: 512, observationCount: members.length };
  const claimId = `stage-claim-${batchId}`;
  const recorded = await recordReceivedManifest(f.db, { tenantId, databaseName, reservationId, resourcePayload: f.resourcePayload, workerFence: f.workerFence, claimId, grant, declaration, members });
  if (recorded.kind !== "recorded" && recorded.kind !== "duplicate") throw new Error(`Could not record: ${recorded.kind}`);
  return { grant, input: { databaseName, grant, reservationId, grantId: grant.grantId, socketId: grant.socketId, claimId, batchId, memberIndex: 0, digestVersion: 1, semanticDigest: "e".repeat(64) } };
}

async function admit(db: wr<Kysely<TenantSchema>>, input: r<FirstOriginalInput>) {
  const frozen = await freezeFirstOriginalProposal(db, input);
  if (frozen.kind !== "frozen") throw new Error(`Expected frozen, got ${frozen.kind}`);
  const committed = await commitClaimedFirstOriginal(db, frozen);
  if (committed.kind !== "committed" && committed.kind !== "referenced_replay") throw new Error(`Expected committed source, got ${committed.kind}`);
  return frozen;
}

function resolveInput(f: r<Awaited<ReturnType<typeof fixture>>>, batchId: string, scope: r<IngestScope>, memberIndex = 0) {
  return { tenantId, databaseName, reservationId, resourcePayload: f.resourcePayload, workerFence: f.workerFence, batchId, memberIndex, eligibleMemberIndices: [memberIndex], scope, context: contextProof, modelRevision: "gpt-6-luna-v1", promptRevision: "prompt-v1", extractionVersion: "extract-v1" };
}

async function seal(f: wr<Awaited<ReturnType<typeof fixture>>>, batchId: string, device: "a" | "b" = "a") {
  const captured = await received(f, { batchId, device });
  const frozen = await freezeFirstOriginalProposal(f.db, captured.input);
  if (frozen.kind !== "frozen") throw new Error(`Expected proposal, got ${frozen.kind}`);
  const admission = await commitClaimedFirstOriginal(f.db, frozen);
  if (admission.kind !== "committed") throw new Error(`Expected source admission, got ${admission.kind}`);
  const work = await f.writer.resolveOrSealRequiredWork(resolveInput(f, batchId, captured.grant.scope));
  if (work.kind !== "new_sealed") throw new Error(`Expected new seal, got ${work.kind}`);
  return { ...work, grant: captured.grant };
}

function extractionAttempt(workKey: string, inputDigest = "1".repeat(64)): ReserveExtractionAttemptInput {
  return { workKey, fundingClaimId: "2".repeat(64), workerFence: 1, modelRevision: "gpt-6-luna-v1", promptRevision: "prompt-v1", inputDigest, deadlineAt: new Date(Date.now() + 15_000).toISOString() };
}

function settlement(attemptId: string, workKey: string, resultKind: string, usage: r<ObservedAttemptSettlement["usage"]>, inputDigest = "1".repeat(64)): ObservedAttemptSettlement {
  return { attemptId, workKey, fundingClaimId: "2".repeat(64), inputDigest, resultKind, usage };
}

function memoryOutcomeInput(workKey: string, sourceRefId: string): CommitMemoryInput {
  return { jobKey: workKey, receiptId: "memory-receipt-a", fundingGroupId: "group-funded-a", workerFence: 1, memory: { id: "observed-memory-a", connectionId: ownerConnectionId, network: "whatsapp", accountId: "account-a", realmId: null, conversationId: "chat-a", content: "A synthetic remembered fact", recordedAt: "2026-10-02T05:02:00.000Z", sourceStartAt: "2026-10-02T00:00:00.000Z", sourceEndAt: "2026-10-03T00:00:00.000Z", extractionVersion: "extract-v1" }, sourceRefIds: [sourceRefId], calendarEntries: [] };
}

function noMemoryOutcomeInput(workKey: string, sourceRefId: string, occurredAt: string): CommitNoMemoryInput {
  return { jobKey: workKey, receiptId: "no-memory-receipt-a", fundingGroupId: "group-funded-a", workerFence: 1, connectionId: ownerConnectionId, chat: { network: "whatsapp", accountId: "account-a", conversationId: "chat-a" }, sourceStartAt: "2026-10-02T00:00:00.000Z", sourceEndAt: "2026-10-03T00:00:00.000Z", sources: [{ sourceRefId, occurredAt, primary: true }], model: "gpt-6-luna-v1", promptVersion: "prompt-v1", extractionVersion: "extract-v1", completedAt: "2026-10-02T05:03:00.000Z" };
}

test("semantic source replay across batches and devices reuses its immutable work before reading newer heads", async () => {
  const f = await fixture();
  const first = await received(f, { batchId: "batch-device-a", device: "a" });
  await admit(f.db, first.input);
  const sealed = await f.writer.resolveOrSealRequiredWork(resolveInput(f, first.input.batchId, first.grant.scope));
  expect(sealed.kind).toBe("new_sealed");
  if (sealed.kind !== "new_sealed") throw new Error("Expected new work");
  await f.db.insertInto("memory_events").values({ id: "later-memory", connection_id: ownerConnectionId, network: "whatsapp", account_id: "account-a", realm_id: null, conversation_id: "chat-a", content: "later", recorded_at: "2026-10-02T06:00:00.000Z", source_start_at: "2026-10-02T00:00:00.000Z", source_end_at: "2026-10-03T00:00:00.000Z", extraction_version: "test-v1" }).execute();
  await f.db.insertInto("memory_active").values({ memory_id: "later-memory" }).execute();
  const second = await received(f, { batchId: "batch-device-b", device: "b", members: [{ kind: "message", sequence: "91", eventId: "event-b", observedAt, source: { chat: first.grant.scope.chat, messageId: "message-a", partId: "part-a" }, sourceTimestamp: originalAt, originalMessageAt: originalAt }] });
  await admit(f.db, second.input);
  const replay = await f.writer.resolveOrSealRequiredWork(resolveInput(f, second.input.batchId, second.grant.scope));
  expect(replay.kind).toBe("existing_pending");
  if (replay.kind !== "existing_pending") throw new Error("Expected existing pending work");
  expect(replay.work.base_key).toBe(sealed.work.base_key);
  expect(replay.work.work_key).toBe(sealed.work.work_key);
  expect(await f.db.selectFrom("extraction_work_heads").selectAll().where("work_key", "=", sealed.work.work_key).execute()).toHaveLength(0);
});

test("a batch snapshot preserves unsupported and admitted member dispositions", async () => {
  const f = await fixture(); const chat = { network: "whatsapp", accountId: "account-a", conversationId: "chat-a" } as const;
  const batch = await received(f, { batchId: "batch-mixed", device: "a", members: [
    { kind: "delete_message", sequence: "4", eventId: "delete-event", observedAt, source: { chat, messageId: "message-deleted" } },
    { kind: "message", sequence: "5", eventId: "message-event-a", observedAt, source: { chat, messageId: "message-a", partId: "part-a" }, sourceTimestamp: originalAt, originalMessageAt: originalAt },
    { kind: "message", sequence: "6", eventId: "message-event-b", observedAt, source: { chat, messageId: "message-b", partId: "part-b" }, sourceTimestamp: originalAt, originalMessageAt: originalAt },
  ] });
  const input = { ...batch.input, memberIndex: 1 };
  const secondInput = { ...batch.input, memberIndex: 2, semanticDigest: "f".repeat(64) };
  await admit(f.db, input);
  await admit(f.db, secondInput);
  await expect(f.writer.resolveOrSealRequiredWork({ ...resolveInput(f, input.batchId, batch.grant.scope, 2), eligibleMemberIndices: [1, 2] })).rejects.toThrow("Invalid observed work identity");
  const result = await f.writer.resolveOrSealRequiredWork({ ...resolveInput(f, input.batchId, batch.grant.scope, 1), eligibleMemberIndices: [1, 2] });
  expect(result.kind).toBe("new_sealed");
  const snapshot = await f.db.selectFrom("observed_snapshots").selectAll().executeTakeFirstOrThrow();
  expect(snapshot.context_proof_payload).toContain("context-grant-a");
  expect(await f.db.selectFrom("observed_snapshot_members").select(["ordinal", "item_disposition"]).orderBy("ordinal").execute()).toEqual([
    { ordinal: 0, item_disposition: "unsupported" }, { ordinal: 1, item_disposition: "admitted" }, { ordinal: 2, item_disposition: "admitted" },
  ]);
  expect(await f.db.selectFrom("observed_snapshot_gaps").select(["gap_ordinal", "reason", "blocks_job"]).execute()).toEqual([{ gap_ordinal: 0, reason: "unsupported", blocks_job: 0 }]);
});

test("a source without a part is distinct from an explicitly empty part", async () => {
  const chat = { network: "whatsapp", accountId: "account-a", conversationId: "chat-a" } as const;
  const absent: SourceMessageRef = { chat, messageId: "message-a" };
  const empty: SourceMessageRef = { chat, messageId: "message-a", partId: "" };
  const a = firstOriginalIdentity(ownerConnectionId, absent, "batch-a", 0);
  const b = firstOriginalIdentity(ownerConnectionId, empty, "batch-a", 0);
  expect(a.claimId).not.toBe(b.claimId);
  const f = await fixture();
  const batch = await received(f, { batchId: "batch-empty-part", device: "a", members: [{ kind: "message", sequence: "1", eventId: "event-a", observedAt, source: empty, sourceTimestamp: originalAt, originalMessageAt: originalAt }] });
  expect((await freezeFirstOriginalProposal(f.db, batch.input)).kind).toBe("frozen");
  const absentBatch = await received(f, { batchId: "batch-absent-part", device: "b", members: [{ kind: "message", sequence: "1", eventId: "event-absent", observedAt, source: absent, sourceTimestamp: originalAt, originalMessageAt: originalAt }] });
  expect((await freezeFirstOriginalProposal(f.db, absentBatch.input)).kind).toBe("unqualified");
});

test("a source changed through the conditional source kernel is stale for work sealing", async () => {
  const f = await fixture();
  const source: SourceMessageRef = { chat: { network: "whatsapp", accountId: "account-a", conversationId: "chat-a" }, messageId: "message-a" };
  const batch = await received(f, { batchId: "batch-stale-source", device: "a" });
  await admit(f.db, batch.input);
  const deleted = await commitConditionalSourceChange(f.db, { kind: "delete_message", operationId: "delete-stale-source", tenantId, connectionId: ownerConnectionId, workerFence: f.workerFence, source, expectedParentGeneration: 1, observedAt });
  expect(deleted.kind).toBe("committed");
  expect(await f.writer.resolveOrSealRequiredWork(resolveInput(f, batch.input.batchId, batch.grant.scope))).toEqual({ kind: "stale_source" });
});

test("extraction reservation replays one attempt and known settlement is immutable", async () => {
  const f = await fixture(); const work = await seal(f, "batch-attempt-replay");
  const input = extractionAttempt(work.work.work_key);
  const reserved = await f.writer.reserveExtractionAttempt(input);
  expect(reserved.kind).toBe("reserved");
  if (reserved.kind !== "reserved") throw new Error("Expected first reservation");
  const replay = await f.writer.reserveExtractionAttempt({ ...input, deadlineAt: new Date(Date.now() + 18_000).toISOString() });
  expect(replay).toEqual({ kind: "existing_pending", attemptId: reserved.attemptId });
  const settled = settlement(reserved.attemptId, work.work.work_key, "candidate", { kind: "known", inputTokens: 4, outputTokens: 3, totalTokens: 7 });
  expect(await f.writer.settleExtractionAttempt(settled)).toBe("settled");
  expect(await f.writer.settleExtractionAttempt(settled)).toBe("duplicate");
  expect(await f.writer.settleExtractionAttempt({ ...settled, resultKind: "no_candidate", usage: { kind: "known", inputTokens: 4, outputTokens: 4, totalTokens: 8 } })).toBe("conflict");
  expect(await f.db.selectFrom("extraction_attempts").selectAll().where("work_key", "=", work.work.work_key).execute()).toMatchObject([{ attempt_ordinal: 1, state: "known", input_tokens: 4, output_tokens: 3, total_tokens: 7 }]);
  expect(await f.db.selectFrom("snapshot_work_uses").selectAll().where("work_key", "=", work.work.work_key).execute()).toHaveLength(1);
});

test("unknown usage remains immutable and known usage survives stale-source outcome rejection", async () => {
  const f = await fixture(); const work = await seal(f, "batch-unknown-attempt");
  const reserved = await f.writer.reserveExtractionAttempt(extractionAttempt(work.work.work_key));
  if (reserved.kind !== "reserved") throw new Error(`Expected reserved attempt, got ${reserved.kind}`);
  const unknown = settlement(reserved.attemptId, work.work.work_key, "candidate", { kind: "unknown" });
  expect(await f.writer.settleExtractionAttempt(unknown)).toBe("settled");
  expect(await f.writer.settleExtractionAttempt(unknown)).toBe("duplicate");
  expect(await f.writer.settleExtractionAttempt({ ...unknown, resultKind: "no_candidate" })).toBe("conflict");

  const second = await fixture(); const sealed = await seal(second, "batch-known-stale");
  const attempt = await second.writer.reserveExtractionAttempt(extractionAttempt(sealed.work.work_key));
  if (attempt.kind !== "reserved") throw new Error(`Expected reserved attempt, got ${attempt.kind}`);
  const known = settlement(attempt.attemptId, sealed.work.work_key, "candidate", { kind: "known", inputTokens: 2, outputTokens: 1, totalTokens: 3 });
  expect(await second.writer.settleExtractionAttempt(known)).toBe("settled");
  const removed = await second.writer.commitSourceChange({ kind: "delete_message", operationId: "delete-before-outcome", tenantId, connectionId: ownerConnectionId, workerFence: 1, source: { chat: sealed.grant.scope.chat, messageId: "message-a" }, expectedParentGeneration: 1, observedAt });
  expect(removed.kind).toBe("committed");
  const rejected = await second.writer.commitMemoryOutcome(memoryOutcomeInput(sealed.work.work_key, sealed.sourceRefId), { workKey: sealed.work.work_key, attemptId: attempt.attemptId, parsedResultDigest: "3".repeat(64) });
  expect(rejected).toEqual({ kind: "stale_source" });
  expect(await second.db.selectFrom("extraction_attempts").select(["state", "input_tokens", "output_tokens", "total_tokens"]).where("attempt_id", "=", attempt.attemptId).executeTakeFirst()).toEqual({ state: "known", input_tokens: 2, output_tokens: 1, total_tokens: 3 });
  expect(await second.db.selectFrom("extraction_outcomes").selectAll().where("work_key", "=", sealed.work.work_key).execute()).toEqual([]);
});

test("no-memory commit and extraction receipt are atomic", async () => {
  const f = await fixture(); const work = await seal(f, "batch-no-memory-outcome");
  const attempt = await f.writer.reserveExtractionAttempt(extractionAttempt(work.work.work_key));
  if (attempt.kind !== "reserved") throw new Error(`Expected reserved attempt, got ${attempt.kind}`);
  const known = settlement(attempt.attemptId, work.work.work_key, "no_candidate", { kind: "known", inputTokens: 2, outputTokens: 0, totalTokens: 2 });
  expect(await f.writer.settleExtractionAttempt(known)).toBe("settled");
  const parent = await f.db.selectFrom("source_parent_heads").select("original_message_at").executeTakeFirstOrThrow();
  if (parent.original_message_at === null) throw new Error("Admitted source should have an original timestamp");
  const input = noMemoryOutcomeInput(work.work.work_key, work.sourceRefId, parent.original_message_at);
  const outcome = { workKey: work.work.work_key, attemptId: attempt.attemptId, parsedResultDigest: "4".repeat(64) };
  expect(await f.writer.commitNoMemoryOutcome(input, outcome)).toEqual({ kind: "committed", receiptId: input.receiptId });
  expect(await f.db.selectFrom("extraction_outcomes").selectAll().where("work_key", "=", work.work.work_key).execute()).toMatchObject([{ disposition: "no_candidate", attempt_id: attempt.attemptId, processing_receipt_id: input.receiptId }]);
  expect(await f.db.selectFrom("processing_receipts").selectAll().where("job_key", "=", work.work.work_key).execute()).toMatchObject([{ outcome: "no_candidate", memory_id: null }]);
  expect(await f.writer.reserveExtractionAttempt({ ...extractionAttempt(work.work.work_key), deadlineAt: "2000-01-01T00:00:00.000Z" })).toMatchObject({ kind: "reused_complete", attemptId: attempt.attemptId, receiptId: input.receiptId });
});

test("memory outcome rolls back on a mismatched source and completed work reuses its original seal", async () => {
  const f = await fixture(); const work = await seal(f, "batch-memory-outcome");
  const attempt = await f.writer.reserveExtractionAttempt(extractionAttempt(work.work.work_key));
  if (attempt.kind !== "reserved") throw new Error(`Expected reserved attempt, got ${attempt.kind}`);
  expect(await f.writer.settleExtractionAttempt(settlement(attempt.attemptId, work.work.work_key, "candidate", { kind: "known", inputTokens: 3, outputTokens: 2, totalTokens: 5 }))).toBe("settled");
  const outcome = { workKey: work.work.work_key, attemptId: attempt.attemptId, parsedResultDigest: "5".repeat(64) };
  const mismatch = memoryOutcomeInput(work.work.work_key, work.sourceRefId);
  expect(await f.writer.commitMemoryOutcome({ ...mismatch, sourceRefIds: ["f".repeat(64)] }, outcome)).toEqual({ kind: "receipt_conflict" });
  expect(await f.db.selectFrom("extraction_outcomes").selectAll().where("work_key", "=", work.work.work_key).execute()).toEqual([]);
  expect(await f.db.selectFrom("processing_receipts").selectAll().where("job_key", "=", work.work.work_key).execute()).toEqual([]);
  expect(await f.writer.commitMemoryOutcome(mismatch, outcome)).toEqual({ kind: "committed", receiptId: mismatch.receiptId });
  expect(await f.db.selectFrom("memory_events").select("id").where("id", "=", mismatch.memory.id).execute()).toEqual([{ id: mismatch.memory.id }]);
  const later = await received(f, { batchId: "batch-memory-replay-device-b", device: "b", members: [{ kind: "message", sequence: "77", eventId: "replayed-source", observedAt, source: { chat: work.grant.scope.chat, messageId: "message-a", partId: "part-a" }, sourceTimestamp: originalAt, originalMessageAt: originalAt }] });
  const frozen = await freezeFirstOriginalProposal(f.db, later.input);
  if (frozen.kind !== "frozen") throw new Error(`Expected replay proposal, got ${frozen.kind}`);
  expect((await commitClaimedFirstOriginal(f.db, frozen)).kind).toBe("referenced_replay");
  const complete = await f.writer.resolveOrSealRequiredWork(resolveInput(f, later.input.batchId, later.grant.scope));
  expect(complete.kind).toBe("reused_complete");
  if (complete.kind !== "reused_complete") throw new Error("Expected completed reuse");
  expect(complete.work).toEqual(work.work);
  expect(await f.db.selectFrom("extraction_work_heads").selectAll().where("work_key", "=", work.work.work_key).execute()).toEqual([]);
});

test("classification receipts preserve positive replyability across revisions and receipt replay", async () => {
  const f = await fixture(); const work = await seal(f, "batch-classification");
  async function classify(revision: string, replyable: boolean, digest: string) {
    const reserve: ReserveClassificationAttemptInput = { ...extractionAttempt(work.work.work_key, digest), sourceRefId: work.sourceRefId, classificationRevision: revision };
    const attempt = await f.writer.reserveClassificationAttempt(reserve);
    if (attempt.kind !== "reserved") throw new Error(`Expected classification reserve, got ${attempt.kind}`);
    const settled = settlement(attempt.attemptId, work.work.work_key, "ready", { kind: "known", inputTokens: 1, outputTokens: 1, totalTokens: 2 }, digest);
    expect(await f.writer.settleClassificationAttempt(settled)).toBe("settled");
    const input = { workKey: work.work.work_key, attemptId: attempt.attemptId, inputDigest: digest, modelRevision: reserve.modelRevision, promptRevision: reserve.promptRevision };
    const classification: ReplyabilityClassification = { sourceRefId: work.sourceRefId, classificationRevision: revision, replyable };
    return { attemptId: attempt.attemptId, input, classification, result: await f.writer.recordClassificationReceipt({ tenantId, workerFence: 1 }, input, classification) };
  }
  const negative = await classify("classification-negative", false, "6".repeat(64));
  expect(negative.result).toMatchObject({ kind: "recorded", effectiveReplyable: false });
  const positive = await classify("classification-positive", true, "7".repeat(64));
  expect(positive.result).toMatchObject({ kind: "recorded", effectiveReplyable: true });
  const latestNegative = await classify("classification-latest-negative", false, "8".repeat(64));
  expect(latestNegative.result).toMatchObject({ kind: "recorded", effectiveReplyable: true });
  const projectionBeforeReplay = await f.db.selectFrom("replyable_messages").select(["replyable", "classification_revision", "classified_at"]).executeTakeFirstOrThrow();
  const replay = await f.writer.recordClassificationReceipt({ tenantId, workerFence: 1 }, negative.input, negative.classification);
  expect(replay).toMatchObject({ kind: "duplicate", effectiveReplyable: true });
  expect(await f.db.selectFrom("classification_receipts").selectAll().where("source_ref_id", "=", work.sourceRefId).execute()).toHaveLength(3);
  expect(await f.db.selectFrom("replyable_messages").select(["replyable", "classification_revision", "classified_at"]).executeTakeFirst()).toEqual(projectionBeforeReplay);
});

test("corrupt extraction and classification receipt references attached to reserved attempts are conflicts", async () => {
  const f = await fixture(); const work = await seal(f, "batch-corrupt-receipts");
  const extraction = extractionAttempt(work.work.work_key);
  const extractionReservation = await f.writer.reserveExtractionAttempt(extraction);
  if (extractionReservation.kind !== "reserved") throw new Error(`Expected extraction reservation, got ${extractionReservation.kind}`);
  const processingReceiptId = "9".repeat(64);
  await f.db.insertInto("processing_receipts").values({ job_key: work.work.work_key, receipt_id: processingReceiptId, funding_group_id: "group-funded-a", worker_fence: 1, memory_id: null, committed_at: "2026-10-02T05:03:00.000Z", semantic_digest: "a".repeat(64), outcome: "no_candidate" }).execute();
  await f.db.insertInto("extraction_outcomes").values({ work_key: work.work.work_key, attempt_id: extractionReservation.attemptId, disposition: "no_candidate", parsed_result_digest: "b".repeat(64), processing_receipt_id: processingReceiptId, created_at: "2026-10-02T05:03:00.000Z" }).execute();
  expect(await f.writer.reserveExtractionAttempt(extraction)).toEqual({ kind: "conflict" });

  const classificationInput: ReserveClassificationAttemptInput = { ...extractionAttempt(work.work.work_key, "c".repeat(64)), sourceRefId: work.sourceRefId, classificationRevision: "corrupt-receipt-revision" };
  const classification = await f.writer.reserveClassificationAttempt(classificationInput);
  if (classification.kind !== "reserved") throw new Error(`Expected classification reservation, got ${classification.kind}`);
  await f.db.insertInto("classification_receipts").values({ receipt_id: "d".repeat(64), source_ref_id: work.sourceRefId, classification_revision: classificationInput.classificationRevision, model_revision: classificationInput.modelRevision, prompt_revision: classificationInput.promptRevision, input_digest: classificationInput.inputDigest, replyable: 0, output_digest: "e".repeat(64), attempt_id: classification.attemptId, created_at: "2026-10-02T05:03:00.000Z" }).execute();
  expect(await f.writer.reserveClassificationAttempt(classificationInput)).toEqual({ kind: "conflict" });
});
