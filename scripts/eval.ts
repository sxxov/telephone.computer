import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { openAiTransport } from "@server/common/llm/openai";
import { loadPrompts } from "@server/common/llm/prompts";
import { STRUCTURED_TASKS } from "@server/common/llm/tasks";
import { EVAL_TASKS, type EvalTask } from "../evals/graders/cases.js";
import { dryRunTransport } from "./eval-fake.js";
import { runEval, type EvalReport } from "./eval-run.js";
import {
  gate,
  loadBaseline,
  loadThresholds,
  recordedBaseline,
  usd,
  type Baseline,
  type GateLine,
} from "./eval-thresholds.js";

// bun run eval --task <id> [--prompt <rev>] [--model <id>] (target §6.3). Evals are paid
// (C92) and never run in `bun run ci`; --dry-run uses a fake transport and costs nothing.
// Exit codes: 0 every threshold met, 1 a threshold missed, 2 a usage error.

const USAGE =
  "Usage: bun run eval --task <generate_suggestion|extract_window|classify_replyability|refine_suggestion> [--prompt <revision>] [--model <id>] [--legacy] [--dry-run] [--write-baseline] [--runs-dir <dir>]";
const evalsDir = fileURLToPath(new URL("../evals/", import.meta.url));

type Options = {
  task: EvalTask;
  dryRun: boolean;
  /** classify_replyability only: the legacy one-message prompt, for the P2-06 comparison. */
  legacy: boolean;
  writeBaseline: boolean;
  runsDir: string;
  apiKey: string;
};

class UsageError extends Error {}

function readArgs(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      strict: true,
      allowPositionals: false,
      options: {
        task: { type: "string" },
        prompt: { type: "string" },
        model: { type: "string" },
        "dry-run": { type: "boolean", default: false },
        legacy: { type: "boolean", default: false },
        "write-baseline": { type: "boolean", default: false },
        "runs-dir": { type: "string" },
      },
    }).values;
  } catch (error) {
    if (error instanceof TypeError) throw new UsageError(error.message);
    throw error;
  }
}

// A prompt revision or model is a code change (prompts/*.md, tasks.ts, costs.ts), so the
// flags name what the checked-out tree runs and refuse anything else before any call.
function checkPinned(task: EvalTask, prompt?: string, model?: string) {
  const current = loadPrompts().get(task)?.revision;
  if (prompt !== undefined && prompt !== current)
    throw new UsageError(
      `--prompt ${prompt} is not the checked-out ${task} prompt (${String(current)}); check out the commit that holds it`,
    );
  const configured = STRUCTURED_TASKS[task].model;
  if (model !== undefined && model !== configured)
    throw new UsageError(
      `--model ${model} is not the ${task} model in packages/server/common/llm/tasks.ts (${configured})`,
    );
}

function options(argv: readonly string[], env: r<NodeJS.ProcessEnv>): Options {
  const values = readArgs(argv);
  const task = EVAL_TASKS.find((id: EvalTask) => id === values.task);
  if (task === undefined) throw new UsageError(USAGE);
  checkPinned(task, values.prompt, values.model);
  const legacy = values.legacy;
  if (
    legacy &&
    (task !== "classify_replyability" || values.prompt !== undefined)
  )
    throw new UsageError(
      "--legacy runs the legacy replyability-v1 prompt for --task classify_replyability, without --prompt",
    );
  const dryRun = values["dry-run"];
  if (dryRun && values["write-baseline"])
    throw new UsageError("--write-baseline needs a paid run, not --dry-run");
  const apiKey = dryRun ? "dry-run" : (env.OPENAI_API_KEY ?? "");
  if (apiKey.length === 0)
    throw new UsageError("OPENAI_API_KEY is required (or pass --dry-run)");
  return {
    task,
    dryRun,
    legacy,
    writeBaseline: values["write-baseline"],
    runsDir: resolve(values["runs-dir"] ?? join(evalsDir, "runs")),
    apiKey,
  };
}

function runId(now: Date): string {
  return now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

function format(value: number | undefined): string {
  return value === undefined ? "missing" : String(value);
}

function summary(
  report: r<EvalReport>,
  lines: r<readonly GateLine[]>,
  baseline: r<Baseline> | undefined,
): string {
  const cases = report.dataset.cases;
  const out = [
    `eval ${report.task} ${report.runId}${report.dryRun ? " (dry run: fake transport, no calls)" : ""}${report.legacy === true ? " (legacy one-message arm)" : ""}`,
    `model ${report.model}, prompt ${report.promptRevision}${report.judge === null ? "" : `, judge prompt ${report.judge.promptRevision}`}`,
    `dataset ${report.cases.length} cases (en ${cases.en}, zh ${cases.zh}, ms ${cases.ms}), digest ${report.dataset.digest.slice(0, 12)}`,
    `baseline ${baseline?.status ?? "none"}`,
    ...lines.map(
      (line: r<GateLine>) =>
        `${line.pass ? "pass" : "FAIL"} ${line.metric} ${format(line.value)} (${line.better === "higher" ? ">=" : "<="} ${line.threshold})`,
    ),
    `cost generation ${usd(report.cost.generationMicros)}, judge ${usd(report.cost.judgeMicros)}, total ${usd(report.cost.totalMicros)}; ${report.cost.unknownUsageCalls} calls with unknown usage; ${report.cost.requestBytes} request bytes`,
  ];
  if (
    baseline?.status === "recorded" &&
    baseline.run.datasetDigest !== report.dataset.digest
  )
    out.push("note: the dataset changed since the baseline was recorded");
  return `${out.join("\n")}\n`;
}

async function writeJson(path: string, value: unknown) {
  await mkdir(resolve(path, ".."), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function main(argv: readonly string[]): Promise<number> {
  let parsed: Options;
  try {
    parsed = options(argv, process.env);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    process.stderr.write(`${error.message}\n`);
    return 2;
  }
  const [thresholds, baseline] = await Promise.all([
    loadThresholds(evalsDir),
    loadBaseline(evalsDir, parsed.task),
  ]);
  if (
    parsed.writeBaseline &&
    parsed.legacy &&
    baseline?.status !== "recorded"
  ) {
    process.stderr.write(
      "--legacy --write-baseline records a comparison beside a recorded baseline; record the baseline first\n",
    );
    return 2;
  }
  const report = await runEval(
    {
      task: parsed.task,
      apiKey: parsed.apiKey,
      runId: runId(new Date()),
      dryRun: parsed.dryRun,
      legacy: parsed.legacy,
      evalsDir,
    },
    parsed.dryRun ? dryRunTransport : openAiTransport,
  );
  const runFile = join(parsed.runsDir, `${report.runId}-${report.task}.json`);
  await writeJson(runFile, report);
  const lines = gate(thresholds.tasks[parsed.task], baseline, report.metrics);
  process.stdout.write(summary(report, lines, baseline));
  process.stdout.write(`run file ${runFile}\n`);
  if (parsed.writeBaseline) {
    const path = join(evalsDir, "baselines", `${parsed.task}.json`);
    await writeJson(path, recordedBaseline(report, baseline));
    process.stdout.write(
      `${report.legacy === true ? "legacy comparison" : "baseline"} written ${path}\n`,
    );
  }
  return lines.every((line: r<GateLine>) => line.pass) ? 0 : 1;
}

process.exitCode = await main(process.argv.slice(2));
