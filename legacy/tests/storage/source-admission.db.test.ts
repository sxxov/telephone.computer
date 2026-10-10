import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { sql, type Kysely } from "kysely";

import {
  IngestResource,
  type IngestScope,
} from "../../../packages/contracts/src/control.js";
import type { SourceMessageRef } from "../../../packages/contracts/src/source.js";
import {
  type IngestSocketGrant,
  type ReceivedMember,
  type StageDeclaration,
} from "../../../packages/contracts/src/ingest.js";
import { establishIngestFence } from "../../packages/control/src/tenants.js";
import {
  commitConditionalSourceChange,
  normalizeConditionalSourceChange,
  readSourceChangeOutcome,
  type ConditionalSourceChange,
} from "../../packages/storage/src/source-change.js";
import {
  commitClaimedFirstOriginal,
  freezeFirstOriginalProposal,
  type FirstOriginalInput,
  type FrozenFirstOriginal,
} from "../../packages/storage/src/source-admission.js";
import { recordReceivedManifest } from "../../packages/storage/src/received-manifests.js";
import { migrateTenant } from "../../packages/storage/src/migrate.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";

const databases: Kysely<TenantSchema>[] = [];
const directories: string[] = [];
const tenantId = "tenant-source-admission-a";
const databaseName = "tenant-source-admission-a-db";
const reservationId = "reservation-source-admission-a";
const ownerConnectionId = "owner-connection-a";
const resource = IngestResource.assert({
  slotId: "slot-source-admission-a",
  workerId: "worker-source-admission-a",
  machineId: "machine-source-admission-a",
  volumeId: "volume-source-admission-a",
  resourceGeneration: 1,
});
const originalAt = "2026-10-02T05:00:00.123456789Z";
const observedAt = "2026-10-02T05:01:00.987654321Z";

interface Fixture {
  db: Kysely<TenantSchema>;
  resourcePayload: string;
  workerFence: number;
}

interface MemberAttempt {
  input: FirstOriginalInput;
  member: ReceivedMember;
}

interface MemberOptions {
  batchId: string;
  device: "a" | "b" | "c";
  claimId?: string;
  attemptId?: string;
  messageId?: string;
  partId?: string;
  originalMessageAt?: string | null;
  observedAt?: string | null;
}

interface SourceChangeOptions {
  operationId: string;
  sourceRefId: string;
  source: SourceMessageRef;
  expectedParentGeneration: number;
  expectedPartSourceRefId: string | null;
}

afterEach(async () => {
  for (const db of databases) await db.destroy();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  databases.length = 0;
  directories.length = 0;
});

async function fixture(): Promise<Fixture> {
  const directory = await makeTempDir("telephone-source-admission-");
  directories.push(directory);
  const db = await openTenantDatabase(`file:${join(directory, "tenant.db")}`);
  databases.push(db);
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
  return {
    db,
    resourcePayload: claim.resource_payload,
    workerFence: fence.workerFence,
  };
}

function localInstance(device: r<"a" | "b" | "c">): string {
  return device === "a"
    ? "0123456789abcdef0123456789abcdef0123456789abcdef"
    : device === "b"
      ? "abcdef0123456789abcdef0123456789abcdef0123456789"
      : "1234567890abcdef1234567890abcdef1234567890abcdef";
}

function grantFor(
  context: r<Fixture>,
  device: r<"a" | "b" | "c">,
  batchId: r<string>,
  attemptId = "first",
): IngestSocketGrant {
  const local = localInstance(device);
  const chat = {
    network: "whatsapp",
    accountId: "account-source-admission-a",
    conversationId: "chat-source-admission-a",
  } as const;
  const scope: IngestScope = {
    actorId: tenantId,
    sessionId: `session-${device}`,
    registrationId: `registration-${device}`,
    sourceLinkId: `source-link-${device}`,
    ownerConnectionId,
    connectionId: local,
    connectionGeneration: localInstance(device === "a" ? "b" : "c"),
    linkEpoch: localInstance(device === "c" ? "a" : "b"),
    groupId: "group-source-admission-a",
    chat,
    accessRevision: 1,
    ruleRevision: 1,
    assignmentId: "assignment-source-admission-a",
    assignmentEpoch: 1,
  };
  return {
    scope,
    resource,
    reservationId,
    reservationUntil: "2026-10-03T05:00:00.000Z",
    workerFence: context.workerFence,
    grantId: `grant-${batchId}-${attemptId}`,
    socketId: `socket-${batchId}-${attemptId}`,
    socketUntil: "2026-10-02T06:00:00.000Z",
  };
}

