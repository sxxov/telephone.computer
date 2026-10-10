import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import type { CanonicalChatRef } from "@telephone/contracts/source";
import { sql, type Kysely } from "kysely";

import { GroupService } from "../../packages/control/src/groups.js";
import {
  claimTenantProvisioning,
  recordTenantProvisioningCreateDispatched,
  recordTenantProvisioningReceipt,
  type TenantProvisioningClaim,
} from "../../packages/control/src/tenants.js";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";
import {
  migrateControl,
  migrateTenant,
} from "../../packages/storage/src/migrate.js";

const databases: Kysely<ControlSchema>[] = [];
const tenantDatabases: Kysely<TenantSchema>[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const db of tenantDatabases) await db.destroy();
  for (const db of databases) await db.destroy();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
  tenantDatabases.length = 0;
  databases.length = 0;
  directories.length = 0;
});

async function openFixture(): Promise<{
  db: Kysely<ControlSchema>;
  groups: GroupService;
}> {
  const directory = await makeTempDir("telephone-groups-");
  directories.push(directory);
  const db = await openControlDatabase(`file:${join(directory, "control.db")}`);
  databases.push(db);
  await migrateControl(db);
  return { db, groups: new GroupService(db) };
}

async function openTenantFixture(
  directory: r<string>,
  filename: r<string>,
): Promise<Kysely<TenantSchema>> {
  const db = await openTenantDatabase(`file:${join(directory, filename)}`);
  tenantDatabases.push(db);
  return db;
}

async function claimFixture(
  db: wr<Kysely<ControlSchema>>,
  tenantId: string,
  operationId: string,
  generation: number,
): Promise<TenantProvisioningClaim> {
  const acquired = await claimTenantProvisioning(
    db,
    tenantId,
    operationId,
    generation,
    "fixture-org",
    "default",
    crypto.randomUUID(),
    new Date().toISOString(),
  );
  if (acquired.kind !== "claimed") throw new Error("Fixture claim failed");
  if (acquired.claim.providerDatabaseId !== null) return acquired.claim;
  const dispatched = await recordTenantProvisioningCreateDispatched(
    db,
    acquired.claim,
    new Date().toISOString(),
  );
  if (dispatched.kind !== "updated") throw new Error("Fixture dispatch failed");
  const receipt = await recordTenantProvisioningReceipt(
    db,
    dispatched.claim,
    {
      databaseId: "fixture-provider-db",
      databaseName: dispatched.claim.databaseName,
      hostname: "fixture-tenant.turso.io",
      organizationId: "fixture-org",
      groupName: "default",
    },
    new Date().toISOString(),
  );
  if (receipt.kind !== "updated") throw new Error("Fixture receipt failed");
  return receipt.claim;
}

const chatA: CanonicalChatRef = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "conversation-a",
};
const chatB: CanonicalChatRef = {
  network: "whatsapp",
  accountId: "account-a",
  conversationId: "conversation-b",
};
const chatC: CanonicalChatRef = {
  network: "instagram",
  accountId: "account-a",
  conversationId: "conversation-c",
};
const chatD: CanonicalChatRef = {
  network: "facebook_messenger",
  accountId: "account-a",
  conversationId: "conversation-d",
};

