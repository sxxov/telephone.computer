import type { ControlDb } from "@server/common/control-db/client";
import type { JobEffects } from "@server/common/control-db/queries/jobs";
import { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { makeJobFixture } from "../../../support/job-fixture";

type Jobs = ReturnType<typeof createJobLifecycle>;
type Lease = { jobId: string; owner: string; leaseGeneration: number };

async function claimedJob(jobs: Jobs, signal: AbortSignal) {
  await jobs.enqueue(
    {
      kind: "provision_tenant",
      idempotencyKey: "guarded",
      priority: 1,
      payload: { tenantId: "owner-1" },
    },
    signal,
  );
  const job = await jobs.claim(
    { kinds: ["provision_tenant"], owner: "runner-1", leaseMs: 100 },
    signal,
  );
  if (job === null) throw new Error("Fixture job is not leased");
  return {
    jobId: job.id,
    owner: "runner-1",
    leaseGeneration: job.lease_generation,
  };
}

function effects(control: ControlDb): JobEffects {
  return [
    control.db
      .updateTable("groups")
      .set({ access_epoch: sql`access_epoch + 1` })
      .where("id", "=", "group-1")
      .compile(),
  ];
}

const transitions = [
  {
    name: "heartbeat",
    run: (
      jobs: Jobs,
      signal: AbortSignal,
      lease: r<Lease>,
      _effects: r<JobEffects>,
    ) => jobs.heartbeat({ ...lease, leaseMs: 100 }, signal),
  },
  {
    name: "checkpoint",
    run: (
      jobs: Jobs,
      signal: AbortSignal,
      lease: r<Lease>,
      effects: r<JobEffects>,
    ) =>
      jobs.checkpoint(
        { ...lease, progress: { createDispatched: true }, effects },
        signal,
      ),
  },
  {
    name: "complete",
    run: (
      jobs: Jobs,
      signal: AbortSignal,
      lease: r<Lease>,
      effects: r<JobEffects>,
    ) =>
      jobs.complete(
        { ...lease, resultSummary: { committedCount: 1 }, effects },
        signal,
      ),
  },
  {
    name: "fail",
    run: (
      jobs: Jobs,
      signal: AbortSignal,
      lease: r<Lease>,
      _effects: r<JobEffects>,
    ) =>
      jobs.fail(
        { ...lease, retryable: true, errorCode: "unavailable" },
        signal,
      ),
  },
  {
    name: "release",
    run: (
      jobs: Jobs,
      signal: AbortSignal,
      lease: r<Lease>,
      _effects: r<JobEffects>,
    ) => jobs.release({ ...lease, retryAfterMs: 1 }, signal),
  },
] as const;

for (const transition of transitions) {
  for (const invalid of [
    "lost",
    "missing",
    "stale",
    "expired",
    "wrong_owner",
  ] as const) {
    test(`${transition.name} rejects a ${invalid} lease without effects or job changes`, async () => {
      const fixture = await makeJobFixture();
      try {
        let lease = await claimedJob(fixture.jobs, fixture.signal);
        if (invalid === "lost")
          await fixture.jobs.release(
            { ...lease, retryAfterMs: 0 },
            fixture.signal,
          );
        else if (invalid === "missing")
          lease = { ...lease, jobId: "missing-job" };
        else if (invalid === "stale")
          lease = { ...lease, leaseGeneration: lease.leaseGeneration + 1 };
        else if (invalid === "expired") fixture.clock.advance(100);
        else lease = { ...lease, owner: "another-runner" };
        const before = await fixture.control.db
          .selectFrom("jobs")
          .selectAll()
          .orderBy("id")
          .execute();
        expect(
          await transition.run(
            fixture.jobs,
            fixture.signal,
            lease,
            effects(fixture.control),
          ),
        ).toEqual({
          kind: "lost",
        });
        expect(
          await fixture.control.db
            .selectFrom("jobs")
            .selectAll()
            .orderBy("id")
            .execute(),
        ).toEqual(before);
        expect(
          await fixture.control.db
            .selectFrom("groups")
            .select("access_epoch")
            .where("id", "=", "group-1")
            .executeTakeFirstOrThrow(),
        ).toEqual({ access_epoch: 0 });
        expect(
          await fixture.control.db
            .selectFrom("job_lease_guards")
            .selectAll()
            .execute(),
        ).toEqual([]);
      } finally {
        await fixture.cleanup();
      }
    });
  }
}

for (const transition of ["checkpoint", "complete"] as const) {
  test(`${transition} rolls back all effects and preserves the lease when an effect fails`, async () => {
    const fixture = await makeJobFixture();
    try {
      const lease = await claimedJob(fixture.jobs, fixture.signal);
      const before = await fixture.control.db
        .selectFrom("jobs")
        .selectAll()
        .executeTakeFirstOrThrow();
      const statements = [
        ...effects(fixture.control),
        fixture.control.db
          .insertInto("group_members")
          .values({
            group_id: "missing-group",
            tenant_id: "owner-1",
            joined_at: 1000,
          })
          .compile(),
      ];
      const call =
        transition === "checkpoint"
          ? fixture.jobs.checkpoint(
              {
                ...lease,
                progress: { createDispatched: true },
                effects: statements,
              },
              fixture.signal,
            )
          : fixture.jobs.complete(
              {
                ...lease,
                resultSummary: { committedCount: 1 },
                effects: statements,
              },
              fixture.signal,
            );
      await expect(call).rejects.toMatchObject({
        code: "SQLITE_CONSTRAINT_FOREIGNKEY",
      });
      expect(
        await fixture.control.db
          .selectFrom("jobs")
          .selectAll()
          .executeTakeFirstOrThrow(),
      ).toEqual(before);
      expect(
        await fixture.control.db
          .selectFrom("groups")
          .select("access_epoch")
          .where("id", "=", "group-1")
          .executeTakeFirstOrThrow(),
      ).toEqual({ access_epoch: 0 });
      expect(
        await fixture.control.db
          .selectFrom("job_lease_guards")
          .selectAll()
          .execute(),
      ).toEqual([]);
      expect(fixture.lines.join("")).toContain("job.operation_failed");
    } finally {
      await fixture.cleanup();
    }
  });
}

test("ten concurrent completions commit exactly one result and one set of effects", async () => {
  const fixture = await makeJobFixture();
  try {
    const lease = await claimedJob(fixture.jobs, fixture.signal);
    const statements = effects(fixture.control);
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        fixture.jobs.complete(
          {
            ...lease,
            resultSummary: { committedCount: 1 },
            effects: statements,
          },
          fixture.signal,
        ),
      ),
    );
    expect(results.filter((result) => result.kind === "ok")).toHaveLength(1);
    expect(results.filter((result) => result.kind === "lost")).toHaveLength(9);
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select(["state", "result_summary"])
        .where("id", "=", lease.jobId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ state: "succeeded", result_summary: '{"committedCount":1}' });
    expect(
      await fixture.control.db
        .selectFrom("groups")
        .select("access_epoch")
        .where("id", "=", "group-1")
        .executeTakeFirstOrThrow(),
    ).toEqual({ access_epoch: 1 });
    expect(
      await fixture.control.db
        .selectFrom("job_lease_guards")
        .selectAll()
        .execute(),
    ).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});

