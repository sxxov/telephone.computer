import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import { makeJobFixture } from "../../../support/job-fixture";
import { spawnJobClaimer } from "../../../support/job-process";

test("ten processes claim and complete 2000 jobs exactly once with exclusive valid leases", async () => {
  const fixture = await makeJobFixture();
  const workers: ReturnType<typeof spawnJobClaimer>[] = [];
  const started = performance.now();
  const signal = AbortSignal.timeout(55_000);
  try {
    const expectedIds = new Set<string>();
    for (let index = 0; index < 2000; index++) {
      const result = await fixture.jobs.enqueue(
        {
          kind: "migrate_tenant",
          idempotencyKey: `claim-${index}`,
          priority: 0,
          payload: { tenantId: "owner-1", targetVersion: 2 },
        },
        signal,
      );
      expect(result.kind).toBe("enqueued");
      if (result.kind !== "enqueued")
        throw new Error("Load enqueue must create a job");
      expectedIds.add(result.jobId);
    }
    for (let index = 0; index < 10; index++)
      workers.push(
        spawnJobClaimer(
          fixture.url,
          `claimer-${index}`,
          "drain",
          fixture.clock.now(),
          signal,
        ),
      );
    await Promise.all(workers.map((worker) => worker.ready));
    await Promise.all(
      workers.map(async (worker) => {
        await worker.child.stdin.write("start\n");
        await worker.child.stdin.end();
      }),
    );
    const exits = await Promise.all(workers.map((worker) => worker.exited));
    for (const exit of exits) {
      expect(exit.code, exit.stdout).toBe(0);
      expect(exit.stderr).toBe("");
      expect(exit.stdout).not.toContain('"event":"job.operation_failed"');
    }
    const events = workers.flatMap((worker) => worker.events);
    const claims = events.filter(
      (event) => event.event === "job.process_claimed",
    );
    const completed = events.filter(
      (event) => event.event === "job.process_completed",
    );
    expect(claims).toHaveLength(2000);
    expect(completed).toHaveLength(2000);
    expect(new Set(claims.map((claim) => claim.jobId))).toEqual(expectedIds);
    expect(new Set(completed.map((event) => event.jobId))).toEqual(expectedIds);
    for (const claim of claims) {
      expect(claim.leaseGeneration).toBe(1);
      expect(claim.startedAt).toBeLessThan(claim.expiresAt);
      expect(
        completed.find((event) => event.jobId === claim.jobId),
      ).toMatchObject({
        owner: claim.owner,
        leaseGeneration: claim.leaseGeneration,
      });
    }
    // Exactly one claim interval per job proves no two owners held a valid lease together.
    const jobs = await fixture.control.db
      .selectFrom("jobs")
      .select(["id", "state", "attempt", "lease_generation"])
      .execute();
    expect(jobs).toHaveLength(2000);
    for (const job of jobs)
      expect(job).toMatchObject({
        state: "succeeded",
        attempt: 1,
        lease_generation: 1,
      });
    const ledger = await fixture.control.db
      .selectFrom("usage_ledger")
      .select(["job_id", "attempt", "task"])
      .execute();
    expect(ledger).toHaveLength(2000);
    expect(new Set(ledger.map((row) => row.job_id))).toEqual(expectedIds);
    for (const row of ledger)
      expect(row).toMatchObject({ attempt: 1, task: "extract_window" });
    expect(
      await fixture.control.db
        .selectFrom("job_lease_guards")
        .selectAll()
        .execute(),
    ).toEqual([]);
    createLogger({ service: "test", strict: true }).info(
      "job.claim_load_completed",
      {
        count: 2000,
        durationMs: performance.now() - started,
      },
    );
  } finally {
    for (const worker of workers)
      if (worker.child.exitCode === null) worker.child.kill("SIGKILL");
    await Promise.allSettled(workers.map((worker) => worker.exited));
    await fixture.cleanup();
  }
}, 60_000);
