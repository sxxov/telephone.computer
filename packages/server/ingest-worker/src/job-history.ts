import type {
  HistoryProgress,
  HistoryWindowRef,
} from "@common/contracts/http/internal/jobs";
import type { ExtractionCounts } from "@common/contracts/memory";
import { addRejections } from "@server/common/memory/extract-results";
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
import { runPipeline, type ClaimedJob, type WindowState } from "./pipeline";
import type { UsageTotal } from "./pipeline/commit";
import { attemptUsage } from "./pipeline/usage";
import { startHeartbeat } from "./schedulers/heartbeat";
import { createJobSession, type JobSession } from "./session";
import type { JobStream } from "./stream";

type ClaimedHistory = NonNullable<ClaimedJob["history"]>;
/** What the job has done so far in this lease: counts from the checkpoint on, and the attempt's usage. */
type Done = {
  committed: number;
  messages: number;
  usage: readonly UsageTotal[];
  /** What the lease's committed windows' extraction left out. */
  counts: ExtractionCounts;
};
type Loop = {
  options: r<JobOptions>;
  job: r<ClaimedJob>;
  history: r<ClaimedHistory>;
  device: { request: ReturnType<typeof wireDevice>["request"] };
  /** Whether a heartbeat answered `yield` (a live window waits, or the run was paused or cancelled). */
  yieldRequested: () => boolean;
  /** Called with each window's state as it starts, so a failure can report the attempt's usage. */
  onWindow: (state: r<WindowState>) => void;
  work: AbortSignal;
};
type Step = { kind: "next"; done: Done } | { kind: "end"; outcome: Outcome };

/** Where a retry resumes: after the checkpoint's window, or at the job's first window. */
function resumeAt(history: r<ClaimedHistory>) {
  const progress = history.progress;
  if (progress === undefined)
    return {
      start: 0,
      done: { committed: 0, messages: 0, usage: [], counts: NO_COUNTS },
    };
  const last = history.windows.findIndex(
    (window) => String(window.index) === progress.lastWindowRef,
  );
  return {
    start: last + 1,
    done: {
      committed: progress.windowsCommitted,
      messages: progress.messagesProcessed,
      usage: [],
      counts: NO_COUNTS,
    },
  };
}

const NO_COUNTS: ExtractionCounts = {
  mediaSkipped: 0,
  textTruncated: 0,
  rejected: {},
};

function addCounts(
  left: r<ExtractionCounts>,
  right: r<ExtractionCounts> | undefined,
): ExtractionCounts {
  if (right === undefined) return left;
  return {
    mediaSkipped: left.mediaSkipped + right.mediaSkipped,
    textTruncated: left.textTruncated + right.textTruncated,
    rejected: addRejections(left.rejected, right.rejected),
  };
}

function progressAfter(
  loop: r<Loop>,
  window: r<HistoryWindowRef>,
  counts: r<{ committed: number; messages: number }>,
): HistoryProgress {
  return {
    windowsTotal: loop.history.windows.length,
    windowsCommitted: counts.committed,
    messagesProcessed: counts.messages,
    lastWindowRef: String(window.index),
  };
}

/**
 * One window: ask the device for it, run the pipeline, and checkpoint past
 * it. A committed window's commit carries the checkpoint; a window the device
 * no longer has, or one without results, gets a checkpoint of its own.
 */
