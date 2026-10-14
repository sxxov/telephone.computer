import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { EVAL_TASKS } from "../../evals/graders/cases";
import type { EvalReport } from "../../scripts/eval-run";
import {
  Baseline,
  gate,
  loadBaseline,
  loadThresholds,
  recordedBaseline,
} from "../../scripts/eval-thresholds";

const evalsDir = fileURLToPath(new URL("../../evals/", import.meta.url));
const higher = {
  better: "higher",
  floor: 0.8,
  tolerance: 0.05,
  rationale: "r",
} as const;
const lower = {
  better: "lower",
  ceiling: 3000,
  tolerance: 300,
  rationale: "r",
} as const;

function recorded(metrics: r<Record<string, number>>) {
  return {
    task: "generate_suggestion",
    status: "recorded",
    note: "n",
    run: {
      runId: "r",
      model: "gpt-6-luna",
      promptRevision: "abc",
      judgeModel: null,
      judgePromptRevision: null,
      datasetDigest: "d",
      cases: 90,
      metrics,
      cost: {
        generationMicros: 1,
        judgeMicros: 1,
        totalUsd: "0.000002",
        unknownUsageCalls: 0,
      },
    },
  } as const;
}

test("a threshold is max(baseline - tolerance, floor), or min(baseline + tolerance, ceiling)", () => {
  const threshold = (
    metric: typeof higher | typeof lower,
    baseline: number | undefined,
  ) =>
    gate(
      { metric },
      baseline === undefined ? undefined : recorded({ metric: baseline }),
      {},
    )[0]?.threshold;
  expect(threshold(higher, undefined)).toBe(0.8);
  expect(threshold(higher, 0.95)).toBe(0.9);
  // A weak baseline cannot lower the bar below the floor.
  expect(threshold(higher, 0.7)).toBe(0.8);
  expect(threshold(lower, undefined)).toBe(3000);
  expect(threshold(lower, 1000)).toBe(1300);
  expect(threshold(lower, 2900)).toBe(3000);
});

test("the gate needs every metric measured and within its threshold", () => {
  const metrics = { schema: higher, cost_per_case: lower };
  const baseline = recorded({ schema: 0.95, cost_per_case: 1000 });
  expect(gate(metrics, baseline, { schema: 0.9, cost_per_case: 1300 })).toEqual(
    [
      {
        metric: "schema",
        better: "higher",
        value: 0.9,
        threshold: 0.9,
        pass: true,
      },
      {
        metric: "cost_per_case",
        better: "lower",
        value: 1300,
        threshold: 1300,
        pass: true,
      },
    ],
  );
  expect(
    gate(metrics, baseline, { schema: 0.89, cost_per_case: 1301 }).map(
      (line) => line.pass,
    ),
  ).toEqual([false, false]);
  expect(gate(metrics, undefined, { schema: 0.8 })).toEqual([
    {
      metric: "schema",
      better: "higher",
      value: 0.8,
      threshold: 0.8,
      pass: true,
    },
    {
      metric: "cost_per_case",
      better: "lower",
      value: undefined,
      threshold: 3000,
      pass: false,
    },
  ]);
});

test("the committed thresholds and baselines parse, and each task's baseline records every gated metric", async () => {
  const thresholds = await loadThresholds(evalsDir);
  for (const [task, cases] of [
    ["generate_suggestion", 123],
    ["extract_window", 108],
    ["classify_replyability", 115],
    ["refine_suggestion", 96],
  ] as const) {
    expect(Object.keys(thresholds.tasks[task]).length).toBeGreaterThan(0);
    const baseline = await loadBaseline(evalsDir, task);
    if (baseline?.status !== "recorded")
      throw new Error(`the ${task} baseline is not recorded`);
    expect(baseline.run.cases).toBe(cases);
    // A gated metric missing from the baseline would silently fall back to its floor.
    expect(Object.keys(baseline.run.metrics).sort()).toEqual(
      Object.keys(thresholds.tasks[task]).sort(),
    );
  }
  expect(EVAL_TASKS).toEqual([
    "generate_suggestion",
    "extract_window",
    "classify_replyability",
    "refine_suggestion",
  ]);
  // The replyability baseline keeps the legacy one-message arm it replaced, on the same dataset.
  const replyability = await loadBaseline(evalsDir, "classify_replyability");
  if (replyability?.status !== "recorded")
    throw new Error("the classify_replyability baseline is not recorded");
  expect(replyability.comparison).toMatchObject({
    arm: "legacy_one_message",
    promptRevision: "replyability-v1",
    datasetDigest: replyability.run.datasetDigest,
  });
});

