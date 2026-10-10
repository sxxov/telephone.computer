import { makeTempDir } from "../../../tests/support/tmp.js";
import { afterEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { sql, type Kysely } from "kysely";
import type { IngestResource } from "@telephone/contracts/control";

import { establishIngestFence } from "../../packages/control/src/tenants.js";
import {
  claimTenantIdentity,
  openTenantDatabase,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";
import { migrateTenant } from "../../packages/storage/src/migrate.js";

const databases: Kysely<TenantSchema>[] = [];
const directories: string[] = [];
const resource: IngestResource = {
  slotId: "slot-a",
  workerId: "worker-a",
  machineId: "machine-a",
  volumeId: "volume-a",
  resourceGeneration: 3,
};
const timestamp = "2026-10-02T02:00:00.000Z";

afterEach(async () => {
  for (const db of databases) await db.destroy();
  for (const directory of directories)
    rmSync(directory, { recursive: true, force: true });
  databases.length = 0;
  directories.length = 0;
});

async function openTenant(prefix: r<string>): Promise<Kysely<TenantSchema>> {
  const directory = await makeTempDir(prefix);
  directories.push(directory);
  const db = await openTenantDatabase(`file:${join(directory, "tenant.db")}`);
  databases.push(db);
  await migrateTenant(db);
  return db;
}

function fenceInput(
  overrides: r<
    Partial<{
      reservationId: string;
      tenantId: string;
      databaseName: string;
      resource: IngestResource;
    }>
  > = {},
) {
  return {
    reservationId: "reservation-a",
    tenantId: "owner-a",
    databaseName: "owner-a-db",
    resource,
    ...overrides,
  };
}

test("ingest fence claims are monotonic, idempotent for an exact replay, and tuple-bound", async () => {
  const db = await openTenant("telephone-ingest-fence-cas-");
  await claimTenantIdentity(db, "owner-a", "owner-a-db");
  expect(await establishIngestFence(db, fenceInput())).toEqual({
    kind: "claimed",
    workerFence: 1,
  });
  expect(await establishIngestFence(db, fenceInput())).toEqual({
    kind: "claimed",
    workerFence: 1,
  });
  expect(
    await establishIngestFence(
      db,
      fenceInput({
        resource: { ...resource, volumeId: "volume-other" },
      }),
    ),
  ).toEqual({ kind: "fence_conflict" });
  expect(
    await establishIngestFence(
      db,
      fenceInput({
        reservationId: "reservation-b",
        resource: { ...resource, resourceGeneration: 4 },
      }),
    ),
  ).toEqual({ kind: "claimed", workerFence: 2 });
  expect(await db.selectFrom("worker_fence").selectAll().execute()).toEqual([
    { id: 1, generation: 2 },
  ]);
  expect(
    await db
      .selectFrom("ingest_fence_claims")
      .selectAll()
      .orderBy("reservation_id")
      .execute(),
  ).toHaveLength(2);
});

test("a superseded reservation cannot reclaim its original owner fence", async () => {
  const db = await openTenant("telephone-ingest-fence-successor-");
  await claimTenantIdentity(db, "owner-a", "owner-a-db");
  const first = fenceInput();
  const successor = fenceInput({
    reservationId: "reservation-b",
    resource: { ...resource, resourceGeneration: 4 },
  });

  expect(await establishIngestFence(db, first)).toEqual({
    kind: "claimed",
    workerFence: 1,
  });
  expect(await establishIngestFence(db, successor)).toEqual({
    kind: "claimed",
    workerFence: 2,
  });
  expect(await establishIngestFence(db, first)).toEqual({
    kind: "fence_conflict",
  });
  expect(
    (await db.selectFrom("worker_fence").selectAll().execute())[0]?.generation,
  ).toBe(2);
  expect(
    await db
      .selectFrom("ingest_fence_claims")
      .select(["reservation_id", "generation"])
      .orderBy("reservation_id")
      .execute(),
  ).toEqual([
    { reservation_id: "reservation-a", generation: 1 },
    { reservation_id: "reservation-b", generation: 2 },
  ]);
});

test("ingest fence requires the exact owner database identity", async () => {
  const db = await openTenant("telephone-ingest-fence-identity-");
  expect(await establishIngestFence(db, fenceInput())).toEqual({
    kind: "identity_mismatch",
  });
  await claimTenantIdentity(db, "owner-other", "owner-a-db");
  expect(await establishIngestFence(db, fenceInput())).toEqual({
    kind: "identity_mismatch",
  });
  expect(
    (await db.selectFrom("worker_fence").selectAll().execute())[0]?.generation,
  ).toBe(0);
  expect(
    await db.selectFrom("ingest_fence_claims").selectAll().execute(),
  ).toEqual([]);
});

test("ingest fence rejects a stale replay and finite generation exhaustion", async () => {
  const db = await openTenant("telephone-ingest-fence-stale-");
  await claimTenantIdentity(db, "owner-a", "owner-a-db");
  expect(await establishIngestFence(db, fenceInput())).toEqual({
    kind: "claimed",
    workerFence: 1,
  });
  await db
    .updateTable("worker_fence")
    .set({ generation: 2 })
    .where("id", "=", 1)
    .execute();
  expect(await establishIngestFence(db, fenceInput())).toEqual({
    kind: "fence_conflict",
  });
  await db
    .updateTable("worker_fence")
    .set({ generation: Number.MAX_SAFE_INTEGER })
    .where("id", "=", 1)
    .execute();
  expect(
    await establishIngestFence(
      db,
      fenceInput({ reservationId: "reservation-max" }),
    ),
  ).toEqual({
    kind: "fence_conflict",
  });
  expect(
    (await db.selectFrom("worker_fence").selectAll().execute())[0]?.generation,
  ).toBe(Number.MAX_SAFE_INTEGER);
  expect(
    await db.selectFrom("ingest_fence_claims").selectAll().execute(),
  ).toHaveLength(1);
});

test("ingest fence insert failure rolls back the generation compare-and-swap", async () => {
  const db = await openTenant("telephone-ingest-fence-rollback-");
  await claimTenantIdentity(db, "owner-a", "owner-a-db");
  await sql`CREATE TRIGGER reject_ingest_fence BEFORE INSERT ON ingest_fence_claims
    BEGIN SELECT RAISE(ABORT, 'synthetic fence insert failure'); END`.execute(
    db,
  );
  await expect(establishIngestFence(db, fenceInput())).rejects.toThrow(
    "synthetic fence insert failure",
  );
  expect(
    (await db.selectFrom("worker_fence").selectAll().execute())[0]?.generation,
  ).toBe(0);
  expect(
    await db.selectFrom("ingest_fence_claims").selectAll().execute(),
  ).toEqual([]);
});

test("ingest fence replays accept semantically equal resource key order", async () => {
  const db = await openTenant("telephone-ingest-fence-canonical-");
  await claimTenantIdentity(db, "owner-a", "owner-a-db");
  expect(await establishIngestFence(db, fenceInput())).toEqual({
    kind: "claimed",
    workerFence: 1,
  });
  const reordered: IngestResource = {
    resourceGeneration: resource.resourceGeneration,
    volumeId: resource.volumeId,
    machineId: resource.machineId,
    workerId: resource.workerId,
    slotId: resource.slotId,
  };
  expect(
    await establishIngestFence(db, fenceInput({ resource: reordered })),
  ).toEqual({
    kind: "claimed",
    workerFence: 1,
  });
  const stored = await sql<{
    resource_payload: string;
  }>`SELECT resource_payload FROM ingest_fence_claims`.execute(db);
  expect(stored.rows[0]?.resource_payload).toBe(
    JSON.stringify([
      resource.slotId,
      resource.workerId,
      resource.machineId,
      resource.volumeId,
      resource.resourceGeneration,
    ]),
  );
});
