import type { RejectedMemories } from "@common/contracts/memory";
import type { ExtractedMemory } from "@server/common/llm/extract-window";
import {
  extractionKey,
  planExtraction,
  type ContextMemory,
  type ExtractionPlan,
  type ExtractionWindow,
} from "@server/common/memory/extract";
import {
  addRejections,
  memoryResults,
} from "@server/common/memory/extract-results";
import {
  validateMemories,
  type AcceptedMemory,
} from "@server/common/memory/validate";
import { encodeVector } from "@server/common/memory/vectors";
import { AppError } from "@server/common/platform/errors";
import type { ApiClient } from "../adapters/api-client";
import {
  EXTRACT_ATTEMPTS,
  EXTRACT_CONTEXT_BYTES,
  EXTRACT_MESSAGE_TEXT_BYTES,
  EXTRACT_SEGMENT_BYTES,
  MAX_MEMORIES_PER_WINDOW,
} from "../limits";
import type { Llm, PipelineStep, WindowState } from "../pipeline";
import {
  extractionWindow,
  resolveToolRefs,
  windowQuery,
} from "./extract-input";
import { addTaskUsage } from "./usage";
import { llmFailureCode, type LlmFailureCode } from "./llm-failure";

type Failed = {
  kind: "failed";
  code: LlmFailureCode | "invalid_output";
  retryable: boolean;
};
type Call = ExtractionPlan["calls"][number];
/** One window's extraction; each call's usage joins the attempt's in `state` as it returns, so a failure reports it. */
type Run = {
  llm: Llm;
  state: wr<WindowState>;
  tenantId: string;
  model: string;
  signal: AbortSignal;
};

const LIMITS = {
  maxMemories: MAX_MEMORIES_PER_WINDOW,
  segmentBytes: EXTRACT_SEGMENT_BYTES,
  messageTextBytes: EXTRACT_MESSAGE_TEXT_BYTES,
  contextBytes: EXTRACT_CONTEXT_BYTES,
};

/** A content-free id for one model call of this lease and window. */
function callKey(state: r<WindowState>, ...parts: readonly string[]): string {
  return [state.job.job.id, state.job.leaseGeneration, state.ref.fromSeq]
    .concat(parts)
    .join(".");
}

/**
 * One segment's call, asked again once when its output is unusable (an
 * invalid, refused or incomplete answer); context tools reach the device
 * through the job's socket under the job's call budget.
 */
async function callSegment(
  run: re<Run>,
  refs: ExtractionPlan["refs"]["messages"],
  call: r<Call>,
  segment: number,
): Promise<{ kind: "ok"; memories: readonly ExtractedMemory[] } | Failed> {
  let retryable = true;
  for (let attempt = 1; attempt <= EXTRACT_ATTEMPTS; attempt++) {
    // Each call gets what is left of the job's context-call budget.
    const loop = run.state.context.toolLoop(
      run.state.window!.begin.contextScope,
    );
    const result = await run.llm.callStructured("extract_window", call.input, {
      tenantId: run.tenantId,
      idempotencyKey: callKey(run.state, "extract", `${segment}`, `${attempt}`),
      signal: run.signal,
      tools: {
        ...loop,
        onToolCall: (tool, signal) =>
          loop.onToolCall(
            {
              name: tool.name,
              arguments: resolveToolRefs(tool.arguments, refs),
            },
            signal,
          ),
      },
    });
    run.state.usage = addTaskUsage(
      run.state.usage,
      "extract_window",
      run.model,
      result.usage,
    );
    if (result.kind === "ok")
      return { kind: "ok", memories: result.value.memories };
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

/** Every segment's memories validated in window order, under one set of claimed calendar entries. */
async function extractSegments(
  run: re<Run>,
  plan: r<ExtractionPlan>,
): Promise<
  | { kind: "ok"; accepted: AcceptedMemory[]; rejected: RejectedMemories }
  | Failed
> {
  const accepted: AcceptedMemory[] = [];
  let rejected: RejectedMemories = {};
  const claimed = new Set<string>();
  for (const [segment, call] of plan.calls.entries()) {
    const answer = await callSegment(run, plan.refs.messages, call, segment);
    if (answer.kind === "failed") return answer;
    const checked = validateMemories(answer.memories, call.scope, claimed);
    accepted.push(...checked.accepted);
    rejected = addRejections(rejected, checked.rejected);
  }
  return { kind: "ok", accepted, rejected };
}

/** The chat's prior memories nearest the window, or why there are none to read. */
async function priorMemories(
  run: re<Run>,
  api: r<ApiClient>,
  window: r<ExtractionWindow>,
): Promise<
  | { kind: "found"; memories: readonly ContextMemory[] }
  | Failed
  | { kind: "lost" }
> {
  const query = await windowQuery(run.llm, window, {
    tenantId: run.tenantId,
    idempotencyKey: callKey(run.state, "query"),
    signal: run.signal,
  });
  const { model, dims } = run.llm.embedding;
  run.state.usage = addTaskUsage(run.state.usage, "embed", model, query.usage);
  if (query.kind === "failed")
    return {
      kind: "failed",
      code: query.code,
      retryable: query.retryable,
    };
  const found = await api.memoryContext(
    run.state.job.leaseGeneration,
    { model, dims, values: encodeVector(query.vector) },
    run.signal,
  );
  if (found.kind === "lost") return found;
  // Only a job without an owner chat is refused, and window and history jobs have one.
  if (found.kind !== "found") throw new AppError("memory_context_refused", {});
  return found;
}

/**
 * Extraction (target §4.1 steps 6–7, C98): embeds the window, reads the
 * chat's most relevant prior memories, asks `extract_window` for 0..k
 * memories (one call, or one per segment of a long window), validates each
 * one, and leaves the window's results for the embed and commit steps. A
 * window without text commits a receipt with no memories.
 */
export function extractStep(llm: Llm, api: r<ApiClient>): PipelineStep {
  return {
    name: "extract",
    async run(state, signal) {
      const tenantId = state.job.job.tenantId;
      if (state.window === undefined || tenantId === null)
        throw new AppError("extract_without_window", {});
      const revision = llm.revision("extract_window");
      const run: Run = {
        llm,
        state,
        tenantId,
        model: revision.model,
        signal,
      };
      const window = extractionWindow(state.window, state.mediaText);
      const prior = window.messages.some((item) => item.text.trim() !== "")
        ? await priorMemories(run, api, window)
        : { kind: "found" as const, memories: [] };
      if (prior.kind !== "found") return prior;
      const remember = state.job.remember;
      const plan = planExtraction(
        window,
        prior.memories,
        LIMITS,
        remember?.sourceMessageId,
      );
      const extracted = await extractSegments(run, plan);
      if (extracted.kind === "failed") return extracted;
      state.results = {
        extractionKey: extractionKey({
          chatKey: state.ref.chatKey,
          windowDigest: state.ref.digest,
          model: revision.model,
          promptRev: revision.promptRev,
          ...(remember === undefined
            ? {}
            : { rememberRequestId: remember.requestId }),
        }),
        modelRev: revision.model,
        promptRev: revision.promptRev,
        ...memoryResults(extracted.accepted, plan.refs),
        invalidations: [],
        replyability: [],
        suggestions: [],
        // The calls' usage is already in the attempt's running totals.
        usage: [],
        extraction: {
          mediaSkipped: plan.mediaSkipped,
          textTruncated: plan.textTruncated,
          rejected: extracted.rejected,
        },
      };
      return { kind: "ok" };
    },
  };
}
