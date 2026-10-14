import {
  MAX_CONTEXT_CALL_BYTES,
  MAX_CONTEXT_CALL_MS,
  MAX_CONTEXT_RESULT_BYTES,
} from "@common/contracts/limits";
import type {
  AttachmentBegin,
  DeviceFrame,
  WorkerFrame,
} from "@common/contracts/ws/job-stream";
import type { DraftFrame } from "@common/contracts/ws/refine";
import type { createLogger } from "@server/common/platform/logger";
import type { AttachmentPolicy } from "./attachments";
import { createContextCalls } from "./context-calls";
import { CONTEXT_CALLS_PER_JOB } from "./limits";
import {
  createWindowAdmission,
  decodeDeviceFrame,
  type AdmittedWindow,
  type Rejection,
  type WindowExpectation,
} from "./validate-window";

/** A window's admission: the whole window, a rejection, or (history only) the device no longer has it. */
export type Admitted =
  | { kind: "admitted"; window: AdmittedWindow }
  | Rejection
  | { kind: "unavailable" };
/** A refine job's draft for the revision it was asked for, or why the job cannot take it. */
export type Drafted = { kind: "draft"; draft: r<DraftFrame> } | Rejection;
type ExpectedDraft = {
  draftRevision: number;
  result: ReturnType<typeof Promise.withResolvers<Drafted>>;
  settled: boolean;
};
type Expected = {
  admission: ReturnType<typeof createWindowAdmission>;
  result: ReturnType<typeof Promise.withResolvers<Admitted>>;
  allowUnavailable: boolean;
  /** Once the window is admitted or rejected, later frames change nothing. */
  settled: boolean;
};

const invalidFrame: Rejection = { kind: "rejected", code: "invalid_frame" };

/**
 * One job's device conversation. The job expects one window at a time (a
 * window job one, a history job each of its windows in turn): its frames and
 * its attachments' binary chunks go through that window's admission, acks
 * and context results come back, and the admitted window (or the first
 * rejection) resolves the expectation. Context calls share one budget
 * across the job's windows.
 */
class JobSession {
  readonly context;
  readonly #bufferBytes: number;
  readonly #send: (frame: r<WorkerFrame>) => void;
  readonly #logger: r<ReturnType<typeof createLogger>>;
  readonly #attachments: r<AttachmentPolicy> | undefined;
  #expected: Expected | undefined;
  /** A refine job's one draft (P3-07); other jobs never take one. */
  #draft: ExpectedDraft | undefined;
  /** A bad frame that arrived when no window was expected; the next expectation fails with it. */
  #stray: Rejection | undefined;

  constructor(
    bufferBytes: number,
    send: (frame: r<WorkerFrame>) => void,
    logger: r<ReturnType<typeof createLogger>>,
    attachments: r<AttachmentPolicy> | undefined,
  ) {
    this.#bufferBytes = bufferBytes;
    this.#send = send;
    this.#logger = logger;
    this.#attachments = attachments;
    this.context = createContextCalls(send, {
      callsPerJob: CONTEXT_CALLS_PER_JOB,
      callBytes: MAX_CONTEXT_CALL_BYTES,
      resultBytes: MAX_CONTEXT_RESULT_BYTES,
      callMs: MAX_CONTEXT_CALL_MS,
    });
  }

  /** Starts admitting `window`; the previous window's buffer is dropped. */
  expect(
    window: r<WindowExpectation>,
    allowUnavailable: boolean,
  ): Promise<Admitted> {
    this.#expected?.admission.clear();
    const result = Promise.withResolvers<Admitted>();
    this.#expected = {
      admission: createWindowAdmission(
        window,
        this.#bufferBytes,
        this.#attachments,
      ),
      result,
      allowUnavailable,
      settled: this.#stray !== undefined,
    };
    if (this.#stray !== undefined) result.resolve(this.#stray);
    return result.promise;
  }

  /**
   * Starts waiting for a refine job's one `draft` frame, which may come
   * before, between or after its window's frames. A draft for another
   * revision than `draftRevision` is rejected.
   */
  expectDraft(draftRevision: number): Promise<Drafted> {
    const result = Promise.withResolvers<Drafted>();
    this.#draft = { draftRevision, result, settled: false };
    return result.promise;
  }

