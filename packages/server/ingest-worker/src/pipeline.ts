import type { ClaimJobResult } from "@common/contracts/http/internal/jobs";
import type { ContextCalls } from "./context-calls";
import type { AdmittedWindow, Rejection } from "./validate-window";

export type ClaimedJob = Extract<ClaimJobResult, { kind: "claimed" }>;

/** What a window job's steps share. Content stays in this object, in memory, for the job's life. */
export type WindowState = {
  readonly job: ClaimedJob;
  /** The device context tools; extraction and suggestion steps hand them to the gateway. */
  readonly context: ContextCalls;
  window: AdmittedWindow | undefined;
};
type StepOutcome =
  { kind: "ok" } | { kind: "rejected"; code: Rejection["code"] };
export type PipelineStep = {
  readonly name: string;
  run(state: wr<WindowState>, signal: AbortSignal): Promise<StepOutcome>;
};
export type PipelineResult =
  | { kind: "done"; summary: { processedCount: number } }
  | Extract<StepOutcome, { kind: "rejected" }>;

/** Validation: waits for the streamed window to be admitted whole (count and digest). */
function validateStep(
  admitted: Promise<{ kind: "admitted"; window: AdmittedWindow } | Rejection>,
): PipelineStep {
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
 * The ordered steps of a window job. This card ships validation only; later
 * cards append extraction, replyability and suggestions before completion.
 */
export function windowSteps(
  admitted: Promise<{ kind: "admitted"; window: AdmittedWindow } | Rejection>,
): readonly PipelineStep[] {
  return [validateStep(admitted)];
}

/** Runs the steps in order; the result is the content-free summary `complete` reports. */
export async function runPipeline(
  steps: readonly PipelineStep[],
  state: wr<WindowState>,
  signal: AbortSignal,
  onStep: (step: string, count: number) => void,
): Promise<PipelineResult> {
  for (const step of steps) {
    signal.throwIfAborted();
    const outcome = await step.run(state, signal);
    if (outcome.kind === "rejected") return outcome;
    onStep(step.name, state.window?.events.length ?? 0);
  }
  return {
    kind: "done",
    summary: { processedCount: state.window?.events.length ?? 0 },
  };
}
