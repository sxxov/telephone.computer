import { errorFields } from "@server/common/platform/errors";
import {
  attachmentPolicy,
  failure,
  watchJob,
  wireDevice,
  withAttemptUsage,
  type Handlers,
  type JobOptions,
  type Outcome,
  type Settle,
} from "./job-shared";
import { WINDOW_BUFFER_BYTES } from "./limits";
import {
  runPipeline,
  type ClaimedJob,
  type PipelineResult,
  type WindowState,
} from "./pipeline";
import { attemptUsage } from "./pipeline/usage";
import { startHeartbeat } from "./schedulers/heartbeat";
import { createJobSession } from "./session";
import type { JobStream } from "./stream";

/** How a window job ends after its pipeline. */
function windowOutcome(result: r<PipelineResult>): Outcome {
  switch (result.kind) {
    case "rejected":
      return failure(result.code, false, result.code);
    case "unavailable":
      return failure("invalid_frame", false, "invalid_frame");
    case "failed":
      // The device enqueues the window again as it is now.
      return result.code === "source_changed"
        ? failure(result.code, result.retryable, "source_changed")
        : failure(result.code, result.retryable);
    case "lost":
      return result;
    case "done":
      return {
        kind: "done",
        summary: { ...result.summary, ...result.extraction },
        committed: result.committed,
      };
  }
}

/** Runs a claimed window job until it is done, fails or loses its lease. */
export async function runWindow(
  options: r<JobOptions>,
  job: r<ClaimedJob>,
  stream: JobStream,
  handlers: wr<Handlers>,
  work: AbortSignal,
): Promise<Outcome> {
  const { api, logger } = options;
  const settled = Promise.withResolvers<Outcome>();
  const settle: Settle = (outcome) => settled.resolve(outcome);
  if (job.window === undefined) return failure("unsupported_kind", false);
  const session = createJobSession(
    WINDOW_BUFFER_BYTES,
    (frame) => stream.send(frame),
    logger,
    attachmentPolicy(options),
  );
  const admitted = session.expect(job.window, false);
  const device = wireDevice(
    handlers,
    session,
    stream,
    job.job.id,
    logger,
    settle,
  );
  const heartbeat = startHeartbeat({
    intervalMs: Math.max(1, Math.floor(job.leaseMs / 3)),
    beat: async (signal) =>
      (await api.heartbeat(job.leaseGeneration, signal)).kind,
    onLost: () => settle({ kind: "lost" }),
    // A window job has one window, so it ends after it anyway.
    onYield: () => logger.info("worker.yield_requested", { jobId: job.job.id }),
    signal: work,
    logger,
  });
  watchJob(options, job, device, settle);
  // Aborted when the job fails from outside its steps, so a model call in flight returns with its usage.
  const steps = new AbortController();
  const signal = AbortSignal.any([work, steps.signal]);
  const state: wr<WindowState> = {
    job,
    context: session.context,
    ref: job.window,
    usage: [],
    window: undefined,
    results: undefined,
    committed: false,
  };
  const done = runPipeline(
    options.steps(admitted, api, options.llm),
    state,
    signal,
    (step, count) => stream.send({ kind: "progress", step, count }),
  ).then(
    (result) => settle(windowOutcome(result)),
    (error: unknown) => {
      if (signal.aborted) return;
      logger.error("worker.pipeline_failed", errorFields(error));
      settle(failure("worker_error", true, "worker_error"));
    },
  );
  stream.accept();
  try {
    return await withAttemptUsage(
      options,
      await settled.promise,
      () => {
        steps.abort();
        return done;
      },
      () => attemptUsage(state),
    );
  } finally {
    await heartbeat.stop();
    session.clear();
  }
}
