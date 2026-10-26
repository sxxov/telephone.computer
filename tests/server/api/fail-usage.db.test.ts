import { FailJob } from "@common/contracts/http/internal/jobs";
import { applyFail } from "@server/api/commit/fail";
import { createHistoryStatusQueries } from "@server/common/control-db/queries/history-status";
import { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import { ArkErrors } from "arktype";
import { expect, test } from "bun:test";
import {
  CHAT,
  TENANT,
  makeCommitFixture,
  windowOf,
  type CommitFixture,
  type Lease,
} from "../../support/commit-fixture";
import {
  FAKE_MODEL,
  commitRequest,
  fakeExtraction,
  windowSources,
} from "../../support/commit-results";
import { TEST_ORDER } from "../../support/machine-manager-fixture";

type Failure = Omit<FailJob, "leaseGeneration">;
type UsageTotal = FailJob["usage"][number];

const first = windowOf(1);
const second = windowOf(5);

function usage(
  task: string,
  costMicros: number,
  known: r<{ usageKnown: boolean; reservedCostMicros: number }> = {
    usageKnown: true,
    reservedCostMicros: 0,
  },
): UsageTotal {
  return {
    task,
    model: FAKE_MODEL,
    ...known,
    inputTokens: costMicros * 10,
    outputTokens: costMicros,
    reasoningTokens: 0,
    cachedTokens: 0,
    costMicros,
  };
}

/** A `fail` request as the route validates and applies it, from the worker named by `lease`. */
function fail(fixture: CommitFixture, lease: r<Lease>, failure: r<Failure>) {
  return applyFail(
    {
      jobs: fixture.jobs,
      clock: fixture.clock,
      logger: createLogger({
        service: "api",
        strict: true,
        sink: () => undefined,
      }),
      spendLimited: createRegistry().counter("llm_spend_limit_reports_total"),
    },
    fixture.control,
    {
      jobId: lease.jobId,
      owner: lease.machineId,
      leaseGeneration: lease.leaseGeneration,
    },
    FailJob.assert({ leaseGeneration: lease.leaseGeneration, ...failure }),
    new AbortController().signal,
  );
}

/** The machine manager's part after a failed attempt: that machine goes dirty, and the retry claims on another. */
async function claimAgain(fixture: CommitFixture, jobId: string) {
  await fixture.control.run(
    fixture.control.db
      .updateTable("worker_machines")
      .set({ state: "dirty", job_id: null })
      .where("job_id", "=", jobId),
  );
  return fixture.claim(jobId);
}

function ledger(fixture: CommitFixture) {
  return fixture.control.db
    .selectFrom("usage_ledger")
    .select([
      "job_id",
      "tenant_id",
      "attempt",
      "task",
      "input_tokens",
      "cost_micros",
      "usage_known",
      "reserved_cost_micros",
    ])
    .orderBy("attempt")
    .orderBy("task")
    .execute();
}

function row(jobId: string, attempt: number, total: r<UsageTotal>) {
  return {
    job_id: jobId,
    tenant_id: TENANT,
    attempt,
    task: total.task,
    input_tokens: total.inputTokens,
    cost_micros: total.costMicros,
    usage_known: total.usageKnown ? (1 as const) : (0 as const),
    reserved_cost_micros: total.reservedCostMicros,
  };
}

const ok = { kind: "ok" } as const;
const lost = { kind: "lost" } as const;

test("a job failing after paid calls records the attempt's usage once, and the next attempt adds its own rows", async () => {
  const fixture = await makeCommitFixture();
  try {
    const lease = await fixture.leasedWindow(first);
    const extraction = usage("extract_window", 7);
    // The embedding call timed out after it was sent: its usage is unknown, so its reserved cost is kept.
    const embedding = usage("embed", 0, {
      usageKnown: false,
      reservedCostMicros: 40,
    });
    const failure: Failure = {
      retryable: true,
      errorCode: "llm_unavailable",
      usage: [extraction, embedding],
    };
    expect(await fail(fixture, lease, failure)).toEqual(ok);
    const firstAttempt = [
      row(lease.jobId, 1, embedding),
      row(lease.jobId, 1, extraction),
    ];
    expect(await ledger(fixture)).toEqual(firstAttempt);
    expect(await fixture.job(lease.jobId)).toMatchObject({
      state: "queued",
      attempt: 1,
    });

    // The worker retries a fail whose answer it lost: the lease is gone, so nothing is added.
    expect(await fail(fixture, lease, failure)).toEqual(lost);
    expect(await ledger(fixture)).toEqual(firstAttempt);

    const retried = await claimAgain(fixture, lease.jobId);
    const again = usage("extract_window", 3);
    expect(
      await fail(fixture, retried, {
        retryable: false,
        errorCode: "invalid_output",
        usage: [again],
      }),
    ).toEqual(ok);
    expect(await ledger(fixture)).toEqual([
      ...firstAttempt,
      row(lease.jobId, 2, again),
    ]);
    expect(await fixture.job(lease.jobId)).toMatchObject({
      state: "failed_final",
      attempt: 2,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a fail without paid calls fails the job alone, and one after the lease was lost writes nothing", async () => {
  const fixture = await makeCommitFixture();
  try {
    const absent = await fixture.leasedWindow(first);
    // One total per task: a list naming a task twice is malformed.
    expect(
      FailJob({
        leaseGeneration: absent.leaseGeneration,
        retryable: true,
        errorCode: "worker_error",
        usage: [usage("embed", 1), usage("embed", 2)],
      }),
    ).toBeInstanceOf(ArkErrors);
    expect(
      await fail(fixture, absent, {
        retryable: false,
        errorCode: "device_absent",
        usage: [],
      }),
    ).toEqual(ok);
    expect(await fixture.job(absent.jobId)).toMatchObject({
      state: "failed_final",
    });

    const late = await fixture.leasedWindow(second);
    fixture.clock.advance(700_000);
    expect(
      await fail(fixture, late, {
        retryable: true,
        errorCode: "device_disconnected",
        usage: [usage("extract_window", 7)],
      }),
    ).toEqual(lost);
    expect(await fixture.job(late.jobId)).toMatchObject({ state: "leased" });
    expect(await ledger(fixture)).toEqual([]);
  } finally {
    await fixture.cleanup();
  }
});

/** A history run over both windows, its one job, and the run's cost as history status reports it. */
async function historyJob(fixture: CommitFixture) {
  await fixture.historyRun("run-1", [first, second]);
  const enqueued = await fixture.jobs.enqueue(
    {
      kind: "history",
      idempotencyKey: "history-1",
      priority: 1,
      payload: {
        tenantId: TENANT,
        chatKey: CHAT,
        historyRunId: "run-1",
        fromWindow: 0,
        throughWindow: 1,
        uploadLockGeneration: 1,
      },
    },
    new AbortController().signal,
  );
  if (enqueued.kind !== "enqueued") throw new Error("History not enqueued");
  const status = createHistoryStatusQueries(fixture.control, TEST_ORDER);
  const cost = async () => {
    const [run] = (
      await status.status({ tenantId: TENANT, chatKey: CHAT, limit: 1 })
    ).runs;
    return { micros: run!.costMicros, known: run!.costKnown };
  };
  return { enqueued, cost };
}

test("a history job's failed attempt counts once in its run's cost, beside its commits and the retry's", async () => {
  const fixture = await makeCommitFixture();
  try {
    const { enqueued, cost } = await historyJob(fixture);
    const lease = await fixture.claim(enqueued.jobId);
    const one = fakeExtraction(first, windowSources(first), "one");
    const committed = one.usage[0]!;
    expect(
      await fixture.commit(
        lease,
        commitRequest(first, lease, {
          ...one,
          progress: {
            windowsTotal: 2,
            windowsCommitted: 1,
            messagesProcessed: 4,
            lastWindowRef: "0",
          },
        }),
      ),
    ).toEqual({ kind: "committed" });
    expect(await cost()).toEqual({ micros: committed.costMicros, known: true });

    // The second window's extraction was paid for, then failed: the fail resends the running total.
    const running = {
      ...committed,
      inputTokens: committed.inputTokens + 70,
      costMicros: committed.costMicros + 5,
    };
    expect(
      await fail(fixture, lease, {
        retryable: true,
        errorCode: "llm_unavailable",
        usage: [running],
      }),
    ).toEqual(ok);
    expect(await ledger(fixture)).toEqual([row(lease.jobId, 1, running)]);
    expect(await cost()).toEqual({ micros: running.costMicros, known: true });

    // The retry resumes after the checkpoint and commits the second window under attempt 2.
    const retried = await claimAgain(fixture, enqueued.jobId);
    const two = fakeExtraction(second, windowSources(second), "two");
    expect(
      await fixture.commit(retried, commitRequest(second, retried, two)),
    ).toEqual({ kind: "committed" });
    expect(await fixture.job(enqueued.jobId)).toMatchObject({
      state: "succeeded",
      attempt: 2,
    });
    expect(await cost()).toEqual({
      micros: running.costMicros + two.usage[0]!.costMicros,
      known: true,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a history run's cost keeps the reserved cost of a call whose usage is unknown, and says the cost is not known", async () => {
  const fixture = await makeCommitFixture();
  try {
    const { enqueued, cost } = await historyJob(fixture);
    const lease = await fixture.claim(enqueued.jobId);
    expect(await cost()).toEqual({ micros: 0, known: true });
    // Two embedding calls returned their usage; a third timed out after it was sent.
    const extraction = usage("extract_window", 7);
    const embedding = usage("embed", 2, {
      usageKnown: false,
      reservedCostMicros: 40,
    });
    expect(
      await fail(fixture, lease, {
        retryable: true,
        errorCode: "llm_unavailable",
        usage: [extraction, embedding],
      }),
    ).toEqual(ok);
    expect(await ledger(fixture)).toEqual([
      row(lease.jobId, 1, embedding),
      row(lease.jobId, 1, extraction),
    ]);
    expect(await cost()).toEqual({ micros: 7 + 2 + 40, known: false });
  } finally {
    await fixture.cleanup();
  }
});
