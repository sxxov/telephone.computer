import type { TaskUsage } from "@common/contracts/http/internal/jobs";
import { errorFields } from "@server/common/platform/errors";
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
import { refineDraft } from "./pipeline/refine";
import { windowTargets, type GenerateRun } from "./pipeline/suggest";
import { addTaskUsage } from "./pipeline/usage";
import { startHeartbeat } from "./schedulers/heartbeat";
import { createJobSession, type Admitted, type Drafted } from "./session";
import type { JobStream } from "./stream";

type Usage = (typeof TaskUsage.infer)[];
type Target = NonNullable<ClaimedJob["refine"]>;
type Streamed = { admitted: Promise<Admitted>; drafted: Promise<Drafted> };

/** The streamed target: the window must end with it, after at most `SUGGEST_CONTEXT_MESSAGES` before it. */
function streamedTarget(admitted: r<Admitted>, target: r<Target>) {
  if (admitted.kind === "unavailable")
    return failure("invalid_frame", false, "invalid_frame");
  if (admitted.kind !== "admitted")
    return failure(admitted.code, false, admitted.code);
  const window = extractionWindow(admitted.window);
  const last = window.messages.at(-1);
  const [item] =
    last?.sourceMessageId === target.sourceMessageId
      ? windowTargets(window, new Set([target.sourceMessageId]), 1)
      : [];
  return item === undefined
    ? failure("invalid_window", false, "invalid_window")
    : { kind: "target" as const, item, processed: window.messages.length };
}

/**
 * The wand's revision: the device's target window and its draft for the
 * job's draft revision, the revised text, then the job's completion with the
 * attempt's usage; only a completed job sends the device `refined`.
 */
async function refine(
  run: r<GenerateRun>,
  streamed: r<Streamed>,
  target: r<Target>,
  usage: () => Usage,
  send: JobStream["send"],
): Promise<Outcome> {
  const found = streamedTarget(await streamed.admitted, target);
  if (found.kind !== "target") return found;
  const drafted = await streamed.drafted;
  if (drafted.kind !== "draft")
    return failure(drafted.code, false, drafted.code);
  const key = `${run.job.job.id}.${run.job.leaseGeneration}.refine`;
  const refined = await refineDraft(run, found.item, drafted.draft, key);
  if (refined.kind === "lost") return refined;
  if (refined.kind === "failed") return failure(refined.code, false);
  if (refined.kind === "skipped")
    return failure(
      refined.code === "invalid_output" ? "invalid_output" : "access_changed",
      false,
    );
  const summary = { processedCount: found.processed };
  const answer = await run.api.complete(
    run.job.leaseGeneration,
    summary,
    run.signal,
    usage(),
  );
  if (answer.kind === "lost") return answer;
  send({
    kind: "refined",
    draftRevision: target.draftRevision,
    text: refined.text,
  });
  return { kind: "done", summary, committed: true };
}

/** The job's model calls and API, adding each call's usage to the attempt's totals as it returns. */
function refineRun(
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
 * Runs a claimed `refine` job (P3-07, target §4.2): the requesting device
 * streams the target and the messages before it from its own chat, then the
 * draft and the instruction; the worker revises the draft with the group's
 * suggestion context and sends the revision to that device only. Nothing is
 * cached. Every failure is final: the device presses the wand again, since
 * only it holds the draft.
 */
export async function runRefine(
  options: r<JobOptions>,
  job: r<ClaimedJob>,
  stream: JobStream,
  handlers: wr<Handlers>,
  work: AbortSignal,
): Promise<Outcome> {
  const { api, logger } = options;
  const target = job.refine;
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
  const streamed: Streamed = {
    admitted: session.expect(
      { chatKey: target.chatKey, maxMessages: SUGGEST_CONTEXT_MESSAGES + 1 },
      false,
    ),
    drafted: session.expectDraft(target.draftRevision),
  };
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
  const { run, usage } = refineRun(options, job, tenantId, signal);
  const done = refine(run, streamed, target, usage, (frame) =>
    stream.send(frame),
  ).then(
    (outcome) => settle(outcome),
    (error: unknown) => {
      if (signal.aborted) return;
      logger.error("worker.refine_failed", errorFields(error));
      settle(failure("worker_error", false, "worker_error"));
    },
  );
  stream.accept();
  try {
    const outcome = await withAttemptUsage(
      options,
      await settled.promise,
      () => {
        steps.abort();
        return done;
      },
      usage,
    );
    return outcome.kind === "failed"
      ? { ...outcome, retryable: false }
      : outcome;
  } finally {
    await heartbeat.stop();
    session.clear();
  }
}
