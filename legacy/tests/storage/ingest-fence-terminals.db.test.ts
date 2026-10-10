import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { sql, type Kysely } from "kysely";
import type { IngestResource, IngestScope } from "@telephone/contracts/control";
import type {
  IngestSocketGrant,
  ReceivedMember,
  StageDeclaration,
} from "@telephone/contracts/ingest";

import { establishIngestFence } from "../../packages/control/src/tenants.js";
import { tenantIngestFenceTerminalsMigration } from "../../packages/storage/migrations/tenant/015-ingest-fence-terminals.js";
import { recordReceivedManifest } from "../../packages/storage/src/received-manifests.js";
import {
  commitClaimedFirstOriginal,
  freezeFirstOriginalProposal,
  type FirstOriginalInput,
} from "../../packages/storage/src/source-admission.js";
import { commitConditionalSourceChange } from "../../packages/storage/src/source-change.js";
import {
  settleExtractionAttempt,
  type ObservedAttemptSettlement,
} from "../../packages/storage/src/observed-work.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
  terminalizeIngestFence,
  TenantWriter,
  type CommitMemoryInput,
  type CommitNoMemoryInput,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";
import { recordReplyability } from "../../packages/suggest/src/replyable.js";
import { migrateTenant } from "../../packages/storage/src/migrate.js";

const databases: Kysely<TenantSchema>[] = [];
const directories: string[] = [];
const resource: IngestResource = {
  slotId: "slot-a",
  workerId: "worker-a",
  machineId: "machine-a",
  volumeId: "volume-a",
  resourceGeneration: 3,
};
const firstTime = "2026-10-06T02:00:00.000Z";
const replayTime = "2026-10-06T03:00:00.000Z";
const chat = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "chat-a",
} as const;
const scope: IngestScope = {
  actorId: "owner-a",
  sessionId: "session-a",
  registrationId: "registration-a",
  sourceLinkId: "source-link-a",
  ownerConnectionId: "owner-connection-a",
  connectionId: "0123456789abcdef0123456789abcdef0123456789abcdef",
  connectionGeneration: "abcdef0123456789abcdef0123456789abcdef0123456789",
  linkEpoch: "1234567890abcdef1234567890abcdef1234567890abcdef",
  groupId: "group-a",
  chat,
  accessRevision: 7,
  ruleRevision: 8,
  assignmentId: "assignment-a",
  assignmentEpoch: 9,
};

afterEach(async () => {
  for (const db of databases) await db.destroy();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  databases.length = 0;
  directories.length = 0;
});

async function openTenant(prefix: r<string>): Promise<Kysely<TenantSchema>> {
  const directory = await makeTempDir(prefix);
  directories.push(directory);
  const db = await openTenantDatabase(`file:${join(directory, "tenant.db")}`);
  databases.push(db);
  await migrateTenant(db);
  return db;
}

function terminalInput(
  overrides: r<
    Partial<{
      reservationId: string;
      tenantId: string;
      databaseName: string;
      resource: IngestResource;
      workerFence: number | null;
      terminalizedAt: string;
    }>
  > = {},
) {
  return {
    reservationId: "reservation-a",
    tenantId: "owner-a",
    databaseName: "owner-a-db",
    resource,
    workerFence: 1,
    terminalizedAt: firstTime,
    ...overrides,
  };
}

function receivedInput(workerFence: number) {
  const grant: IngestSocketGrant = {
    scope,
    resource,
    reservationId: "reservation-a",
    reservationUntil: "2026-10-06T04:10:00.000Z",
    workerFence,
    grantId: "grant-a",
    socketId: "socket-a",
    socketUntil: "2026-10-06T04:05:00.000Z",
  };
  const declaration: StageDeclaration = {
    version: 1,
    kind: "declare",
    operationId: "operation-a",
    batchId: "batch-a",
    leaseId: "lease-a",
    leaseGeneration: 0,
    scopeId: "1",
    windowId: "2",
    windowAfter: "0",
    windowThrough: "1",
    windowIdentityDigest: "a".repeat(64),
    subsetAfter: "0",
    subsetThrough: "1",
    encoderVersion: 1,
    bodySha256: "b".repeat(64),
    bodyBytes: 32,
    observationCount: 1,
  };
  const members: ReceivedMember[] = [
    {
      sequence: "1",
      eventId: "event-a",
      observedAt: firstTime,
      kind: "message",
      source: { chat, messageId: "message-a", partId: "part-a" },
      sourceTimestamp: firstTime,
      originalMessageAt: firstTime,
    },
  ];
  return {
    tenantId: "owner-a",
    databaseName: "owner-a-db",
    reservationId: "reservation-a",
    resourcePayload: JSON.stringify([
      resource.slotId,
      resource.workerId,
      resource.machineId,
      resource.volumeId,
      resource.resourceGeneration,
    ]),
    workerFence,
    grant,
    claimId: "claim-a",
    declaration,
    members,
  };
}

