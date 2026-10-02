import { sql, type Kysely, type Transaction } from "kysely";

import { OpaqueId } from "@telephone/contracts/source";
import type { ControlSchema } from "../../storage/src/control.js";
import {
  normalizeConditionalSourceChange,
  readSourceChangeOutcome,
  type ConditionalSourceChange,
  type SourceChangeResult,
} from "../../storage/src/source-change.js";
import type { TenantSchema, TenantWriter } from "../../storage/src/tenant.js";

type BarrierResult =
  | { kind: "prepared" | "settled" | "rejected" }
  | {
      kind:
        | "busy"
        | "operation_conflict"
        | "tenant_unavailable"
        | "legacy_operation"
        | "receipt_missing";
    };

export async function prepareSourceCacheBarrier(
  control: wr<Kysely<ControlSchema>>,
  tenant: r<Kysely<TenantSchema>>,
  proposed: r<ConditionalSourceChange>,
): Promise<BarrierResult> {
  const change = normalizeConditionalSourceChange(proposed);
  const identity = await tenant
    .selectFrom("tenant_identity")
    .select(["tenant_id", "database_name"])
    .where("id", "=", 1)
    .executeTakeFirst();
  if (identity?.tenant_id !== change.tenantId) {
    return { kind: "tenant_unavailable" };
  }
  const priorBarrier = await control
    .selectFrom("source_cache_barriers")
    .select(["chat_key", "operation_payload", "state"])
    .where("owner_tenant_id", "=", change.tenantId)
    .where("operation_id", "=", change.operationId)
    .executeTakeFirst();
  const outcome = await readSourceChangeOutcome(tenant, change.operationId);
  if (outcome.kind === "operation_conflict") return outcome;
  if (
    outcome.kind !== "missing" &&
    (outcome.payload !== change.payload ||
      outcome.exactTime !== change.originalMessageAtExact)
  )
    return { kind: "operation_conflict" };
  const proposal = await tenant
    .selectFrom("source_admission_proposals")
    .selectAll()
    .where("operation_id", "=", change.operationId)
    .executeTakeFirst();
  if (
    proposal !== undefined &&
    (proposal.operation_payload !== change.payload ||
      proposal.original_message_at_exact !== change.originalMessageAtExact)
  )
    return { kind: "operation_conflict" };
  if (priorBarrier === undefined && outcome.kind !== "missing")
    return { kind: "legacy_operation" };

  let busyRetries = 0;
  for (;;) {
    try {
      const result = await control
        .transaction()
        .execute(
          async (
            trx: wr<Transaction<ControlSchema>>,
          ): Promise<BarrierResult> => {
            const owner = await trx
              .selectFrom("tenants")
              .select(["database_name", "ready"])
              .where("tenant_id", "=", change.tenantId)
              .executeTakeFirst();
            if (
              owner?.ready !== 1 ||
              owner.database_name !== identity.database_name
            ) {
              return { kind: "tenant_unavailable" };
            }
            const existing = await trx
              .selectFrom("source_cache_barriers")
              .select([
                "chat_key",
                "operation_payload",
                "original_message_at_exact",
                "state",
              ])
              .where("owner_tenant_id", "=", change.tenantId)
              .where("operation_id", "=", change.operationId)
              .executeTakeFirst();
            if (existing !== undefined) {
              return existing.chat_key === change.chatKey &&
                existing.operation_payload === change.payload &&
                existing.original_message_at_exact ===
                  change.originalMessageAtExact
                ? {
                    kind:
                      existing.state === "pending"
                        ? "prepared"
                        : existing.state,
                  }
                : { kind: "operation_conflict" };
            }
            const pending = await trx
              .selectFrom("source_cache_barriers")
              .select("operation_id")
              .where("owner_tenant_id", "=", change.tenantId)
              .where("chat_key", "=", change.chatKey)
              .where("state", "=", "pending")
              .executeTakeFirst();
            if (pending !== undefined) return { kind: "busy" };

            await trx
              .insertInto("source_cache_barriers")
              .values({
                owner_tenant_id: change.tenantId,
                operation_id: change.operationId,
                chat_key: change.chatKey,
                operation_payload: change.payload,
                original_message_at_exact: change.originalMessageAtExact,
                state: "pending",
                prepared_at: new Date().toISOString(),
                settled_at: null,
              })
              .execute();
            await sql`UPDATE paid_groups SET source_cache_revision = source_cache_revision + 1
        WHERE id IN (SELECT DISTINCT group_id FROM chat_assignments
          WHERE owner_tenant_id = ${change.tenantId}
            AND chat_key = ${change.chatKey} AND active = 1)`.execute(trx);
            await sql`DELETE FROM group_suggestions
        WHERE group_id IN (SELECT DISTINCT group_id FROM chat_assignments
          WHERE owner_tenant_id = ${change.tenantId}
            AND chat_key = ${change.chatKey} AND active = 1)`.execute(trx);
            return { kind: "prepared" };
          },
        );
      if (result.kind === "settled" || result.kind === "rejected") {
        return await settleSourceCacheBarrier(
          control,
          tenant,
          change.tenantId,
          change.operationId,
        );
      }
      return result;
    } catch (error: unknown) {
      if (
        !(
          error instanceof Error &&
          "code" in error &&
          error.code === "SQLITE_BUSY"
        ) ||
        busyRetries >= 4
      ) {
        throw error;
      }
      busyRetries++;
      await Bun.sleep(25 * busyRetries);
    }
  }
}