test("a recorded baseline keeps the run's revisions, metrics and cost", () => {
  const report = {
    task: "generate_suggestion",
    runId: "20261012T000000Z",
    dryRun: false,
    model: "gpt-6-luna",
    promptRevision: "0123456789ab",
    judge: { model: "gpt-6-luna", promptRevision: "ba9876543210" },
    dataset: { digest: "f".repeat(64), cases: { en: 30, zh: 30, ms: 30 } },
    metrics: { schema: 1, judge_best: 0.9 },
    byLanguage: { en: {}, zh: {}, ms: {} },
    cost: {
      generationMicros: 30_000,
      judgeMicros: 29_000,
      totalMicros: 59_000,
      unknownUsageCalls: 0,
      requestBytes: 500_000,
    },
    calls: {},
    cases: Array.from(
      { length: 90 },
      () => ({}) as EvalReport["cases"][number],
    ),
  } satisfies EvalReport;
  const baseline = recordedBaseline(report);
  // The CLI writes this as evals/baselines/<task>.json; the loader reads it back.
  const written = JSON.stringify(baseline, null, 2);
  expect(Baseline(JSON.parse(written))).toEqual(baseline);
  expect(baseline.run).toMatchObject({
    promptRevision: "0123456789ab",
    judgePromptRevision: "ba9876543210",
    cases: 90,
    metrics: { schema: 1, judge_best: 0.9 },
    cost: {
      generationMicros: 30_000,
      judgeMicros: 29_000,
      totalUsd: "0.059000",
    },
  });
});

test("a legacy arm run is recorded beside the baseline, which keeps it only on the same dataset", () => {
  const report = (legacy: boolean, digest: string) =>
    ({
      task: "classify_replyability",
      runId: legacy ? "legacy-run" : "batched-run",
      dryRun: false,
      ...(legacy ? { legacy: true as const } : {}),
      model: "gpt-6-luna",
      promptRevision: legacy ? "replyability-v1" : "0123456789ab",
      judge: null,
      dataset: { digest, cases: { en: 1, zh: 1, ms: 1 } },
      metrics: { precision: legacy ? 0.4 : 0.9 },
      byLanguage: { en: {}, zh: {}, ms: {} },
      cost: {
        generationMicros: 300,
        judgeMicros: 0,
        totalMicros: 300,
        unknownUsageCalls: 0,
        requestBytes: 1,
      },
      calls: {},
      cases: [{} as EvalReport["cases"][number]],
    }) satisfies EvalReport;
  const digest = "a".repeat(64);
  expect(() => recordedBaseline(report(true, digest))).toThrow(
    "needs a recorded baseline",
  );
  const baseline = recordedBaseline(report(false, digest));
  const compared = recordedBaseline(report(true, digest), baseline);
  expect(compared.run).toEqual(baseline.run);
  expect(compared.comparison).toMatchObject({
    arm: "legacy_one_message",
    runId: "legacy-run",
    promptRevision: "replyability-v1",
    metrics: { precision: 0.4 },
    cost: { totalUsd: "0.000300" },
  });
  // The CLI writes the merged file; the loader reads it back.
  const written = JSON.stringify(compared, null, 2);
  expect(Baseline(JSON.parse(written))).toEqual(compared);
  expect(recordedBaseline(report(false, digest), compared).comparison).toEqual(
    compared.comparison,
  );
  expect(
    recordedBaseline(report(false, "b".repeat(64)), compared).comparison,
  ).toBeUndefined();
});
