import { runHistory } from "./job-history";
import { runRefine } from "./job-refine";
import { runSuggest } from "./job-suggest";
import type { Handlers, JobOptions, Outcome } from "./job-shared";
import { runWindow } from "./job-window";
import type { ClaimedJob } from "./pipeline";
import { openJobStream, type JobStream } from "./stream";

export type { JobOptions } from "./job-shared";

/** Process exit codes: the job is done (or put back to wait), failed, or its lease was lost. */
export const EXIT = { done: 0, failed: 1, lost: 2 } as const;
type ExitCode = (typeof EXIT)[keyof typeof EXIT];

// A history job requeued from its checkpoint, or a job held for OpenAI's spend limit, closes the device's socket
// with "try again later".
const REQUEUED_CLOSE_CODE = 1013;

async function finish(
  options: r<JobOptions>,
  job: r<ClaimedJob>,
  stream: JobStream,
  outcome: r<Outcome>,
): Promise<ExitCode> {
  const { api } = options;
  const signal = new AbortController().signal;
  if (outcome.kind === "failed") {
    if (outcome.frame !== undefined)
      stream.send({ kind: "error", code: outcome.frame });
    const result = await api.fail(
      job.leaseGeneration,
      {
        retryable: outcome.retryable,
        errorCode: outcome.code,
        usage: outcome.usage ?? [],
      },
      signal,
    );
    if (result.kind === "lost") return EXIT.lost;
    // OpenAI's spend limit is no failure of the job (C141, C143): the API put it back to run again after a
    // short delay, so the machine ends normally, as a history job requeued from its checkpoint does. The device
    // asks for a new ticket and is told when the job runs again.
    if (outcome.code !== "spend_limited") return EXIT.failed;
    stream.close(REQUEUED_CLOSE_CODE);
    return EXIT.done;
  }
  const result =
    outcome.kind === "lost"
      ? outcome
      : outcome.kind === "yielded"
        ? await api.yield(job.leaseGeneration, signal)
        : // A commit already ended a window job; anything else completes here.
          outcome.committed
          ? { kind: "ok" as const }
          : await api.complete(job.leaseGeneration, outcome.summary, signal);
  if (result.kind === "lost") {
    stream.send({ kind: "error", code: "lease_lost" });
    return EXIT.lost;
  }
  if (outcome.kind === "yielded") stream.close(REQUEUED_CLOSE_CODE);
  else if (outcome.kind === "done") {
    // The device sees the count only; extraction counts go to the job's summary.
    stream.send({
      kind: "done",
      summary: { processedCount: outcome.summary.processedCount },
    });
    stream.close(1000);
  }
  return EXIT.done;
}

/**
 * The worker's one job: listen, claim with the capability, take one device,
 * run the job's windows, then report done, yielded or failed. Returns the
 * exit code.
 */
export async function runJob(options: r<JobOptions>): Promise<ExitCode> {
  const { api, logger, env } = options;
  const work = new AbortController();
  const handlers: Handlers = {};
  const stream = openJobStream(
    { hostname: env.HOST, port: env.PORT, jobId: env.JOB_ID, logger },
    {
      redeem: (ticket) => api.redeemStreamTicket(ticket, work.signal),
      onConnect: (deviceId) => handlers.onConnect?.(deviceId),
      onMessage: (message) => handlers.onMessage?.(message),
      onDisconnect: () => handlers.onDisconnect?.(),
    },
  );
  try {
    const claim = await api.claim(work.signal);
    logger.info("worker.claimed", { jobId: env.JOB_ID, state: claim.kind });
    if (claim.kind !== "claimed") return EXIT.failed;
    const run =
      claim.job.kind === "history"
        ? runHistory
        : claim.job.kind === "suggest"
          ? runSuggest
          : claim.job.kind === "refine"
            ? runRefine
            : runWindow;
    const outcome = await run(options, claim, stream, handlers, work.signal);
    logger.info("worker.finished", {
      jobId: env.JOB_ID,
      state: outcome.kind,
      ...(outcome.kind === "failed" ? { code: outcome.code } : {}),
    });
    return await finish(options, claim, stream, outcome);
  } finally {
    work.abort();
    await stream.stop();
  }
}
