import type {
  ClaimJobResult,
  HistoryProgress,
  JobErrorCode,
  WindowDescriptor,
} from "@common/contracts/http/internal/jobs";
import type { ExtractionCounts } from "@common/contracts/memory";
import type { createLlmGateway, Embedder } from "@server/common/llm/gateway";
import type { ApiClient } from "./adapters/api-client";
import type { ContextCalls } from "./context-calls";
import {
  commitStep,
  type UsageTotal,
  type WindowResults,
} from "./pipeline/commit";
import { embedStep } from "./pipeline/embed";
import type { MediaText } from "./pipeline/media";
import type { Admitted } from "./session";
import type { AdmittedWindow, Rejection } from "./validate-window";

export type ClaimedJob = Extract<ClaimJobResult, { kind: "claimed" }>;
export type { Admitted } from "./session";

/** What one window's steps share. Content stays in this object, in memory, for the window's life. */
export type WindowState = {
  readonly job: r<ClaimedJob>;
  /** The device context tools; extraction and suggestion steps hand them to the gateway. */
  readonly context: ContextCalls;
  /** The window being processed: the job's window, or the history job's current one. */
  readonly ref: WindowDescriptor;
  /** A history job's checkpoint once this window is committed; the commit carries it. */
  readonly progress?: HistoryProgress;
  /**
   * The attempt's usage so far: every step adds each model call's usage here
   * as the call returns, so a failure reports it; the commit sends the running
   * totals (with any usage still in `results`) and stores them back here.
   */
  usage: readonly UsageTotal[];
  window: AdmittedWindow | undefined;
  /** Text the media step derived from the window's attachments, by message event id. */
  mediaText?: ReadonlyMap<string, MediaText>;
  /** Derived results for the commit, set by the steps that produce them. */
  results: WindowResults | undefined;
  /**
   * Set when the results were final before the producing steps ran: the
   * owner's tenant already held every message of the window (M3b), so the
   * steps that call a model are skipped and only the commit runs.
   */
  settled?: boolean;
  /** Set once the API committed (or had already committed) the results. */
  committed: boolean;
};
type StepOutcome =
  | { kind: "ok" }
  /** The step had nothing to do (a commit without results); the device gets no progress for it. */
  | { kind: "skipped" }
  | { kind: "rejected"; code: Rejection["code"] }
  /** The device could not supply a history window; the job records it and goes on. */
  | { kind: "unavailable" }
  /** A model call failed; the job fails with this code, as retryable or not. */
  | { kind: "failed"; code: JobErrorCode; retryable: boolean }
  | { kind: "lost" };
export type PipelineStep = {
  readonly name: string;
  run(state: wr<WindowState>, signal: AbortSignal): Promise<StepOutcome>;
};
/** The LLM gateway the process built from its environment. */
export type Llm = ReturnType<typeof createLlmGateway>;
/** The steps one window runs; `main.ts` passes `windowSteps`, a test entrypoint its own. */
export type StepFactory = (
  admitted: Promise<Admitted>,
  api: r<ApiClient>,
  llm: Llm,
) => readonly PipelineStep[];
export type PipelineResult =
  | {
      kind: "done";
      summary: { processedCount: number };
      /** Whether a commit settled the window; a window job it also ended. */
      committed: boolean;
      /** What the window's extraction left out, when it ran. */
      extraction?: ExtractionCounts;
    }
  | Exclude<StepOutcome, { kind: "ok" | "skipped" }>;

/** `promise`, or the abort's reason once `signal` aborts first. */
async function unlessAborted<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  signal.throwIfAborted();
  const aborted = Promise.withResolvers<never>();
  const abort = () => aborted.reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  try {
    return await Promise.race([promise, aborted.promise]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

/**
 * Validation: waits for the streamed window to be admitted whole (count and
 * digest), or for the job to stop waiting.
 */
function validateStep(admitted: Promise<Admitted>): PipelineStep {
  return {
    name: "validate",
    async run(state, signal) {
      const result = await unlessAborted(admitted, signal);
      if (result.kind !== "admitted") return result;
      state.window = result.window;
      return { kind: "ok" };
    },
  };
}

/** `step`, skipped once an earlier step settled the window's results. */
function unlessSettled(step: PipelineStep): PipelineStep {
  return {
    name: step.name,
    run: (state, signal) =>
      state.settled === true
        ? Promise.resolve({ kind: "skipped" })
        : step.run(state, signal),
  };
}

/**
 * `step`, skipped for a window that carries a remember request (P3-18). Such
 * a window holds one message and a few before it, which earlier windows
 * already processed, so it never checks for an upload by another device,
 * classifies replyability or generates suggestions: it only extracts.
 */
export function unlessRemember(step: PipelineStep): PipelineStep {
  return {
    name: step.name,
    run: (state, signal) =>
      state.job.remember === undefined
        ? step.run(state, signal)
        : Promise.resolve({ kind: "skipped" }),
  };
}

/**
 * The ordered steps of one window: validation, the steps that produce
 * results (media normalization, P2-11; extraction, P2-05; replyability
 * arrives in P2-06), embedding
 * the new memories, then the commit. A pipeline that produced no results has
 * nothing to commit; a window job is then completed instead, and a history
 * job checkpoints past it. A producing step that settles the results (M3b)
 * skips the producing steps after it.
 */
export function windowSteps(
  admitted: Promise<Admitted>,
  api: r<ApiClient>,
  produce: readonly PipelineStep[] = [],
  embedder?: r<Embedder>,
): readonly PipelineStep[] {
  return [
    validateStep(admitted),
    ...produce.map(unlessSettled),
    ...(embedder === undefined ? [] : [embedStep(embedder)]),
    commitStep(api),
  ];
}

/** Runs the steps in order; the result is the content-free summary the window ends with. */
export async function runPipeline(
  steps: readonly PipelineStep[],
  state: wr<WindowState>,
  signal: AbortSignal,
  onStep: (step: string, count: number) => void,
): Promise<PipelineResult> {
  for (const step of steps) {
    signal.throwIfAborted();
    const outcome = await step.run(state, signal);
    if (outcome.kind === "skipped") continue;
    if (outcome.kind !== "ok") return outcome;
    onStep(step.name, state.window?.events.length ?? 0);
  }
  const extraction = state.results?.extraction;
  return {
    kind: "done",
    summary: { processedCount: state.window?.events.length ?? 0 },
    committed: state.committed,
    ...(extraction === undefined ? {} : { extraction }),
  };
}
