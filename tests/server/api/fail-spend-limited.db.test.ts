import { FailJob } from "@common/contracts/http/internal/jobs";
import { applyFail } from "@server/api/commit/fail";
import { LLM_SPEND_LIMIT_RETRY_MS } from "@server/api/limits";
import { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import {
  windowOf,
  makeCommitFixture,
  type CommitFixture,
  type Lease,
} from "../../support/commit-fixture";
import { FAKE_MODEL } from "../../support/commit-results";

// A worker whose model call OpenAI refused for the project's spend limit (C141) reports `spend_limited`: the job is
// put back to run after `LLM_SPEND_LIMIT_RETRY_MS` without spending its attempts (C143). The job's row is the only
// record of it: no replica holds anything, so every replica behaves the same, and a limit that stands for days
// grows nothing but the job's attempt count.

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
/** The total a refused call leaves in the attempt: the task is listed, and nothing was spent. */
const nothing = {
  ...spent,
  task: "embed",
  inputTokens: 0,
  outputTokens: 0,
  costMicros: 0,
} as const;
const limited: Failure = {
  retryable: true,
  errorCode: "spend_limited",
  usage: [spent],
};
const refused: Failure = {
  retryable: true,
  errorCode: "spend_limited",
  usage: [nothing],
};

/** One API replica's `fail` handling: its own registry and logger, over the shared control database. */
function replica(fixture: CommitFixture) {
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
    .select(["state", "attempt", "max_attempts", "run_after", "error_code"])
    .where("id", "=", jobId)
    .executeTakeFirstOrThrow();
}

function ledger(fixture: CommitFixture) {
  return fixture.control.db
    .selectFrom("usage_ledger")
    .select(["job_id", "attempt", "task", "cost_micros"])
    .orderBy("attempt")
    .orderBy("task")
    .execute();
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

test("a spend_limited failure requeues the job after the retry delay with its reason on the row, keeps the usage it spent and counts the report", async () => {
  const fixture = await makeCommitFixture();
  try {
    const { fail, registry } = replica(fixture);
    const lease = await fixture.leasedWindow(window);
    const before = await jobRow(fixture, lease.jobId);
    const now = fixture.clock.now();

    expect(await fail(lease, limited)).toEqual(ok);
    // Not a failure: queued again for later, its attempt counted for the usage rows and given back as budget.
    expect(await jobRow(fixture, lease.jobId)).toEqual({
      state: "queued",
      attempt: 1,
      max_attempts: before.max_attempts + 1,
      run_after: now + LLM_SPEND_LIMIT_RETRY_MS,
      error_code: "spend_limited",
    });
    expect(await ledger(fixture)).toEqual([
      {
        job_id: lease.jobId,
        attempt: 1,
        task: "extract_window",
        cost_micros: 7,
      },
    ]);
    expect(registry.render()).toContain("llm_spend_limit_reports_total 1\n");

    // The worker retries a report whose answer it lost: the lease is gone, so nothing changes.
    fixture.clock.advance(1_000);
    expect(await fail(lease, limited)).toEqual({ kind: "lost" });
    expect(registry.render()).toContain("llm_spend_limit_reports_total 1\n");
    expect((await ledger(fixture)).length).toBe(1);
  } finally {
    await fixture.cleanup();
  }
});

test("a job refused again and again never spends its failure budget, and an ordinary failure still does", async () => {
  const fixture = await makeCommitFixture();
  try {
    const { fail } = replica(fixture);
    let lease = await fixture.leasedWindow(window);
    const first = await jobRow(fixture, lease.jobId);
    const remaining = first.max_attempts - first.attempt;
    // Far more refusals than the job has attempts.
    for (let refusal = 1; refusal <= first.max_attempts + 3; refusal++) {
      expect(await fail(lease, limited)).toEqual(ok);
      fixture.clock.advance(LLM_SPEND_LIMIT_RETRY_MS);
      lease = await claimAgain(fixture, lease.jobId);
      const job = await jobRow(fixture, lease.jobId);
      expect(job.state).toBe("leased");
      expect(job.max_attempts - job.attempt).toBe(remaining);
    }
    expect(await jobRow(fixture, lease.jobId)).toMatchObject({
      attempt: first.max_attempts + 4,
    });
    // The ledger keeps one row per attempt that spent something, never merged into another's.
    expect((await ledger(fixture)).map((row) => row.attempt)).toEqual(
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
      expect(job.error_code).toBe("llm_unavailable");
      if (left > 0) lease = await claimAgain(fixture, lease.jobId);
    }
  } finally {
    await fixture.cleanup();
  }
});

test("an attempt that spent nothing writes no ledger row, however long the limit stands, and one that spent keeps its usage", async () => {
  const fixture = await makeCommitFixture();
  try {
    const { fail } = replica(fixture);
    let lease = await fixture.leasedWindow(window);
    // A day of refusals at the retry delay.
    const cycles = Math.ceil((24 * 60 * 60 * 1000) / LLM_SPEND_LIMIT_RETRY_MS);
    for (let cycle = 0; cycle < cycles; cycle++) {
      expect(await fail(lease, refused)).toEqual(ok);
      fixture.clock.advance(LLM_SPEND_LIMIT_RETRY_MS);
      lease = await claimAgain(fixture, lease.jobId);
    }
    expect(await ledger(fixture)).toEqual([]);
    expect(await jobRow(fixture, lease.jobId)).toMatchObject({
      state: "leased",
      attempt: cycles + 1,
    });

    // A call answered before the refusal was paid for, and an unknown total may have been: both stay.
    const unknown = {
      ...nothing,
      task: "refine_suggestion",
      usageKnown: false,
      reservedCostMicros: 900,
    } as const;
    expect(
      await fail(lease, { ...limited, usage: [spent, nothing, unknown] }),
    ).toEqual(ok);
    expect((await ledger(fixture)).map((row) => row.task)).toEqual([
      "extract_window",
      "refine_suggestion",
    ]);
  } finally {
    await fixture.cleanup();
  }
}, 30_000);

test("replicas share no record of the limit: whichever replica takes the report, the job's row is changed the same way", async () => {
  const fixture = await makeCommitFixture();
  try {
    const one = replica(fixture);
    const other = replica(fixture);
    let lease = await fixture.leasedWindow(window);
    const reports = [one, other, one, other];
    for (const [index, replicaOfTheReport] of reports.entries()) {
      const now = fixture.clock.now();
      expect(await replicaOfTheReport.fail(lease, refused)).toEqual(ok);
      expect(await jobRow(fixture, lease.jobId)).toMatchObject({
        state: "queued",
        attempt: index + 1,
        run_after: now + LLM_SPEND_LIMIT_RETRY_MS,
        error_code: "spend_limited",
      });
      fixture.clock.advance(LLM_SPEND_LIMIT_RETRY_MS);
      lease = await claimAgain(fixture, lease.jobId);
    }
    for (const counted of [one, other])
      expect(counted.registry.render()).toContain(
        "llm_spend_limit_reports_total 2\n",
      );
    // Nothing in the database records the limit itself.
    await expect(
      sql`SELECT 1 FROM llm_spend_limit`.execute(fixture.control.db),
    ).rejects.toThrow();
  } finally {
    await fixture.cleanup();
  }
});

test("a report after the lease lapsed writes neither the deferral nor the usage", async () => {
  const fixture = await makeCommitFixture();
  try {
    const { fail } = replica(fixture);
    const lease = await fixture.leasedWindow(window);
    fixture.clock.advance(700_000);
    expect(await fail(lease, limited)).toEqual({ kind: "lost" });
    expect(await jobRow(fixture, lease.jobId)).toMatchObject({
      state: "leased",
      error_code: null,
    });
    expect(await ledger(fixture)).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});
