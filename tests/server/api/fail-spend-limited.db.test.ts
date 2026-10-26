import { FailJob } from "@common/contracts/http/internal/jobs";
import { applyFail } from "@server/api/commit/fail";
import { LLM_LIMIT_PROBE_MS } from "@server/api/limits";
import { readSpendLimit } from "@server/common/control-db/queries/llm-spend-limit";
import { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import { expect, test } from "bun:test";
import {
  windowOf,
  makeCommitFixture,
  type CommitFixture,
  type Lease,
} from "../../support/commit-fixture";
import { FAKE_MODEL } from "../../support/commit-results";

// A worker whose model call OpenAI refused for the project's spend limit (C141) reports `spend_limited`: the job is
// put back to run after the probe interval without spending its attempts, and the refusal is recorded with it.

type Failure = Omit<FailJob, "leaseGeneration">;
const window = windowOf(1);
const ok = { kind: "ok" } as const;
const spent = {
  task: "extract_window",
  model: FAKE_MODEL,
  usageKnown: true,
  inputTokens: 70,
  outputTokens: 7,
  reasoningTokens: 0,
  cachedTokens: 0,
  costMicros: 7,
  reservedCostMicros: 0,
} as const;
const limited: Failure = {
  retryable: true,
  errorCode: "spend_limited",
  usage: [spent],
};

function reporter(fixture: CommitFixture) {
  const registry = createRegistry();
  const spendLimited = registry.counter("llm_spend_limit_reports_total");
  return {
    registry,
    fail: (lease: r<Lease>, failure: r<Failure>) =>
      applyFail(
        {
          jobs: fixture.jobs,
          clock: fixture.clock,
          logger: createLogger({
            service: "api",
            strict: true,
            sink: () => undefined,
          }),
          spendLimited,
        },
        fixture.control,
        {
          jobId: lease.jobId,
          owner: lease.machineId,
          leaseGeneration: lease.leaseGeneration,
        },
        FailJob.assert({ leaseGeneration: lease.leaseGeneration, ...failure }),
        new AbortController().signal,
      ),
  };
}

function jobRow(fixture: CommitFixture, jobId: string) {
  return fixture.control.db
    .selectFrom("jobs")
    .select(["state", "attempt", "max_attempts", "run_after"])
    .where("id", "=", jobId)
    .executeTakeFirstOrThrow();
}

/** The machine manager's part after an attempt: that machine goes dirty, and the next claim runs on another. */
async function claimAgain(fixture: CommitFixture, jobId: string) {
  await fixture.control.run(
    fixture.control.db
      .updateTable("worker_machines")
      .set({ state: "dirty", job_id: null })
      .where("job_id", "=", jobId),
  );
  return fixture.claim(jobId);
}

test("a spend_limited failure requeues the job after the probe interval, keeps its usage and records the refusal, atomically", async () => {
  const fixture = await makeCommitFixture();
  try {
    const { fail, registry } = reporter(fixture);
    const lease = await fixture.leasedWindow(window);
    const before = await jobRow(fixture, lease.jobId);
    const now = fixture.clock.now();
    expect(await readSpendLimit(fixture.control)).toBeUndefined();

    expect(await fail(lease, limited)).toEqual(ok);
    // Not a failure: queued again for later, its attempt counted for the usage rows and given back as budget.
    expect(await jobRow(fixture, lease.jobId)).toMatchObject({
      state: "queued",
      attempt: 1,
      max_attempts: before.max_attempts + 1,
      run_after: now + LLM_LIMIT_PROBE_MS,
    });
    expect(
      await fixture.control.db
        .selectFrom("usage_ledger")
        .select(["job_id", "attempt", "task", "cost_micros"])
        .execute(),
    ).toEqual([
      {
        job_id: lease.jobId,
        attempt: 1,
        task: "extract_window",
        cost_micros: 7,
      },
    ]);
    expect(await readSpendLimit(fixture.control)).toBe(now);
    expect(registry.render()).toContain("llm_spend_limit_reports_total 1\n");

    // The worker retries a report whose answer it lost: the lease is gone, so nothing changes.
    fixture.clock.advance(1_000);
    expect(await fail(lease, limited)).toEqual({ kind: "lost" });
    expect(await readSpendLimit(fixture.control)).toBe(now);
    expect(registry.render()).toContain("llm_spend_limit_reports_total 1\n");
  } finally {
    await fixture.cleanup();
  }
});

test("a job refused again and again never spends its failure budget, and an ordinary failure still does", async () => {
  const fixture = await makeCommitFixture();
  try {
    const { fail } = reporter(fixture);
    let lease = await fixture.leasedWindow(window);
    const first = await jobRow(fixture, lease.jobId);
    const remaining = first.max_attempts - first.attempt;
    // Far more refusals than the job has attempts.
    for (let refusal = 1; refusal <= first.max_attempts + 3; refusal++) {
      expect(await fail(lease, limited)).toEqual(ok);
      fixture.clock.advance(LLM_LIMIT_PROBE_MS);
      lease = await claimAgain(fixture, lease.jobId);
      const job = await jobRow(fixture, lease.jobId);
      expect(job.state).toBe("leased");
      expect(job.max_attempts - job.attempt).toBe(remaining);
    }
    expect(await jobRow(fixture, lease.jobId)).toMatchObject({
      attempt: first.max_attempts + 4,
    });
    // The ledger keeps one row per attempt, never merged into another's.
    const rows = await fixture.control.db
      .selectFrom("usage_ledger")
      .select("attempt")
      .orderBy("attempt")
      .execute();
    expect(rows.map((row) => row.attempt)).toEqual(
      Array.from({ length: first.max_attempts + 3 }, (_, index) => index + 1),
    );

    // The same job fails for another reason: it is retried on each of the attempts it has left, and then it is done.
    for (let left = remaining; left >= 0; left--) {
      expect(
        await fail(lease, {
          retryable: true,
          errorCode: "llm_unavailable",
          usage: [],
        }),
      ).toEqual(ok);
      const job = await jobRow(fixture, lease.jobId);
      expect(job.state).toBe(left === 0 ? "failed_final" : "queued");
      if (left > 0) lease = await claimAgain(fixture, lease.jobId);
    }
  } finally {
    await fixture.cleanup();
  }
});

test("a report after the lease lapsed writes neither the refusal nor the usage", async () => {
  const fixture = await makeCommitFixture();
  try {
    const { fail } = reporter(fixture);
    const lease = await fixture.leasedWindow(window);
    fixture.clock.advance(700_000);
    expect(await fail(lease, limited)).toEqual({ kind: "lost" });
    expect(await readSpendLimit(fixture.control)).toBeUndefined();
    expect(await jobRow(fixture, lease.jobId)).toMatchObject({
      state: "leased",
    });
    expect(
      await fixture.control.db.selectFrom("usage_ledger").selectAll().execute(),
    ).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});
