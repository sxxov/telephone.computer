import type {
  CommitJob,
  ReplyabilityCounts,
} from "@common/contracts/http/internal/commit";
import {
  checkReplyability,
  planReplyability,
  type ReplyabilityCall,
  type ReplyabilityCheck,
} from "@server/common/suggest/replyability";
import { AppError } from "@server/common/platform/errors";
import {
  REPLYABILITY_ATTEMPTS,
  REPLYABILITY_CONTEXT_MESSAGES,
  REPLYABILITY_MESSAGE_TEXT_BYTES,
  REPLYABILITY_SEGMENT_BYTES,
  REPLYABILITY_TARGETS_PER_CALL,
} from "../limits";
import type { Llm, PipelineStep, WindowState } from "../pipeline";
import { extractionWindow } from "./extract-input";
import { addTaskUsage } from "./usage";
import { llmFailureCode, type LlmFailureCode } from "./llm-failure";

type Failed = {
  kind: "failed";
  code: LlmFailureCode | "invalid_output";
  retryable: boolean;
};
/** One window's classification; each call's usage joins the attempt's in `state` as it returns, so a failure reports it. */
type Run = {
  llm: Llm;
  state: wr<WindowState>;
  tenantId: string;
  model: string;
  signal: AbortSignal;
};

const TASK = "classify_replyability";
const LIMITS = {
  maxTargets: REPLYABILITY_TARGETS_PER_CALL,
  segmentBytes: REPLYABILITY_SEGMENT_BYTES,
  messageTextBytes: REPLYABILITY_MESSAGE_TEXT_BYTES,
  contextMessages: REPLYABILITY_CONTEXT_MESSAGES,
};

/** A content-free id for one model call of this lease and window. */
function callKey(state: r<WindowState>, call: number, attempt: number) {
  return [
    state.job.job.id,
    state.job.leaseGeneration,
    state.ref.fromSeq,
    "replyability",
    call,
    attempt,
  ].join(".");
}

/** One call, asked again once when its output is unusable (invalid, refused or incomplete). */
async function classify(
  run: re<Run>,
  call: r<ReplyabilityCall>,
  index: number,
): Promise<{ kind: "ok"; check: ReplyabilityCheck } | Failed> {
  let retryable = true;
  for (let attempt = 1; attempt <= REPLYABILITY_ATTEMPTS; attempt++) {
    const result = await run.llm.callStructured(TASK, call.input, {
      tenantId: run.tenantId,
      idempotencyKey: callKey(run.state, index, attempt),
      signal: run.signal,
    });
    run.state.usage = addTaskUsage(
      run.state.usage,
      TASK,
      run.model,
      result.usage,
    );
    if (result.kind === "ok")
      return { kind: "ok", check: checkReplyability(result.value, call) };
    if (result.kind !== "invalid_output" && result.kind !== "refused")
      return {
        kind: "failed",
        code: llmFailureCode(result.kind),
        retryable: result.retryable,
      };
    retryable = result.retryable;
  }
  return { kind: "failed", code: "invalid_output", retryable };
}

/**
 * Replyability (target §4.1 step 7, C47, AP-18): one `classify_replyability`
 * call covers every incoming message of the window, with the window as
 * context (a window past the call's bounds takes one call per part). The
 * flagged messages join the window's results, and the commit's control
 * batch inserts them into `replyable_targets`, where a flag never clears.
 * Runs after extraction, whose results it adds to.
 */
export function replyabilityStep(llm: Llm): PipelineStep {
  return {
    name: "replyability",
    async run(state, signal) {
      const tenantId = state.job.job.tenantId;
      const results = state.results;
      if (
        state.window === undefined ||
        results === undefined ||
        tenantId === null
      )
        throw new AppError("replyability_without_results", {});
      // The window as extraction reads it: edits applied, deleted messages left out, media as text.
      const plan = planReplyability(
        extractionWindow(state.window, state.mediaText),
        LIMITS,
      );
      const run: Run = {
        llm,
        state,
        tenantId,
        model: llm.revision(TASK).model,
        signal,
      };
      const counts: ReplyabilityCounts = {
        targets: 0,
        flagged: 0,
        withoutText: plan.withoutText,
        unanswered: 0,
        foreignIds: 0,
        duplicateIds: 0,
      };
      const flagged: CommitJob["replyability"] = [];
      for (const [index, call] of plan.calls.entries()) {
        const answer = await classify(run, call, index);
        if (answer.kind === "failed") return answer;
        const { check } = answer;
        for (const result of check.results)
          if (result.replyable)
            flagged.push({ sourceMessageId: result.sourceMessageId });
        counts.targets += call.targets.size;
        counts.unanswered += check.unanswered;
        counts.foreignIds += check.foreign;
        counts.duplicateIds += check.duplicate;
      }
      counts.flagged = flagged.length;
      state.results = {
        ...results,
        replyability: flagged,
        replyabilityCounts: counts,
      };
      return { kind: "ok" };
    },
  };
}
