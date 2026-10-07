import { sql, type Kysely, type Transaction } from "kysely";
import {
  RecordReceivedManifest,
  receivedScopeKey,
  receivedGrantKey,
  receivedDeclarationKey,
  type RecordedReceivedManifest,
} from "@telephone/contracts/ingest";
import { ingestResourceKey } from "@telephone/contracts/control";
import { OpaqueId, canonicalChatKey } from "@telephone/contracts/source";
import type { TenantSchema } from "./tenant.js";

export interface OwnedReceivedManifest extends RecordReceivedManifest {
  tenantId: string;
  databaseName: string;
  reservationId: string;
  resourcePayload: string;
  workerFence: number;
}
export type RecordReceivedResult =
  | RecordedReceivedManifest
  | {
      kind: "batch_conflict" | "stale_fence" | "identity_mismatch";
    };

export async function recordReceivedManifest(
  db: wr<Kysely<TenantSchema>>,
  proposed: r<OwnedReceivedManifest>,
): Promise<RecordReceivedResult> {
  const input = RecordReceivedManifest.assert({
    claimId: proposed.claimId,
    grant: {
      ...proposed.grant,
      resource: { ...proposed.grant.resource },
      scope: {
        ...proposed.grant.scope,
        chat: { ...proposed.grant.scope.chat },
      },
    },
    declaration: { ...proposed.declaration },
    members: proposed.members.map(
      (member: r<RecordReceivedManifest["members"][number]>) => ({
        ...member,
        source: { ...member.source, chat: { ...member.source.chat } },
      }),
    ),
  });
  const {
    tenantId,
    databaseName,
    reservationId,
    resourcePayload,
    workerFence,
  } = proposed;
  const { grant, declaration, claimId, members } = input;
  if (
    !OpaqueId.allows(tenantId) ||
    !databaseName ||
    databaseName.length > 64 ||
    grant.scope.actorId !== tenantId ||
    grant.reservationId !== reservationId ||
    ingestResourceKey(grant.resource) !== resourcePayload ||
    grant.workerFence !== workerFence ||
    !Number.isSafeInteger(workerFence) ||
    workerFence <= 0
  )
    return { kind: "identity_mismatch" };
  let previous = declaration.subsetAfter;
  const events = new Set<string>();
  for (const member of members) {
    const event = JSON.stringify([member.kind, member.eventId]);
    if (
      canonicalChatKey(member.source.chat) !==
        canonicalChatKey(grant.scope.chat) ||
      BigInt(member.sequence) <= BigInt(previous) ||
      BigInt(member.sequence) > BigInt(declaration.subsetThrough) ||
      events.has(event)
    )
      return { kind: "batch_conflict" };
    events.add(event);
    previous = member.sequence;
  }
  if (
    members.length !== declaration.observationCount ||
    previous !== declaration.subsetThrough ||
    BigInt(declaration.windowAfter) > BigInt(declaration.subsetAfter) ||
    BigInt(declaration.subsetThrough) > BigInt(declaration.windowThrough)
  )
    return { kind: "batch_conflict" };
  const batch = {
    batch_id: declaration.batchId,
    tenant_id: tenantId,
    database_name: databaseName,
    reservation_id: reservationId,
    resource_payload: resourcePayload,
    worker_fence: workerFence,
    scope_payload: receivedScopeKey(grant.scope),
    scope_id: declaration.scopeId,
    window_id: declaration.windowId,
    window_after: declaration.windowAfter,
    window_through: declaration.windowThrough,
    window_identity_digest: declaration.windowIdentityDigest,
    subset_after: declaration.subsetAfter,
    subset_through: declaration.subsetThrough,
    encoder_version: declaration.encoderVersion,
    body_sha256: declaration.bodySha256,
    body_bytes: declaration.bodyBytes,
    observation_count: declaration.observationCount,
    lease_id: declaration.leaseId,
    lease_generation: declaration.leaseGeneration,
  };
  const rows = members.map(
    (
      member: r<RecordReceivedManifest["members"][number]>,
      memberIndex: number,
    ) => ({
      tenant_id: tenantId,
      database_name: databaseName,
      batch_id: declaration.batchId,
      member_index: memberIndex,
      sequence: member.sequence,
      kind: member.kind,
      event_id: member.eventId,
      source_payload: JSON.stringify([
        member.source.chat.network,
        member.source.chat.accountId,
        member.source.chat.realmId ?? null,
        member.source.chat.conversationId,
        member.source.messageId,
        "partId" in member.source ? [1, member.source.partId] : [0],
        "revisionId" in member.source ? [1, member.source.revisionId] : [0],
      ]),
      observed_at: member.observedAt,
      source_timestamp:
        member.kind === "message" ? member.sourceTimestamp : null,
      original_message_at:
        member.kind === "message" ? member.originalMessageAt : null,
    }),
  );
  const attempt = {
    claim_id: claimId,
    tenant_id: tenantId,
    database_name: databaseName,
    batch_id: declaration.batchId,
    grant_id: grant.grantId,
    socket_id: grant.socketId,
    operation_id: declaration.operationId,
    grant_payload: receivedGrantKey(grant),
    declaration_payload: receivedDeclarationKey(declaration),
  };
  return db
    .transaction()
    .execute(
      async (
        trx: wr<Transaction<TenantSchema>>,
      ): Promise<RecordReceivedResult> => {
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
          claim?.tenant_id !== tenantId ||
          claim.database_name !== databaseName ||
          claim.resource_payload !== resourcePayload ||
          claim.generation !== workerFence
        )
          return { kind: "identity_mismatch" };
        const prior = await trx
          .selectFrom("received_batches")
          .selectAll()
          .where("batch_id", "=", batch.batch_id)
          .executeTakeFirst();
        const priorAttempt = await trx
          .selectFrom("received_stage_attempts")
          .selectAll()
          .where("claim_id", "=", claimId)
          .executeTakeFirst();
        if (
          priorAttempt !== undefined &&
          (priorAttempt.tenant_id !== tenantId ||
            priorAttempt.database_name !== databaseName ||
            priorAttempt.batch_id !== attempt.batch_id ||
            priorAttempt.grant_id !== attempt.grant_id ||
            priorAttempt.socket_id !== attempt.socket_id ||
            priorAttempt.operation_id !== attempt.operation_id ||
            priorAttempt.grant_payload !== attempt.grant_payload ||
            priorAttempt.declaration_payload !== attempt.declaration_payload ||
            prior === undefined)
        )
          return { kind: "batch_conflict" };
        if (prior !== undefined) {
          if (
            prior.tenant_id !== tenantId ||
            prior.database_name !== databaseName ||
            prior.reservation_id !== reservationId ||
            prior.resource_payload !== resourcePayload ||
            prior.worker_fence !== workerFence ||
            prior.scope_payload !== batch.scope_payload ||
            prior.scope_id !== batch.scope_id ||
            prior.window_id !== batch.window_id ||
            prior.window_after !== batch.window_after ||
            prior.window_through !== batch.window_through ||
            prior.window_identity_digest !== batch.window_identity_digest ||
            prior.subset_after !== batch.subset_after ||
            prior.subset_through !== batch.subset_through ||
            prior.encoder_version !== batch.encoder_version ||
            prior.body_sha256 !== batch.body_sha256 ||
            prior.body_bytes !== batch.body_bytes ||
            prior.observation_count !== batch.observation_count ||
            prior.lease_id !== batch.lease_id ||
            prior.lease_generation !== batch.lease_generation
          )
            return { kind: "batch_conflict" };
          const saved = await trx
            .selectFrom("received_batch_members")
            .selectAll()
            .where("tenant_id", "=", tenantId)
            .where("database_name", "=", databaseName)
            .where("batch_id", "=", batch.batch_id)
            .orderBy("member_index")
            .limit(101)
            .execute();
          if (
            saved.length !== rows.length ||
            saved.some((row: r<(typeof saved)[number]>, index: number) => {
              const expected = rows[index];
              return (
                expected === undefined ||
                row.tenant_id !== expected.tenant_id ||
                row.database_name !== expected.database_name ||
                row.batch_id !== expected.batch_id ||
                row.member_index !== expected.member_index ||
                row.sequence !== expected.sequence ||
                row.kind !== expected.kind ||
                row.event_id !== expected.event_id ||
                row.source_payload !== expected.source_payload ||
                row.observed_at !== expected.observed_at ||
                row.source_timestamp !== expected.source_timestamp ||
                row.original_message_at !== expected.original_message_at
              );
            })
          )
            return { kind: "batch_conflict" };
        }
        if (priorAttempt !== undefined)
          return {
            kind: "duplicate",
            batchId: batch.batch_id,
            claimId,
            bodySha256: batch.body_sha256,
            workerFence,
          };
        const fence = await trx
          .updateTable("worker_fence")
          .set({ generation: workerFence })
          .where("id", "=", 1)
          .where("generation", "=", workerFence)
          .where(
            sql<boolean>`NOT EXISTS (SELECT 1 FROM ingest_fence_terminals WHERE generation=${workerFence})`,
          )
          .executeTakeFirst();
        if (fence.numUpdatedRows !== 1n) return { kind: "stale_fence" };
        const recordedAt = new Date().toISOString();
        if (prior === undefined) {
          await trx
            .insertInto("received_batches")
            .values({ ...batch, recorded_at: recordedAt })
            .execute();
          for (const row of rows)
            await trx
              .insertInto("received_batch_members")
              .values(row)
              .execute();
        }
        if (priorAttempt === undefined)
          await trx
            .insertInto("received_stage_attempts")
            .values({ ...attempt, recorded_at: recordedAt })
            .execute();
        return {
          kind: priorAttempt === undefined ? "recorded" : "duplicate",
          batchId: batch.batch_id,
          claimId,
          bodySha256: batch.body_sha256,
          workerFence,
        };
      },
    );
}
