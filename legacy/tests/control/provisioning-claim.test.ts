import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { sql, type Kysely } from "kysely";

import {
  claimTenantProvisioning,
  readCurrentTenantProvisioningClaim,
  recordTenantProvisioningCreateDispatched,
  recordTenantProvisioningReceipt,
  releaseTenantProvisioningClaim,
  renewTenantProvisioningClaim,
} from "../../packages/control/src/tenants.js";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import { migrateControl } from "../../packages/storage/src/migrate.js";

const databases: Kysely<ControlSchema>[] = [];
const directories: string[] = [];
const now = "2026-09-29T00:00:00.000Z";

afterEach(async () => {
  for (const db of databases) await db.destroy();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
  databases.length = 0;
  directories.length = 0;
});

async function openFixture(): Promise<{
  first: Kysely<ControlSchema>;
  second: Kysely<ControlSchema>;
}> {
  const directory = await makeTempDir("telephone-provision-");
  directories.push(directory);
  const url = `file:${join(directory, "control.db")}`;
  const first = await openControlDatabase(url);
  databases.push(first);
  await migrateControl(first);
  const second = await openControlDatabase(url);
  databases.push(second);
  await migrateControl(second);

  await first
    .insertInto("tenants")
    .values({
      tenant_id: "tenant-a",
      database_name: "memory-tenant-a",
      schema_version: null,
      ready: 0,
      updated_at: now,
    })
    .execute();
  await first
    .insertInto("tenant_operations")
    .values({
      tenant_id: "tenant-a",
      operation_id: "operation-a",
      generation: 1,
      state: "pending",
      error_code: null,
      updated_at: now,
    })
    .execute();
  await first
    .insertInto("paid_groups")
    .values({
      id: "group-a",
      status: "provisioning",
      name: "Pilot group",
      owner_tenant_id: "tenant-a",
      created_at: now,
    })
    .execute();
  await first
    .insertInto("pilot_creation_grants")
    .values({
      id: "grant-a",
      tenant_id: "tenant-a",
      issued_at: now,
      consumed_group_id: "group-a",
    })
    .execute();
  await first
    .insertInto("group_entitlements")
    .values({
      group_id: "group-a",
      grant_id: "grant-a",
      active: 1,
      activated_at: now,
    })
    .execute();
  await first
    .insertInto("memberships")
    .values({
      group_id: "group-a",
      tenant_id: "tenant-a",
      active: 1,
      role: "owner",
    })
    .execute();
  return { first, second };
}

async function claim(
  db: wr<Kysely<ControlSchema>>,
  claimId: string,
  at: string = now,
) {
  return claimTenantProvisioning(
    db,
    "tenant-a",
    "operation-a",
    1,
    "org-a",
    "default",
    claimId,
    at,
  );
}

test("independent control handles share one bounded live provisioning claim", async () => {
  const { first, second } = await openFixture();
  const acquired = await claim(first, "claim-a");
  if (acquired.kind !== "claimed") throw new Error("Claim was not acquired");
  expect(acquired.claim).toMatchObject({
    tenantId: "tenant-a",
    operationId: "operation-a",
    generation: 1,
    databaseName: "memory-tenant-a",
    claimId: "claim-a",
    claimFence: 1,
    organizationId: "org-a",
    providerGroupName: "default",
    fundingPaidGroupId: "group-a",
    expiresAt: "2026-09-29T00:02:00.000Z",
  });

  expect(await claim(second, "claim-b")).toEqual({ kind: "claim_held" });
  expect(
    await readCurrentTenantProvisioningClaim(
      second,
      "tenant-a",
      "operation-a",
      now,
    ),
  ).toEqual(acquired.claim);
});

