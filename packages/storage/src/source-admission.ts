import { sql, type Kysely, type Transaction } from "kysely";
import {
  AdmitFirstOriginal,
  IngestSocketGrant,
  PersistedReceivedSource,
  receivedGrantKey,
  receivedScopeKey,
} from "@telephone/contracts/ingest";
import { ingestResourceKey } from "@telephone/contracts/control";
import {
  SourceMessageRef,
  canonicalChatKey,
  sourceParentKey,
} from "@telephone/contracts/source";
import type { TenantSchema } from "./tenant.js";
import {
  firstOriginalIdentity,
  exactOriginalInstant,
  MAX_SOURCE_OPERATION_PAYLOAD_BYTES,
} from "./source-original-identity.js";
import {
  normalizeConditionalSourceChange,
  commitSourceChangeInTransaction,
  readSourceChangeOutcome,
  readVerifiedSourceClaim,
  type ConditionalSourceChange,
  type SourceChangeOutcome,
} from "./source-change.js";

export interface FirstOriginalInput extends AdmitFirstOriginal {
  databaseName: string;
  grant: IngestSocketGrant;
}
export interface FrozenFirstOriginal {
  kind: "frozen";
  proposal: TenantSchema["source_admission_proposals"];
  change: ConditionalSourceChange & { kind: "upsert" };
}
export type FreezeOriginalResult =
  | FrozenFirstOriginal
  | {
      kind:
        | "batch_conflict"
        | "stale_fence"
        | "identity_mismatch"
        | "unqualified"
        | "generation_exhausted";
    };

