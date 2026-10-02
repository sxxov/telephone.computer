import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { Migrator, sql, type Kysely } from "kysely";

import { provisionTenant } from "../../packages/control/src/provisioning.js";
import {
  claimTenantProvisioning,
  confirmTenantReady,
  recordTenantProvisioningCreateDispatched,
  recordTenantProvisioningReceipt,
  releaseTenantProvisioningClaim,
} from "../../packages/control/src/tenants.js";
import {
  type TursoDatabase,
  type TursoProvider,
  type TursoCreatedDatabase,
} from "../../packages/control/src/turso.js";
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
import { tenantSourceTimePrecisionMigration } from "../../packages/storage/migrations/tenant/008-source-time-precision.js";
import { tenantFoundation } from "../../packages/storage/migrations/tenant/001-foundation.js";
import { tenantIdentityMigration } from "../../packages/storage/migrations/tenant/002-tenant-identity.js";
import { tenantReplyabilityMigration } from "../../packages/storage/migrations/tenant/003-replyability.js";
import { tenantSourceIdentityMigration } from "../../packages/storage/migrations/tenant/004-source-identity.js";
import { tenantSourceMessageTimeMigration } from "../../packages/storage/migrations/tenant/005-source-message-time.js";
import { tenantMemoryCalendarMigration } from "../../packages/storage/migrations/tenant/006-memory-calendar.js";
import { tenantProcessingOutcomesMigration } from "../../packages/storage/migrations/tenant/007-processing-outcomes.js";

const controlDatabases: Kysely<ControlSchema>[] = [];
const tenantDatabases: Kysely<TenantSchema>[] = [];
const directories: string[] = [];
const now = "2026-09-29T00:00:00.000Z";
const providerDatabase: TursoDatabase = {
  id: "provider-database-id",
  hostname: "memory-tenant-a.turso.io",
  name: "memory-tenant-a",
  group: "default",
};
const createdDatabase: TursoCreatedDatabase = {
  id: providerDatabase.id,
  hostname: providerDatabase.hostname,
  name: providerDatabase.name,
};

afterEach(async () => {
  for (const db of tenantDatabases) await db.destroy();
  for (const db of controlDatabases) await db.destroy();
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
  tenantDatabases.length = 0;
  controlDatabases.length = 0;
  directories.length = 0;
});

interface ProvisioningFixture {
  directory: string;
  controlDb: Kysely<ControlSchema>;
  contenderDb: Kysely<ControlSchema>;
}

async function openFixture(): Promise<ProvisioningFixture> {
  const directory = mkdtempSync(join("/private/tmp", "telephone-runner-"));
  directories.push(directory);
  const controlUrl = `file:${join(directory, "control.db")}`;
  const controlDb = await openControlDatabase(controlUrl);
  controlDatabases.push(controlDb);
  await migrateControl(controlDb);
  const contenderDb = await openControlDatabase(controlUrl);
  controlDatabases.push(contenderDb);
  await migrateControl(contenderDb);

  await controlDb
    .insertInto("tenants")
    .values({
      tenant_id: "tenant-a",
      database_name: "memory-tenant-a",
      schema_version: null,
      ready: 0,
      updated_at: now,
    })
    .execute();
  await controlDb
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
  await controlDb
    .insertInto("paid_groups")
    .values({
      id: "group-a",
      status: "provisioning",
      name: "Pilot group",
      owner_tenant_id: "tenant-a",
      created_at: now,
    })
    .execute();
  await controlDb
    .insertInto("pilot_creation_grants")
    .values({
      id: "grant-a",
      tenant_id: "tenant-a",
      issued_at: now,
      consumed_group_id: "group-a",
    })
    .execute();
  await controlDb
    .insertInto("group_entitlements")
    .values({
      group_id: "group-a",
      grant_id: "grant-a",
      active: 1,
      activated_at: now,
    })
    .execute();
  await controlDb
    .insertInto("memberships")
    .values({
      group_id: "group-a",
      tenant_id: "tenant-a",
      active: 1,
      role: "owner",
    })
    .execute();
  return { directory, controlDb, contenderDb };
}

interface FakeProviderCalls {
  inspect: string[];
  create: string[];
  mint: string[];
}

interface FakeProviderBehavior {
  inspect(name: r<string>): Promise<TursoDatabase | null>;
  create(name: r<string>): Promise<TursoCreatedDatabase | "already_exists">;
  mint(name: r<string>): Promise<string>;
}