async function receivedMember(
  context: wr<Fixture>,
  options: r<MemberOptions>,
): Promise<MemberAttempt> {
  const batchId = options.batchId;
  const claimId =
    options.claimId ?? `stage-claim-${batchId}-${options.attemptId ?? "first"}`;
  const grant = grantFor(context, options.device, batchId, options.attemptId);
  const member: ReceivedMember = {
    kind: "message",
    sequence: "1",
    eventId: `local-event-${batchId}`,
    observedAt:
      options.observedAt === undefined ? observedAt : options.observedAt,
    source: {
      chat: grant.scope.chat,
      messageId: options.messageId ?? "message-source-admission-a",
      partId:
        options.partId === undefined
          ? "part-source-admission-a"
          : options.partId,
    },
    sourceTimestamp: options.originalMessageAt ?? originalAt,
    originalMessageAt:
      options.originalMessageAt === undefined
        ? originalAt
        : options.originalMessageAt,
  };
  const declaration: StageDeclaration = {
    version: 1,
    kind: "declare",
    operationId: `stage-operation-${batchId}-${options.attemptId ?? "first"}`,
    batchId,
    leaseId: `lease-${batchId}`,
    leaseGeneration: 0,
    scopeId: "1",
    windowId: "1",
    windowAfter: "0",
    windowThrough: "1",
    windowIdentityDigest: "a".repeat(64),
    subsetAfter: "0",
    subsetThrough: "1",
    encoderVersion: 1,
    bodySha256: "b".repeat(64),
    bodyBytes: 512,
    observationCount: 1,
  };
  const manifest = await recordReceivedManifest(context.db, {
    tenantId,
    databaseName,
    reservationId,
    resourcePayload: context.resourcePayload,
    workerFence: context.workerFence,
    claimId,
    grant,
    declaration,
    members: [member],
  });
  if (manifest.kind !== "recorded" && manifest.kind !== "duplicate")
    throw new Error(`Could not seed received manifest: ${manifest.kind}`);
  return {
    member,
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
      semanticDigest: "c".repeat(64),
    },
  };
}

async function freeze(
  db: wr<Kysely<TenantSchema>>,
  input: r<FirstOriginalInput>,
): Promise<FrozenFirstOriginal> {
  const result = await freezeFirstOriginalProposal(db, input);
  if (result.kind !== "frozen")
    throw new Error(`Expected frozen proposal, got ${result.kind}`);
  return result;
}

async function sourceChange(
  db: wr<Kysely<TenantSchema>>,
  values: r<SourceChangeOptions>,
): Promise<void> {
  const change: ConditionalSourceChange & { kind: "upsert" } = {
    kind: "upsert",
    operationId: values.operationId,
    tenantId,
    connectionId: ownerConnectionId,
    workerFence: 1,
    source: values.source,
    expectedParentGeneration: values.expectedParentGeneration,
    observedAt,
    sourceRefId: values.sourceRefId,
    expectedPartSourceRefId: values.expectedPartSourceRefId,
    originalMessageAt: originalAt,
  };
  const result = await commitConditionalSourceChange(db, change);
  if (result.kind !== "committed")
    throw new Error(`Expected source mutation, got ${result.kind}`);
}

