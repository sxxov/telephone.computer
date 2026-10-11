import { openControlDb } from "@server/common/control-db/client";
import { createTenantFleetQueries } from "@server/common/control-db/queries/tenant-fleet";
import { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { expect, test } from "bun:test";
import { makeJobFixture } from "../../../support/job-fixture";

test("empty fleet startup waits for a real outdated tenant before persisting a canary", async () => {
  const fixture = await makeJobFixture();
  const fleet = createTenantFleetQueries(fixture.control, fixture.clock, 1);
  try {
    await fleet.initialize(2, fixture.signal);
    expect(await fleet.advance(2, fixture.signal)).toBeNull();
    expect(
      await fixture.control.db
        .selectFrom("tenant_fleet_rollouts")
        .selectAll()
        .execute(),
    ).toEqual([]);
    await fixture.control.db
      .insertInto("tenants")
      .values({
        user_id: "owner-1",
        db_name: "owner-1",
        db_host: null,
        schema_version: 1,
        state: "ready",
      })
      .execute();
    await fleet.initialize(2, fixture.signal);
    expect(await fleet.advance(2, fixture.signal)).toEqual({
      phase: "canary",
      canaryCount: 1,
      failedCount: 0,
    });
    expect(await fleet.page(2, 100)).toEqual([{ tenantId: "owner-1" }]);
    await fixture.control.db
      .insertInto("tenants")
      .values({
        user_id: "owner-2",
        db_name: "owner-2",
        db_host: null,
        schema_version: 1,
        state: "ready",
      })
      .execute();
    await fleet.initialize(2, fixture.signal);
    expect(
      await fixture.control.db
        .selectFrom("tenant_fleet_canaries")
        .select("tenant_id")
        .execute(),
    ).toEqual([{ tenant_id: "owner-1" }]);
    expect(await fleet.page(2, 100)).toEqual([{ tenantId: "owner-1" }]);
  } finally {
    await fixture.cleanup();
  }
});

test("a failed-final canary holds remainder until an explicitly enqueued replacement succeeds", async () => {
  const fixture = await makeJobFixture({ maxAttempts: 1 });
  const fleet = createTenantFleetQueries(fixture.control, fixture.clock, 1);
  const input = {
    kind: "migrate_tenant",
    idempotencyKey: "migrate_tenant:owner-1:2",
    priority: 0,
    payload: { tenantId: "owner-1", targetVersion: 2 },
  } as const;
  try {
    await fixture.control.db
      .insertInto("tenants")
      .values(
        ["owner-1", "owner-2"].map((id) => ({
          user_id: id,
          db_name: id,
          db_host: null,
          schema_version: 1,
          state: "ready" as const,
        })),
      )
      .execute();
    await fleet.initialize(2, fixture.signal);
    await fixture.jobs.enqueue(input, fixture.signal);
    const failed = await fixture.jobs.claim(
      { kinds: ["migrate_tenant"], owner: "api-1", leaseMs: 100 },
      fixture.signal,
    );
    if (failed === null) throw new Error("Canary must be claimed");
    expect(
      await fixture.jobs.fail(
        {
          jobId: failed.id,
          owner: "api-1",
          leaseGeneration: failed.lease_generation,
          retryable: false,
          errorCode: "migration_failed",
        },
        fixture.signal,
      ),
    ).toEqual({ kind: "ok" });
    expect(await fleet.advance(2, fixture.signal)).toEqual({
      phase: "canary",
      canaryCount: 1,
      failedCount: 1,
    });
    expect(await fleet.page(2, 100)).toEqual([]);
    expect((await fixture.jobs.enqueue(input, fixture.signal)).kind).toBe(
      "enqueued",
    );
    const replacement = await fixture.jobs.claim(
      { kinds: ["migrate_tenant"], owner: "api-2", leaseMs: 100 },
      fixture.signal,
    );
    if (replacement === null)
      throw new Error("Replacement canary must be claimed");
    await fleet.recordVersion("owner-1", 2, fixture.signal);
    expect(
      await fixture.jobs.complete(
        {
          jobId: replacement.id,
          owner: "api-2",
          leaseGeneration: replacement.lease_generation,
          resultSummary: { processedCount: 1 },
        },
        fixture.signal,
      ),
    ).toEqual({ kind: "ok" });
    expect(await fleet.advance(2, fixture.signal)).toEqual({
      phase: "remainder",
      canaryCount: 1,
      failedCount: 0,
    });
    expect(await fleet.page(2, 100)).toEqual([{ tenantId: "owner-2" }]);
  } finally {
    await fixture.cleanup();
  }
});

test("bulk admission deduplicates before capacity and still reports known jobs at a full queue", async () => {
  const fixture = await makeJobFixture({ maxQueuedJobs: 2 });
  const first = {
    kind: "migrate_tenant",
    idempotencyKey: "bulk-a",
    priority: 0,
    payload: { tenantId: "owner-1", targetVersion: 2 },
  } as const;
  const second = { ...first, idempotencyKey: "bulk-b" };
  try {
    const results = await fixture.jobs.enqueueMany(
      [first, first, second],
      fixture.signal,
    );
    expect(results.map((result) => result.kind)).toEqual([
      "enqueued",
      "duplicate",
      "enqueued",
    ]);
    const [admitted, duplicate] = results;
    if (admitted?.kind !== "enqueued" || duplicate?.kind !== "duplicate")
      throw new Error("Repeated admission must identify the original job");
    expect(duplicate.jobId).toBe(admitted.jobId);
    expect(
      await fixture.control.db.selectFrom("jobs").select("id").execute(),
    ).toHaveLength(2);
    expect(
      (
        await fixture.jobs.enqueueMany(
          [first, { ...first, idempotencyKey: "bulk-c" }],
          fixture.signal,
        )
      ).map((result) => result.kind),
    ).toEqual(["duplicate", "capacity_exhausted"]);
  } finally {
    await fixture.cleanup();
  }
});

test("two replicas cannot lease more than eight tenant migrations in one control database", async () => {
  const fixture = await makeJobFixture();
  const second = await openControlDb({
    url: fixture.url,
    logger: fixture.logger,
  });
  const other = createJobLifecycle(
    second,
    fixture.registry,
    {
      limits: {
        maxQueuedJobs: 100,
        enqueueBatchSize: 100,
        migrationConcurrency: 8,
        reapBatchSize: 100,
        retryBaseMs: 1,
        retryMaxMs: 1,
        claimOffsetMax: 0,
      },
      random: () => 0.5,
    },
    fixture.clock,
    fixture.logger,
  );
  try {
    const tenants = Array.from(
      { length: 20 },
      (_, index) => `migration-owner-${index}`,
    );
    await fixture.control.db
      .insertInto("tenants")
      .values(
        tenants.map((id) => ({
          user_id: id,
          db_name: id,
          db_host: null,
          schema_version: 1,
          state: "ready" as const,
        })),
      )
      .execute();
    await fixture.jobs.enqueueMany(
      tenants.map((tenantId) => ({
        kind: "migrate_tenant",
        idempotencyKey: `migrate_tenant:${tenantId}:2`,
        priority: 0,
        payload: { tenantId, targetVersion: 2 },
      })),
      fixture.signal,
    );
    const claims = await Promise.all(
      Array.from({ length: 16 }, (_, index) =>
        (index % 2 === 0 ? fixture.jobs : other).claim(
          {
            kinds: ["migrate_tenant"],
            owner: `replica-${index % 2}`,
            leaseMs: 100,
          },
          fixture.signal,
        ),
      ),
    );
    expect(claims.filter((claim) => claim !== null)).toHaveLength(8);
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select("id")
        .where("state", "=", "leased")
        .execute(),
    ).toHaveLength(8);
    expect(
      await other.claim(
        { kinds: ["migrate_tenant"], owner: "replica-2", leaseMs: 100 },
        fixture.signal,
      ),
    ).toBeNull();
    await fixture.jobs.enqueueMany(
      [
        {
          kind: "apply_outbox",
          idempotencyKey: "other-control",
          priority: 10,
          payload: { tenantId: "owner-1" },
        },
        {
          kind: "migrate_tenant",
          idempotencyKey: "future-migration",
          priority: 20,
          runAfter: fixture.clock.now() + 1,
          payload: { tenantId: "owner-1", targetVersion: 3 },
        },
        {
          kind: "provision_tenant",
          idempotencyKey: "unrequested-control",
          priority: 30,
          payload: { tenantId: "owner-1" },
        },
        {
          kind: "window",
          idempotencyKey: "unrequested-worker",
          priority: 40,
          payload: {
            tenantId: "owner-1",
            chatKey: "a".repeat(64),
            fromSeq: 0,
            throughSeq: 0,
            messageCount: 1,
            digest: "b".repeat(64),
            uploadLockGeneration: 0,
          },
        },
      ],
      fixture.signal,
    );
    const allowed = await other.claim(
      {
        kinds: ["migrate_tenant", "apply_outbox"],
        owner: "replica-2",
        leaseMs: 100,
      },
      fixture.signal,
    );
    expect(allowed?.kind).toBe("apply_outbox");
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select(["idempotency_key", "state"])
        .where("idempotency_key", "in", [
          "future-migration",
          "unrequested-control",
          "unrequested-worker",
        ])
        .orderBy("idempotency_key")
        .execute(),
    ).toEqual([
      { idempotency_key: "future-migration", state: "queued" },
      { idempotency_key: "unrequested-control", state: "queued" },
      { idempotency_key: "unrequested-worker", state: "queued" },
    ]);
  } finally {
    await second.close();
    await fixture.cleanup();
  }
});
