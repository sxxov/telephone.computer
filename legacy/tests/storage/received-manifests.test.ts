import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { sql, type Kysely } from "kysely";

import {
  IngestResource,
  type IngestScope,
} from "../../../packages/contracts/src/control.js";
import {
  receivedDeclarationKey,
  receivedGrantKey,
  receivedScopeKey,
  type IngestSocketGrant,
  type ReceivedMember,
  type StageDeclaration,
} from "../../../packages/contracts/src/ingest.js";
import { establishIngestFence } from "../../packages/control/src/tenants.js";
import { recordReceivedManifest } from "../../packages/storage/src/received-manifests.js";
import { migrateTenant } from "../../packages/storage/src/migrate.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";

const databases: Kysely<TenantSchema>[] = [];
const directories: string[] = [];
const tenantId = "owner-received-a";
const databaseName = "owner-received-a-db";
const reservationId = "reservation-received-a";
const resource = IngestResource.assert({
  slotId: "slot-received-a",
  workerId: "worker-received-a",
  machineId: "machine-received-a",
  volumeId: "volume-received-a",
  resourceGeneration: 3,
});
const chat = {
  network: "whatsapp",
  accountId: "account-received-a",
  conversationId: "chat-received-a",
} as const;
const scope: IngestScope = {
  actorId: tenantId,
  sessionId: "session-received-a",
  registrationId: "registration-received-a",
  sourceLinkId: "source-link-received-a",
  ownerConnectionId: "owner-connection-received-a",
  connectionId: "0123456789abcdef0123456789abcdef0123456789abcdef",
  connectionGeneration: "abcdef0123456789abcdef0123456789abcdef0123456789",
  linkEpoch: "1234567890abcdef1234567890abcdef1234567890abcdef",
  groupId: "group-received-a",
  chat,
  accessRevision: 7,
  ruleRevision: 8,
  assignmentId: "assignment-received-a",
  assignmentEpoch: 9,
};
const receivedAt = "2026-10-02T05:00:00.123456789Z";
const members: ReceivedMember[] = [
  {
    sequence: "1",
    eventId: "event-message-a",
    observedAt: receivedAt,
    kind: "message",
    source: { chat, messageId: "message-a" },
    sourceTimestamp: receivedAt,
    originalMessageAt: null,
  },
  {
    sequence: "2",
    eventId: "event-edit-a",
    observedAt: null,
    kind: "edit",
    source: { chat, messageId: "message-b", revisionId: "revision-b" },
  },
  {
    sequence: "3",
    eventId: "event-delete-part-a",
    observedAt: receivedAt,
    kind: "delete_part",
    source: { chat, messageId: "message-c", partId: "" },
  },
  {
    sequence: "4",
    eventId: "event-delete-message-a",
    observedAt: null,
    kind: "delete_message",
    source: { chat, messageId: "message-d" },
  },
];

afterEach(async () => {
  for (const db of databases) await db.destroy();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  databases.length = 0;
  directories.length = 0;
});

async function fixture(prefix: r<string>): Promise<{
  db: Kysely<TenantSchema>;
  input: {
    tenantId: string;
    databaseName: string;
    reservationId: string;
    resourcePayload: string;
    workerFence: number;
    grant: IngestSocketGrant;
    claimId: string;
    declaration: StageDeclaration;
    members: ReceivedMember[];
  };
}> {
  const directory = await makeTempDir(prefix);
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
    throw new Error(`Expected fixture fence claim, got ${fence.kind}`);
  const parent = await db
    .selectFrom("ingest_fence_claims")
    .selectAll()
    .where("reservation_id", "=", reservationId)
    .executeTakeFirstOrThrow();
  const grant: IngestSocketGrant = {
    scope,
    resource,
    reservationId,
    reservationUntil: "2026-10-02T05:10:00.000Z",
    workerFence: fence.workerFence,
    grantId: "grant-received-a",
    socketId: "socket-received-a",
    socketUntil: "2026-10-02T05:05:00.000Z",
  };
  const declaration: StageDeclaration = {
    version: 1,
    kind: "declare",
    operationId: "operation-received-a",
    batchId: "batch-received-a",
    leaseId: "lease-received-a",
    leaseGeneration: 0,
    scopeId: "1",
    windowId: "2",
    windowAfter: "0",
    windowThrough: "4",
    windowIdentityDigest: "a".repeat(64),
    subsetAfter: "0",
    subsetThrough: "4",
    encoderVersion: 1,
    bodySha256: "b".repeat(64),
    bodyBytes: 512,
    observationCount: members.length,
  };
  return {
    db,
    input: {
      tenantId,
      databaseName,
      reservationId,
      resourcePayload: parent.resource_payload,
      workerFence: fence.workerFence,
      grant,
      claimId: "claim-received-a",
      declaration,
      members,
    },
  };
}