async function sourceRows(db: r<Kysely<TenantSchema>>) {
  return {
    refs: await db
      .selectFrom("source_refs")
      .selectAll()
      .orderBy("id")
      .execute(),
    heads: await db
      .selectFrom("source_heads")
      .selectAll()
      .orderBy("message_key")
      .execute(),
    parents: await db
      .selectFrom("source_parent_heads")
      .selectAll()
      .orderBy("parent_key")
      .execute(),
    intents: await db
      .selectFrom("source_change_intents")
      .selectAll()
      .orderBy("id")
      .execute(),
    invalidations: await db
      .selectFrom("memory_invalidations")
      .selectAll()
      .execute(),
  };
}

test("first original freezes its exact proposal and commits one source claim and member link", async () => {
  const context = await fixture();
  const attempt = await receivedMember(context, {
    batchId: "batch-first-a",
    device: "a",
  });
  const frozen = await freeze(context.db, attempt.input);
  expect(frozen.proposal).toMatchObject({
    tenant_id: tenantId,
    database_name: databaseName,
    batch_id: attempt.input.batchId,
    member_index: attempt.input.memberIndex,
    reservation_id: reservationId,
    worker_fence: context.workerFence,
    owner_connection_id: ownerConnectionId,
    semantic_digest: attempt.input.semanticDigest,
    expected_parent_generation: 0,
    observed_at: new Date(observedAt).toISOString(),
    original_message_at_exact: "2026-10-02T05:00:00.123456789Z",
  });
  expect(
    await commitConditionalSourceChange(context.db, frozen.change),
  ).toEqual({ kind: "operation_conflict" });
  const expectedProposal = await context.db
    .selectFrom("source_admission_proposals")
    .selectAll()
    .where("operation_id", "=", frozen.proposal.operation_id)
    .executeTakeFirstOrThrow();
  expect(await commitClaimedFirstOriginal(context.db, frozen)).toMatchObject({
    kind: "committed",
    exactTime: "2026-10-02T05:00:00.123456789Z",
    result: {
      parentGeneration: 1,
      sourceRefId: frozen.proposal.source_ref_id,
      invalidatedMemories: 0,
    },
  });
  expect(
    await readSourceChangeOutcome(context.db, frozen.proposal.operation_id),
  ).toMatchObject({
    kind: "committed",
    payload: frozen.proposal.operation_payload,
    exactTime: frozen.proposal.original_message_at_exact,
  });
  expect(
    await context.db.selectFrom("source_revision_claims").selectAll().execute(),
  ).toEqual([
    {
      claim_id: frozen.proposal.claim_id,
      tenant_id: tenantId,
      database_name: databaseName,
      key_payload: frozen.proposal.key_payload,
      semantic_digest: attempt.input.semanticDigest,
      winning_operation_id: frozen.proposal.operation_id,
      source_ref_id: frozen.proposal.source_ref_id,
      parent_generation: 1,
    },
  ]);
  expect(
    await context.db
      .selectFrom("source_admission_observations")
      .selectAll()
      .execute(),
  ).toEqual([
    {
      tenant_id: tenantId,
      database_name: databaseName,
      batch_id: attempt.input.batchId,
      member_index: 0,
      operation_id: frozen.proposal.operation_id,
      claim_id: frozen.proposal.claim_id,
      winning_operation_id: frozen.proposal.operation_id,
      replay_operation_id: null,
    },
  ]);
  const retry = await freeze(context.db, attempt.input);
  expect(retry.proposal).toEqual(expectedProposal);
  expect(await commitClaimedFirstOriginal(context.db, retry)).toMatchObject({
    kind: "committed",
    result: { parentGeneration: 1, sourceRefId: frozen.proposal.source_ref_id },
  });
  expect(
    await context.db.selectFrom("source_refs").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await context.db.selectFrom("source_change_intents").selectAll().execute(),
  ).toHaveLength(1);
});

