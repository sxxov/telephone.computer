import { createLlmGateway } from "@server/common/llm/gateway";
import type { LlmTransport } from "@server/common/llm/openai";
import { loadPrompts } from "@server/common/llm/prompts";
import { costOf, type Usage } from "@server/common/llm/result";
import { STRUCTURED_TASKS } from "@server/common/llm/tasks";
import { systemClock } from "@server/common/platform/clock";
import { createLogger } from "@server/common/platform/logger";
import {
  EVAL_LANGUAGES,
  type EvalCase,
  type EvalLanguage,
  type EvalTask,
} from "../evals/graders/cases.js";
import {
  gradeExtractCalendar,
  gradeExtractCandidate,
  gradeExtractCitations,
  gradeExtractSchema,
} from "../evals/graders/extract-window.js";
import { aggregate, rounded, type CaseScores } from "../evals/graders/grade.js";
import { judgeSuggestions } from "../evals/graders/judge.js";
import {
  gradeSuggestionInjection,
  gradeSuggestionOptions,
  gradeSuggestionSchema,
} from "../evals/graders/suggestions.js";
import { loadDataset } from "./eval-datasets.js";

// Four calls in flight keep a 90-case run to minutes and well inside the gateway's
// per-tenant cost bucket.
const EVAL_CONCURRENCY = 4;
// Bounds one call's retries and bucket waits; each attempt has its task timeout.
const EVAL_CALL_DEADLINE_MS = 180_000;
// Usage for all eval calls is grouped under one content-free tenant id.
const EVAL_TENANT = "eval";

type Gateway = ReturnType<typeof createLlmGateway>;

type CaseRecord = CaseScores & {
  id: string;
  lang: EvalLanguage;
  tags: readonly string[];
  kind: string;
  judgeCode: string | undefined;
  costMicros: number;
  judgeCostMicros: number;
  // Synthetic cases only, so the run file may keep the output for review.
  output: unknown;
};

export type EvalReport = {
  task: EvalTask;
  runId: string;
  dryRun: boolean;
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
  evalsDir: string;
};

type Counters = { requestBytes: number; unknownUsageCalls: number };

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

async function runCase(
  gateway: Gateway,
  item: r<EvalCase>,
  runId: string,
  counters: wr<Counters>,
): Promise<CaseRecord> {
  const base = { id: item.case.id, lang: item.lang, tags: item.case.tags };
  if (item.task === "extract_window") {
    const extract = item.case;
    const result = await gateway.callStructured(
      "extract_window",
      extract.input,
      callOptions(runId, extract.id, ""),
    );
    return {
      ...base,
      kind: result.kind,
      grades: {
        schema: gradeExtractSchema(result),
        candidate: gradeExtractCandidate(extract, result),
        citations: gradeExtractCitations(extract, result),
        calendar: gradeExtractCalendar(extract, result),
      },
      scores: {},
      judgeCode: undefined,
      costMicros: cost(result.usage, counters),
      judgeCostMicros: 0,
      output: result.kind === "ok" ? result.value : null,
    };
  }
  const suggestion = item.case;
  const result = await gateway.callStructured(
    "generate_suggestion",
    suggestion.input,
    callOptions(runId, suggestion.id, ""),
  );
  const judged = await judgeSuggestions(
    gateway,
    suggestion,
    result,
    callOptions(runId, suggestion.id, ".judge"),
  );
  return {
    ...base,
    kind: result.kind,
    grades: {
      schema: gradeSuggestionSchema(result),
      options: gradeSuggestionOptions(result),
      injection: gradeSuggestionInjection(suggestion, result),
    },
    scores: {
      judge_best: judged.scores.best,
      judge_mean: judged.scores.mean,
      judge_distinctness: judged.scores.distinctness,
    },
    judgeCode: judged.code,
    costMicros: cost(result.usage, counters),
    judgeCostMicros: cost(judged.usage, counters),
    output: result.kind === "ok" ? result.value : null,
  };
}

// A bounded pool: at most EVAL_CONCURRENCY cases in flight, results kept in case order.
async function runCases(
  gateway: Gateway,
  cases: r<readonly EvalCase[]>,
  runId: string,
  counters: wr<Counters>,
): Promise<CaseRecord[]> {
  const records: CaseRecord[] = [];
  let next = 0;
  const worker = async () => {
    while (next < cases.length) {
      const index = next++;
      const item = cases[index];
      if (item !== undefined)
        records[index] = await runCase(gateway, item, runId, counters);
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
  return {
    ...aggregate(records),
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
  const counters: Counters = { requestBytes: 0, unknownUsageCalls: 0 };
  const lines: string[] = [];
  const logger = createLogger({
    service: "eval",
    strict: true,
    sink: (line: string) => {
      lines.push(line);
    },
  });
  const gateway = createLlmGateway(
    options.apiKey,
    counting(transport, counters),
    systemClock,
    logger,
  );
  const records = await runCases(
    gateway,
    dataset.cases,
    options.runId,
    counters,
  );
  const prompts = loadPrompts();
  const judgePrompt = prompts.get("judge_suggestions");
  const generationMicros = sum(records, "costMicros");
  const judgeMicros = sum(records, "judgeCostMicros");
  return {
    task: options.task,
    runId: options.runId,
    dryRun: options.dryRun,
    model: STRUCTURED_TASKS[options.task].model,
    promptRevision: prompts.get(options.task)?.revision ?? "",
    judge:
      options.task === "generate_suggestion" && judgePrompt !== undefined
        ? {
            model: STRUCTURED_TASKS.judge_suggestions.model,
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
    calls: callKinds(lines),
    cases: records,
  };
}