test("a preissued grant funds one idempotent new group and owner role", async () => {
  const { db, groups } = await openFixture();
  const create = { operationId: "create-a", name: "Friends" };
  expect(await groups.createPaidGroup("owner-a", create)).toEqual({
    kind: "entitlement_required",
  });
  expect(await db.selectFrom("paid_groups").select("id").execute()).toEqual([]);

  await db
    .insertInto("pilot_creation_grants")
    .values({
      id: "grant-a",
      tenant_id: "owner-a",
      issued_at: "2026-09-29T00:00:00.000Z",
      consumed_group_id: null,
    })
    .execute();
  const [first, retry] = await Promise.all([
    groups.createPaidGroup("owner-a", create),
    groups.createPaidGroup("owner-a", create),
  ]);
  expect(first.kind).toBe("created");
  expect(retry.kind).toBe("existing");
  if (first.kind !== "created" || retry.kind !== "existing") return;
  expect(retry.groupId).toBe(first.groupId);
  expect(
    await groups.createPaidGroup("owner-a", {
      operationId: "create-a",
      name: "Changed name",
    }),
  ).toEqual({ kind: "operation_conflict" });
  expect(
    await groups.createPaidGroup("owner-a", {
      operationId: "create-b",
      name: "Another group",
    }),
  ).toEqual({ kind: "entitlement_required" });

  const paid = await db
    .selectFrom("paid_groups")
    .select(["id", "owner_tenant_id", "name", "access_revision"])
    .executeTakeFirstOrThrow();
  const owner = await db
    .selectFrom("memberships")
    .select(["tenant_id", "role", "active"])
    .executeTakeFirstOrThrow();
  const entitlement = await db
    .selectFrom("group_entitlements")
    .select(["group_id", "grant_id", "active"])
    .executeTakeFirstOrThrow();
  expect(paid).toEqual({
    id: first.groupId,
    owner_tenant_id: "owner-a",
    name: "Friends",
    access_revision: 1,
  });
  expect(owner).toEqual({ tenant_id: "owner-a", role: "owner", active: 1 });
  expect(entitlement).toEqual({
    group_id: first.groupId,
    grant_id: "grant-a",
    active: 1,
  });
});

test("Select All includes future chats until deselection switches to explicit", async () => {
  const { db, groups } = await openFixture();
  await db
    .insertInto("pilot_creation_grants")
    .values({
      id: "grant-a",
      tenant_id: "owner-a",
      issued_at: "2026-09-29T00:00:00.000Z",
      consumed_group_id: null,
    })
    .execute();
  const created = await groups.createPaidGroup("owner-a", {
    operationId: "create-a",
    name: "Friends",
  });
  expect(created.kind).toBe("created");
  if (created.kind !== "created") return;

  expect(
    await groups.registerBindings("owner-a", { chats: [chatA, chatB] }),
  ).toBe("registered");
  expect(
    await groups.changeSelection("owner-a", created.groupId, {
      operationId: "select-all",
      expectedRevision: 0,
      mode: "all",
    }),
  ).toEqual({ kind: "changed", revision: 1 });
  expect(await groups.registerBindings("owner-a", { chats: [chatC] })).toBe(
    "registered",
  );
  const beforeDeselect = await db
    .selectFrom("chat_assignments")
    .select(["chat_key", "active"])
    .where("group_id", "=", created.groupId)
    .execute();
  expect(beforeDeselect).toHaveLength(3);
  expect(
    beforeDeselect.every(
      (row: r<(typeof beforeDeselect)[number]>) => row.active === 1,
    ),
  ).toBe(true);

  const removal = {
    operationId: "remove-b",
    expectedRevision: 1,
    remove: [chatB],
  };
  expect(
    await groups.changeSelection("owner-a", created.groupId, removal),
  ).toEqual({
    kind: "changed",
    revision: 2,
  });
  expect(
    await groups.changeSelection("owner-a", created.groupId, removal),
  ).toEqual({
    kind: "existing",
    revision: 2,
  });
  expect(
    await groups.changeSelection("owner-a", created.groupId, {
      ...removal,
      remove: [chatA],
    }),
  ).toEqual({ kind: "operation_conflict" });
  expect(await groups.registerBindings("owner-a", { chats: [chatD] })).toBe(
    "registered",
  );
  const rule = await db
    .selectFrom("chat_selection_rules")
    .select(["mode", "revision"])
    .where("group_id", "=", created.groupId)
    .executeTakeFirstOrThrow();
  const assignments = await db
    .selectFrom("chat_assignments")
    .select(["chat_key", "active", "epoch"])
    .where("group_id", "=", created.groupId)
    .execute();
  expect(rule).toEqual({ mode: "explicit", revision: 2 });
  expect(assignments).toHaveLength(3);
  expect(
    assignments.filter(
      (row: r<(typeof assignments)[number]>) => row.active === 1,
    ),
  ).toHaveLength(2);
  expect(
    assignments.filter(
      (row: r<(typeof assignments)[number]>) => row.active === 0,
    ),
  ).toHaveLength(1);
});

