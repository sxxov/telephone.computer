import type {
  JobErrorCode,
  TaskUsage,
} from "@common/contracts/http/internal/jobs";
import type { RejectedMemories } from "@common/contracts/memory";
import type {
  WorkerErrorCode,
  WorkerFrame,
} from "@common/contracts/ws/job-stream";
import { runWithDeadline } from "@server/common/platform/deadline";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { ApiClient } from "./adapters/api-client";
import type { AttachmentPolicy } from "./attachments";
import type { WorkerEnv } from "./env";
import { FAIL_DRAIN_MS } from "./limits";
import type { ClaimedJob, Llm, StepFactory } from "./pipeline";
import { attachmentMaxBytes } from "./pipeline/media";
import type { JobSession } from "./session";
import type { JobStream } from "./stream";

/** A job's content-free summary: messages processed and what extraction left out. */
type Summary = {
  processedCount: number;
  mediaSkipped?: number;
  textTruncated?: number;
  rejected?: RejectedMemories;
};
/** How a claimed job ended: done, failed, lease lost, or (history) requeued from its checkpoint. */
export type Outcome =
  | {
      kind: "done";
      summary: Summary;
      /** Whether a commit already ended the job; otherwise the worker completes it. */
      committed: boolean;
    }
  | {
      kind: "failed";
      code: JobErrorCode;
      retryable: boolean;
      /** The error frame the device gets, when it caused or can see the failure. */
      frame?: WorkerErrorCode;
      /** The attempt's usage so far, which the `fail` records (target §6.1). */
      usage?: readonly r<typeof TaskUsage.infer>[];
    }
  | { kind: "lost" }
  | { kind: "yielded" };
export type JobOptions = {
  env: Pick<WorkerEnv, "JOB_ID" | "HOST" | "PORT" | "SCRATCH_DIR">;
  api: ApiClient;
  logger: ReturnType<typeof createLogger>;
  /** Aborted when the platform stops the worker (SIGTERM). */
  stopped: AbortSignal;
  /** One window's pipeline; `main.ts` passes the production steps. */
  steps: StepFactory;
  /** The model gateway the steps call, built from the worker's environment. */
  llm: Llm;
  /** A history job stops after the window that reaches this much run time. */
  historyTimeBudgetMs: number;
};
export type Settle = (outcome: r<Outcome>) => void;
export type Handlers = {
  onConnect?: (deviceId: string) => void;
  onMessage?: (message: string | r<Uint8Array>) => void;
  onDisconnect?: () => void;
};

/** Kept attachments go only to the job's scratch directory, which every exit clears (C103). */
export function attachmentPolicy(options: r<JobOptions>): AttachmentPolicy {
  return {
    scratchDir: options.env.SCRATCH_DIR,
    maxBytes: attachmentMaxBytes,
  };
}

export function failure(
  code: JobErrorCode,
  retryable: boolean,
  frame?: WorkerErrorCode,
): Outcome {
  return { kind: "failed", code, retryable, ...(frame ? { frame } : {}) };
}

/**
 * A failed job reports what its attempt paid for. When the failure came from
 * outside the steps (the device left, the platform stopped the worker), the
 * steps still running are aborted and given `FAIL_DRAIN_MS` to return, so a
 * model call in flight records its reserved cost before the `fail` is sent.
 */
export async function withAttemptUsage(
  options: r<JobOptions>,
  outcome: r<Outcome>,
  /** Aborts the steps still running; resolves once they have returned. */
  stopSteps: () => Promise<void>,
  usage: () => readonly r<typeof TaskUsage.infer>[],
): Promise<Outcome> {
  if (outcome.kind !== "failed") return outcome;
  try {
    await runWithDeadline(stopSteps, FAIL_DRAIN_MS);
  } catch (error) {
    if (!(error instanceof AppError && error.code === "deadline_exceeded"))
      throw error;
    // The steps' calls so far are counted; one still running past the bound is not.
    options.logger.warn("worker.fail_drain_timeout", {
      jobId: options.env.JOB_ID,
      durationMs: FAIL_DRAIN_MS,
    });
  }
  return { ...outcome, usage: usage() };
}

/**
 * Routes the device's socket events into the session. `request` sends a
 * frame now, or right after `ready` once the device connects.
 */
export function wireDevice(
  handlers: wr<Handlers>,
  session: JobSession,
  stream: JobStream,
  jobId: string,
  logger: r<ReturnType<typeof createLogger>>,
  settle: Settle,
) {
  const device: { connected: boolean; pending: r<WorkerFrame> | undefined } = {
    connected: false,
    pending: undefined,
  };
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
    if (device.pending !== undefined) stream.send(device.pending);
    device.pending = undefined;
  };
  return {
    get connected() {
      return device.connected;
    },
    request(frame: r<WorkerFrame>): void {
      if (device.connected) stream.send(frame);
      else device.pending = frame;
    },
  };
}

/**
 * Ends the job when no device connects in time, or when the platform stops
 * the worker. A history job's absent device is retryable: the run keeps its
 * checkpoint and the device streams the job again when it is back.
 */
export function watchJob(
  options: r<JobOptions>,
  job: r<ClaimedJob>,
  device: r<{ connected: boolean }>,
  settle: Settle,
): void {
  AbortSignal.timeout(job.deviceConnectTimeoutMs).addEventListener(
    "abort",
    () => {
      if (!device.connected)
        settle(failure("device_absent", job.job.kind === "history"));
    },
    { once: true },
  );
  options.stopped.addEventListener(
    "abort",
    () => settle(failure("worker_stopped", true, "worker_error")),
    { once: true },
  );
}
