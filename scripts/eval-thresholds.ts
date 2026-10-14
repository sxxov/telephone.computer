import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type } from "arktype";
import type { EvalTask } from "../evals/graders/cases.js";
import { rounded } from "../evals/graders/grade.js";
import type { EvalReport } from "./eval-run.js";

// evals/thresholds.json: each metric's threshold is max(baseline - tolerance, floor) when
// higher is better and min(baseline + tolerance, ceiling) when lower is better, so a weak
// baseline cannot lower the bar. Without a recorded baseline the floor or ceiling applies.

const Rationale = type("string > 0");
const Higher = type({
  "+": "reject",
  better: "'higher'",
  floor: "0 <= number <= 1",
  tolerance: "0 <= number <= 1",
  rationale: Rationale,
});
const Lower = type({
  "+": "reject",
  better: "'lower'",
  ceiling: "number > 0",
  tolerance: "number >= 0",
  rationale: Rationale,
});
const Metric = Higher.or(Lower);
type Metric = typeof Metric.infer;
const TaskThresholds = type({ "[string]": Metric });

const Thresholds = type({
  "+": "reject",
  rule: Rationale,
  tasks: {
    "+": "reject",
    generate_suggestion: TaskThresholds,
    extract_window: TaskThresholds,
    classify_replyability: TaskThresholds,
    refine_suggestion: TaskThresholds,
  },
});

const Micros = type("number.integer >= 0");
const Task = type(
  "'generate_suggestion' | 'extract_window' | 'classify_replyability' | 'refine_suggestion'",
);

const PendingBaseline = type({
  "+": "reject",
  task: Task,
  status: "'pending'",
  note: Rationale,
  estimate: {
    "+": "reject",
    calls: "number.integer > 0",
    costMicros: Micros,
    reservedCostMicros: Micros,
    basis: Rationale,
  },
});

// classify_replyability's legacy one-message arm on the same dataset (P2-06): what the
// batched prompt replaced, kept beside the baseline for comparison; it gates nothing.
const LegacyComparison = type({
  "+": "reject",
  arm: "'legacy_one_message'",
  runId: Rationale,
  model: Rationale,
  promptRevision: Rationale,
  datasetDigest: Rationale,
  cases: "number.integer > 0",
  metrics: { "[string]": "number" },
  cost: {
    "+": "reject",
    generationMicros: Micros,
    totalUsd: Rationale,
    unknownUsageCalls: Micros,
  },
});
type LegacyComparison = typeof LegacyComparison.infer;

const RecordedBaseline = type({
  "+": "reject",
  task: Task,
  status: "'recorded'",
  note: Rationale,
  run: {
    "+": "reject",
    runId: Rationale,
    model: Rationale,
    promptRevision: Rationale,
    judgeModel: "string | null",
    judgePromptRevision: "string | null",
    datasetDigest: Rationale,
    cases: "number.integer > 0",
    metrics: { "[string]": "number" },
    cost: {
      "+": "reject",
      generationMicros: Micros,
      judgeMicros: Micros,
      totalUsd: Rationale,
      unknownUsageCalls: Micros,
    },
  },
  "comparison?": LegacyComparison,
});
type RecordedBaseline = typeof RecordedBaseline.infer;

export const Baseline = PendingBaseline.or(RecordedBaseline);
export type Baseline = typeof Baseline.infer;

function thresholdFor(metric: r<Metric>, baseline: number | undefined): number {
  if (metric.better === "higher")
    return rounded(
      baseline === undefined
        ? metric.floor
        : Math.max(baseline - metric.tolerance, metric.floor),
    );
  return rounded(
    baseline === undefined
      ? metric.ceiling
      : Math.min(baseline + metric.tolerance, metric.ceiling),
  );
}

export type GateLine = {
  metric: string;
  better: "higher" | "lower";
  value: number | undefined;
  threshold: number;
  pass: boolean;
};

// Every metric in thresholds.json must be measured and meet its threshold.
export function gate(
  metrics: r<Record<string, Metric>>,
  baseline: r<Baseline> | undefined,
  values: r<Record<string, number>>,
): GateLine[] {
  const recorded =
    baseline?.status === "recorded" ? baseline.run.metrics : undefined;
  return Object.entries(metrics).map(([name, metric]) => {
    const threshold = thresholdFor(metric, recorded?.[name]);
    const value = values[name];
    return {
      metric: name,
      better: metric.better,
      value,
      threshold,
      pass:
        value !== undefined &&
        (metric.better === "higher" ? value >= threshold : value <= threshold),
    };
  });
}

function micros(value: number): string {
  return (value / 1e6).toFixed(6);
}

export function usd(value: number): string {
  return `US$${micros(value)}`;
}

function legacyComparison(report: r<EvalReport>): LegacyComparison {
  return {
    arm: "legacy_one_message",
    runId: report.runId,
    model: report.model,
    promptRevision: report.promptRevision,
    datasetDigest: report.dataset.digest,
    cases: report.cases.length,
    metrics: report.metrics,
    cost: {
      generationMicros: report.cost.generationMicros,
      totalUsd: micros(report.cost.totalMicros),
      unknownUsageCalls: report.cost.unknownUsageCalls,
    },
  };
}

/**
 * The baseline file a paid run writes. A legacy arm run is recorded as the
 * comparison of the recorded baseline (which it needs); a baseline run keeps
 * a comparison measured on the same dataset.
 */
export function recordedBaseline(
  report: r<EvalReport>,
  previous?: r<Baseline>,
): RecordedBaseline {
  const recorded = previous?.status === "recorded" ? previous : undefined;
  if (report.legacy === true) {
    if (recorded === undefined)
      throw new Error("A legacy comparison needs a recorded baseline");
    return { ...recorded, comparison: legacyComparison(report) };
  }
  const comparison =
    recorded?.comparison?.datasetDigest === report.dataset.digest
      ? { comparison: recorded.comparison }
      : {};
  return {
    task: report.task,
    status: "recorded",
    note: `Recorded by \`bun run eval --task ${report.task} --write-baseline\` (paid; C92).`,
    run: {
      runId: report.runId,
      model: report.model,
      promptRevision: report.promptRevision,
      judgeModel: report.judge?.model ?? null,
      judgePromptRevision: report.judge?.promptRevision ?? null,
      datasetDigest: report.dataset.digest,
      cases: report.cases.length,
      metrics: report.metrics,
      cost: {
        generationMicros: report.cost.generationMicros,
        judgeMicros: report.cost.judgeMicros,
        totalUsd: micros(report.cost.totalMicros),
        unknownUsageCalls: report.cost.unknownUsageCalls,
      },
    },
    ...comparison,
  };
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8")) as unknown;
}

export async function loadThresholds(evalsDir: string) {
  const parsed = Thresholds(await readJson(join(evalsDir, "thresholds.json")));
  if (parsed instanceof type.errors)
    throw new Error(`evals/thresholds.json: ${parsed.summary}`);
  return parsed;
}

// A task without a baseline file (extract_window until P2-05) is gated on its floors.
export async function loadBaseline(
  evalsDir: string,
  task: EvalTask,
): Promise<Baseline | undefined> {
  const path = join(evalsDir, "baselines", `${task}.json`);
  if (!(await Bun.file(path).exists())) return undefined;
  const parsed = Baseline(await readJson(path));
  if (parsed instanceof type.errors || parsed.task !== task)
    throw new Error(`evals/baselines/${task}.json: invalid baseline`);
  return parsed;
}
