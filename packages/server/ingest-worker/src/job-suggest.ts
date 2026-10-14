import type { TaskUsage } from "@common/contracts/http/internal/jobs";
import { errorFields } from "@server/common/platform/errors";
import type { ContextCalls } from "./context-calls";
import {
  failure,
  watchJob,
  wireDevice,
  withAttemptUsage,
  type Handlers,
  type JobOptions,
  type Outcome,
  type Settle,
} from "./job-shared";
import { SUGGEST_CONTEXT_MESSAGES, WINDOW_BUFFER_BYTES } from "./limits";
import type { ClaimedJob } from "./pipeline";
import { extractionWindow } from "./pipeline/extract-input";
import {
  generateOptions,
  targetVectors,
  windowTargets,
  type GenerateRun,
} from "./pipeline/suggest";
import { addTaskUsage } from "./pipeline/usage";
import { startHeartbeat } from "./schedulers/heartbeat";
import { createJobSession, type Admitted } from "./session";
import type { JobStream } from "./stream";

type Usage = (typeof TaskUsage.infer)[];
type Target = NonNullable<ClaimedJob["suggest"]>;

/**
 * The streamed target's options: the device's window must end with the
 * target message, after at most `SUGGEST_CONTEXT_MESSAGES` before it, and the
 * model may ask the device for earlier ones through `calls` (C32); the
 * options then go to the API with the attempt's usage, which caches them and
 * completes the job in one batch.
 */
async function suggest(
  base: r<GenerateRun>,
  admitted: Promise<Admitted>,
  target: r<Target>,
  usage: () => Usage,
  calls: ContextCalls,
): Promise<Outcome> {
  const result = await admitted;
  if (result.kind === "unavailable")
    return failure("invalid_frame", false, "invalid_frame");
  if (result.kind !== "admitted")
    return failure(result.code, false, result.code);
  const run: r<GenerateRun> = {
    ...base,
    context: { calls, scope: result.window.begin.contextScope },
  };
  const window = extractionWindow(result.window);
  const last = window.messages.at(-1);
  const [item] =
    last?.sourceMessageId === target.sourceMessageId
      ? windowTargets(window, new Set([target.sourceMessageId]), 1)
      : [];
  if (item === undefined)
    return failure("invalid_window", false, "invalid_window");
  const key = `${run.job.job.id}.${run.job.leaseGeneration}.suggest`;
  const vectors = await targetVectors(run, [item], key);
  if (vectors.kind === "failed")
    return failure(vectors.code, vectors.retryable);
  const generated = await generateOptions(
    run,
    item,
    vectors.vectors[0]!,
    `${key}.0`,
  );
  if (generated.kind === "lost") return generated;
  if (generated.kind === "failed")
    return failure(generated.code, generated.retryable);
  // Unusable output or lost access fails for good, which frees the target for the next read;
  // an access change mid-search is retried.
  if (generated.kind === "skipped")
    return generated.code === "invalid_output"
      ? failure("invalid_output", false)
      : failure("access_changed", generated.code === "access_changed");
  const answer = await run.api.suggestion(
    {
      ...generated.options,
      leaseGeneration: run.job.leaseGeneration,
      shortfall: generated.shortfall,
      usage: usage(),
    },
    run.signal,
  );
  if (answer.kind === "lost") return answer;
  return {
    kind: "done",
    summary: { processedCount: window.messages.length },
    committed: true,
  };
}

/** The job's generation run, with the attempt's usage totalled as each call returns. */
function generateRun(
  options: r<JobOptions>,
  job: r<ClaimedJob>,
  tenantId: string,
  signal: AbortSignal,
) {
  const totals: { usage: Usage } = { usage: [] };
  const run: GenerateRun = {
    llm: options.llm,
    api: options.api,
    job,
    tenantId,
    signal,
    addUsage: (task, model, usage) => {
      totals.usage = addTaskUsage(totals.usage, task, model, usage);
    },
  };
  return { run, usage: () => totals.usage };
}

/**
 * Runs a claimed `suggest` job (target §4.2): the requesting device streams
 * the target and the messages before it from its own chat and answers the
 * model's context calls for earlier ones, the worker generates the group's
 * options for it, and the API caches them. A device that does not connect in
 * time fails the job for good (`device_absent`), and the next read asks for a
 * new one.
 */
export async function runSuggest(
  options: r<JobOptions>,
  job: r<ClaimedJob>,
  stream: JobStream,
  handlers: wr<Handlers>,
  work: AbortSignal,
): Promise<Outcome> {
  const { api, logger } = options;
  const target = job.suggest;
  const tenantId = job.job.tenantId;
  if (target === undefined || tenantId === null)
    return failure("unsupported_kind", false);
  const settled = Promise.withResolvers<Outcome>();
  const settle: Settle = (outcome) => settled.resolve(outcome);
  const session = createJobSession(
    WINDOW_BUFFER_BYTES,
    (frame) => stream.send(frame),
    logger,
  );
  const admitted = session.expect(
    { chatKey: target.chatKey, maxMessages: SUGGEST_CONTEXT_MESSAGES + 1 },
    false,
  );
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
    onYield: () => logger.info("worker.yield_requested", { jobId: job.job.id }),
    signal: work,
    logger,
  });
  watchJob(options, job, device, settle);
  const steps = new AbortController();
  const signal = AbortSignal.any([work, steps.signal]);
  const { run, usage } = generateRun(options, job, tenantId, signal);
  const done = suggest(run, admitted, target, usage, session.context).then(
    (outcome) => settle(outcome),
    (error: unknown) => {
      if (signal.aborted) return;
      logger.error("worker.suggest_failed", errorFields(error));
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
      usage,
    );
  } finally {
    // Content-free: the device context calls the target's generation made (C32).
    logger.info("worker.context_calls", {
      jobId: job.job.id,
      count: session.context.used,
    });
    await heartbeat.stop();
    session.clear();
  }
}