test("paid groups reuse one tenant operation and retry fences stale completion", async () => {
  const { db, groups } = await openFixture();
  await db
    .insertInto("pilot_creation_grants")
    .values([
      {
        id: "grant-a",
        tenant_id: "owner-a",
        issued_at: "2026-09-29T00:00:00.000Z",
        consumed_group_id: null,
      },
      {
        id: "grant-b",
        tenant_id: "owner-a",
        issued_at: "2026-09-29T00:01:00.000Z",
        consumed_group_id: null,
      },
    ])
    .execute();

  const first = await groups.createPaidGroup("owner-a", {
    operationId: "create-provisioning-a",
    name: "Provisioning A",
  });
  const second = await groups.createPaidGroup("owner-a", {
    operationId: "create-provisioning-b",
    name: "Provisioning B",
  });
  expect(first.kind).toBe("created");
  expect(second.kind).toBe("created");
  if (first.kind !== "created" || second.kind !== "created") return;

  expect(first.status).toBe("provisioning");
  expect(second.status).toBe("provisioning");
  expect(second.tenantOperationId).toBe(first.tenantOperationId);
  expect(await db.selectFrom("tenants").selectAll().execute()).toHaveLength(1);
  expect(
    await db.selectFrom("tenant_operations").selectAll().execute(),
  ).toEqual([
    expect.objectContaining({
      tenant_id: "owner-a",
      operation_id: first.tenantOperationId,
      generation: 1,
      state: "pending",
    }),
  ]);

  expect(
    await groups.recordProvisioningFailure(
      await claimFixture(db, "owner-a", first.tenantOperationId, 1),
      "migration_failed",
    ),
  ).toBe("recorded");
  const retry = await groups.retryProvisioning(
    "owner-a",
    first.tenantOperationId,
  );
  expect(retry.kind).toBe("pending");
  if (retry.kind !== "pending") return;
  expect(retry.operationId).toBe(first.tenantOperationId);
  expect(retry.generation).toBe(2);
  const operation = await groups.tenantOperation("owner-a");
  expect(operation).toEqual(retry);
  if (operation.kind !== "pending") return;
  expect(operation.generation).toBe(2);

  const directory = directories[0];
  if (directory === undefined)
    throw new Error("Control fixture directory missing");
  const tenantDb = await openTenantFixture(directory, "owner-a-tenant.db");
  await migrateTenant(tenantDb);
  await claimTenantIdentity(tenantDb, "owner-a", operation.databaseName);
  const readyClaim = await claimFixture(
    db,
    "owner-a",
    operation.operationId,
    operation.generation,
  );

  expect(
    await groups.confirmTenantReady(tenantDb, { ...readyClaim, generation: 1 }),
  ).toEqual({ kind: "stale_operation" });
  expect(
    await db
      .selectFrom("paid_groups")
      .select("status")
      .where("id", "in", [first.groupId, second.groupId])
      .execute(),
  ).toEqual([{ status: "provisioning" }, { status: "provisioning" }]);

  expect(await groups.confirmTenantReady(tenantDb, readyClaim)).toEqual({
    kind: "activated",
    groupCount: 2,
  });
  const activatedGroups = await db
    .selectFrom("paid_groups")
    .select(["id", "status"])
    .where("id", "in", [first.groupId, second.groupId])
    .orderBy("id")
    .execute();
  const expectedActivatedGroups: {
    id: string;
    status: ControlSchema["paid_groups"]["status"];
  }[] = [
    { id: first.groupId, status: "active" },
    { id: second.groupId, status: "active" },
  ];
  expectedActivatedGroups.sort(
    (
      left: r<(typeof expectedActivatedGroups)[number]>,
      right: r<(typeof expectedActivatedGroups)[number]>,
    ) => left.id.localeCompare(right.id),
  );
  expect(activatedGroups).toEqual(expectedActivatedGroups);
});