  #takeDraft(frame: r<DraftFrame>): void {
    const draft = this.#draft;
    // Drafts belong to refine jobs; window and history jobs never take one.
    if (draft === undefined) {
      this.#settle(invalidFrame);
      return;
    }
    if (draft.settled) {
      // The job revises one draft; the device asks for a new job for another.
      this.#logger.warn("worker.draft_ignored", {});
      return;
    }
    draft.settled = true;
    draft.result.resolve(
      frame.draftRevision === draft.draftRevision
        ? { kind: "draft", draft: frame }
        : invalidFrame,
    );
  }

  #settle(result: r<Admitted>): void {
    const expected = this.#expected;
    if (expected === undefined) {
      if (result.kind === "rejected") this.#stray ??= result;
      return;
    }
    // A frame after the window settled must not delete the attachments its pipeline reads.
    if (expected.settled) return;
    expected.settled = true;
    if (result.kind !== "admitted") expected.admission.clear();
    expected.result.resolve(result);
  }

  receive(message: string | r<Uint8Array>): void {
    if (typeof message !== "string") {
      // A binary frame is a chunk of the open attachment.
      const result =
        this.#expected?.admission.attachmentChunk(message) ?? invalidFrame;
      if (result.kind === "rejected") this.#settle(result);
      return;
    }
    const decoded = decodeDeviceFrame(message);
    if (decoded.kind === "rejected") {
      this.#settle(decoded);
      return;
    }
    const expected = this.#expected;
    if (
      expected === undefined &&
      decoded.frame.kind !== "context_result" &&
      decoded.frame.kind !== "draft"
    ) {
      this.#settle(invalidFrame);
      return;
    }
    this.#frame(expected, decoded.frame, decoded.bytes);
  }

  #frame(
    expected: r<Expected> | undefined,
    frame: r<DeviceFrame>,
    bytes: number,
  ): void {
    switch (frame.kind) {
      case "context_result":
        if (!this.context.resolve(frame.callId, frame.result))
          this.#logger.warn("worker.context_result_unmatched", {});
        return;
      case "draft":
        this.#takeDraft(frame);
        return;
      case "window_begin": {
        const result = expected!.admission.begin(frame);
        if (result.kind === "rejected") this.#settle(result);
        return;
      }
      case "events": {
        const result = expected!.admission.events(
          frame.sourceMessageEvents,
          bytes,
        );
        if (result.kind === "rejected") this.#settle(result);
        else this.#send({ kind: "ack", throughSeq: result.throughSeq });
        return;
      }
      case "window_end":
        this.#end(expected!);
        return;
      case "window_unavailable":
        this.#settle(
          expected!.allowUnavailable ? { kind: "unavailable" } : invalidFrame,
        );
        return;
      case "attachment_begin":
        this.#attachmentBegin(expected!, frame);
        return;
      case "attachment_end": {
        const result = expected!.admission.attachmentEnd();
        if (result.kind === "rejected") this.#settle(result);
        return;
      }
    }
  }

  /** Opens an attachment; the device hears at once when the worker will not use it. */
  #attachmentBegin(expected: r<Expected>, frame: r<AttachmentBegin>): void {
    const result = expected.admission.attachmentBegin(frame);
    if (result.kind === "rejected") this.#settle(result);
    else if (result.kind === "skipped") {
      this.#logger.info("worker.attachment_skipped", { bytes: frame.bytes });
      this.#send({ kind: "attachment_skipped", eventId: frame.eventId });
    }
  }

  #end(expected: r<Expected>): void {
    const result = expected.admission.end();
    if (result.kind === "admitted")
      this.#logger.info("worker.window_admitted", {
        count: result.window.events.length,
        bytes: result.window.bytes,
      });
    this.#settle(result);
  }

  /** Drops every buffered event and the draft, and ends waiting context calls. */
  clear(): void {
    this.context.close();
    this.#expected?.admission.clear();
    this.#draft = undefined;
  }
}

/** A job's session; `attachments` says where kept attachments go and which are kept. */
export function createJobSession(
  bufferBytes: number,
  send: (frame: r<WorkerFrame>) => void,
  logger: r<ReturnType<typeof createLogger>>,
  attachments?: r<AttachmentPolicy>,
) {
  return new JobSession(bufferBytes, send, logger, attachments);
}
export type { JobSession };
