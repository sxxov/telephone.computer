import { createLlmGateway } from "@server/common/llm/gateway";
import type { LlmTransport } from "@server/common/llm/openai";
import { loadPrompts } from "@server/common/llm/prompts";
import { STRUCTURED_TASKS } from "@server/common/llm/tasks";
import { systemClock } from "@server/common/platform/clock";
import { createLogger } from "@server/common/platform/logger";
import {
  type EvalCase,
  type EvalLanguage,
  type EvalTask,
} from "../evals/graders/cases.js";
import { aggregate, rounded } from "../evals/graders/grade.js";
import { LEGACY_PROMPT_REVISION } from "../evals/graders/replyability-legacy.js";
import { confusionMetrics } from "../evals/graders/replyability.js";
import { loadDataset } from "./eval-datasets.js";
import {
  runCase,
  type CaseContext,
  type CaseRecord,
  type Counters,
} from "./eval-tasks.js";

// Four calls in flight keep a 90-case run to minutes and well inside the gateway's
// per-tenant cost bucket.
const EVAL_CONCURRENCY = 4;
// The tasks an LLM judge scores, and the judge task that scores each.
const JUDGES: Partial<
  Record<EvalTask, "judge_suggestions" | "judge_refinement">
> = {
  generate_suggestion: "judge_suggestions",
  refine_suggestion: "judge_refinement",
};

export type EvalReport = {
  task: EvalTask;
  runId: string;
  dryRun: boolean;
  /** classify_replyability's legacy one-message arm (`--legacy`), for the P2-06 comparison. */
  legacy?: true;
  model: string;
  promptRevision: string;
  judge: { model: string; promptRevision: string } | null;
  dataset: { digest: string; cases: Record<EvalLanguage, number> };
  metrics: Record<string, number>;
  byLanguage: Record<EvalLanguage, Record<string, number>>;
  cost: {
    generationMicros: number;
    judgeMicros: number;
    totalMicros: number;
    unknownUsageCalls: number;
    requestBytes: number;
  };
  calls: Record<string, number>;
  cases: CaseRecord[];
};

type RunOptions = {
  task: EvalTask;
  apiKey: string;
  runId: string;
  dryRun: boolean;
  legacy: boolean;
  evalsDir: string;
};

function counting(
  transport: LlmTransport,
  counters: wr<Counters>,
): LlmTransport {
  return async (request: Request) => {
    // Read before adding: `+=` across an await would lose concurrent updates.
    const bytes = (await request.clone().arrayBuffer()).byteLength;
    counters.requestBytes += bytes;
    return transport(request);
  };
}

// A bounded pool: at most EVAL_CONCURRENCY cases in flight, results kept in case order.
async function runCases(
  context: wr<CaseContext>,
  cases: r<readonly EvalCase[]>,
): Promise<CaseRecord[]> {
  const records: CaseRecord[] = [];
  let next = 0;
  const worker = async () => {
    while (next < cases.length) {
      const index = next++;
      const item = cases[index];
      if (item !== undefined) records[index] = await runCase(context, item);
    }
  };
  await Promise.all(Array.from({ length: EVAL_CONCURRENCY }, worker));
  return records;
}

function metricsOf(records: r<readonly CaseRecord[]>): Record<string, number> {
  const generation = records.reduce(
    (sum: number, record: r<CaseRecord>) => sum + record.costMicros,
    0,
  );
  const confusions = records.flatMap((record: r<CaseRecord>) =>
    record.confusion === undefined ? [] : [record.confusion],
  );
  return {
    ...aggregate(records),
    ...confusionMetrics(confusions),
    cost_per_case: rounded(generation / Math.max(records.length, 1)),
  };
}

function inLanguage(records: r<readonly CaseRecord[]>, lang: EvalLanguage) {
  return records.filter((record: r<CaseRecord>) => record.lang === lang);
}

function perLanguage<T>(
  value: (lang: EvalLanguage) => T,
): Record<EvalLanguage, T> {
  return { en: value("en"), zh: value("zh"), ms: value("ms") };
}

// Counts the gateway's content-free llm.call lines by task and result kind.
function callKinds(lines: readonly string[]): Record<string, number> {
  const kinds: Record<string, number> = {};
  for (const line of lines) {
    const fields = JSON.parse(line) as { task?: unknown; kind?: unknown };
    const key = `${String(fields.task)}.${String(fields.kind)}`;
    kinds[key] = (kinds[key] ?? 0) + 1;
  }
  return kinds;
}

function sum(
  records: r<readonly CaseRecord[]>,
  field: "costMicros" | "judgeCostMicros",
) {
  return records.reduce(
    (total: number, record: r<CaseRecord>) => total + record[field],
    0,
  );
}

export async function runEval(
  options: r<RunOptions>,
  transport: LlmTransport,
): Promise<EvalReport> {
  const dataset = await loadDataset(options.evalsDir, options.task);
  const counters: Counters = {
    requestBytes: 0,
    unknownUsageCalls: 0,
    directCalls: {},
  };
  const lines: string[] = [];
  const logger = createLogger({
    service: "eval",
    strict: true,
    sink: (line: string) => {
      lines.push(line);
    },
  });
  const counted = counting(transport, counters);
  const context: CaseContext = {
    gateway: createLlmGateway(options.apiKey, counted, systemClock, logger),
    transport: counted,
    apiKey: options.apiKey,
    runId: options.runId,
    counters,
    legacy: options.legacy,
  };
  const records = await runCases(context, dataset.cases);
  const prompts = loadPrompts();
  const judgeTask = JUDGES[options.task];
  const judgePrompt =
    judgeTask === undefined ? undefined : prompts.get(judgeTask);
  const generationMicros = sum(records, "costMicros");
  const judgeMicros = sum(records, "judgeCostMicros");
  return {
    task: options.task,
    runId: options.runId,
    dryRun: options.dryRun,
    ...(options.legacy ? { legacy: true as const } : {}),
    model: STRUCTURED_TASKS[options.task].model,
    promptRevision: options.legacy
      ? LEGACY_PROMPT_REVISION
      : (prompts.get(options.task)?.revision ?? ""),
    judge:
      judgeTask !== undefined && judgePrompt !== undefined
        ? {
            model: STRUCTURED_TASKS[judgeTask].model,
            promptRevision: judgePrompt.revision,
          }
        : null,
    dataset: {
      digest: dataset.digest,
      cases: perLanguage(
        (lang: EvalLanguage) => inLanguage(records, lang).length,
      ),
    },
    metrics: metricsOf(records),
    byLanguage: perLanguage((lang: EvalLanguage) =>
      metricsOf(inLanguage(records, lang)),
    ),
    cost: {
      generationMicros,
      judgeMicros,
      totalMicros: generationMicros + judgeMicros,
      unknownUsageCalls: counters.unknownUsageCalls,
      requestBytes: counters.requestBytes,
    },
    calls: { ...callKinds(lines), ...counters.directCalls },
    cases: records,
  };
}