function fakeProvider(behavior: r<FakeProviderBehavior>): {
  provider: TursoProvider;
  calls: FakeProviderCalls;
} {
  const calls: FakeProviderCalls = {
    inspect: [],
    create: [],
    mint: [],
  };
  const provider: TursoProvider = {
    async inspect(name: r<string>): Promise<TursoDatabase | null> {
      calls.inspect.push(name);
      return behavior.inspect(name);
    },
    async create(
      name: r<string>,
    ): Promise<TursoCreatedDatabase | "already_exists"> {
      calls.create.push(name);
      return behavior.create(name);
    },
    async mint(name: r<string>): Promise<string> {
      calls.mint.push(name);
      return behavior.mint(name);
    },
  };
  return { provider, calls };
}

function openLocalTenant(
  directory: r<string>,
  authTokens: wr<string[]>,
): (
  database: r<TursoDatabase>,
  sqlToken: r<string>,
) => Promise<Kysely<TenantSchema>> {
  return async (
    database: r<TursoDatabase>,
    sqlToken: r<string>,
  ): Promise<Kysely<TenantSchema>> => {
    authTokens.push(sqlToken);
    const db = await openTenantDatabase(
      `file:${join(directory, `${database.name}.db`)}`,
      sqlToken,
    );
    tenantDatabases.push(db);
    return db;
  };
}

async function readTenantIdentity(directory: r<string>): Promise<{
  tenantId: string;
  databaseName: string;
} | null> {
  const db = await openTenantDatabase(
    `file:${join(directory, `${providerDatabase.name}.db`)}`,
  );
  try {
    const tables = await sql<{ name: string }>`SELECT name FROM sqlite_master
      WHERE type = 'table' AND name = 'tenant_identity'`.execute(db);
    if (tables.rows.length === 0) return null;
    const identity = await db
      .selectFrom("tenant_identity")
      .select(["tenant_id", "database_name"])
      .where("id", "=", 1)
      .executeTakeFirst();
    return identity === undefined
      ? null
      : { tenantId: identity.tenant_id, databaseName: identity.database_name };
  } finally {
    await db.destroy();
  }
}

async function expectProvisioningUnchanged(
  db: r<Kysely<ControlSchema>>,
): Promise<void> {
  const [tenant, operation, group] = await Promise.all([
    db
      .selectFrom("tenants")
      .select(["ready", "schema_version"])
      .executeTakeFirst(),
    db
      .selectFrom("tenant_operations")
      .select(["state", "provision_create_dispatched_at"])
      .where("tenant_id", "=", "tenant-a")
      .executeTakeFirst(),
    db
      .selectFrom("paid_groups")
      .select("status")
      .where("id", "=", "group-a")
      .executeTakeFirst(),
  ]);
  expect(tenant).toMatchObject({ ready: 0, schema_version: null });
  expect(operation?.state).toBe("pending");
  expect(group?.status).toBe("provisioning");
}

test("new tenant resource is created, verified, migrated and activated", async () => {
  const fixture = await openFixture();
  const inspections: (TursoDatabase | null)[] = [null, providerDatabase];
  const fake = fakeProvider({
    inspect: async () => inspections.shift() ?? null,
    create: async () => createdDatabase,
    mint: async () => "one-time-sql-token",
  });
  const authTokens: string[] = [];
  const result = await provisionTenant(
    fixture.controlDb,
    "tenant-a",
    "operation-a",
    "org-a",
    "default",
    fake.provider,
    openLocalTenant(fixture.directory, authTokens),
  );

  expect(result.kind).toBe("activated");
  expect(fake.calls.inspect).toEqual(["memory-tenant-a", "memory-tenant-a"]);
  expect(fake.calls.create).toEqual(["memory-tenant-a"]);
  expect(fake.calls.mint).toEqual(["memory-tenant-a"]);
  expect(authTokens).toEqual(["one-time-sql-token"]);
  expect(await readTenantIdentity(fixture.directory)).toEqual({
    tenantId: "tenant-a",
    databaseName: "memory-tenant-a",
  });
  const activatedTenant = await openTenantDatabase(
    `file:${join(fixture.directory, `${providerDatabase.name}.db`)}`,
  );
  try {
    expect(
      await activatedTenant
        .selectFrom("tenant_identity")
        .select("tenant_id")
        .executeTakeFirst(),
    ).toEqual({ tenant_id: "tenant-a" });
    expect(
      (
        await sql<{
          name: string;
        }>`SELECT name FROM kysely_migration ORDER BY name`.execute(
          activatedTenant,
        )
      ).rows.map((row: r<{ name: string }>) => row.name),
    ).toEqual([
      "001-foundation",
      "002-tenant-identity",
      "003-replyability",
      "004-source-identity",
      "005-source-message-time",
      "006-memory-calendar",
      "007-processing-outcomes",
      "008-source-time-precision",
    ]);
  } finally {
    await activatedTenant.destroy();
  }
  const operation = await fixture.controlDb
    .selectFrom("tenant_operations")
    .select(["state", "provision_provider_database_id"])
    .where("tenant_id", "=", "tenant-a")
    .executeTakeFirst();
  expect(operation).toMatchObject({
    state: "ready",
    provision_provider_database_id: providerDatabase.id,
  });
  expect(
    await fixture.controlDb
      .selectFrom("tenants")
      .select("schema_version")
      .where("tenant_id", "=", "tenant-a")
      .executeTakeFirst(),
  ).toEqual({ schema_version: 8 });
});

