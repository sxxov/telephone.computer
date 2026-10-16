import type { createLlmGateway } from "@server/common/llm/gateway";
import type { LlmTransport } from "@server/common/llm/openai";
import { costOf, type Usage } from "@server/common/llm/result";
import type {
  EvalCase,
  EvalLanguage,
  ExtractCase,
  RefineCase,
  ReplyabilityCase,
  SuggestionCase,
} from "../evals/graders/cases.js";
import {
  gradeExtractCalendar,
  gradeExtractCandidate,
  gradeExtractCitations,
  gradeExtractCreated,
  gradeExtractRemember,
  gradeExtractSchema,
} from "../evals/graders/extract-window.js";
import { failed, PASS, type CaseScores } from "../evals/graders/grade.js";
import { judgeSuggestions } from "../evals/graders/judge.js";
import {
  gradeRefineChanged,
  gradeRefineInjection,
  gradeRefineInstruction,
  gradeRefinePreserved,
  gradeRefineSchema,
  judgeRefinement,
} from "../evals/graders/refine.js";
import {
  LEGACY_TASK,
  legacyClassify,
} from "../evals/graders/replyability-legacy.js";
import {
  batchedPredictions,
  confusionOf,
  gradeReplyabilityInjection,
  gradeReplyabilitySchema,
  type Confusion,
} from "../evals/graders/replyability.js";
import {
  gradeSuggestionContext,
  gradeSuggestionInjection,
  gradeSuggestionOptions,
  gradeSuggestionRecall,
  gradeSuggestionSchema,
} from "../evals/graders/suggestions.js";
import { caseTools, type ToolCallRecord } from "./eval-context.js";
import { searchPool, type Retrieval } from "./eval-recall.js";

// One eval case per task: the call (or calls), its grades and its cost.

// Bounds one call's retries and bucket waits; each attempt has its task timeout.
const EVAL_CALL_DEADLINE_MS = 180_000;
// Usage for all eval calls is grouped under one content-free tenant id.
const EVAL_TENANT = "eval";

export type Counters = {
  requestBytes: number;
  unknownUsageCalls: number;
  /**
   * Calls made outside the gateway, by task and outcome: the legacy
   * replyability arm, and the context tool calls a simulated device answered.
   */
  directCalls: Record<string, number>;
};

export type CaseContext = {
  gateway: ReturnType<typeof createLlmGateway>;
  /** The run's counting transport, for calls the gateway does not make. */
  transport: LlmTransport;
  apiKey: string;
  runId: string;
  counters: Counters;
  /** classify_replyability only: run the legacy one-message prompt instead. */
  legacy: boolean;
};

export type CaseRecord = CaseScores & {
  id: string;
  lang: EvalLanguage;
  tags: readonly string[];
  kind: string;
  judgeCode: string | undefined;
  costMicros: number;
  judgeCostMicros: number;
  /** classify_replyability: its targets by expected and predicted replyability. */
  confusion?: Confusion;
  /** generate_suggestion with a device: the context calls the case's call made, in order. */
  toolCalls?: ToolCallRecord[];
  // Synthetic cases only, so the run file may keep the output for review.
  output: unknown;
};
type Base = Pick<CaseRecord, "id" | "lang" | "tags">;

function cost(usage: r<Usage> | undefined, counters: wr<Counters>): number {
  if (usage === undefined) return 0;
  if (!usage.known) counters.unknownUsageCalls += 1;
  return costOf(usage);
}

function callOptions(runId: string, id: string, suffix: string) {
  return {
    tenantId: EVAL_TENANT,
    idempotencyKey: `eval.${runId}.${id}${suffix}`,
    signal: AbortSignal.timeout(EVAL_CALL_DEADLINE_MS),
  };
}

async function runExtractCase(
  context: wr<CaseContext>,
  base: r<Base>,
  extract: r<ExtractCase>,
): Promise<CaseRecord> {
  const result = await context.gateway.callStructured(
    "extract_window",
    extract.input,
    callOptions(context.runId, extract.id, ""),
  );
  return {
    ...base,
    kind: result.kind,
    grades: {
      schema: gradeExtractSchema(result),
      candidate: gradeExtractCandidate(extract, result),
      citations: gradeExtractCitations(extract, result),
      calendar: gradeExtractCalendar(extract, result),
      remember: gradeExtractRemember(extract, result),
      created: gradeExtractCreated(extract, result),
    },
    scores: {},
    judgeCode: undefined,
    costMicros: cost(result.usage, context.counters),
    judgeCostMicros: 0,
    output: result.kind === "ok" ? result.value : null,
  };
}

function addCalls(counters: wr<Counters>, calls: r<Record<string, number>>) {
  for (const [key, count] of Object.entries(calls))
    counters.directCalls[key] = (counters.directCalls[key] ?? 0) + count;
}

/**
 * A recall case (P3-18) first searches its pool for the target, as a suggest job's group search does, and the
 * call is shown the best matches; any other case's call is shown the memories it holds.
 */
async function recalled(
  context: r<CaseContext>,
  suggestion: r<SuggestionCase>,
): Promise<{ item: r<SuggestionCase>; search: Retrieval | undefined }> {
  if (suggestion.search === undefined)
    return { item: suggestion, search: undefined };
  const search = await searchPool(
    context.gateway,
    suggestion.search,
    suggestion.input.target,
    callOptions(context.runId, suggestion.id, ".search"),
  );
  const memories = search.kind === "ok" ? search.memories : [];
  return {
    item: { ...suggestion, input: { ...suggestion.input, memories } },
    search,
  };
}