test("equal cross-device observations link to the winner and conflicting content creates no source mutation", async () => {
  const context = await fixture();
  const first = await receivedMember(context, {
    batchId: "batch-device-a",
    device: "a",
  });
  const firstFrozen = await freeze(context.db, first.input);
  const firstResult = await commitClaimedFirstOriginal(context.db, firstFrozen);
  expect(firstResult.kind).toBe("committed");

  const second = await receivedMember(context, {
    batchId: "batch-device-b",
    device: "b",
  });
  const secondFrozen = await freeze(context.db, second.input);
  expect(secondFrozen.proposal.operation_id).not.toBe(
    firstFrozen.proposal.operation_id,
  );
  expect(secondFrozen.proposal.claim_id).toBe(firstFrozen.proposal.claim_id);
  expect(secondFrozen.proposal.source_ref_id).toBe(
    firstFrozen.proposal.source_ref_id,
  );
  expect(secondFrozen.proposal.expected_parent_generation).toBe(1);
  const beforeReplay = await sourceRows(context.db);
  expect(
    await commitClaimedFirstOriginal(context.db, secondFrozen),
  ).toMatchObject({
    kind: "referenced_replay",
    exactTime: "2026-10-02T05:00:00.123456789Z",
    result: {
      parentGeneration: 1,
      sourceRefId: firstFrozen.proposal.source_ref_id,
      invalidatedMemories: 0,
    },
  });
  expect(await sourceRows(context.db)).toEqual(beforeReplay);
  expect(
    await context.db
      .selectFrom("source_claim_replay_receipts")
      .selectAll()
      .execute(),
  ).toHaveLength(1);
  expect(
    await context.db
      .selectFrom("source_admission_observations")
      .selectAll()
      .execute(),
  ).toHaveLength(2);

  const third = await receivedMember(context, {
    batchId: "batch-device-c",
    device: "c",
  });
  const conflictingInput: FirstOriginalInput = {
    ...third.input,
    semanticDigest: "d".repeat(64),
  };
  const thirdFrozen = await freeze(context.db, conflictingInput);
  const beforeConflict = await sourceRows(context.db);
  expect(
    await commitClaimedFirstOriginal(context.db, thirdFrozen),
  ).toMatchObject({
    kind: "semantic_conflict",
    payload: thirdFrozen.proposal.operation_payload,
    exactTime: "2026-10-02T05:00:00.123456789Z",
  });
  expect(await sourceRows(context.db)).toEqual(beforeConflict);
  expect(
    await context.db
      .selectFrom("source_admission_conflicts")
      .selectAll()
      .execute(),
  ).toHaveLength(1);
  expect(
    await context.db
      .selectFrom("source_admission_observations")
      .selectAll()
      .execute(),
  ).toHaveLength(2);
});

test("a fresh stage grant resumes the same frozen member without refreshing its source generation", async () => {
  const context = await fixture();
  const source: SourceMessageRef = {
    chat: {
      network: "whatsapp",
      accountId: "account-source-admission-a",
      conversationId: "chat-source-admission-a",
    },
    messageId: "message-source-admission-a",
    partId: "part-source-admission-a",
  };
  await sourceChange(context.db, {
    operationId: "seed-other-part",
    sourceRefId: "ref-other-part",
    source: { ...source, partId: "other-part" },
    expectedParentGeneration: 0,
    expectedPartSourceRefId: null,
  });
  const original = await receivedMember(context, {
    batchId: "batch-resume-a",
    device: "a",
  });
  const frozen = await freeze(context.db, original.input);
  expect(frozen.proposal.expected_parent_generation).toBe(1);

  await sourceChange(context.db, {
    operationId: "advance-unrelated-part",
    sourceRefId: "ref-unrelated-part",
    source: { ...source, partId: "third-part" },
    expectedParentGeneration: 1,
    expectedPartSourceRefId: null,
  });
  const freshAttempt = await receivedMember(context, {
    batchId: original.input.batchId,
    device: "a",
    claimId: "stage-claim-batch-resume-a-second",
    attemptId: "second",
  });
  expect(freshAttempt.input.grant.grantId).not.toBe(
    original.input.grant.grantId,
  );
  const retried = await freeze(context.db, freshAttempt.input);
  expect(retried.proposal).toEqual(frozen.proposal);
  expect(retried.change.expectedParentGeneration).toBe(1);
  expect(await commitClaimedFirstOriginal(context.db, retried)).toMatchObject({
    kind: "rejected",
    reason: "head_conflict",
  });
  expect(
    await context.db.selectFrom("source_revision_claims").selectAll().execute(),
  ).toEqual([]);
  expect(
    await context.db
      .selectFrom("source_admission_observations")
      .selectAll()
      .execute(),
  ).toEqual([]);

  const changedDigest = await freezeFirstOriginalProposal(context.db, {
    ...freshAttempt.input,
    semanticDigest: "e".repeat(64),
  });
  expect(changedDigest).toEqual({ kind: "batch_conflict" });
});