test("seven-migration tenant schema is refused by the real readiness check", async () => {
  const fixture = await openFixture();
  const tenantDb = await openTenantDatabase(
    `file:${join(fixture.directory, `${providerDatabase.name}.db`)}`,
  );
  tenantDatabases.push(tenantDb);
  await migrateTenant(tenantDb);
  await claimTenantIdentity(tenantDb, "tenant-a", providerDatabase.name);

  const acquired = await claimTenantProvisioning(
    fixture.controlDb,
    "tenant-a",
    "operation-a",
    1,
    "org-a",
    "default",
    "readiness-claim",
    now,
  );
  if (acquired.kind !== "claimed") throw new Error("Claim was not acquired");
  const dispatched = await recordTenantProvisioningCreateDispatched(
    fixture.controlDb,
    acquired.claim,
    now,
  );
  if (dispatched.kind !== "updated") {
    throw new Error("Provisioning create was not dispatched");
  }
  const receipted = await recordTenantProvisioningReceipt(
    fixture.controlDb,
    dispatched.claim,
    {
      databaseId: providerDatabase.id,
      databaseName: providerDatabase.name,
      hostname: providerDatabase.hostname,
      organizationId: "org-a",
      groupName: "default",
    },
    now,
  );
  if (receipted.kind !== "updated") {
    throw new Error("Provisioning receipt was not recorded");
  }

  const downgrade = await new Migrator({
    db: tenantDb,
    provider: {
      async getMigrations() {
        return {
          "001-foundation": tenantFoundation,
          "002-tenant-identity": tenantIdentityMigration,
          "003-replyability": tenantReplyabilityMigration,
          "004-source-identity": tenantSourceIdentityMigration,
          "005-source-message-time": tenantSourceMessageTimeMigration,
          "006-memory-calendar": tenantMemoryCalendarMigration,
          "007-processing-outcomes": tenantProcessingOutcomesMigration,
          "008-source-time-precision": tenantSourceTimePrecisionMigration,
        };
      },
    },
  }).migrateDown();
  if (downgrade.error !== undefined) throw downgrade.error;
  expect(
    (
      await sql<{ name: string }>`SELECT name FROM kysely_migration
        ORDER BY name`.execute(tenantDb)
    ).rows.map((row: r<{ name: string }>) => row.name),
  ).toEqual([
    "001-foundation",
    "002-tenant-identity",
    "003-replyability",
    "004-source-identity",
    "005-source-message-time",
    "006-memory-calendar",
    "007-processing-outcomes",
  ]);

  expect(
    await confirmTenantReady(fixture.controlDb, tenantDb, receipted.claim, now),
  ).toEqual({ kind: "schema_not_ready" });
  await expectProvisioningUnchanged(fixture.controlDb);

  await migrateTenant(tenantDb);
  expect(
    await confirmTenantReady(fixture.controlDb, tenantDb, receipted.claim, now),
  ).toEqual({ kind: "activated", groupCount: 1 });
  expect(
    await fixture.controlDb
      .selectFrom("tenants")
      .select(["ready", "schema_version"])
      .where("tenant_id", "=", "tenant-a")
      .executeTakeFirst(),
  ).toEqual({ ready: 1, schema_version: 8 });
});

