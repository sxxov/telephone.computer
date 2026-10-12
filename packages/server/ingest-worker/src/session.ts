import {
  MAX_CONTEXT_CALL_BYTES,
  MAX_CONTEXT_CALL_MS,
  MAX_CONTEXT_RESULT_BYTES,
} from "@common/contracts/limits";
import type { WindowDescriptor } from "@common/contracts/http/internal/jobs";
import type { WorkerFrame } from "@common/contracts/ws/job-stream";
import type { createLogger } from "@server/common/platform/logger";
import { createContextCalls } from "./context-calls";
import { CONTEXT_CALLS_PER_JOB } from "./limits";
import {
  createWindowAdmission,
  decodeDeviceFrame,
  type AdmittedWindow,
  type Rejection,
} from "./validate-window";

type Admitted = { kind: "admitted"; window: AdmittedWindow } | Rejection;

/**
 * One window job's device conversation: frames go through admission, acks
 * and context results come back, and the admitted window (or the first
 * rejection) resolves `admitted` for the pipeline.
 */
class WindowSession {
  readonly context;
  readonly #admission;
  readonly #admitted = Promise.withResolvers<Admitted>();
  readonly #send: (frame: r<WorkerFrame>) => void;
  readonly #logger: r<ReturnType<typeof createLogger>>;

  constructor(
    window: r<WindowDescriptor>,
    bufferBytes: number,
    send: (frame: r<WorkerFrame>) => void,
    logger: r<ReturnType<typeof createLogger>>,
  ) {
    this.#admission = createWindowAdmission(window, bufferBytes);
    this.#send = send;
    this.#logger = logger;
    this.context = createContextCalls(send, {
      callsPerJob: CONTEXT_CALLS_PER_JOB,
      callBytes: MAX_CONTEXT_CALL_BYTES,
      resultBytes: MAX_CONTEXT_RESULT_BYTES,
      callMs: MAX_CONTEXT_CALL_MS,
    });
  }

  get admitted(): Promise<Admitted> {
    return this.#admitted.promise;
  }

  receive(message: string | r<Uint8Array>): void {
    const decoded = decodeDeviceFrame(message);
    if (decoded.kind === "rejected") {
      this.#admitted.resolve(decoded);
      return;
    }
    const { frame } = decoded;
    switch (frame.kind) {
      case "window_begin": {
        const result = this.#admission.begin(frame);
        if (result.kind === "rejected") this.#admitted.resolve(result);
        return;
      }
      case "events": {
        const result = this.#admission.events(
          frame.sourceMessageEvents,
          decoded.bytes,
        );
        if (result.kind === "rejected") this.#admitted.resolve(result);
        else this.#send({ kind: "ack", throughSeq: result.throughSeq });
        return;
      }
      case "window_end": {
        const result = this.#admission.end();
        if (result.kind === "admitted")
          this.#logger.info("worker.window_admitted", {
            count: result.window.events.length,
            bytes: result.window.bytes,
          });
        this.#admitted.resolve(result);
        return;
      }
      case "context_result":
        if (!this.context.resolve(frame.callId, frame.result))
          this.#logger.warn("worker.context_result_unmatched", {});
        return;
      case "draft":
        // Drafts belong to refine jobs (P3-07); a window job never takes one.
        this.#admitted.resolve({ kind: "rejected", code: "invalid_frame" });
        return;
    }
  }

  /** Drops every buffered event and ends waiting context calls. */
  clear(): void {
    this.context.close();
    this.#admission.clear();
  }
}

export function createWindowSession(
  window: r<WindowDescriptor>,
  bufferBytes: number,
  send: (frame: r<WorkerFrame>) => void,
  logger: r<ReturnType<typeof createLogger>>,
) {
  return new WindowSession(window, bufferBytes, send, logger);
}