test("tenant 015 persists pre-claim terminals and prevents later claims", async () => {
  const db = await openTenant("telephone-ingest-terminal-preclaim-");
  await claimTenantIdentity(db, "owner-a", "owner-a-db");

  expect(
    await terminalizeIngestFence(db, terminalInput({ workerFence: null })),
  ).toEqual({
    kind: "terminal",
    generation: null,
    terminalizedAt: firstTime,
  });
  expect(await establishIngestFence(db, terminalInput())).toEqual({
    kind: "fence_conflict",
  });
  await expect(
    db
      .deleteFrom("ingest_fence_terminals")
      .where("reservation_id", "=", "reservation-a")
      .execute(),
  ).rejects.toThrow("Ingest terminals are immutable");
  expect(
    await db.selectFrom("ingest_fence_terminals").selectAll().execute(),
  ).toHaveLength(1);
  expect(await db.selectFrom("worker_fence").selectAll().execute()).toEqual([
    { id: 1, generation: 0 },
  ]);
  expect(
    await db.selectFrom("ingest_fence_claims").selectAll().execute(),
  ).toEqual([]);
  expect(
    (
      await sql`SELECT name FROM kysely_migration WHERE name='015-ingest-fence-terminals'`.execute(
        db,
      )
    ).rows,
  ).toHaveLength(1);
});

test("independent handles derive a null control fence from the exact claim and replay its saved timestamp", async () => {
  const first = await openTenant("telephone-ingest-terminal-handles-");
  const location = directories[directories.length - 1];
  if (location === undefined) throw new Error("Tenant fixture path missing");
  const second = await openTenantDatabase(
    `file:${join(location, "tenant.db")}`,
  );
  databases.push(second);
  await claimTenantIdentity(first, "owner-a", "owner-a-db");
  expect(await establishIngestFence(first, terminalInput())).toEqual({
    kind: "claimed",
    workerFence: 1,
  });

  const writer = new TenantWriter(second);
  expect(
    await writer.terminalizeIngestFence(terminalInput({ workerFence: null })),
  ).toEqual({
    kind: "terminal",
    generation: 1,
    terminalizedAt: firstTime,
  });
  expect(
    await terminalizeIngestFence(
      first,
      terminalInput({ workerFence: null, terminalizedAt: replayTime }),
    ),
  ).toEqual({
    kind: "terminal",
    generation: 1,
    terminalizedAt: firstTime,
  });
  expect(await establishIngestFence(first, terminalInput())).toEqual({
    kind: "fence_conflict",
  });
});

test("terminalization distinguishes identity and claim mismatches without capturing a tombstone", async () => {
  const db = await openTenant("telephone-ingest-terminal-identity-");
  await claimTenantIdentity(db, "owner-a", "owner-a-db");
  expect(
    await terminalizeIngestFence(
      db,
      terminalInput({ tenantId: "owner-other", workerFence: null }),
    ),
  ).toEqual({ kind: "identity_mismatch" });
  expect(await establishIngestFence(db, terminalInput())).toEqual({
    kind: "claimed",
    workerFence: 1,
  });
  expect(
    await terminalizeIngestFence(
      db,
      terminalInput({ resource: { ...resource, volumeId: "volume-other" } }),
    ),
  ).toEqual({ kind: "fence_conflict" });
  expect(
    await terminalizeIngestFence(db, terminalInput({ workerFence: 2 })),
  ).toEqual({ kind: "fence_conflict" });
  expect(
    await db.selectFrom("ingest_fence_terminals").selectAll().execute(),
  ).toEqual([]);
});