test("a different-part bootstrap preserves the actual parent generation", async () => {
  const context = await fixture();
  const original = await receivedMember(context, {
    batchId: "batch-bootstrap-generation",
    device: "a",
  });
  await sourceChange(context.db, {
    operationId: "bootstrap-different-part",
    sourceRefId: "bootstrap-different-part-ref",
    source: { ...original.member.source, partId: "bootstrap-part" },
    expectedParentGeneration: 0,
    expectedPartSourceRefId: null,
  });
  const frozen = await freeze(context.db, original.input);
  expect(frozen.proposal.expected_parent_generation).toBe(1);
  expect(await commitClaimedFirstOriginal(context.db, frozen)).toMatchObject({
    kind: "committed",
    result: { parentGeneration: 2 },
  });
  expect(
    await context.db
      .selectFrom("source_parent_heads")
      .select("generation")
      .executeTakeFirstOrThrow(),
  ).toEqual({ generation: 2 });
});

test("an unclaimed same-part head remains unclaimed and rejects first-original admission", async () => {
  const context = await fixture();
  const attempt = await receivedMember(context, {
    batchId: "batch-unclaimed-head",
    device: "a",
  });
  await sourceChange(context.db, {
    operationId: "seed-unclaimed-same-part",
    sourceRefId: "unclaimed-same-part-ref",
    source: attempt.member.source,
    expectedParentGeneration: 0,
    expectedPartSourceRefId: null,
  });
  const frozen = await freeze(context.db, attempt.input);
  expect(frozen.proposal.expected_parent_generation).toBe(1);
  expect(await commitClaimedFirstOriginal(context.db, frozen)).toMatchObject({
    kind: "rejected",
    reason: "head_conflict",
  });
  expect(
    await context.db.selectFrom("source_revision_claims").selectAll().execute(),
  ).toEqual([]);
  expect(
    await context.db
      .selectFrom("source_admission_observations")
      .selectAll()
      .execute(),
  ).toEqual([]);
});

test("referenced replay remains historical after an edit and whole-message deletion", async () => {
  const context = await fixture();
  const first = await receivedMember(context, {
    batchId: "batch-history-a",
    device: "a",
  });
  const frozen = await freeze(context.db, first.input);
  const committed = await commitClaimedFirstOriginal(context.db, frozen);
  expect(committed.kind).toBe("committed");
  const source = first.member.source;
  await sourceChange(context.db, {
    operationId: "history-edit-operation",
    sourceRefId: "history-edit-ref",
    source: { ...source, revisionId: "revision-edit-a" },
    expectedParentGeneration: 1,
    expectedPartSourceRefId: frozen.proposal.source_ref_id,
  });
  const deleted: ConditionalSourceChange = {
    kind: "delete_message",
    operationId: "history-delete-operation",
    tenantId,
    connectionId: ownerConnectionId,
    workerFence: context.workerFence,
    source: {
      chat: source.chat,
      messageId: source.messageId,
    },
    expectedParentGeneration: 2,
    observedAt,
  };
  expect((await commitConditionalSourceChange(context.db, deleted)).kind).toBe(
    "committed",
  );
  const beforeReplay = await sourceRows(context.db);
  const second = await receivedMember(context, {
    batchId: "batch-history-b",
    device: "b",
  });
  const replay = await freeze(context.db, second.input);
  expect(await commitClaimedFirstOriginal(context.db, replay)).toMatchObject({
    kind: "referenced_replay",
    result: { parentGeneration: 1, sourceRefId: frozen.proposal.source_ref_id },
  });
  expect(await sourceRows(context.db)).toEqual(beforeReplay);
  expect(
    beforeReplay.refs
      .map((ref: r<(typeof beforeReplay.refs)[number]>) => ref.id)
      .sort(),
  ).toEqual([frozen.proposal.source_ref_id, "history-edit-ref"].sort());
  expect(beforeReplay.heads).toHaveLength(1);
  expect(beforeReplay.heads[0]?.current_source_ref_id).toBe("history-edit-ref");
  expect(beforeReplay.parents[0]).toMatchObject({
    status: "deleted",
    generation: 3,
  });
});