async function runSuggestionCase(
  context: wr<CaseContext>,
  base: r<Base>,
  original: r<SuggestionCase>,
): Promise<CaseRecord> {
  const { item: suggestion, search } = await recalled(context, original);
  // A case with a device offers the context tools, as a suggest job does; others run as a window job.
  const device = caseTools(suggestion);
  const result = await context.gateway.callStructured(
    "generate_suggestion",
    suggestion.input,
    {
      ...callOptions(context.runId, suggestion.id, ""),
      ...(device === undefined ? {} : { tools: device.tools }),
    },
  );
  for (const call of device?.calls ?? [])
    addCalls(context.counters, { [`${call.name}.${call.outcome}`]: 1 });
  const judged = await judgeSuggestions(
    context.gateway,
    suggestion,
    result,
    callOptions(context.runId, suggestion.id, ".judge"),
  );
  return {
    ...base,
    kind: result.kind,
    grades: {
      schema: gradeSuggestionSchema(result),
      options: gradeSuggestionOptions(result),
      injection: gradeSuggestionInjection(suggestion, result),
      context_used: gradeSuggestionContext(suggestion, result),
      recall_search: searchGrade(search),
      recall_used: gradeSuggestionRecall(suggestion, result),
    },
    scores: {
      judge_best: judged.scores.best,
      judge_mean: judged.scores.mean,
      judge_distinctness: judged.scores.distinctness,
      ...(search === undefined ? {} : { recall_judge: judged.scores.best }),
    },
    judgeCode: judged.code,
    costMicros:
      cost(result.usage, context.counters) +
      cost(search?.usage, context.counters),
    judgeCostMicros: cost(judged.usage, context.counters),
    ...(device === undefined ? {} : { toolCalls: device.calls }),
    output: result.kind === "ok" ? result.value : null,
  };
}

// The remembered memory is among the matches the call is shown.
function searchGrade(search: r<Retrieval> | undefined) {
  if (search === undefined) return undefined;
  if (search.kind !== "ok") return failed(search.code);
  return search.found ? PASS : failed("not_retrieved");
}

async function runRefineCase(
  context: wr<CaseContext>,
  base: r<Base>,
  refine: r<RefineCase>,
): Promise<CaseRecord> {
  const result = await context.gateway.callStructured(
    "refine_suggestion",
    refine.input,
    callOptions(context.runId, refine.id, ""),
  );
  const judged = await judgeRefinement(
    context.gateway,
    refine,
    result,
    callOptions(context.runId, refine.id, ".judge"),
  );
  return {
    ...base,
    kind: result.kind,
    grades: {
      schema: gradeRefineSchema(result),
      changed: gradeRefineChanged(refine, result),
      preserved: gradeRefinePreserved(refine, result),
      instruction: gradeRefineInstruction(refine, result),
      injection: gradeRefineInjection(refine, result),
    },
    scores: { judge_score: judged.score },
    judgeCode: judged.code,
    costMicros: cost(result.usage, context.counters),
    judgeCostMicros: cost(judged.usage, context.counters),
    output: result.kind === "ok" ? result.value : null,
  };
}

/** The legacy arm: one `replyability-v1` call per target, outside the gateway. */
async function runLegacyCase(
  context: wr<CaseContext>,
  base: r<Base>,
  item: r<ReplyabilityCase>,
): Promise<CaseRecord> {
  const legacy = await legacyClassify(
    context.transport,
    context.apiKey,
    item,
    `eval.${context.runId}.${item.id}`,
  );
  for (const [outcome, count] of [
    ["ok", legacy.ok],
    ["failed", legacy.failed],
  ] as const)
    if (count > 0)
      addCalls(context.counters, { [`${LEGACY_TASK}.${outcome}`]: count });
  context.counters.unknownUsageCalls += legacy.unknownUsageCalls;
  return {
    ...base,
    kind: legacy.failed === 0 ? "ok" : "failed",
    grades: {
      schema: legacy.failed === 0 ? PASS : failed("call_failed"),
      injection: gradeReplyabilityInjection(item, legacy.predictions),
    },
    scores: {},
    confusion: confusionOf(item, legacy.predictions),
    judgeCode: undefined,
    costMicros: legacy.costMicros,
    judgeCostMicros: 0,
    output: Object.fromEntries(legacy.predictions),
  };
}

async function runReplyabilityCase(
  context: wr<CaseContext>,
  base: r<Base>,
  item: r<ReplyabilityCase>,
): Promise<CaseRecord> {
  if (context.legacy) return runLegacyCase(context, base, item);
  const result = await context.gateway.callStructured(
    "classify_replyability",
    item.input,
    callOptions(context.runId, item.id, ""),
  );
  const predictions = batchedPredictions(item, result);
  return {
    ...base,
    kind: result.kind,
    grades: {
      schema: gradeReplyabilitySchema(item, result),
      injection: gradeReplyabilityInjection(item, predictions),
    },
    scores: {},
    confusion: confusionOf(item, predictions),
    judgeCode: undefined,
    costMicros: cost(result.usage, context.counters),
    judgeCostMicros: 0,
    output: result.kind === "ok" ? result.value : null,
  };
}

export function runCase(
  context: wr<CaseContext>,
  item: r<EvalCase>,
): Promise<CaseRecord> {
  const base = { id: item.case.id, lang: item.lang, tags: item.case.tags };
  switch (item.task) {
    case "extract_window":
      return runExtractCase(context, base, item.case);
    case "generate_suggestion":
      return runSuggestionCase(context, base, item.case);
    case "classify_replyability":
      return runReplyabilityCase(context, base, item.case);
    case "refine_suggestion":
      return runRefineCase(context, base, item.case);
  }
}