test("terminalization at the maximum safe generation does not increment the worker fence", async () => {
  const db = await openTenant("telephone-ingest-terminal-maximum-");
  await claimTenantIdentity(db, "owner-a", "owner-a-db");
  expect(await establishIngestFence(db, terminalInput())).toEqual({
    kind: "claimed",
    workerFence: 1,
  });
  await db
    .updateTable("worker_fence")
    .set({ generation: Number.MAX_SAFE_INTEGER })
    .where("id", "=", 1)
    .execute();
  await db
    .updateTable("ingest_fence_claims")
    .set({ generation: Number.MAX_SAFE_INTEGER })
    .where("reservation_id", "=", "reservation-a")
    .execute();

  expect(
    await terminalizeIngestFence(
      db,
      terminalInput({ workerFence: Number.MAX_SAFE_INTEGER }),
    ),
  ).toEqual({
    kind: "terminal",
    generation: Number.MAX_SAFE_INTEGER,
    terminalizedAt: firstTime,
  });
  expect(await db.selectFrom("worker_fence").selectAll().execute()).toEqual([
    { id: 1, generation: Number.MAX_SAFE_INTEGER },
  ]);
});

test("failed terminal transaction leaves authority usable, then a committed terminal survives reopen", async () => {
  const db = await openTenant("telephone-ingest-terminal-rollback-");
  await claimTenantIdentity(db, "owner-a", "owner-a-db");
  expect(await establishIngestFence(db, terminalInput())).toEqual({
    kind: "claimed",
    workerFence: 1,
  });
  await sql`CREATE TRIGGER reject_ingest_terminal BEFORE INSERT ON ingest_fence_terminals
    BEGIN SELECT RAISE(ABORT, 'synthetic terminal insert failure'); END`.execute(
    db,
  );
  await expect(terminalizeIngestFence(db, terminalInput())).rejects.toThrow(
    "synthetic terminal insert failure",
  );
  expect(
    await db.selectFrom("ingest_fence_terminals").selectAll().execute(),
  ).toEqual([]);
  expect(await db.selectFrom("worker_fence").selectAll().execute()).toEqual([
    { id: 1, generation: 1 },
  ]);

  await sql`DROP TRIGGER reject_ingest_terminal`.execute(db);
  expect(await terminalizeIngestFence(db, terminalInput())).toEqual({
    kind: "terminal",
    generation: 1,
    terminalizedAt: firstTime,
  });
  // Simulate a response lost after commit: replay through a fresh file handle.
  const directory = directories[directories.length - 1];
  if (directory === undefined) throw new Error("Tenant fixture path missing");
  const reopened = await openTenantDatabase(
    `file:${join(directory, "tenant.db")}`,
  );
  databases.push(reopened);
  expect(
    await terminalizeIngestFence(
      reopened,
      terminalInput({ terminalizedAt: replayTime }),
    ),
  ).toEqual({
    kind: "terminal",
    generation: 1,
    terminalizedAt: firstTime,
  });
  expect(await establishIngestFence(reopened, terminalInput())).toEqual({
    kind: "fence_conflict",
  });
});

test("fenced writes serialize with terminalization and exact historic batch replay stays readable", async () => {
  const db = await openTenant("telephone-ingest-terminal-write-order-");
  const directory = directories[directories.length - 1];
  if (directory === undefined) throw new Error("Tenant fixture path missing");
  const independent = await openTenantDatabase(
    `file:${join(directory, "tenant.db")}`,
  );
  databases.push(independent);
  await claimTenantIdentity(db, "owner-a", "owner-a-db");
  expect(await establishIngestFence(db, terminalInput())).toEqual({
    kind: "claimed",
    workerFence: 1,
  });
  const write = receivedInput(1);
  const writer = new TenantWriter(db);
  const commitPromise = writer.recordReceivedManifest(write);
  const terminalPromise = writer.terminalizeIngestFence(
    terminalInput({ terminalizedAt: replayTime }),
  );
  const [commit, terminal] = await Promise.all([
    commitPromise,
    terminalPromise,
  ]);
  expect(commit).toMatchObject({ kind: "recorded", batchId: "batch-a" });
  expect(terminal).toMatchObject({ kind: "terminal", generation: 1 });

  const before = await independent
    .selectFrom("received_batches")
    .selectAll()
    .where("batch_id", "=", "batch-a")
    .execute();
  expect(await recordReceivedManifest(independent, write)).toMatchObject({
    kind: "duplicate",
    batchId: "batch-a",
  });
  expect(
    await independent.selectFrom("received_batches").selectAll().execute(),
  ).toEqual(before);

  const newWrite = {
    ...write,
    claimId: "claim-b",
    declaration: {
      ...write.declaration,
      batchId: "batch-b",
      operationId: "operation-b",
    },
  };
  expect(await recordReceivedManifest(independent, newWrite)).toEqual({
    kind: "stale_fence",
  });
  expect(
    await independent
      .selectFrom("received_batches")
      .selectAll()
      .where("batch_id", "=", "batch-b")
      .execute(),
  ).toEqual([]);
});

