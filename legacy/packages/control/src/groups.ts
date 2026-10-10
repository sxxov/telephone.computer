import {
  CreatePaidGroup,
  type CreatePaidGroupResult,
  RegisterChatBindings,
  ChangeChatSelection,
  RegisterIngestSourceLink,
  type RegisterIngestSourceLinkResult,
} from "@telephone/contracts/control";
import { OpaqueId } from "@telephone/contracts/source";
import { type Kysely, type Transaction } from "kysely";

import type { ControlSchema } from "../../storage/src/control.js";
import type { TenantSchema } from "../../storage/src/tenant.js";
import { registerIngestSourceLink } from "./ingest-source-links.js";
import {
  changeChatSelection,
  registerChatBindings,
  type SelectionResult,
} from "./assignments.js";
import {
  confirmTenantReady,
  readTenantOperation,
  recordTenantProvisioningFailure,
  retryTenantProvisioning,
  type TenantActivationResult,
  type TenantOperationResult,
  type TenantProvisioningClaim,
} from "./tenants.js";

export class GroupService {
  #db: Kysely<ControlSchema>;
  #tail: Promise<void> = Promise.resolve();

  constructor(db: wr<Kysely<ControlSchema>>) {
    this.#db = db;
  }

  createPaidGroup(
    actorTenantId: string,
    proposed: r<CreatePaidGroup>,
  ): Promise<CreatePaidGroupResult> {
    const actor = OpaqueId.assert(actorTenantId);
    const input = CreatePaidGroup.assert(proposed);
    return this.#enqueue(() =>
      this.#db
        .transaction()
        .execute(async (trx: wr<Transaction<ControlSchema>>) => {
          const previous = await trx
            .selectFrom("group_creation_operations")
            .innerJoin(
              "paid_groups",
              "paid_groups.id",
              "group_creation_operations.group_id",
            )
            .innerJoin(
              "tenant_operations",
              "tenant_operations.tenant_id",
              "group_creation_operations.tenant_id",
            )
            .select([
              "group_creation_operations.name as name",
              "group_creation_operations.group_id as group_id",
              "paid_groups.status as status",
              "tenant_operations.operation_id as tenant_operation_id",
            ])
            .where("group_creation_operations.tenant_id", "=", actor)
            .where(
              "group_creation_operations.operation_id",
              "=",
              input.operationId,
            )
            .executeTakeFirst();
          if (previous !== undefined) {
            return previous.name === input.name
              ? {
                  kind: "existing",
                  groupId: previous.group_id,
                  status: previous.status,
                  tenantOperationId: previous.tenant_operation_id,
                }
              : { kind: "operation_conflict" };
          }

          const grant = await trx
            .selectFrom("pilot_creation_grants")
            .select("id")
            .where("tenant_id", "=", actor)
            .where("consumed_group_id", "is", null)
            .orderBy("issued_at")
            .orderBy("id")
            .executeTakeFirst();
          if (grant === undefined) return { kind: "entitlement_required" };

          const groupId = crypto.randomUUID();
          const now = new Date().toISOString();
          let tenant = await trx
            .selectFrom("tenants")
            .innerJoin(
              "tenant_operations",
              "tenant_operations.tenant_id",
              "tenants.tenant_id",
            )
            .select([
              "tenants.ready as ready",
              "tenant_operations.operation_id as operation_id",
            ])
            .where("tenants.tenant_id", "=", actor)
            .executeTakeFirst();
          if (tenant === undefined) {
            const tenantOperationId = crypto.randomUUID();
            await trx
              .insertInto("tenants")
              .values({
                tenant_id: actor,
                database_name: `tenant-${crypto.randomUUID()}`,
                schema_version: null,
                ready: 0,
                updated_at: now,
              })
              .execute();
            await trx
              .insertInto("tenant_operations")
              .values({
                tenant_id: actor,
                operation_id: tenantOperationId,
                generation: 1,
                state: "pending",
                error_code: null,
                updated_at: now,
              })
              .execute();
            tenant = { ready: 0, operation_id: tenantOperationId };
          }
          const status = tenant.ready === 1 ? "active" : "provisioning";
          await trx
            .insertInto("paid_groups")
            .values({
              id: groupId,
              status,
              name: input.name,
              owner_tenant_id: actor,
              access_revision: 1,
              created_at: now,
            })
            .execute();
          const consumed = await trx
            .updateTable("pilot_creation_grants")
            .set({ consumed_group_id: groupId })
            .where("id", "=", grant.id)
            .where("consumed_group_id", "is", null)
            .executeTakeFirst();
          if (consumed.numUpdatedRows !== 1n) {
            throw new Error("Pilot grant changed during group creation");
          }
          await trx
            .insertInto("group_entitlements")
            .values({
              group_id: groupId,
              grant_id: grant.id,
              active: 1,
              activated_at: now,
            })
            .execute();
          await trx
            .insertInto("memberships")
            .values({
              group_id: groupId,
              tenant_id: actor,
              active: 1,
              role: "owner",
            })
            .execute();
          await trx
            .insertInto("chat_selection_rules")
            .values({
              group_id: groupId,
              owner_tenant_id: actor,
              mode: "explicit",
              revision: 0,
            })
            .execute();
          await trx
            .insertInto("group_creation_operations")
            .values({
              tenant_id: actor,
              operation_id: input.operationId,
              name: input.name,
              group_id: groupId,
            })
            .execute();
          return {
            kind: "created",
            groupId,
            status,
            tenantOperationId: tenant.operation_id,
          };
        }),
    );
  }

  changeSelection(
    actorTenantId: string,
    groupId: string,
    proposed: r<ChangeChatSelection>,
  ): Promise<SelectionResult> {
    const actor = OpaqueId.assert(actorTenantId);
    const group = OpaqueId.assert(groupId);
    const input = ChangeChatSelection.assert(proposed);
    return this.#enqueue(() =>
      changeChatSelection(this.#db, actor, group, input),
    );
  }

  registerBindings(
    actorTenantId: string,
    proposed: r<RegisterChatBindings>,
  ): Promise<"registered" | "entitlement_required"> {
    const actor = OpaqueId.assert(actorTenantId);
    const input = RegisterChatBindings.assert(proposed);
    return this.#enqueue(() => registerChatBindings(this.#db, actor, input));
  }

  registerSourceLink(
    actorId: string,
    authenticatedSessionId: string,
    proposed: r<RegisterIngestSourceLink>,
  ): Promise<RegisterIngestSourceLinkResult | { kind: "unauthorized" }> {
    const actor = OpaqueId.assert(actorId);
    const sessionId = OpaqueId.assert(authenticatedSessionId);
    const parsed = RegisterIngestSourceLink.assert(proposed);
    const input = { ...parsed, chat: { ...parsed.chat } };
    return this.#enqueue(() =>
      registerIngestSourceLink(this.#db, actor, sessionId, input),
    );
  }

  tenantOperation(tenantId: string): Promise<TenantOperationResult> {
    return readTenantOperation(this.#db, OpaqueId.assert(tenantId));
  }

  recordProvisioningFailure(
    claim: r<TenantProvisioningClaim>,
    errorCode:
      "database_unavailable" | "migration_failed" | "identity_mismatch",
  ): Promise<"recorded" | "stale_claim"> {
    return this.#enqueue(() =>
      recordTenantProvisioningFailure(
        this.#db,
        claim,
        errorCode,
        new Date().toISOString(),
      ),
    );
  }

  retryProvisioning(
    tenantId: string,
    operationId: string,
  ): Promise<TenantOperationResult> {
    return this.#enqueue(() =>
      retryTenantProvisioning(
        this.#db,
        OpaqueId.assert(tenantId),
        OpaqueId.assert(operationId),
      ),
    );
  }

  confirmTenantReady(
    tenantDb: r<Kysely<TenantSchema>>,
    claim: r<TenantProvisioningClaim>,
  ): Promise<TenantActivationResult> {
    return this.#enqueue(() =>
      confirmTenantReady(this.#db, tenantDb, claim, new Date().toISOString()),
    );
  }

  #enqueue<T>(operation: r<() => Promise<T>>): Promise<T> {
    const result = this.#tail.then(operation);
    this.#tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
