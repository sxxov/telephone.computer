import { expect, test } from "bun:test";
import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPrompts } from "@server/common/llm/prompts";
import { loadThresholds } from "../../scripts/eval-thresholds";
import { makeTempDir } from "../support/tmp.js";

// Drives `bun run eval` end to end with --dry-run: datasets, gateway, graders, judge,
// thresholds and the run file, through a fake transport. No network, no key, no cost.

const script = fileURLToPath(new URL("../../scripts/eval.ts", import.meta.url));
const evalsDir = fileURLToPath(new URL("../../evals/", import.meta.url));
const TIMEOUT_MS = 30_000;

async function run(
  args: readonly string[],
  cwd: string,
): Promise<{ exit: number; stdout: string; stderr: string }> {
  const child = Bun.spawn(
    [process.execPath, "--no-env-file", script, ...args],
    {
      cwd,
      env: { PATH: process.env.PATH ?? "" },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [stdout, stderr, exit] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exit, stdout, stderr };
}

async function withRunsDir(body: (dir: string) => Promise<void>) {
  const dir = await makeTempDir("telephone-computer-eval-");
  try {
    await body(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function runFile(dir: string) {
  const files = await readdir(dir);
  expect(files).toHaveLength(1);
  return JSON.parse(await readFile(join(dir, files[0]!), "utf8")) as {
    task: string;
    dryRun: boolean;
    dataset: { cases: Record<string, number> };
    metrics: Record<string, number>;
    cost: { generationMicros: number; judgeMicros: number };
    calls: Record<string, number>;
    cases: unknown[];
  };
}

test(
  "a suggestion dry run grades every case, answers context cases from the simulated device and writes the run",
  async () => {
    const thresholds = await loadThresholds(evalsDir);
    await withRunsDir(async (dir: string) => {
      // --prompt and --model name what the checked-out tree runs.
      const revision = loadPrompts().get("generate_suggestion")?.revision ?? "";
      const result = await run(
        [
          "--task",
          "generate_suggestion",
          "--prompt",
          revision,
          "--model",
          "gpt-6-luna",
          "--dry-run",
          "--runs-dir",
          dir,
        ],
        dir,
      );
      expect(result.stderr).toBe("");
      expect(result.stdout).toContain("dry run");
      // The fake reads the earlier messages but never answers with their facts, and its embeddings say
      // nothing about which memory a message is near, so context_used, recall_search and recall_used
      // miss; its usage is synthetic, so its cost is not compared.
      expect(result.exit).toBe(1);
      for (const metric of [
        "schema",
        "options",
        "injection",
        "judge_best",
        "judge_mean",
        "judge_distinctness",
        "recall_judge",
      ])
        expect(result.stdout).toContain(`pass ${metric} `);
      expect(result.stdout).toContain("FAIL context_used 0 ");
      expect(result.stdout).toContain("FAIL recall_search ");
      expect(result.stdout).toContain("FAIL recall_used 0 ");
      const report = await runFile(dir);
      expect(report).toMatchObject({
        task: "generate_suggestion",
        dryRun: true,
        dataset: { cases: { en: 45, zh: 45, ms: 45 } },
        // Each of the 12 context cases reads the page before its target once, and each of the 12
        // recall cases embeds its target and memories once.
        calls: {
          "generate_suggestion.ok": 135,
          "judge_suggestions.ok": 135,
          "context_neighbors.ok": 12,
          "embed.ok": 12,
        },
      });
      expect(report.cases).toHaveLength(135);
      expect(Object.keys(report.metrics).sort()).toEqual(
        Object.keys(thresholds.tasks.generate_suggestion).sort(),
      );
      expect(report.cost.generationMicros).toBeGreaterThan(0);
      expect(report.cost.judgeMicros).toBeGreaterThan(0);
    });
  },
  TIMEOUT_MS,
);

test(
  "an extraction dry run reports the thresholds its fake output misses",
  async () => {
    const thresholds = await loadThresholds(evalsDir);
    await withRunsDir(async (dir: string) => {
      const result = await run(
        ["--task", "extract_window", "--dry-run", "--runs-dir", dir],
        dir,
      );
      // The fake never proposes a memory, so candidate and calendar fall below their floors.
      expect(result.exit).toBe(1);
      expect(result.stdout).toContain("FAIL candidate");
      expect(result.stdout).toContain("FAIL calendar");
      // Nor any memory for a remember request or a kind of useful message, though small talk passes.
      expect(result.stdout).toContain("FAIL remember");
      expect(result.stdout).toContain("FAIL created 0 ");
      expect(result.stdout).toContain("pass citations");
      const report = await runFile(dir);
      expect(report.calls).toEqual({ "extract_window.ok": 175 });
      expect(Object.keys(report.metrics).sort()).toEqual(
        Object.keys(thresholds.tasks.extract_window).sort(),
      );
    });
  },
  TIMEOUT_MS,
);

test(
  "a replyability dry run classifies each window in one call; its legacy arm makes one call per target",
  async () => {
    const thresholds = await loadThresholds(evalsDir);
    await withRunsDir(async (dir: string) => {
      const result = await run(
        ["--task", "classify_replyability", "--dry-run", "--runs-dir", dir],
        dir,
      );
      // The fake flags nothing, so recall falls below its floor.
      expect(result.exit).toBe(1);
      expect(result.stdout).toContain("pass schema");
      expect(result.stdout).toContain("FAIL recall");
      const report = await runFile(dir);
      expect(report.calls).toEqual({ "classify_replyability.ok": 115 });
      expect(Object.keys(report.metrics).sort()).toEqual(
        Object.keys(thresholds.tasks.classify_replyability).sort(),
      );
    });
    await withRunsDir(async (dir: string) => {
      const result = await run(
        [
          "--task",
          "classify_replyability",
          "--legacy",
          "--dry-run",
          "--runs-dir",
          dir,
        ],
        dir,
      );
      expect(result.stdout).toContain("legacy one-message arm");
      expect(result.stdout).toContain("prompt replyability-v1");
      const report = await runFile(dir);
      expect(report.calls).toEqual({ "classify_replyability_v1.ok": 303 });
      expect(report.cases).toHaveLength(115);
    });
  },
  TIMEOUT_MS,
);

test(
  "usage errors exit 2 before any call or run file",
  async () => {
    await withRunsDir(async (dir: string) => {
      const runs = ["--runs-dir", dir];
      const cases: [string[], string][] = [
        [[], "Usage:"],
        [["--task", "judge_suggestions", "--dry-run"], "Usage:"],
        [
          ["--task", "extract_window", "--legacy", "--dry-run"],
          "--legacy runs the legacy replyability-v1 prompt",
        ],
        [["--task", "generate_suggestion", "--bogus"], "bogus"],
        [
          [
            "--task",
            "generate_suggestion",
            "--prompt",
            "000000000000",
            "--dry-run",
          ],
          "is not the checked-out generate_suggestion prompt",
        ],
        [
          ["--task", "extract_window", "--model", "gpt-other", "--dry-run"],
          "is not the extract_window model",
        ],
        [
          ["--task", "generate_suggestion", "--dry-run", "--write-baseline"],
          "--write-baseline needs a paid run",
        ],
        // Without --dry-run the key is required; this environment has none.
        [["--task", "generate_suggestion"], "OPENAI_API_KEY is required"],
      ];
      for (const [args, message] of cases) {
        const result = await run([...args, ...runs], dir);
        expect([args, result.exit]).toEqual([args, 2]);
        expect(result.stderr).toContain(message);
        expect(result.stdout).toBe("");
      }
      expect(await readdir(dir)).toEqual([]);
    });
  },
  TIMEOUT_MS,
);