export async function freezeFirstOriginalProposal(
  db: wr<Kysely<TenantSchema>>,
  proposed: r<FirstOriginalInput>,
): Promise<FreezeOriginalResult> {
  const input = AdmitFirstOriginal.assert({
    reservationId: proposed.reservationId,
    grantId: proposed.grantId,
    socketId: proposed.socketId,
    claimId: proposed.claimId,
    batchId: proposed.batchId,
    memberIndex: proposed.memberIndex,
    digestVersion: proposed.digestVersion,
    semanticDigest: proposed.semanticDigest,
  });
  const grant = IngestSocketGrant.assert({
    ...proposed.grant,
    resource: { ...proposed.grant.resource },
    scope: { ...proposed.grant.scope, chat: { ...proposed.grant.scope.chat } },
  });
  const databaseName = proposed.databaseName;
  if (
    grant.reservationId !== input.reservationId ||
    grant.grantId !== input.grantId ||
    grant.socketId !== input.socketId ||
    !/^[a-z0-9-]{1,64}$/u.test(databaseName)
  )
    return { kind: "identity_mismatch" };
  return db
    .transaction()
    .execute(
      async (
        trx: wr<Transaction<TenantSchema>>,
      ): Promise<FreezeOriginalResult> => {
        const batch = await trx
          .selectFrom("received_batches")
          .selectAll()
          .where("batch_id", "=", input.batchId)
          .executeTakeFirst();
        const member = await trx
          .selectFrom("received_batch_members")
          .selectAll()
          .where("tenant_id", "=", grant.scope.actorId)
          .where("database_name", "=", databaseName)
          .where("batch_id", "=", input.batchId)
          .where("member_index", "=", input.memberIndex)
          .executeTakeFirst();
        const attempt = await trx
          .selectFrom("received_stage_attempts")
          .selectAll()
          .where("claim_id", "=", input.claimId)
          .executeTakeFirst();
        if (
          batch === undefined ||
          member === undefined ||
          attempt === undefined ||
          batch.tenant_id !== grant.scope.actorId ||
          batch.database_name !== databaseName ||
          batch.reservation_id !== input.reservationId ||
          batch.resource_payload !== ingestResourceKey(grant.resource) ||
          batch.worker_fence !== grant.workerFence ||
          batch.scope_payload !== receivedScopeKey(grant.scope) ||
          input.memberIndex >= batch.observation_count ||
          attempt.tenant_id !== batch.tenant_id ||
          attempt.database_name !== databaseName ||
          attempt.batch_id !== input.batchId ||
          attempt.grant_id !== input.grantId ||
          attempt.socket_id !== input.socketId ||
          attempt.grant_payload !== receivedGrantKey(grant)
        )
          return { kind: "batch_conflict" };
        if (
          member.kind !== "message" ||
          member.original_message_at === null ||
          member.observed_at === null ||
          member.source_timestamp !== member.original_message_at
        )
          return { kind: "unqualified" };
        const fields = PersistedReceivedSource.assert(
          JSON.parse(member.source_payload),
        );
        if (
          fields[0] !== "whatsapp" ||
          fields[2] !== null ||
          fields[5][0] !== 1 ||
          fields[6][0] !== 0
        )
          return { kind: "unqualified" };
        const source = SourceMessageRef.assert({
          chat: {
            network: fields[0],
            accountId: fields[1],
            conversationId: fields[3],
          },
          messageId: fields[4],
          partId: fields[5][1],
        });
        if (
          canonicalChatKey(source.chat) !== canonicalChatKey(grant.scope.chat)
        )
          return { kind: "batch_conflict" };
        const identity = firstOriginalIdentity(
          grant.scope.ownerConnectionId,
          source,
          input.batchId,
          input.memberIndex,
        );
        const previous = await trx
          .selectFrom("source_admission_proposals")
          .selectAll()
          .where("operation_id", "=", identity.operationId)
          .executeTakeFirst();
        const parent = await trx
          .selectFrom("source_parent_heads")
          .selectAll()
          .where("parent_key", "=", sourceParentKey(source))
          .executeTakeFirst();
        if (
          previous === undefined &&
          parent !== undefined &&
          parent.original_message_at_exact === null
        )
          return { kind: "unqualified" };
        if (
          previous === undefined &&
          parent?.generation === Number.MAX_SAFE_INTEGER
        ) {
          const winner = await readVerifiedSourceClaim(trx, identity.claimId);
          if (
            winner === null ||
            winner.key_payload !== identity.keyPayload ||
            winner.tenant_id !== grant.scope.actorId ||
            winner.database_name !== databaseName
          )
            return { kind: "generation_exhausted" };
        }
        const change: ConditionalSourceChange & { kind: "upsert" } = {
          kind: "upsert",
          operationId: identity.operationId,
          tenantId: grant.scope.actorId,
          connectionId: grant.scope.ownerConnectionId,
          workerFence: grant.workerFence,
          source,
          expectedParentGeneration:
            previous?.expected_parent_generation ?? parent?.generation ?? 0,
          observedAt: member.observed_at,
          sourceRefId: identity.sourceRefId,
          expectedPartSourceRefId: null,
          originalMessageAt: member.original_message_at,
        };
        const normalized = normalizeConditionalSourceChange(change);
        if (
          Buffer.byteLength(normalized.payload, "utf8") >
          MAX_SOURCE_OPERATION_PAYLOAD_BYTES
        )
          return { kind: "batch_conflict" };
        const proposal: TenantSchema["source_admission_proposals"] = {
          operation_id: identity.operationId,
          tenant_id: grant.scope.actorId,
          database_name: databaseName,
          batch_id: input.batchId,
          member_index: input.memberIndex,
          reservation_id: input.reservationId,
          resource_payload: ingestResourceKey(grant.resource),
          worker_fence: grant.workerFence,
          owner_connection_id: grant.scope.ownerConnectionId,
          claim_id: identity.claimId,
          key_payload: identity.keyPayload,
          semantic_digest: input.semanticDigest,
          operation_payload: normalized.payload,
          original_message_at_exact: exactOriginalInstant(
            member.original_message_at,
          ),
          expected_parent_generation: change.expectedParentGeneration,
          source_ref_id: identity.sourceRefId,
          observed_at: normalized.observedAt,
        };
        if (previous !== undefined) {
          if (
            Object.keys(proposal).some(
              (key: r<string>) =>
                Reflect.get(previous, key) !== Reflect.get(proposal, key),
            )
          )
            return { kind: "batch_conflict" };
          const outcome = await readSourceChangeOutcome(
            trx,
            identity.operationId,
          );
          if (outcome.kind === "operation_conflict")
            return { kind: "batch_conflict" };
          if (outcome.kind !== "missing")
            return { kind: "frozen", proposal, change };
        }
        const tenant = await trx
          .selectFrom("tenant_identity")
          .selectAll()
          .where("id", "=", 1)
          .executeTakeFirst();
        if (
          tenant?.tenant_id !== grant.scope.actorId ||
          tenant.database_name !== databaseName
        )
          return { kind: "identity_mismatch" };
        const fence = await trx
          .updateTable("worker_fence")
          .set({ generation: grant.workerFence })
          .where("id", "=", 1)
          .where("generation", "=", grant.workerFence)
          .where(
            sql<boolean>`NOT EXISTS (SELECT 1 FROM ingest_fence_terminals WHERE generation=${grant.workerFence})`,
          )
          .executeTakeFirst();
        if (fence.numUpdatedRows !== 1n) return { kind: "stale_fence" };
        if (previous === undefined)
          await trx
            .insertInto("source_admission_proposals")
            .values(proposal)
            .execute();
        return { kind: "frozen", proposal, change };
      },
    );
}