test("lost create ACK with blank tenant identity remains ambiguous without DDL", async () => {
  const fixture = await openFixture();
  const first = fakeProvider({
    inspect: async () => null,
    create: async () => {
      throw new Error("simulated lost provider acknowledgement");
    },
    mint: async () => "unused-token",
  });
  const authTokens: string[] = [];
  const openDatabase = openLocalTenant(fixture.directory, authTokens);
  await provisionTenant(
    fixture.controlDb,
    "tenant-a",
    "operation-a",
    "org-a",
    "default",
    first.provider,
    openDatabase,
  );

  const second = fakeProvider({
    inspect: async () => providerDatabase,
    create: async () => createdDatabase,
    mint: async () => "unused-token",
  });
  const result = await provisionTenant(
    fixture.controlDb,
    "tenant-a",
    "operation-a",
    "org-a",
    "default",
    second.provider,
    openDatabase,
  );
  expect(result.kind).toBe("ambiguous_create");
  expect(second.calls.inspect).toEqual(["memory-tenant-a"]);
  expect(second.calls.create).toEqual([]);
  expect(second.calls.mint).toEqual(["memory-tenant-a"]);
  expect(authTokens).toEqual(["unused-token"]);
  expect(await readTenantIdentity(fixture.directory)).toBeNull();
  await expectProvisioningUnchanged(fixture.controlDb);
});

test("an existing resource with correct tenant identity is reconciled without create", async () => {
  const fixture = await openFixture();
  const local = await openTenantDatabase(
    `file:${join(fixture.directory, `${providerDatabase.name}.db`)}`,
  );
  tenantDatabases.push(local);
  await migrateTenant(local);
  await claimTenantIdentity(local, "tenant-a", "memory-tenant-a");
  const claimed = await claimTenantProvisioning(
    fixture.controlDb,
    "tenant-a",
    "operation-a",
    1,
    "org-a",
    "default",
    "prior-create-claim",
    now,
  );
  if (claimed.kind !== "claimed") throw new Error("Claim was not acquired");
  expect(
    (
      await recordTenantProvisioningCreateDispatched(
        fixture.controlDb,
        claimed.claim,
        now,
      )
    ).kind,
  ).toBe("updated");
  expect(
    await releaseTenantProvisioningClaim(
      fixture.controlDb,
      "tenant-a",
      "operation-a",
      1,
      claimed.claim.claimId,
      claimed.claim.claimFence,
      now,
    ),
  ).toBe("released");

  const fake = fakeProvider({
    inspect: async () => providerDatabase,
    create: async () => createdDatabase,
    mint: async () => "reconciliation-sql-token",
  });
  const authTokens: string[] = [];
  const result = await provisionTenant(
    fixture.controlDb,
    "tenant-a",
    "operation-a",
    "org-a",
    "default",
    fake.provider,
    openLocalTenant(fixture.directory, authTokens),
  );
  expect(result.kind).toBe("activated");
  expect(fake.calls.create).toEqual([]);
  expect(fake.calls.mint).toEqual(["memory-tenant-a"]);
  expect(authTokens).toEqual(["reconciliation-sql-token"]);
  expect(await readTenantIdentity(fixture.directory)).toEqual({
    tenantId: "tenant-a",
    databaseName: "memory-tenant-a",
  });
});

test("wrong tenant identity is not activated", async () => {
  const fixture = await openFixture();
  const local = await openTenantDatabase(
    `file:${join(fixture.directory, `${providerDatabase.name}.db`)}`,
  );
  tenantDatabases.push(local);
  await migrateTenant(local);
  await claimTenantIdentity(local, "tenant-other", "memory-tenant-a");

  const fake = fakeProvider({
    inspect: async () => providerDatabase,
    create: async () => createdDatabase,
    mint: async () => "reconciliation-sql-token",
  });
  const result = await provisionTenant(
    fixture.controlDb,
    "tenant-a",
    "operation-a",
    "org-a",
    "default",
    fake.provider,
    openLocalTenant(fixture.directory, []),
  );
  expect(result.kind).toBe("identity_mismatch");
  expect(fake.calls.create).toEqual([]);
  expect(
    await fixture.controlDb
      .selectFrom("tenant_operations")
      .select(["state", "error_code"])
      .where("tenant_id", "=", "tenant-a")
      .executeTakeFirst(),
  ).toEqual({ state: "failed", error_code: "identity_mismatch" });
  expect(
    await fixture.controlDb
      .selectFrom("tenants")
      .select("ready")
      .where("tenant_id", "=", "tenant-a")
      .executeTakeFirst(),
  ).toEqual({ ready: 0 });
});