export async function settleSourceCacheBarrier(
  control: wr<Kysely<ControlSchema>>,
  tenant: r<Kysely<TenantSchema>>,
  proposedTenantId: string,
  proposedOperationId: string,
): Promise<BarrierResult> {
  const tenantId = OpaqueId.assert(proposedTenantId);
  const operationId = OpaqueId.assert(proposedOperationId);
  const identity = await tenant
    .selectFrom("tenant_identity")
    .select(["tenant_id", "database_name"])
    .where("id", "=", 1)
    .executeTakeFirst();
  if (identity?.tenant_id !== tenantId) {
    return { kind: "tenant_unavailable" };
  }
  const outcome = await readSourceChangeOutcome(tenant, operationId);
  if (outcome.kind === "operation_conflict") return outcome;
  if (outcome.kind === "missing") return { kind: "receipt_missing" };
  const terminalState =
    outcome.kind === "committed" || outcome.kind === "referenced_replay"
      ? "settled"
      : "rejected";
  let busyRetries = 0;
  for (;;) {
    try {
      return await control
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const owner = await trx
            .selectFrom("tenants")
            .select(["database_name", "ready"])
            .where("tenant_id", "=", tenantId)
            .executeTakeFirst();
          if (
            owner?.ready !== 1 ||
            owner.database_name !== identity.database_name
          ) {
            return { kind: "tenant_unavailable" };
          }
          const barrier = await trx
            .selectFrom("source_cache_barriers")
            .select(["operation_payload", "original_message_at_exact", "state"])
            .where("owner_tenant_id", "=", tenantId)
            .where("operation_id", "=", operationId)
            .executeTakeFirst();
          if (barrier === undefined) return { kind: "legacy_operation" };
          if (
            barrier.operation_payload !== outcome.payload ||
            barrier.original_message_at_exact !== outcome.exactTime
          ) {
            return { kind: "operation_conflict" };
          }
          if (barrier.state !== "pending") {
            return barrier.state === terminalState
              ? { kind: terminalState }
              : { kind: "operation_conflict" };
          }
          const updated = await trx
            .updateTable("source_cache_barriers")
            .set({ state: terminalState, settled_at: new Date().toISOString() })
            .where("owner_tenant_id", "=", tenantId)
            .where("operation_id", "=", operationId)
            .where("state", "=", "pending")
            .executeTakeFirst();
          return updated.numUpdatedRows === 1n
            ? { kind: terminalState }
            : { kind: "operation_conflict" };
        });
    } catch (error: unknown) {
      if (
        !(
          error instanceof Error &&
          "code" in error &&
          error.code === "SQLITE_BUSY"
        ) ||
        busyRetries >= 4
      ) {
        throw error;
      }
      busyRetries++;
      await Bun.sleep(25 * busyRetries);
    }
  }
}

export async function applyFencedSourceChange(
  control: wr<Kysely<ControlSchema>>,
  tenant: r<Kysely<TenantSchema>>,
  writer: wr<TenantWriter>,
  proposed: r<ConditionalSourceChange>,
): Promise<BarrierResult | { kind: "pending"; source: SourceChangeResult }> {
  const stable: ConditionalSourceChange = {
    ...proposed,
    source: { ...proposed.source, chat: { ...proposed.source.chat } },
  };
  if (
    await tenant
      .selectFrom("source_admission_proposals")
      .select("operation_id")
      .where("operation_id", "=", stable.operationId)
      .executeTakeFirst()
  )
    return { kind: "operation_conflict" };
  const prepared = await prepareSourceCacheBarrier(control, tenant, stable);
  if (prepared.kind !== "prepared") return prepared;
  const source = await writer.commitSourceChange(stable);
  const terminal = await settleSourceCacheBarrier(
    control,
    tenant,
    stable.tenantId,
    stable.operationId,
  );
  if (
    terminal.kind === "receipt_missing" &&
    source.kind !== "committed" &&
    source.kind !== "duplicate"
  ) {
    return { kind: "pending", source };
  }
  return terminal;
}