test("expired claims cannot renew, release, or appear current and reclaims advance the fence", async () => {
  const { first, second } = await openFixture();
  const original = await claim(first, "claim-a");
  if (original.kind !== "claimed") throw new Error("Claim was not acquired");
  const expiredAt = original.claim.expiresAt;

  expect(
    await renewTenantProvisioningClaim(
      first,
      "tenant-a",
      "operation-a",
      1,
      "claim-a",
      original.claim.claimFence,
      expiredAt,
    ),
  ).toEqual({ kind: "stale_claim" });
  expect(
    await releaseTenantProvisioningClaim(
      first,
      "tenant-a",
      "operation-a",
      1,
      "claim-a",
      original.claim.claimFence,
      expiredAt,
    ),
  ).toBe("stale_claim");
  expect(
    await readCurrentTenantProvisioningClaim(
      first,
      "tenant-a",
      "operation-a",
      expiredAt,
    ),
  ).toBeNull();
  expect(
    await recordTenantProvisioningCreateDispatched(
      first,
      original.claim,
      expiredAt,
    ),
  ).toEqual({ kind: "stale_claim" });

  const next = await claim(second, "claim-b", expiredAt);
  if (next.kind !== "claimed")
    throw new Error("Expired claim was not replaced");
  expect(next.claim.claimFence).toBe(original.claim.claimFence + 1);
  expect(next.claim.databaseName).toBe(original.claim.databaseName);
  expect(
    await renewTenantProvisioningClaim(
      first,
      "tenant-a",
      "operation-a",
      1,
      original.claim.claimId,
      original.claim.claimFence,
      expiredAt,
    ),
  ).toEqual({ kind: "stale_claim" });
  expect(
    await releaseTenantProvisioningClaim(
      first,
      "tenant-a",
      "operation-a",
      1,
      original.claim.claimId,
      original.claim.claimFence,
      expiredAt,
    ),
  ).toBe("stale_claim");
  expect(
    await recordTenantProvisioningCreateDispatched(
      first,
      original.claim,
      expiredAt,
    ),
  ).toEqual({ kind: "stale_claim" });
});

test("renew extends the lease without changing its claim fence", async () => {
  const { first, second } = await openFixture();
  const acquired = await claim(first, "claim-a");
  if (acquired.kind !== "claimed") throw new Error("Claim was not acquired");
  const renewed = await renewTenantProvisioningClaim(
    second,
    "tenant-a",
    "operation-a",
    1,
    acquired.claim.claimId,
    acquired.claim.claimFence,
    "2026-09-29T00:01:00.000Z",
  );
  expect(renewed.kind).toBe("updated");
  if (renewed.kind !== "updated") throw new Error("Claim was not renewed");
  expect(renewed.claim.expiresAt).toBe("2026-09-29T00:03:00.000Z");
  expect(renewed.claim.claimFence).toBe(acquired.claim.claimFence);
});

test("expired claim can move to another currently eligible paid group", async () => {
  const { first, second } = await openFixture();
  const original = await claim(first, "claim-a");
  if (original.kind !== "claimed") throw new Error("Claim was not acquired");
  await first
    .insertInto("paid_groups")
    .values({
      id: "group-b",
      status: "provisioning",
      name: "Second pilot group",
      owner_tenant_id: "tenant-a",
      created_at: now,
    })
    .execute();
  await first
    .insertInto("pilot_creation_grants")
    .values({
      id: "grant-b",
      tenant_id: "tenant-a",
      issued_at: now,
      consumed_group_id: "group-b",
    })
    .execute();
  await first
    .insertInto("group_entitlements")
    .values({
      group_id: "group-b",
      grant_id: "grant-b",
      active: 1,
      activated_at: now,
    })
    .execute();
  await first
    .insertInto("memberships")
    .values({
      group_id: "group-b",
      tenant_id: "tenant-a",
      active: 1,
      role: "owner",
    })
    .execute();
  await first
    .updateTable("group_entitlements")
    .set({ active: 0 })
    .where("group_id", "=", "group-a")
    .execute();

  expect(
    await renewTenantProvisioningClaim(
      first,
      "tenant-a",
      "operation-a",
      1,
      original.claim.claimId,
      original.claim.claimFence,
      "2026-09-29T00:01:00.000Z",
    ),
  ).toEqual({ kind: "stale_claim" });
  const replacement = await claim(second, "claim-b", original.claim.expiresAt);
  if (replacement.kind !== "claimed")
    throw new Error("Eligible replacement claim was not acquired");
  expect(replacement.claim.fundingPaidGroupId).toBe("group-b");
  expect(replacement.claim.providerGroupName).toBe("default");
  expect(replacement.claim.organizationId).toBe("org-a");
  expect(replacement.claim.databaseName).toBe(original.claim.databaseName);
});

