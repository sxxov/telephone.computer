import { startReaper } from "@server/api/schedulers/reaper";
import { createJobQueries } from "@server/common/control-db/queries/jobs";
import { JOB_CLASSES } from "@server/common/jobs/kinds";
import { createRegistry } from "@server/common/platform/metrics";
import { expect, test } from "bun:test";
import { makeJobFixture } from "../../support/job-fixture";

test("reaper ticks refresh all four per-kind metrics and dirty expired worker machines", async () => {
  const fixture = await makeJobFixture();
  const metrics = createRegistry();
  const ticks = new EventTarget();
  const controller = new AbortController();
  const reaper = startReaper({
    jobs: fixture.jobs,
    statistics: createJobQueries(fixture.control).statistics,
    clock: fixture.clock,
    registry: metrics,
    ticks,
    signal: controller.signal,
    logger: fixture.logger,
  });
  try {
    await reaper.sweep();
    for (const kind of Object.keys(JOB_CLASSES)) {
      for (const metric of [
        "jobs_queued",
        "jobs_leased",
        "job_queue_age_ms",
        "job_lease_expired_total",
      ])
        expect(metrics.render().split("\n")).toContain(
          `${metric}{kind="${kind}"} 0`,
        );
    }
    const worker = await fixture.jobs.enqueue(
      {
        kind: "window",
        idempotencyKey: "expiry-worker",
        priority: 0,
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
      fixture.signal,
    );
    if (worker.kind === "capacity_exhausted")
      throw new Error("Fixture queue is full");
    await fixture.control.run(
      fixture.control.db.insertInto("worker_machines").values({
        machine_id: "metric-worker",
        state: "assigned",
        job_id: worker.jobId,
        image_digest: "b".repeat(64),
        recreated_at: 1000,
        created_at: 1000,
        destroyed_at: null,
      }),
    );
    expect(
      (
        await fixture.jobs.claimById(
          { jobId: worker.jobId, machineId: "metric-worker", leaseMs: 100 },
          fixture.signal,
        )
      ).kind,
    ).toBe("claimed");
    await fixture.jobs.enqueue(
      {
        kind: "apply_outbox",
        idempotencyKey: "queued-control",
        priority: 0,
        payload: { tenantId: "owner-1" },
      },
      fixture.signal,
    );
    fixture.clock.advance(50);
    ticks.dispatchEvent(new Event("tick"));
    await reaper.sweep();
    expect(metrics.render().split("\n")).toEqual(
      expect.arrayContaining([
        'jobs_queued{kind="apply_outbox"} 1',
        'jobs_leased{kind="window"} 1',
        'job_queue_age_ms{kind="apply_outbox"} 50',
        'job_lease_expired_total{kind="window"} 0',
      ]),
    );
    fixture.clock.advance(50);
    ticks.dispatchEvent(new Event("tick"));
    await reaper.sweep();
    expect(metrics.render().split("\n")).toEqual(
      expect.arrayContaining([
        'jobs_queued{kind="window"} 1',
        'jobs_leased{kind="window"} 0',
        'job_queue_age_ms{kind="window"} 100',
        'job_lease_expired_total{kind="window"} 1',
        'job_lease_expired_total{kind="apply_outbox"} 0',
      ]),
    );
    expect(
      await fixture.control.db
        .selectFrom("worker_machines")
        .select("state")
        .where("machine_id", "=", "metric-worker")
        .executeTakeFirstOrThrow(),
    ).toEqual({ state: "dirty" });
    const control = await fixture.jobs.claim(
      { kinds: ["apply_outbox"], owner: "metric-api", leaseMs: 100 },
      fixture.signal,
    );
    if (control === null) throw new Error("Queued control job missing");
    await fixture.jobs.complete(
      {
        jobId: control.id,
        owner: "metric-api",
        leaseGeneration: control.lease_generation,
        resultSummary: {},
      },
      fixture.signal,
    );
    await reaper.sweep();
    expect(metrics.render().split("\n")).toEqual(
      expect.arrayContaining([
        'jobs_queued{kind="apply_outbox"} 0',
        'jobs_leased{kind="apply_outbox"} 0',
        'job_queue_age_ms{kind="apply_outbox"} 0',
      ]),
    );
    await reaper.stop();
    await fixture.jobs.enqueue(
      {
        kind: "apply_outbox",
        idempotencyKey: "after-reaper-stop",
        priority: 0,
        payload: { tenantId: "owner-1" },
      },
      fixture.signal,
    );
    ticks.dispatchEvent(new Event("tick"));
    await reaper.sweep();
    expect(metrics.render().split("\n")).toContain(
      'jobs_queued{kind="apply_outbox"} 0',
    );
  } finally {
    try {
      await reaper.stop();
    } finally {
      await fixture.cleanup();
    }
  }
});

test("reaper finalizes exhausted leases and counts each expiry once", async () => {
  const fixture = await makeJobFixture({ maxAttempts: 1 });
  const metrics = createRegistry();
  const ticks = new EventTarget();
  const controller = new AbortController();
  await fixture.jobs.enqueue(
    {
      kind: "apply_outbox",
      idempotencyKey: "exhausted",
      priority: 0,
      payload: { tenantId: "owner-1" },
    },
    fixture.signal,
  );
  await fixture.jobs.claim(
    { kinds: ["apply_outbox"], owner: "api-test", leaseMs: 100 },
    fixture.signal,
  );
  const reaper = startReaper({
    jobs: fixture.jobs,
    statistics: createJobQueries(fixture.control).statistics,
    clock: fixture.clock,
    registry: metrics,
    ticks,
    signal: controller.signal,
    logger: fixture.logger,
  });
  try {
    await reaper.sweep();
    expect(metrics.render().split("\n")).toContain(
      'jobs_leased{kind="apply_outbox"} 1',
    );
    fixture.clock.advance(100);
    ticks.dispatchEvent(new Event("tick"));
    await reaper.sweep();
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select(["state", "error_code", "attempt"])
        .executeTakeFirstOrThrow(),
    ).toEqual({
      state: "failed_final",
      error_code: "lease_expired",
      attempt: 1,
    });
    for (let repeat = 0; repeat < 2; repeat++) {
      ticks.dispatchEvent(new Event("tick"));
      await reaper.sweep();
      expect(metrics.render().split("\n")).toEqual(
        expect.arrayContaining([
          'jobs_queued{kind="apply_outbox"} 0',
          'jobs_leased{kind="apply_outbox"} 0',
          'job_queue_age_ms{kind="apply_outbox"} 0',
          'job_lease_expired_total{kind="apply_outbox"} 1',
        ]),
      );
    }
    controller.abort();
    await reaper.stop();
  } finally {
    try {
      await reaper.stop();
    } finally {
      await fixture.cleanup();
    }
  }
});