async function counts(
  db: r<Kysely<TenantSchema>>,
): Promise<Record<string, number>> {
  const tables = [
    "received_batches",
    "received_batch_members",
    "received_stage_attempts",
    "source_refs",
    "source_heads",
    "source_parent_heads",
    "memory_events",
    "memory_citations",
    "memory_supersessions",
    "memory_invalidations",
    "replyable_messages",
    "calendar_entries",
    "processing_receipts",
  ];
  const result: Record<string, number> = {};
  for (const table of tables) {
    const row = await sql<{
      count: number;
    }>`SELECT COUNT(*) AS count FROM ${sql.id(table)}`.execute(db);
    result[table] = row.rows[0]?.count ?? -1;
  }
  return result;
}

function reverseMember(member: r<ReceivedMember>): ReceivedMember {
  switch (member.kind) {
    case "message":
      return {
        originalMessageAt: member.originalMessageAt,
        sourceTimestamp: member.sourceTimestamp,
        source: {
          messageId: member.source.messageId,
          chat: {
            conversationId: chat.conversationId,
            accountId: chat.accountId,
            network: chat.network,
          },
        },
        kind: member.kind,
        sequence: member.sequence,
        observedAt: member.observedAt,
        eventId: member.eventId,
      };
    case "edit":
      return {
        source: {
          revisionId: member.source.revisionId,
          messageId: member.source.messageId,
          chat: {
            conversationId: chat.conversationId,
            accountId: chat.accountId,
            network: chat.network,
          },
        },
        kind: member.kind,
        sequence: member.sequence,
        observedAt: member.observedAt,
        eventId: member.eventId,
      };
    case "delete_part":
      return {
        source: {
          partId: member.source.partId,
          messageId: member.source.messageId,
          chat: {
            conversationId: chat.conversationId,
            accountId: chat.accountId,
            network: chat.network,
          },
        },
        kind: member.kind,
        sequence: member.sequence,
        observedAt: member.observedAt,
        eventId: member.eventId,
      };
    case "delete_message":
      return {
        source: {
          messageId: member.source.messageId,
          chat: {
            conversationId: chat.conversationId,
            accountId: chat.accountId,
            network: chat.network,
          },
        },
        kind: member.kind,
        sequence: member.sequence,
        observedAt: member.observedAt,
        eventId: member.eventId,
      };
  }
}