test("claim configuration is fixed and active paid ownership is required", async () => {
  const { first } = await openFixture();
  const acquired = await claim(first, "claim-a");
  if (acquired.kind !== "claimed") throw new Error("Claim was not acquired");
  expect(
    await releaseTenantProvisioningClaim(
      first,
      "tenant-a",
      "operation-a",
      1,
      acquired.claim.claimId,
      acquired.claim.claimFence,
      now,
    ),
  ).toBe("released");
  expect(
    await claimTenantProvisioning(
      first,
      "tenant-a",
      "operation-a",
      1,
      "org-other",
      "default",
      "claim-other",
      now,
    ),
  ).toEqual({ kind: "configuration_collision" });
  expect(
    await claimTenantProvisioning(
      first,
      "tenant-a",
      "operation-a",
      1,
      "org-a",
      "group-other",
      "claim-other-group",
      now,
    ),
  ).toEqual({ kind: "configuration_collision" });

  await first
    .updateTable("group_entitlements")
    .set({ active: 0 })
    .where("group_id", "=", "group-a")
    .execute();
  expect(await claim(first, "claim-entitlement-revoked")).toEqual({
    kind: "ineligible",
  });
  await first
    .updateTable("group_entitlements")
    .set({ active: 1 })
    .where("group_id", "=", "group-a")
    .execute();
  await first
    .updateTable("memberships")
    .set({ active: 0 })
    .where("group_id", "=", "group-a")
    .where("tenant_id", "=", "tenant-a")
    .execute();
  expect(await claim(first, "claim-owner-revoked")).toEqual({
    kind: "ineligible",
  });
  await first
    .updateTable("memberships")
    .set({ active: 1 })
    .where("group_id", "=", "group-a")
    .where("tenant_id", "=", "tenant-a")
    .execute();
  await first
    .updateTable("paid_groups")
    .set({ status: "active" })
    .where("id", "=", "group-a")
    .execute();
  expect(await claim(first, "claim-group-not-provisioning")).toEqual({
    kind: "ineligible",
  });
});

test("create intent and provider receipt are claim-fenced and content-free", async () => {
  const { first } = await openFixture();
  const acquired = await claim(first, "claim-a");
  if (acquired.kind !== "claimed") throw new Error("Claim was not acquired");
  const dispatched = await recordTenantProvisioningCreateDispatched(
    first,
    acquired.claim,
    now,
  );
  expect(dispatched.kind).toBe("updated");
  expect(
    await recordTenantProvisioningCreateDispatched(first, acquired.claim, now),
  ).toEqual({ kind: "already_recorded" });

  const receipt = {
    databaseId: "db-provider-id",
    databaseName: "memory-tenant-a",
    hostname: "memory-tenant-a.turso.example",
    organizationId: "org-a",
    groupName: "default",
  };
  expect(
    await recordTenantProvisioningReceipt(
      first,
      acquired.claim,
      { ...receipt, databaseName: "other-database" },
      now,
    ),
  ).toEqual({ kind: "receipt_collision" });
  expect(
    await recordTenantProvisioningReceipt(first, acquired.claim, receipt, now),
  ).toMatchObject({ kind: "updated" });
  expect(
    await recordTenantProvisioningReceipt(first, acquired.claim, receipt, now),
  ).toEqual({ kind: "already_recorded" });
  expect(
    await recordTenantProvisioningReceipt(
      first,
      acquired.claim,
      { ...receipt, databaseId: "different-db" },
      now,
    ),
  ).toEqual({ kind: "receipt_collision" });

  const current = await readCurrentTenantProvisioningClaim(
    first,
    "tenant-a",
    "operation-a",
    now,
  );
  expect(current).toMatchObject({
    createDispatchedAt: now,
    providerDatabaseId: receipt.databaseId,
    providerDatabaseName: receipt.databaseName,
    providerHostname: receipt.hostname,
    providerOrganizationId: receipt.organizationId,
    providerGroupName: receipt.groupName,
  });
});

test("database identity and operation generation cannot be selected by the claim caller", async () => {
  const { first } = await openFixture();
  expect(
    await claimTenantProvisioning(
      first,
      "tenant-a",
      "wrong-operation",
      1,
      "org-a",
      "group-a",
      "claim-a",
      now,
    ),
  ).toEqual({ kind: "stale_operation" });
  expect(
    await claimTenantProvisioning(
      first,
      "tenant-a",
      "operation-a",
      2,
      "org-a",
      "group-a",
      "claim-a",
      now,
    ),
  ).toEqual({ kind: "stale_operation" });
  const row = await sql<{ database_name: string }>`
    SELECT database_name FROM tenants WHERE tenant_id='tenant-a'
  `.execute(first);
  expect(row.rows[0]?.database_name).toBe("memory-tenant-a");
});