test("a stale fence creates no new observation while an earlier outcome stays readable", async () => {
  const context = await fixture();
  const original = await receivedMember(context, {
    batchId: "batch-before-fence-change",
    device: "a",
  });
  const committed = await freeze(context.db, original.input);
  expect((await commitClaimedFirstOriginal(context.db, committed)).kind).toBe(
    "committed",
  );

  const staleAttempt = await receivedMember(context, {
    batchId: "batch-stale-fence",
    device: "b",
  });
  const staleProposal = await freeze(context.db, staleAttempt.input);
  const nextFence = await establishIngestFence(context.db, {
    tenantId,
    databaseName,
    reservationId: "reservation-source-admission-next",
    resource,
  });
  expect(nextFence).toEqual({ kind: "claimed", workerFence: 2 });
  expect(await commitClaimedFirstOriginal(context.db, staleProposal)).toEqual({
    kind: "missing",
  });
  expect(
    await context.db
      .selectFrom("source_admission_observations")
      .selectAll()
      .execute(),
  ).toHaveLength(1);
  expect(await commitClaimedFirstOriginal(context.db, committed)).toMatchObject(
    { kind: "committed", result: { parentGeneration: 1 } },
  );
  expect(
    await readSourceChangeOutcome(context.db, committed.proposal.operation_id),
  ).toMatchObject({
    kind: "committed",
    payload: committed.proposal.operation_payload,
    exactTime: committed.proposal.original_message_at_exact,
  });
});

test("CAS and link failures roll back the source mutation and claim", async () => {
  for (const cut of ["claim", "link"] as const) {
    const context = await fixture();
    const attempt = await receivedMember(context, {
      batchId: `batch-rollback-${cut}`,
      device: "a",
    });
    const frozen = await freeze(context.db, attempt.input);
    const trigger =
      cut === "claim"
        ? `CREATE TRIGGER fail_claim_insert BEFORE INSERT ON source_revision_claims
         BEGIN SELECT RAISE(ABORT, 'injected after source CAS'); END`
        : `CREATE TRIGGER fail_admission_link BEFORE INSERT ON source_admission_observations
         BEGIN SELECT RAISE(ABORT, 'injected after source claim'); END`;
    await sql.raw(trigger).execute(context.db);
    await expect(
      commitClaimedFirstOriginal(context.db, frozen),
    ).rejects.toThrow(
      cut === "claim"
        ? "injected after source CAS"
        : "injected after source claim",
    );
    expect(
      await context.db
        .selectFrom("source_admission_proposals")
        .selectAll()
        .execute(),
    ).toHaveLength(1);
    expect(
      await context.db
        .selectFrom("source_revision_claims")
        .selectAll()
        .execute(),
    ).toEqual([]);
    expect(
      await context.db
        .selectFrom("source_admission_observations")
        .selectAll()
        .execute(),
    ).toEqual([]);
    expect(
      await context.db.selectFrom("source_refs").selectAll().execute(),
    ).toEqual([]);
    expect(
      await context.db.selectFrom("source_parent_heads").selectAll().execute(),
    ).toEqual([]);
    expect(
      await context.db
        .selectFrom("source_change_intents")
        .selectAll()
        .execute(),
    ).toEqual([]);
    expect(
      await readSourceChangeOutcome(context.db, frozen.proposal.operation_id),
    ).toEqual({ kind: "missing" });
  }
});