test("records the exact private scope, fence, ordered identities, and stage claim", async () => {
  const { db, input } = await fixture("telephone-received-manifest-record-");
  const beforeDerived = await counts(db);
  const result = await recordReceivedManifest(db, input);
  expect(result).toEqual({
    kind: "recorded",
    batchId: input.declaration.batchId,
    claimId: input.claimId,
    bodySha256: input.declaration.bodySha256,
    workerFence: input.workerFence,
  });

  const batch = await db
    .selectFrom("received_batches")
    .selectAll()
    .where("batch_id", "=", input.declaration.batchId)
    .executeTakeFirstOrThrow();
  expect(batch).toMatchObject({
    tenant_id: tenantId,
    database_name: databaseName,
    reservation_id: reservationId,
    resource_payload: input.resourcePayload,
    worker_fence: input.workerFence,
    scope_payload: receivedScopeKey(scope),
    scope_id: input.declaration.scopeId,
    window_id: input.declaration.windowId,
    window_after: input.declaration.windowAfter,
    window_through: input.declaration.windowThrough,
    window_identity_digest: input.declaration.windowIdentityDigest,
    subset_after: input.declaration.subsetAfter,
    subset_through: input.declaration.subsetThrough,
    encoder_version: input.declaration.encoderVersion,
    body_sha256: input.declaration.bodySha256,
    body_bytes: input.declaration.bodyBytes,
    observation_count: input.declaration.observationCount,
    lease_id: input.declaration.leaseId,
    lease_generation: input.declaration.leaseGeneration,
  });
  const persistedMembers = await db
    .selectFrom("received_batch_members")
    .selectAll()
    .where("batch_id", "=", input.declaration.batchId)
    .orderBy("member_index")
    .execute();
  expect(
    persistedMembers.map((member: r<(typeof persistedMembers)[number]>) => [
      member.member_index,
      member.sequence,
      member.kind,
      member.event_id,
    ]),
  ).toEqual(
    input.members.map((member: r<ReceivedMember>, index: number) => [
      index,
      member.sequence,
      member.kind,
      member.eventId,
    ]),
  );
  expect(
    persistedMembers.map((member: r<(typeof persistedMembers)[number]>) =>
      JSON.parse(member.source_payload),
    ),
  ).toEqual([
    [
      "whatsapp",
      "account-received-a",
      null,
      "chat-received-a",
      "message-a",
      [0],
      [0],
    ],
    [
      "whatsapp",
      "account-received-a",
      null,
      "chat-received-a",
      "message-b",
      [0],
      [1, "revision-b"],
    ],
    [
      "whatsapp",
      "account-received-a",
      null,
      "chat-received-a",
      "message-c",
      [1, ""],
      [0],
    ],
    [
      "whatsapp",
      "account-received-a",
      null,
      "chat-received-a",
      "message-d",
      [0],
      [0],
    ],
  ]);
  expect(
    persistedMembers.map((member: r<(typeof persistedMembers)[number]>) => [
      member.observed_at,
      member.source_timestamp,
      member.original_message_at,
    ]),
  ).toEqual([
    [receivedAt, receivedAt, null],
    [null, null, null],
    [receivedAt, null, null],
    [null, null, null],
  ]);
  const attempt = await db
    .selectFrom("received_stage_attempts")
    .selectAll()
    .where("claim_id", "=", input.claimId)
    .executeTakeFirstOrThrow();
  expect(attempt).toMatchObject({
    tenant_id: tenantId,
    database_name: databaseName,
    batch_id: input.declaration.batchId,
    grant_id: input.grant.grantId,
    socket_id: input.grant.socketId,
    operation_id: input.declaration.operationId,
    grant_payload: receivedGrantKey(input.grant),
    declaration_payload: receivedDeclarationKey(input.declaration),
  });
  const after = await counts(db);
  for (const table of Object.keys(beforeDerived)) {
    if (table.startsWith("received_")) continue;
    expect(after[table]).toBe(beforeDerived[table]);
  }
});