test("expiry between lease read and guarded write rejects effects atomically", async () => {
  const fixture = await makeJobFixture();
  try {
    const lease = await claimedJob(fixture.jobs, fixture.signal);
    let reads = 0;
    const jobs = createJobLifecycle(
      fixture.control,
      fixture.registry,
      {
        random: () => 0,
        limits: {
          maxQueuedJobs: 100,
          reapBatchSize: 100,
          retryBaseMs: 5,
          retryMaxMs: 100,
          claimOffsetMax: 0,
          enqueueBatchSize: 100,
          migrationConcurrency: 8,
        },
      },
      { now: () => (reads++ === 0 ? 1000 : 1100) },
      fixture.logger,
    );
    expect(
      await jobs.complete(
        {
          ...lease,
          resultSummary: { committedCount: 1 },
          effects: effects(fixture.control),
        },
        fixture.signal,
      ),
    ).toEqual({ kind: "lost" });
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select("state")
        .where("id", "=", lease.jobId)
        .executeTakeFirstOrThrow(),
    ).toEqual({ state: "leased" });
    expect(
      await fixture.control.db
        .selectFrom("groups")
        .select("access_epoch")
        .where("id", "=", "group-1")
        .executeTakeFirstOrThrow(),
    ).toEqual({ access_epoch: 0 });
    expect(
      await fixture.control.db
        .selectFrom("job_lease_guards")
        .selectAll()
        .execute(),
    ).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});