test("source generation exhaustion refuses a new proposal without claim or CAS receipt", async () => {
  const context = await fixture();
  const first = await receivedMember(context, {
    batchId: "batch-generation-a",
    device: "a",
  });
  const firstFrozen = await freeze(context.db, first.input);
  expect((await commitClaimedFirstOriginal(context.db, firstFrozen)).kind).toBe(
    "committed",
  );
  await context.db
    .updateTable("source_parent_heads")
    .set({ generation: Number.MAX_SAFE_INTEGER })
    .where(
      "parent_key",
      "=",
      normalizeConditionalSourceChange(firstFrozen.change).parentKey,
    )
    .execute();
  const second = await receivedMember(context, {
    batchId: "batch-generation-b",
    device: "b",
    partId: "another-part",
  });
  expect(await freezeFirstOriginalProposal(context.db, second.input)).toEqual({
    kind: "generation_exhausted",
  });
  expect(
    await context.db
      .selectFrom("source_admission_proposals")
      .selectAll()
      .execute(),
  ).toHaveLength(1);
  expect(
    await context.db.selectFrom("source_revision_claims").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await context.db
      .selectFrom("source_admission_observations")
      .selectAll()
      .execute(),
  ).toHaveLength(1);
  expect(
    await context.db.selectFrom("source_refs").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await context.db
      .selectFrom("source_change_rejections")
      .selectAll()
      .execute(),
  ).toEqual([]);

  const equalReplay = await receivedMember(context, {
    batchId: "batch-generation-equal-replay",
    device: "c",
  });
  const replayProposal = await freeze(context.db, equalReplay.input);
  expect(replayProposal.proposal.expected_parent_generation).toBe(
    Number.MAX_SAFE_INTEGER,
  );
  const beforeReplay = await sourceRows(context.db);
  expect(
    await commitClaimedFirstOriginal(context.db, replayProposal),
  ).toMatchObject({
    kind: "referenced_replay",
    result: {
      parentGeneration: 1,
      sourceRefId: firstFrozen.proposal.source_ref_id,
    },
  });
  expect(await sourceRows(context.db)).toEqual(beforeReplay);

  const changed = await receivedMember(context, {
    batchId: "batch-generation-semantic-conflict",
    device: "b",
  });
  const conflictingProposal = await freeze(context.db, {
    ...changed.input,
    semanticDigest: "f".repeat(64),
  });
  const beforeConflict = await sourceRows(context.db);
  expect(
    await commitClaimedFirstOriginal(context.db, conflictingProposal),
  ).toMatchObject({
    kind: "semantic_conflict",
    payload: conflictingProposal.proposal.operation_payload,
    exactTime: conflictingProposal.proposal.original_message_at_exact,
  });
  expect(await sourceRows(context.db)).toEqual(beforeConflict);
  expect(
    await context.db
      .selectFrom("source_claim_replay_receipts")
      .selectAll()
      .execute(),
  ).toHaveLength(1);
  expect(
    await context.db
      .selectFrom("source_admission_conflicts")
      .selectAll()
      .execute(),
  ).toHaveLength(1);
});

test("generation exhaustion denies a new proposal when the historical claim is corrupt", async () => {
  const context = await fixture();
  const first = await receivedMember(context, {
    batchId: "batch-corrupt-claim-first",
    device: "a",
  });
  const firstFrozen = await freeze(context.db, first.input);
  expect((await commitClaimedFirstOriginal(context.db, firstFrozen)).kind).toBe(
    "committed",
  );
  await context.db
    .deleteFrom("source_admission_observations")
    .where("operation_id", "=", firstFrozen.proposal.operation_id)
    .execute();
  await context.db
    .updateTable("source_parent_heads")
    .set({ generation: Number.MAX_SAFE_INTEGER })
    .where(
      "parent_key",
      "=",
      normalizeConditionalSourceChange(firstFrozen.change).parentKey,
    )
    .execute();

  const next = await receivedMember(context, {
    batchId: "batch-corrupt-claim-next",
    device: "b",
  });
  expect(await freezeFirstOriginalProposal(context.db, next.input)).toEqual({
    kind: "generation_exhausted",
  });
  expect(
    await context.db
      .selectFrom("source_admission_proposals")
      .selectAll()
      .execute(),
  ).toHaveLength(1);
  expect(
    await context.db
      .selectFrom("source_admission_observations")
      .selectAll()
      .execute(),
  ).toEqual([]);
});