async function historyWindow(
  loop: r<Loop>,
  session: JobSession,
  stream: JobStream,
  window: r<HistoryWindowRef>,
  done: r<Done>,
): Promise<Step> {
  const { options, job, history } = loop;
  const { index, ...range } = window;
  const ref = { chatKey: history.chatKey, ...range };
  const admitted = session.expect(ref, true);
  loop.device.request({ kind: "next_window", windowIndex: index, ...range });
  const state: wr<WindowState> = {
    job,
    context: session.context,
    ref,
    progress: progressAfter(loop, window, {
      committed: done.committed + 1,
      messages: done.messages + window.messageCount,
    }),
    usage: done.usage,
    window: undefined,
    results: undefined,
    committed: false,
  };
  loop.onWindow(state);
  const result = await runPipeline(
    options.steps(admitted, options.api, options.llm),
    state,
    loop.work,
    (step, count) => stream.send({ kind: "progress", step, count }),
  );
  if (result.kind === "rejected")
    return { kind: "end", outcome: failure(result.code, false, result.code) };
  if (result.kind === "failed")
    return { kind: "end", outcome: failure(result.code, result.retryable) };
  if (result.kind === "lost") return { kind: "end", outcome: result };
  if (result.kind === "done" && state.committed)
    return {
      kind: "next",
      done: {
        committed: done.committed + 1,
        messages: done.messages + window.messageCount,
        usage: state.usage,
        counts: addCounts(done.counts, result.extraction),
      },
    };
  const answer = await options.api.checkpoint(
    job.leaseGeneration,
    progressAfter(loop, window, done),
    loop.work,
    result.kind === "unavailable" ? index : undefined,
  );
  if (answer.kind === "lost") return { kind: "end", outcome: answer };
  return { kind: "next", done: { ...done, usage: state.usage } };
}

/**
 * The job's windows in order from its checkpoint. Between windows it stops
 * and yields when a heartbeat asked, or once its time budget is spent; after
 * the last window it is done.
 */
async function historyLoop(
  loop: r<Loop>,
  session: JobSession,
  stream: JobStream,
): Promise<Outcome> {
  const started = performance.now();
  const resume = resumeAt(loop.history);
  let done: r<Done> = resume.done;
  for (const window of loop.history.windows.slice(resume.start)) {
    if (
      loop.yieldRequested() ||
      performance.now() - started >= loop.options.historyTimeBudgetMs
    )
      return { kind: "yielded" };
    const step = await historyWindow(loop, session, stream, window, done);
    if (step.kind === "end") return step.outcome;
    done = step.done;
  }
  return {
    kind: "done",
    summary: { processedCount: done.messages, ...done.counts },
    committed: false,
  };
}

/**
 * Runs a claimed history job: its windows, one at a time from its
 * checkpoint, until it is done, yields, fails or loses its lease.
 */
export async function runHistory(
  options: r<JobOptions>,
  job: r<ClaimedJob>,
  stream: JobStream,
  handlers: wr<Handlers>,
  work: AbortSignal,
): Promise<Outcome> {
  const { api, logger } = options;
  if (job.history === undefined) return failure("unsupported_kind", false);
  const settled = Promise.withResolvers<Outcome>();
  const settle: Settle = (outcome) => settled.resolve(outcome);
  const session = createJobSession(
    WINDOW_BUFFER_BYTES,
    (frame) => stream.send(frame),
    logger,
    attachmentPolicy(options),
  );
  const device = wireDevice(
    handlers,
    session,
    stream,
    job.job.id,
    logger,
    settle,
  );
  const asked = { yield: false };
  const heartbeat = startHeartbeat({
    intervalMs: Math.max(1, Math.floor(job.leaseMs / 3)),
    beat: async (signal) =>
      (await api.heartbeat(job.leaseGeneration, signal)).kind,
    onLost: () => settle({ kind: "lost" }),
    onYield: () => {
      if (!asked.yield)
        logger.info("worker.yield_requested", { jobId: job.job.id });
      asked.yield = true;
    },
    signal: work,
    logger,
  });
  watchJob(options, job, device, settle);
  // Aborted when the job fails from outside its steps, so a model call in flight returns with its usage.
  const steps = new AbortController();
  const signal = AbortSignal.any([work, steps.signal]);
  let current: r<WindowState> | undefined;
  const done = historyLoop(
    {
      options,
      job,
      history: job.history,
      device,
      yieldRequested: () => asked.yield,
      onWindow: (state) => {
        current = state;
      },
      work: signal,
    },
    session,
    stream,
  ).then(settle, (error: unknown) => {
    if (signal.aborted) return;
    logger.error("worker.pipeline_failed", errorFields(error));
    settle(failure("worker_error", true, "worker_error"));
  });
  stream.accept();
  try {
    return await withAttemptUsage(
      options,
      await settled.promise,
      () => {
        steps.abort();
        return done;
      },
      // Each window starts from the committed windows' totals, so the latest holds the attempt's.
      () => (current === undefined ? [] : attemptUsage(current)),
    );
  } finally {
    await heartbeat.stop();
    session.clear();
  }
}
