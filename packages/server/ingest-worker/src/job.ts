import type { JobErrorCode } from "@common/contracts/http/internal/jobs";
import type { WorkerErrorCode } from "@common/contracts/ws/job-stream";
import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { ApiClient } from "./adapters/api-client";
import type { WorkerEnv } from "./env";
import { WINDOW_BUFFER_BYTES } from "./limits";
import {
  runPipeline,
  type ClaimedJob,
  type PipelineResult,
  type StepFactory,
  type WindowState,
} from "./pipeline";
import { startHeartbeat } from "./schedulers/heartbeat";
import { createWindowSession } from "./session";
import { openJobStream, type JobStream } from "./stream";

/** Process exit codes: the job is done, failed, or its lease was lost. */
export const EXIT = { done: 0, failed: 1, lost: 2 } as const;
type ExitCode = (typeof EXIT)[keyof typeof EXIT];

type Outcome =
  | Extract<PipelineResult, { kind: "done" }>
  | {
      kind: "failed";
      code: JobErrorCode;
      retryable: boolean;
      /** The error frame the device gets, when it caused or can see the failure. */
      frame?: WorkerErrorCode;
    }
  | { kind: "lost" };
type JobOptions = {
  env: Pick<WorkerEnv, "JOB_ID" | "HOST" | "PORT">;
  api: ApiClient;
  logger: ReturnType<typeof createLogger>;
  /** Aborted when the platform stops the worker (SIGTERM). */
  stopped: AbortSignal;
  /** The job's pipeline; `main.ts` passes the production steps. */
  steps: StepFactory;
};
type Settle = (outcome: r<Outcome>) => void;
type Handlers = {
  onConnect?: (deviceId: string) => void;
  onMessage?: (message: string | r<Uint8Array>) => void;
  onDisconnect?: () => void;
};

function failure(
  code: JobErrorCode,
  retryable: boolean,
  frame?: WorkerErrorCode,
): Outcome {
  return { kind: "failed", code, retryable, ...(frame ? { frame } : {}) };
}

async function finish(
  options: r<JobOptions>,
  job: r<ClaimedJob>,
  stream: JobStream,
  outcome: r<Outcome>,
): Promise<ExitCode> {
  const { api } = options;
  const signal = new AbortController().signal;
  if (outcome.kind === "lost") {
    stream.send({ kind: "error", code: "lease_lost" });
    return EXIT.lost;
  }
  if (outcome.kind === "done") {
    // A commit already ended the job; only a pipeline without results completes it here.
    const result = outcome.committed
      ? { kind: "ok" as const }
      : await api.complete(job.leaseGeneration, outcome.summary, signal);
    if (result.kind === "lost") {
      stream.send({ kind: "error", code: "lease_lost" });
      return EXIT.lost;
    }
    stream.send({ kind: "done", summary: outcome.summary });
    stream.close(1000);
    return EXIT.done;
  }
  if (outcome.frame !== undefined)
    stream.send({ kind: "error", code: outcome.frame });
  const result = await api.fail(
    job.leaseGeneration,
    { retryable: outcome.retryable, errorCode: outcome.code },
    signal,
  );
  return result.kind === "lost" ? EXIT.lost : EXIT.failed;
}

/** Routes the device's socket events into the session; reports whether a device ever connected. */
function wireDevice(
  handlers: wr<Handlers>,
  session: ReturnType<typeof createWindowSession>,
  stream: JobStream,
  jobId: string,
  logger: r<ReturnType<typeof createLogger>>,
  settle: Settle,
) {
  const device = { connected: false };
  handlers.onMessage = (message) => {
    try {
      session.receive(message);
    } catch (error) {
      // Admission threw on a frame it should only accept or reject: fail the job, keep the cause.
      logger.error("worker.frame_failed", errorFields(error));
      settle(failure("worker_error", true, "worker_error"));
    }
  };
  // A device that leaves before the job ends may stream again on a retry.
  handlers.onDisconnect = () => settle(failure("device_disconnected", true));
  handlers.onConnect = (deviceId) => {
    device.connected = true;
    logger.info("worker.device_connected", { jobId, deviceId });
    stream.send({ kind: "ready" });
  };
  return device;
}

/** Runs a claimed window job until it is done, fails or loses its lease. */
async function runWindow(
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
  const session = createWindowSession(
    job.window,
    WINDOW_BUFFER_BYTES,
    (frame) => stream.send(frame),
    logger,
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
    // A window job has one window, so it ends after it anyway (P2-08 adds history yields).
    onYield: () => logger.info("worker.yield_requested", { jobId: job.job.id }),
    signal: work,
    logger,
  });
  AbortSignal.timeout(job.deviceConnectTimeoutMs).addEventListener(
    "abort",
    () => {
      if (!device.connected) settle(failure("device_absent", false));
    },
    { once: true },
  );
  options.stopped.addEventListener(
    "abort",
    () => settle(failure("worker_stopped", true, "worker_error")),
    { once: true },
  );
  const state: wr<WindowState> = {
    job,
    context: session.context,
    window: undefined,
    results: undefined,
    committed: false,
  };
  void runPipeline(
    options.steps(session.admitted, api),
    state,
    work,
    (step, count) => stream.send({ kind: "progress", step, count }),
  ).then(
    (result) =>
      settle(
        result.kind === "rejected"
          ? failure(result.code, false, result.code)
          : result,
      ),
    (error: unknown) => {
      if (work.aborted) return;
      logger.error("worker.pipeline_failed", errorFields(error));
      settle(failure("worker_error", true, "worker_error"));
    },
  );
  stream.accept();
  try {
    return await settled.promise;
  } finally {
    await heartbeat.stop();
    session.clear();
  }
}

/**
 * The worker's one job: listen, claim with the capability, take one device,
 * run the pipeline, then report done or failed. Returns the exit code.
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
    const outcome = await runWindow(
      options,
      claim,
      stream,
      handlers,
      work.signal,
    );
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