test("provider 409 followed by missing resource remains ambiguous without opening a DB", async () => {
  const fixture = await openFixture();
  const inspections: (TursoDatabase | null)[] = [null, null];
  const fake = fakeProvider({
    inspect: async () => inspections.shift() ?? null,
    create: async () => "already_exists",
    mint: async () => "unused-token",
  });
  const authTokens: string[] = [];
  const result = await provisionTenant(
    fixture.controlDb,
    "tenant-a",
    "operation-a",
    "org-a",
    "default",
    fake.provider,
    openLocalTenant(fixture.directory, authTokens),
  );
  expect(result.kind).toBe("ambiguous_create");
  expect(fake.calls.inspect).toEqual(["memory-tenant-a", "memory-tenant-a"]);
  expect(fake.calls.create).toEqual(["memory-tenant-a"]);
  expect(fake.calls.mint).toEqual([]);
  expect(authTokens).toEqual([]);
  expect(await readTenantIdentity(fixture.directory)).toBeNull();
});

test("revoked entitlement after claim prevents provider create", async () => {
  const fixture = await openFixture();
  let enteredInspect: (() => void) | null = null;
  let releaseInspect: () => void = () => {};
  const inspecting = new Promise<void>((resolve: r<() => void>) => {
    enteredInspect = resolve;
  });
  const gate = new Promise<void>((resolve: r<() => void>) => {
    releaseInspect = resolve;
  });
  const fake = fakeProvider({
    inspect: async () => {
      enteredInspect?.();
      await gate;
      return null;
    },
    create: async () => createdDatabase,
    mint: async () => "unused-token",
  });
  const pending = provisionTenant(
    fixture.controlDb,
    "tenant-a",
    "operation-a",
    "org-a",
    "default",
    fake.provider,
    openLocalTenant(fixture.directory, []),
  );
  await inspecting;
  await fixture.contenderDb
    .updateTable("group_entitlements")
    .set({ active: 0 })
    .where("group_id", "=", "group-a")
    .execute();
  releaseInspect();
  const result = await pending;
  expect(["ineligible", "claim_lost"]).toContain(result.kind);
  expect(fake.calls.create).toEqual([]);
  expect(fake.calls.mint).toEqual([]);
  expect(await readTenantIdentity(fixture.directory)).toBeNull();
});

test("a competing runner on another control handle cannot duplicate create", async () => {
  const fixture = await openFixture();
  let enteredInspect: (() => void) | null = null;
  let releaseInspect: () => void = () => {};
  const inspecting = new Promise<void>((resolve: r<() => void>) => {
    enteredInspect = resolve;
  });
  const gate = new Promise<void>((resolve: r<() => void>) => {
    releaseInspect = resolve;
  });
  const inspections: (TursoDatabase | null)[] = [null, providerDatabase];
  const first = fakeProvider({
    inspect: async () => {
      enteredInspect?.();
      await gate;
      return inspections.shift() ?? null;
    },
    create: async () => createdDatabase,
    mint: async () => "first-token",
  });
  const second = fakeProvider({
    inspect: async () => providerDatabase,
    create: async () => createdDatabase,
    mint: async () => "second-token",
  });
  const firstRun = provisionTenant(
    fixture.controlDb,
    "tenant-a",
    "operation-a",
    "org-a",
    "default",
    first.provider,
    openLocalTenant(fixture.directory, []),
  );
  await inspecting;
  const secondResult = await provisionTenant(
    fixture.contenderDb,
    "tenant-a",
    "operation-a",
    "org-a",
    "default",
    second.provider,
    openLocalTenant(fixture.directory, []),
  );
  expect(secondResult.kind).toBe("claim_held");
  expect(second.calls.inspect).toEqual([]);
  expect(second.calls.create).toEqual([]);
  releaseInspect();
  expect((await firstRun).kind).toBe("activated");
  expect(first.calls.create).toEqual(["memory-tenant-a"]);
});
