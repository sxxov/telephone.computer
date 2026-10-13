import type { ClaimJobResult } from "@common/contracts/http/internal/jobs";
import type { Embedder } from "@server/common/llm/gateway";
import type { ApiClient } from "./adapters/api-client";
import type { ContextCalls } from "./context-calls";
import { commitStep, type WindowResults } from "./pipeline/commit";
import { embedStep } from "./pipeline/embed";
import type { AdmittedWindow, Rejection } from "./validate-window";

export type ClaimedJob = Extract<ClaimJobResult, { kind: "claimed" }>;
export type Admitted = { kind: "admitted"; window: AdmittedWindow } | Rejection;

/** What a window job's steps share. Content stays in this object, in memory, for the job's life. */
export type WindowState = {
  readonly job: ClaimedJob;
  /** The device context tools; extraction and suggestion steps hand them to the gateway. */
  readonly context: ContextCalls;
  window: AdmittedWindow | undefined;
  /** Derived results for the commit, set by the steps that produce them. */
  results: WindowResults | undefined;
  /** Set once the API committed (or had already committed) the results; that ended the job. */
  committed: boolean;
};
type StepOutcome =
  | { kind: "ok" }
  /** The step had nothing to do (a commit without results); the device gets no progress for it. */
  | { kind: "skipped" }
  | { kind: "rejected"; code: Rejection["code"] }
  | { kind: "lost" };
export type PipelineStep = {
  readonly name: string;
  run(state: wr<WindowState>, signal: AbortSignal): Promise<StepOutcome>;
};
/** The steps one job runs; `main.ts` passes `windowSteps`, a test entrypoint its own. */
export type StepFactory = (
  admitted: Promise<Admitted>,
  api: r<ApiClient>,
) => readonly PipelineStep[];
export type PipelineResult =
  | {
      kind: "done";
      summary: { processedCount: number };
      /** Whether a commit ended the job; otherwise the worker completes it. */
      committed: boolean;
    }
  | Exclude<StepOutcome, { kind: "ok" | "skipped" }>;

/** Validation: waits for the streamed window to be admitted whole (count and digest). */
function validateStep(admitted: Promise<Admitted>): PipelineStep {
  return {
    name: "validate",
    async run(state, signal) {
      signal.throwIfAborted();
      const result = await admitted;
      if (result.kind === "rejected") return result;
      state.window = result.window;
      return { kind: "ok" };
    },
  };
}

/**
 * The ordered steps of a window job: validation, the steps that produce
 * results (extraction and replyability arrive in P2-05 and P2-06), embedding
 * the new memories, then the commit. A pipeline that produced no results has
 * nothing to commit, and the job is completed instead.
 */
export function windowSteps(
  admitted: Promise<Admitted>,
  api: r<ApiClient>,
  produce: readonly PipelineStep[] = [],
  embedder?: r<Embedder>,
): readonly PipelineStep[] {
  return [
    validateStep(admitted),
    ...produce,
    ...(embedder === undefined ? [] : [embedStep(embedder)]),
    commitStep(api),
  ];
}

/** Runs the steps in order; the result is the content-free summary the job ends with. */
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
  return {
    kind: "done",
    summary: { processedCount: state.window?.events.length ?? 0 },
    committed: state.committed,
  };
}