test("tenant identity and migration gate activation without reviving paused or revoked groups", async () => {
  const { db, groups } = await openFixture();
  await db
    .insertInto("pilot_creation_grants")
    .values([
      {
        id: "grant-a",
        tenant_id: "owner-a",
        issued_at: "2026-09-29T00:00:00.000Z",
        consumed_group_id: null,
      },
      {
        id: "grant-b",
        tenant_id: "owner-a",
        issued_at: "2026-09-29T00:01:00.000Z",
        consumed_group_id: null,
      },
      {
        id: "grant-c",
        tenant_id: "owner-a",
        issued_at: "2026-09-29T00:02:00.000Z",
        consumed_group_id: null,
      },
    ])
    .execute();
  const createdGroups: { groupId: string; tenantOperationId: string }[] = [];
  for (const [index, operationId] of [
    "create-gated-a",
    "create-gated-b",
    "create-gated-c",
  ].entries()) {
    const result = await groups.createPaidGroup("owner-a", {
      operationId,
      name: `Gated ${index}`,
    });
    if (result.kind !== "created") throw new Error("Expected a new paid group");
    createdGroups.push({
      groupId: result.groupId,
      tenantOperationId: result.tenantOperationId,
    });
  }
  const firstGroup = createdGroups[0];
  const secondGroup = createdGroups[1];
  const thirdGroup = createdGroups[2];
  if (
    firstGroup === undefined ||
    secondGroup === undefined ||
    thirdGroup === undefined
  ) {
    throw new Error("Expected three paid group fixtures");
  }
  const operation = await groups.tenantOperation("owner-a");
  if (operation.kind !== "pending") throw new Error("Tenant operation missing");
  expect(
    createdGroups.every(
      (group: r<(typeof createdGroups)[number]>) =>
        group.tenantOperationId === operation.operationId,
    ),
  ).toBe(true);

  const directory = directories[0];
  if (directory === undefined)
    throw new Error("Control fixture directory missing");
  const mismatchedDb = await openTenantFixture(
    directory,
    "mismatched-tenant.db",
  );
  await migrateTenant(mismatchedDb);
  await claimTenantIdentity(
    mismatchedDb,
    "another-owner",
    operation.databaseName,
  );
  await db
    .updateTable("paid_groups")
    .set({ status: "paused" })
    .where("id", "=", firstGroup.groupId)
    .execute();
  await db
    .updateTable("memberships")
    .set({ active: 0 })
    .where("group_id", "=", secondGroup.groupId)
    .where("tenant_id", "=", "owner-a")
    .execute();
  const readyClaim = await claimFixture(
    db,
    "owner-a",
    operation.operationId,
    operation.generation,
  );
  expect(await groups.confirmTenantReady(mismatchedDb, readyClaim)).toEqual({
    kind: "identity_mismatch",
  });

  const tenantDb = await openTenantFixture(directory, "owner-a-schema.db");
  await migrateTenant(tenantDb);
  await claimTenantIdentity(tenantDb, "owner-a", operation.databaseName);
  const migration = await sql<{ name: string; timestamp: string }>`
    SELECT name, timestamp FROM kysely_migration
    WHERE name = '002-tenant-identity'
  `.execute(tenantDb);
  const identityMigration = migration.rows[0];
  if (identityMigration === undefined) {
    throw new Error("Tenant identity migration record missing");
  }
  await sql`DELETE FROM kysely_migration
    WHERE name = '002-tenant-identity'`.execute(tenantDb);
  expect(await groups.confirmTenantReady(tenantDb, readyClaim)).toEqual({
    kind: "schema_not_ready",
  });
  await sql`INSERT INTO kysely_migration (name, timestamp)
    VALUES (${identityMigration.name}, ${identityMigration.timestamp})`.execute(
    tenantDb,
  );

  expect(await groups.confirmTenantReady(tenantDb, readyClaim)).toEqual({
    kind: "activated",
    groupCount: 1,
  });
  const finalGroups = await db
    .selectFrom("paid_groups")
    .select(["id", "status"])
    .where("id", "in", [
      firstGroup.groupId,
      secondGroup.groupId,
      thirdGroup.groupId,
    ])
    .orderBy("id")
    .execute();
  const expectedFinalGroups: {
    id: string;
    status: ControlSchema["paid_groups"]["status"];
  }[] = [
    { id: firstGroup.groupId, status: "paused" },
    { id: secondGroup.groupId, status: "provisioning" },
    { id: thirdGroup.groupId, status: "active" },
  ];
  expectedFinalGroups.sort(
    (
      left: r<(typeof expectedFinalGroups)[number]>,
      right: r<(typeof expectedFinalGroups)[number]>,
    ) => left.id.localeCompare(right.id),
  );
  expect(finalGroups).toEqual(expectedFinalGroups);
});