test("terminal fences reject late memory and no-memory commits at the persisted generation", async () => {
  const db = await openTenant("telephone-ingest-terminal-derived-writes-");
  await claimTenantIdentity(db, "owner-a", "owner-a-db");
  expect(await establishIngestFence(db, terminalInput())).toEqual({
    kind: "claimed",
    workerFence: 1,
  });
  const writer = new TenantWriter(db);
  await writer.terminalizeIngestFence(terminalInput());

  const memory: CommitMemoryInput = {
    jobKey: "job-memory-a",
    receiptId: "receipt-memory-a",
    fundingGroupId: "group-a",
    workerFence: 1,
    memory: {
      id: "memory-a",
      connectionId: "connection-a",
      network: "whatsapp",
      accountId: "account-a",
      realmId: null,
      conversationId: "chat-a",
      content: "A short factual memory.",
      recordedAt: firstTime,
      sourceStartAt: firstTime,
      sourceEndAt: replayTime,
      extractionVersion: "extract-v1",
    },
    sourceRefIds: ["source-a"],
    calendarEntries: [],
  };
  expect(await writer.commitMemory(memory)).toEqual({ kind: "stale_fence" });

  const noMemory: CommitNoMemoryInput = {
    jobKey: "job-no-memory-a",
    receiptId: "receipt-no-memory-a",
    fundingGroupId: "group-a",
    workerFence: 1,
    connectionId: "connection-a",
    chat,
    sourceStartAt: firstTime,
    sourceEndAt: replayTime,
    sources: [
      { sourceRefId: "source-a", occurredAt: firstTime, primary: true },
    ],
    model: "gpt-6-luna",
    promptVersion: "prompt-v1",
    extractionVersion: "extract-v1",
    completedAt: replayTime,
  };
  expect(await writer.commitNoMemory(noMemory)).toEqual({
    kind: "stale_fence",
  });
  expect(await db.selectFrom("memory_events").selectAll().execute()).toEqual(
    [],
  );
  expect(
    await db.selectFrom("processing_receipts").selectAll().execute(),
  ).toEqual([]);
});

test("held extraction settlement cannot commit after its worker generation is terminalized", async () => {
  const db = await openTenant("telephone-ingest-terminal-observed-");
  await claimTenantIdentity(db, "owner-a", "owner-a-db");
  expect(await establishIngestFence(db, terminalInput())).toEqual({
    kind: "claimed",
    workerFence: 1,
  });
  const workKey = "a".repeat(64);
  const attemptId = "b".repeat(64);
  const fundingClaimId = "c".repeat(64);
  const inputDigest = "d".repeat(64);
  await sql`INSERT INTO extraction_work_seals
    (work_key, base_key, tenant_id, database_name, owner_connection_id, chat_key,
     source_start_at, source_end_at, time_zone, source_set_digest,
     context_material_digest, prior_head_digest, model_revision, prompt_revision,
     extraction_version, created_at)
    VALUES (${workKey}, ${"e".repeat(64)}, 'owner-a', 'owner-a-db', 'owner-connection-a',
      'chat-key', ${firstTime}, ${replayTime}, 'UTC', ${"f".repeat(64)},
      ${"1".repeat(64)}, ${"2".repeat(64)}, 'model-v1', 'prompt-v1', 'extract-v1', ${firstTime})`.execute(
    db,
  );
  await sql`INSERT INTO extraction_attempts
    (attempt_id, work_key, attempt_ordinal, funding_claim_id, provider, model_revision,
     prompt_revision, input_digest, reserved_at, deadline_at, state, input_tokens,
     output_tokens, total_tokens, result_kind, settled_at)
    VALUES (${attemptId}, ${workKey}, 1, ${fundingClaimId}, 'openai', 'model-v1',
      'prompt-v1', ${inputDigest}, ${firstTime}, ${replayTime}, 'reserved',
      NULL, NULL, NULL, NULL, NULL)`.execute(db);

  // The reserved attempt represents a provider callback held across retirement.
  await terminalizeIngestFence(db, terminalInput());
  const settlement: ObservedAttemptSettlement = {
    workerFence: 1,
    attemptId,
    workKey,
    fundingClaimId,
    inputDigest,
    resultKind: "no_candidate",
    usage: { kind: "unknown" },
  };
  expect(await settleExtractionAttempt(db, settlement)).toBe("conflict");
  expect(
    await db
      .selectFrom("extraction_attempts")
      .select(["state", "settled_at"])
      .where("attempt_id", "=", attemptId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ state: "reserved", settled_at: null });
});

