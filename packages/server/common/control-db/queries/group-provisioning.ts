import { sql, type RawBuilder } from "kysely";
import type { EnqueueInput, EnqueueResult } from "./jobs-types";

export type ProvisioningEnqueue = EnqueueInput;
export type GroupProvisioning = {
  prepare: (tenantId: string) => r<ProvisioningEnqueue>;
  notify: (prepared: r<ProvisioningEnqueue>, result: r<EnqueueResult>) => void;
};

export function tenantReady(tenantId: string, requiredSchemaVersion: number) {
  return sql<boolean>`EXISTS (SELECT 1 FROM tenants WHERE user_id = ${tenantId}
    AND state = 'ready' AND schema_version >= ${requiredSchemaVersion})`;
}

export function provisioningAvailable(
  tenantId: string,
  prepared: r<ProvisioningEnqueue>,
  requiredSchemaVersion: number,
) {
  return sql<boolean>`(${tenantReady(tenantId, requiredSchemaVersion)}
    OR EXISTS (SELECT 1 FROM jobs WHERE idempotency_key = ${prepared.job.idempotency_key}
      AND state NOT IN ('failed_final', 'cancelled')))`;
}

export function reserveGroupTenant(
  tenantId: string,
  groupId: string | r<RawBuilder<string>>,
  prepared: r<ProvisioningEnqueue>,
  accepted: r<RawBuilder<boolean>>,
) {
  const name = `t-${tenantId.replaceAll("-", "")}`;
  return sql`INSERT INTO tenants (user_id, db_name, state)
    SELECT ${tenantId}, ${name}, 'pending'
    WHERE ${accepted} AND EXISTS (SELECT 1 FROM group_members WHERE group_id = ${groupId} AND tenant_id = ${tenantId})
      AND EXISTS (SELECT 1 FROM groups JOIN entitlements ON entitlements.group_id = groups.id
        WHERE groups.id = ${groupId} AND groups.status IN ('provisioning', 'active') AND entitlements.active = 1)
      AND EXISTS (SELECT 1 FROM jobs WHERE idempotency_key = ${prepared.job.idempotency_key}
        AND state NOT IN ('failed_final', 'cancelled'))
    ON CONFLICT (user_id) DO UPDATE SET state = 'pending' WHERE tenants.state = 'failed'`;
}

export function activateReadyGroup(
  groupId: string | r<RawBuilder<string>>,
  requiredSchemaVersion: number,
  accepted: r<RawBuilder<boolean>>,
) {
  return sql`UPDATE groups SET status = 'active'
    WHERE ${accepted} AND id = ${groupId} AND status = 'provisioning'
      AND EXISTS (SELECT 1 FROM entitlements WHERE group_id = ${groupId} AND active = 1)
      AND EXISTS (SELECT 1 FROM group_members WHERE group_id = ${groupId}
        AND tenant_id = groups.owner_tenant_id AND role = 'owner')
      AND EXISTS (SELECT 1 FROM tenants WHERE user_id = groups.owner_tenant_id
        AND state = 'ready' AND schema_version >= ${requiredSchemaVersion})`;
}