test("exact replay is idempotent across object key order and conflicts on frozen tuple or member order", async () => {
  const { db, input } = await fixture("telephone-received-manifest-replay-");
  expect((await recordReceivedManifest(db, input)).kind).toBe("recorded");
  const reorderedScope = {
    assignmentEpoch: scope.assignmentEpoch,
    assignmentId: scope.assignmentId,
    ruleRevision: scope.ruleRevision,
    accessRevision: scope.accessRevision,
    chat: {
      conversationId: chat.conversationId,
      accountId: chat.accountId,
      network: chat.network,
    },
    groupId: scope.groupId,
    linkEpoch: scope.linkEpoch,
    connectionGeneration: scope.connectionGeneration,
    connectionId: scope.connectionId,
    ownerConnectionId: scope.ownerConnectionId,
    sourceLinkId: scope.sourceLinkId,
    registrationId: scope.registrationId,
    sessionId: scope.sessionId,
    actorId: scope.actorId,
  };
  const declaration: StageDeclaration = {
    observationCount: input.declaration.observationCount,
    bodyBytes: input.declaration.bodyBytes,
    bodySha256: input.declaration.bodySha256,
    encoderVersion: input.declaration.encoderVersion,
    subsetThrough: input.declaration.subsetThrough,
    subsetAfter: input.declaration.subsetAfter,
    windowIdentityDigest: input.declaration.windowIdentityDigest,
    windowThrough: input.declaration.windowThrough,
    windowAfter: input.declaration.windowAfter,
    windowId: input.declaration.windowId,
    scopeId: input.declaration.scopeId,
    leaseGeneration: input.declaration.leaseGeneration,
    leaseId: input.declaration.leaseId,
    batchId: input.declaration.batchId,
    operationId: input.declaration.operationId,
    kind: input.declaration.kind,
    version: input.declaration.version,
  };
  const reordered = {
    ...input,
    grant: { ...input.grant, scope: reorderedScope },
    declaration,
    members: input.members.map(reverseMember),
  };
  expect(await recordReceivedManifest(db, reordered)).toEqual({
    kind: "duplicate",
    batchId: input.declaration.batchId,
    claimId: input.claimId,
    bodySha256: input.declaration.bodySha256,
    workerFence: input.workerFence,
  });
  const changedScope = {
    ...input,
    grant: {
      ...input.grant,
      scope: { ...scope, accessRevision: scope.accessRevision + 1 },
    },
  };
  expect(await recordReceivedManifest(db, changedScope)).toEqual({
    kind: "batch_conflict",
  });
  expect(
    await recordReceivedManifest(db, {
      ...input,
      members: [...input.members].reverse(),
    }),
  ).toEqual({ kind: "batch_conflict" });
  const newBatchReusingClaim = {
    ...input,
    declaration: { ...input.declaration, batchId: "batch-received-new" },
  };
  expect(await recordReceivedManifest(db, newBatchReusingClaim)).toEqual({
    kind: "batch_conflict",
  });
  expect(
    await db.selectFrom("received_batches").selectAll().execute(),
  ).toHaveLength(1);
  expect(
    await db.selectFrom("received_batch_members").selectAll().execute(),
  ).toHaveLength(input.members.length);
  expect(
    await db.selectFrom("received_stage_attempts").selectAll().execute(),
  ).toHaveLength(1);
});

test("identity and current fence gate writes", async () => {
  const { db, input } = await fixture("telephone-received-manifest-fence-");
  expect(
    await recordReceivedManifest(db, { ...input, tenantId: "owner-other" }),
  ).toEqual({ kind: "identity_mismatch" });
  await db
    .updateTable("worker_fence")
    .set({ generation: input.workerFence + 1 })
    .where("id", "=", 1)
    .execute();
  expect(await recordReceivedManifest(db, input)).toEqual({
    kind: "stale_fence",
  });
  expect(await db.selectFrom("received_batches").selectAll().execute()).toEqual(
    [],
  );
  expect(
    await db.selectFrom("received_batch_members").selectAll().execute(),
  ).toEqual([]);
  expect(
    await db.selectFrom("received_stage_attempts").selectAll().execute(),
  ).toEqual([]);
});

test("partial member insertion failure rolls back the batch, members, and attempt", async () => {
  const { db, input } = await fixture("telephone-received-manifest-rollback-");
  await sql`CREATE TRIGGER fail_received_member_insert
    BEFORE INSERT ON received_batch_members WHEN NEW.member_index = 1
    BEGIN SELECT RAISE(ABORT, 'synthetic partial member insert failure'); END`.execute(
    db,
  );
  await expect(recordReceivedManifest(db, input)).rejects.toThrow(
    "synthetic partial member insert failure",
  );
  expect(await db.selectFrom("received_batches").selectAll().execute()).toEqual(
    [],
  );
  expect(
    await db.selectFrom("received_batch_members").selectAll().execute(),
  ).toEqual([]);
  expect(
    await db.selectFrom("received_stage_attempts").selectAll().execute(),
  ).toEqual([]);
  const all = await counts(db);
  for (const table of Object.keys(all)) {
    if (table.startsWith("received_")) continue;
    expect(all[table]).toBe(0);
  }
});
