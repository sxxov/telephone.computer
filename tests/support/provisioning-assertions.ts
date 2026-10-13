import type { ControlDb } from "@server/common/control-db/client";
import { createClient } from "@libsql/client";
import { CreateGroupResult } from "@common/contracts/http/groups";
import { parseResponse } from "@common/contracts/parse-response";
import type { TenantDbProvider } from "@server/common/tenant-db/provider";
import { ProvisionTenantProgress } from "@server/common/jobs/kinds";
import { type } from "arktype";
import type { createAuthRequest } from "./auth-harness-process";
import { expect } from "bun:test";

export async function createProvisioningGroup(
  request: r<ReturnType<typeof createAuthRequest>>,
  operationId: string,
  name = "Synthetic provisioning group",
) {
  const response = await request("/v2/groups", { operationId, name });
  const created = parseResponse(CreateGroupResult, await response.json());
  expect(response.status).toBe(201);
  if (created instanceof type.errors || created.kind !== "created")
    throw new Error("Expected paid group creation");
  return created;
}

export async function expectProvisionReceipt(
  control: ControlDb,
  jobId: string,
) {
  const receipt = await control.db
    .selectFrom("jobs")
    .select(["state", "progress"])
    .where("id", "=", jobId)
    .executeTakeFirstOrThrow();
  expect(receipt.state).toBe("succeeded");
  expect(
    ProvisionTenantProgress.assert(JSON.parse(receipt.progress)),
  ).toMatchObject({
    createDispatched: true,
    schemaVersion: 1,
    database: { group: "synthetic-group" },
  });
  expect(receipt.progress).not.toContain("synthetic-token-");
}

export async function expectSingleTenantSchema(
  file: r<TenantDbProvider>,
  tenantId: string,
) {
  const native = createClient(await file.resolve(tenantId, "read"));
  try {
    expect(
      (await native.execute("SELECT version FROM schema_migrations")).rows.map(
        (row) => row.version,
      ),
    ).toEqual([1]);
  } finally {
    native.close();
  }
}

export async function expectProvisioned(
  control: ControlDb,
  tenantId: string,
  groupId: string,
) {
  expect(
    await control.db
      .selectFrom("tenants")
      .select(["state", "schema_version"])
      .where("user_id", "=", tenantId)
      .executeTakeFirstOrThrow(),
  ).toEqual({ state: "ready", schema_version: 1 });
  expect(
    (
      await control.db
        .selectFrom("groups")
        .select("status")
        .where("id", "=", groupId)
        .executeTakeFirstOrThrow()
    ).status,
  ).toBe("active");
}

export async function expectNoGroupEffects(control: ControlDb) {
  for (const table of [
    "groups",
    "group_members",
    "entitlements",
    "group_creation_operations",
    "tenants",
    "group_invitations",
  ] as const) {
    expect(
      await control.db.selectFrom(table).selectAll().execute(),
    ).toHaveLength(0);
  }
  expect(
    await control.db
      .selectFrom("pilot_grants")
      .select("consumed_group_id")
      .execute(),
  ).toEqual([{ consumed_group_id: null }]);
  // Only the queue's blocker job.
  expect(await control.db.selectFrom("jobs").select("kind").execute()).toEqual([
    { kind: "embed_backfill" },
  ]);
}
