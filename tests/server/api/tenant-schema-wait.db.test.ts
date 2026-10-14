import { createMigrateTenantHandler } from "@server/api/jobs/migrate-tenant";
import { createTenantFleetQueries } from "@server/common/control-db/queries/tenant-fleet";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import { expect, test } from "bun:test";
import {
  TENANT,
  makeCommitFixture,
  windowOf,
  type CommitFixture,
} from "../../support/commit-fixture";
import {
  commitRequest,
  fakeExtraction,
  windowSources,
} from "../../support/commit-results";
import { runDelete } from "../../support/source-change-fixture";
import { LATEST_TENANT_SCHEMA } from "../../support/tenant-db-fixture";

const window = windowOf(1);
const deletion = {
  sourceMessageId: "m-1",
  change: "delete_message",
  revision: "original",
  digest: "d".repeat(64),
} as const;
const signal = new AbortController().signal;
const logger = createLogger({ service: "test", strict: true, sink: () => {} });

/** The fleet's queued migrations for the tenant. */
function migrationJobs(fixture: CommitFixture) {
  return fixture.control.db
    .selectFrom("jobs")
    .select(["idempotency_key", "state", "attempt", "payload"])
    .where("kind", "=", "migrate_tenant")
    .execute();
}

/** Another API replica runs the queued `migrate_tenant` job, as its control runner would. */
async function runMigrationOnAnotherReplica(fixture: CommitFixture) {
  const pool = createTenantPool(
    fixture.provider,
    fixture.clock,
    {
      capacity: 4,
      renewBeforeMs: 60_000,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 10_000,
    },
    { oldestSchema: 1, readerVersion: LATEST_TENANT_SCHEMA },
    tenantMigrations(EMBEDDING_DIMS),
    logger,
  );
  try {
    const job = await fixture.jobs.claim(
      { kinds: ["migrate_tenant"], owner: "replica-2", leaseMs: 60_000 },
      signal,
    );
    if (job === null) throw new Error("No migration was queued");
    const handler = createMigrateTenantHandler(
      pool.migrate.bind(pool),
      createTenantFleetQueries(fixture.control, fixture.clock, 1),
      fixture.clock,
      logger,
    );
    const result = await handler(job, signal);
    if (result.kind !== "complete") throw new Error(result.kind);
    await fixture.jobs.complete(
      {
        jobId: job.id,
        owner: "replica-2",
        leaseGeneration: job.lease_generation,
        resultSummary: result.resultSummary,
      },
      signal,
    );
  } finally {
    await pool.close();
  }
}

/** The tenant's control row, at version 1, so the migration job can record its version. */
async function seedTenantRow(fixture: CommitFixture) {
  await fixture.control.run(
    fixture.control.db.insertInto("tenants").values({
      user_id: TENANT,
      db_name: TENANT,
      db_host: null,
      schema_version: 1,
      state: "ready",
    }),
  );
}

test("a control job's write to a version 1 tenant requeues it unspent after queueing the migration, and it runs after the migration", async () => {
  const fixture = await makeCommitFixture({ tenantSchema: 1 });
  try {
    await seedTenantRow(fixture);
    const first = await runDelete(fixture, deletion);
    expect(first.result).toEqual({ kind: "requeue", retryAfterMs: 5_000 });
    expect(await fixture.job(first.job.id)).toMatchObject({
      state: "queued",
      attempt: 0,
    });
    expect((await fixture.tenantRows())["source_messages"]).toEqual([]);
    expect(await migrationJobs(fixture)).toHaveLength(1);
    await runMigrationOnAnotherReplica(fixture);
    fixture.clock.advance(5_000);
    const job = await fixture.jobs.claim(
      { kinds: ["source_delete"], owner: "runner-1", leaseMs: 60_000 },
      signal,
    );
    if (job === null) throw new Error("The delete was not requeued");
    expect(job.attempt).toBe(1);
    expect(await first.handler(job, signal)).toMatchObject({
      kind: "complete",
    });
    // The tombstone a delete writes even for a message never committed.
    expect((await fixture.tenantRows())["source_messages"]).toHaveLength(1);
  } finally {
    await fixture.cleanup();
  }
});

test("a commit to a version 1 tenant waits for its migration: 503 schema_migrating without a batch or a spent attempt, then it lands", async () => {
  // A replica of the previous release claimed the job and bumped its fence on the version 1 tenant.
  const fixture = await makeCommitFixture({ tenantSchema: 1 });
  try {
    await seedTenantRow(fixture);
    const lease = await fixture.leasedWindow(window);
    const body = commitRequest(
      window,
      lease,
      fakeExtraction(window, windowSources(window), "waits"),
    );
    const before = await fixture.tenantRows();
    for (let repeat = 0; repeat < 2; repeat++)
      expect(await fixture.commit(lease, body)).toEqual({
        kind: "schema_migrating",
      });
    // No batch opened, the lease and its attempt stand, and one migration is queued however often it is asked for.
    expect(await fixture.tenantRows()).toEqual(before);
    expect(await fixture.job(lease.jobId)).toMatchObject({
      state: "leased",
      attempt: 1,
    });
    expect(await migrationJobs(fixture)).toEqual([
      {
        idempotency_key: `migrate_tenant:${TENANT}:${LATEST_TENANT_SCHEMA}`,
        state: "queued",
        attempt: 0,
        payload: JSON.stringify({
          tenantId: TENANT,
          targetVersion: LATEST_TENANT_SCHEMA,
        }),
      },
    ]);
    // Reads of the version 1 tenant keep working meanwhile.
    expect(before["processing_receipts"]).toEqual([]);
    expect(before["memories"]).toEqual([]);

    await runMigrationOnAnotherReplica(fixture);
    expect(await fixture.commit(lease, body)).toEqual({ kind: "committed" });
    expect(await fixture.job(lease.jobId)).toMatchObject({
      state: "succeeded",
      attempt: 1,
    });
    const after = await fixture.tenantRows();
    expect(after["memories"]).toHaveLength(body.memories.length);
    expect(
      await fixture.control.db
        .selectFrom("tenants")
        .select("schema_version")
        .where("user_id", "=", TENANT)
        .executeTakeFirstOrThrow(),
    ).toEqual({ schema_version: LATEST_TENANT_SCHEMA });
  } finally {
    await fixture.cleanup();
  }
});