test("outcome verification independently rejects dangling, contradictory, and precision-mismatched receipts", async () => {
  for (const fault of ["dangling", "contradictory", "precision"] as const) {
    const context = await fixture();
    const attempt = await receivedMember(context, {
      batchId: `batch-outcome-${fault}`,
      device: "a",
    });
    const frozen = await freeze(context.db, attempt.input);
    expect((await commitClaimedFirstOriginal(context.db, frozen)).kind).toBe(
      "committed",
    );
    expect(
      (await readSourceChangeOutcome(context.db, frozen.proposal.operation_id))
        .kind,
    ).toBe("committed");

    if (fault === "dangling") {
      await context.db
        .deleteFrom("source_admission_observations")
        .where("operation_id", "=", frozen.proposal.operation_id)
        .execute();
    } else if (fault === "contradictory") {
      await context.db
        .insertInto("source_change_rejections")
        .values({
          id: frozen.proposal.operation_id,
          operation_payload: frozen.proposal.operation_payload,
          original_message_at_exact: frozen.proposal.original_message_at_exact,
          reason: "head_conflict",
          created_at: observedAt,
        })
        .execute();
    } else {
      await context.db
        .updateTable("source_change_intents")
        .set({ original_message_at_exact: "2026-10-02T05:00:00.123456780Z" })
        .where("id", "=", frozen.proposal.operation_id)
        .execute();
    }
    expect(
      await readSourceChangeOutcome(context.db, frozen.proposal.operation_id),
    ).toEqual({ kind: "operation_conflict" });
  }
});

test("serial freezes race commits without application retry; SQLITE_BUSY is not retry-closure evidence", async () => {
  const context = await fixture();
  const first = await receivedMember(context, {
    batchId: "batch-race-a",
    device: "a",
  });
  const second = await receivedMember(context, {
    batchId: "batch-race-b",
    device: "b",
  });
  const claims: FrozenFirstOriginal[] = [
    await freeze(context.db, first.input),
    await freeze(context.db, second.input),
  ];
  const outcomes = await Promise.allSettled(
    claims.map((proposal: r<FrozenFirstOriginal>) =>
      commitClaimedFirstOriginal(context.db, proposal),
    ),
  );
  const completed = outcomes.filter(
    (outcome: r<(typeof outcomes)[number]>) => outcome.status === "fulfilled",
  );
  const interrupted = outcomes.filter(
    (outcome: r<(typeof outcomes)[number]>) => outcome.status === "rejected",
  );
  expect(
    interrupted.every(
      (outcome: r<(typeof outcomes)[number]>) =>
        outcome.status === "rejected" &&
        outcome.reason instanceof Error &&
        "code" in outcome.reason &&
        outcome.reason.code === "SQLITE_BUSY",
    ),
  ).toBe(true);
  expect(completed.length + interrupted.length).toBe(2);
  const admitted = completed.flatMap((outcome: r<(typeof outcomes)[number]>) =>
    outcome.status === "fulfilled" &&
    (outcome.value.kind === "committed" ||
      outcome.value.kind === "referenced_replay")
      ? [outcome.value]
      : [],
  );
  expect(admitted.length).toBeGreaterThan(0);
  for (const outcome of completed) {
    if (outcome.status === "fulfilled")
      expect(["committed", "referenced_replay"]).toContain(outcome.value.kind);
  }
  expect(
    await context.db.selectFrom("source_revision_claims").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await context.db.selectFrom("source_change_intents").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await context.db
      .selectFrom("source_admission_observations")
      .selectAll()
      .execute(),
  ).toHaveLength(admitted.length);
});