export async function commitClaimedFirstOriginal(
  db: wr<Kysely<TenantSchema>>,
  frozen: r<FrozenFirstOriginal>,
): Promise<SourceChangeOutcome> {
  const change = normalizeConditionalSourceChange(frozen.change);
  const expected = { ...frozen.proposal };
  return db
    .transaction()
    .execute(
      async (
        trx: wr<Transaction<TenantSchema>>,
      ): Promise<SourceChangeOutcome> => {
        const proposal = await trx
          .selectFrom("source_admission_proposals")
          .selectAll()
          .where("operation_id", "=", change.operationId)
          .executeTakeFirst();
        if (
          proposal === undefined ||
          Object.keys(expected).some(
            (key: r<string>) =>
              Reflect.get(proposal, key) !== Reflect.get(expected, key),
          ) ||
          proposal.operation_payload !== change.payload ||
          proposal.original_message_at_exact !==
            change.originalMessageAtExact ||
          proposal.claim_id !==
            firstOriginalIdentity(
              change.connectionId,
              change.source,
              proposal.batch_id,
              proposal.member_index,
            ).claimId
        )
          return { kind: "operation_conflict" };
        const prior = await readSourceChangeOutcome(trx, change.operationId);
        if (prior.kind !== "missing") return prior;
        const identity = await trx
          .selectFrom("tenant_identity")
          .selectAll()
          .where("id", "=", 1)
          .executeTakeFirst();
        if (
          identity?.tenant_id !== proposal.tenant_id ||
          identity.database_name !== proposal.database_name
        )
          return { kind: "missing" };
        const fence = await trx
          .updateTable("worker_fence")
          .set({ generation: change.workerFence })
          .where("id", "=", 1)
          .where("generation", "=", change.workerFence)
          .where(
            sql<boolean>`NOT EXISTS (SELECT 1 FROM ingest_fence_terminals WHERE generation=${change.workerFence})`,
          )
          .executeTakeFirst();
        if (fence.numUpdatedRows !== 1n) return { kind: "missing" };
        const existing = await trx
          .selectFrom("source_revision_claims")
          .selectAll()
          .where("claim_id", "=", proposal.claim_id)
          .executeTakeFirst();
        const member = {
          tenant_id: proposal.tenant_id,
          database_name: proposal.database_name,
          batch_id: proposal.batch_id,
          member_index: proposal.member_index,
        };
        const receipt = {
          ...member,
          operation_id: proposal.operation_id,
          claim_id: proposal.claim_id,
          semantic_digest: proposal.semantic_digest,
          operation_payload: proposal.operation_payload,
          original_message_at_exact: proposal.original_message_at_exact,
        };
        if (existing !== undefined) {
          const claim = await readVerifiedSourceClaim(trx, proposal.claim_id);
          if (
            claim === null ||
            claim.key_payload !== proposal.key_payload ||
            claim.tenant_id !== proposal.tenant_id ||
            claim.database_name !== proposal.database_name
          )
            return { kind: "operation_conflict" };
          if (claim.semantic_digest !== proposal.semantic_digest) {
            await trx
              .insertInto("source_admission_conflicts")
              .values({
                ...receipt,
                winning_digest: claim.semantic_digest,
                reason: "semantic_conflict",
              })
              .execute();
          } else {
            await trx
              .insertInto("source_claim_replay_receipts")
              .values({
                ...receipt,
                winning_operation_id: claim.winning_operation_id,
                source_ref_id: claim.source_ref_id,
                parent_generation: claim.parent_generation,
              })
              .execute();
            await trx
              .insertInto("source_admission_observations")
              .values({
                ...member,
                operation_id: proposal.operation_id,
                claim_id: proposal.claim_id,
                winning_operation_id: null,
                replay_operation_id: proposal.operation_id,
              })
              .execute();
          }
        } else {
          const result = await commitSourceChangeInTransaction(trx, change);
          if (result.kind !== "committed")
            return readSourceChangeOutcome(trx, change.operationId);
          await trx
            .insertInto("source_revision_claims")
            .values({
              claim_id: proposal.claim_id,
              tenant_id: proposal.tenant_id,
              database_name: proposal.database_name,
              key_payload: proposal.key_payload,
              semantic_digest: proposal.semantic_digest,
              winning_operation_id: proposal.operation_id,
              source_ref_id: proposal.source_ref_id,
              parent_generation: result.parentGeneration,
            })
            .execute();
          await trx
            .insertInto("source_admission_observations")
            .values({
              ...member,
              operation_id: proposal.operation_id,
              claim_id: proposal.claim_id,
              winning_operation_id: proposal.operation_id,
              replay_operation_id: null,
            })
            .execute();
        }
        return readSourceChangeOutcome(trx, change.operationId);
      },
    );
}