test("source-change and replyability mutations reject the terminalized generation", async () => {
  const db = await openTenant("telephone-ingest-terminal-source-writes-");
  await claimTenantIdentity(db, "owner-a", "owner-a-db");
  expect(await establishIngestFence(db, terminalInput())).toEqual({
    kind: "claimed",
    workerFence: 1,
  });
  await terminalizeIngestFence(db, terminalInput());

  expect(
    await commitConditionalSourceChange(db, {
      kind: "upsert",
      operationId: "source-change-a",
      tenantId: "owner-a",
      connectionId: "connection-a",
      workerFence: 1,
      source: { chat, messageId: "message-a" },
      sourceRefId: "source-a",
      expectedParentGeneration: 0,
      expectedPartSourceRefId: null,
      observedAt: firstTime,
      originalMessageAt: firstTime,
    }),
  ).toEqual({ kind: "stale_fence" });
  expect(
    await recordReplyability(
      db,
      { tenantId: "owner-a", workerFence: 1 },
      {
        sourceRefId: "source-a",
        classificationRevision: "classification-v1",
        replyable: true,
      },
    ),
  ).toBe("stale_fence");
  expect(await db.selectFrom("source_refs").selectAll().execute()).toEqual([]);
  expect(
    await db.selectFrom("replyable_messages").selectAll().execute(),
  ).toEqual([]);
});

test("first-original proposals and commits cannot cross terminalization", async () => {
  const db = await openTenant("telephone-ingest-terminal-first-original-");
  await claimTenantIdentity(db, "owner-a", "owner-a-db");
  expect(await establishIngestFence(db, terminalInput())).toEqual({
    kind: "claimed",
    workerFence: 1,
  });
  const received = receivedInput(1);
  expect(await recordReceivedManifest(db, received)).toMatchObject({
    kind: "recorded",
  });
  const proposed: FirstOriginalInput = {
    reservationId: "reservation-a",
    grantId: received.grant.grantId,
    socketId: received.grant.socketId,
    claimId: received.claimId,
    batchId: received.declaration.batchId,
    memberIndex: 0,
    digestVersion: 1,
    semanticDigest: "c".repeat(64),
    databaseName: "owner-a-db",
    grant: received.grant,
  };
  const frozen = await freezeFirstOriginalProposal(db, proposed);
  if (frozen.kind !== "frozen")
    throw new Error(
      `Expected proposal to freeze before terminal, got ${frozen.kind}`,
    );
  await terminalizeIngestFence(db, terminalInput());

  expect(await freezeFirstOriginalProposal(db, proposed)).toEqual({
    kind: "stale_fence",
  });
  expect(await commitClaimedFirstOriginal(db, frozen)).toEqual({
    kind: "missing",
  });
  expect(
    await db.selectFrom("source_revision_claims").selectAll().execute(),
  ).toEqual([]);
  expect(
    await db.selectFrom("source_change_intents").selectAll().execute(),
  ).toEqual([]);
});

test("tenant 015 refuses down after terminal history is captured without changing migration history", async () => {
  const db = await openTenant("telephone-ingest-terminal-down-");
  await claimTenantIdentity(db, "owner-a", "owner-a-db");
  await terminalizeIngestFence(db, terminalInput({ workerFence: null }));
  const history =
    await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
      db,
    );
  const schema =
    await sql`SELECT type, name, sql FROM sqlite_schema WHERE name LIKE 'ingest_fence_terminals%' ORDER BY type, name`.execute(
      db,
    );

  const down = tenantIngestFenceTerminalsMigration.down;
  if (down === undefined) throw new Error("Tenant 015 has no down migration");
  await expect(down(db)).rejects.toThrow(
    "Cannot remove captured ingest terminals",
  );
  expect(
    (
      await sql`SELECT name, timestamp FROM kysely_migration ORDER BY name`.execute(
        db,
      )
    ).rows,
  ).toEqual(history.rows);
  expect(
    (
      await sql`SELECT type, name, sql FROM sqlite_schema WHERE name LIKE 'ingest_fence_terminals%' ORDER BY type, name`.execute(
        db,
      )
    ).rows,
  ).toEqual(schema.rows);
});
