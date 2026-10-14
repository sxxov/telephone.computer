// A worker entrypoint for the ingest load test (P2-09): the production steps
// (media, extraction, replyability, embedding, commit) on the production
// gateway, against whatever model LLM_BASE_URL names, plus test evidence. It
// reports its boot (and whether its scratch directory held a marker), each
// window it starts (the first one tells the fake source to connect), and
// seeded SIGKILLs before, during and after a commit. It leaves a marker in
// scratch at boot and again at exit, after the app cleared scratch, so only
// the platform recreate can remove it (C103).
import { createLogger } from "@server/common/platform/logger";
import { digest } from "@server/common/platform/digest";
import {
  windowSteps,
  type PipelineStep,
  type StepFactory,
  type WindowState,
} from "@server/ingest-worker/pipeline";
import { extractStep } from "@server/ingest-worker/pipeline/extract";
import { mediaStep } from "@server/ingest-worker/pipeline/media";
import { replyabilityStep } from "@server/ingest-worker/pipeline/replyability";
import { runWorkerProcess } from "@server/ingest-worker/process";
import { type } from "arktype";
import {
  appendFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

const Env = type({
  BOOT_ID: "string > 0",
  SCRATCH_DIR: "string > 0",
  JOB_ID: "string > 0",
  PORT: "string.integer.parse",
  INGEST_EVIDENCE_URL: "string > 0",
  INGEST_EVIDENCE_FILE: "string > 0",
  "INGEST_KILL_SEED?": "string.integer.parse",
  /** A history job's time budget; the production ten minutes when unset. */
  "INGEST_HISTORY_BUDGET_MS?": "string.integer.parse",
});
const env = Env.assert(process.env);
const MARKER = join(env.SCRATCH_DIR, ".boot-marker");
type KillPoint = "before_commit" | "mid_commit" | "after_commit";
type ApiClient = Parameters<StepFactory>[1];
// Each window rolls once per attempt: about one kill per twenty windows over a job's first two attempts.
const KILL_SPREAD = 320;

async function report(body: r<Record<string, unknown>>): Promise<void> {
  const response = await fetch(env.INGEST_EVIDENCE_URL, {
    method: "POST",
    body: JSON.stringify({
      ...body,
      bootId: env.BOOT_ID,
      jobId: env.JOB_ID,
      pid: process.pid,
      at: Date.now(),
    }),
  });
  if (response.status !== 204) throw new Error("Evidence report refused");
}

// What the process held when it booted: a marker means the platform did not wipe scratch.
const marker = existsSync(MARKER) ? readFileSync(MARKER, "utf8") : null;
await report({ event: "booted", marker });
writeFileSync(MARKER, env.BOOT_ID);
process.on("exit", (code) => {
  writeFileSync(MARKER, env.BOOT_ID);
  appendFileSync(
    env.INGEST_EVIDENCE_FILE,
    `${JSON.stringify({
      bootId: env.BOOT_ID,
      jobId: env.JOB_ID,
      code,
      startedAt: Math.round(performance.timeOrigin),
      exitedAt: Date.now(),
      maxRssKb: process.resourceUsage().maxRSS,
    })}\n`,
  );
});

/** The process's one job, one window at a time: the window in flight and its planned kill. */
const plan: {
  first: boolean;
  kill: KillPoint | null;
  state: r<WindowState> | undefined;
} = { first: true, kill: null, state: undefined };

/** Seeded per window and attempt; only a job's first two attempts die, so every job can finish. */
function killPoint(state: r<WindowState>): KillPoint | null {
  if (env.INGEST_KILL_SEED === undefined || state.job.job.attempt > 2)
    return null;
  const roll =
    Number.parseInt(
      digest("worker_kill", [
        env.INGEST_KILL_SEED,
        state.ref.digest,
        state.job.job.attempt,
      ]).slice(0, 8),
      16,
    ) % KILL_SPREAD;
  if (roll < 8) return "before_commit";
  if (roll < 12) return "mid_commit";
  if (roll < 16) return "after_commit";
  return null;
}

async function die(state: r<WindowState>, point: KillPoint): Promise<never> {
  await report({
    event: "worker_kill",
    point,
    attempt: state.job.job.attempt,
    window: state.ref.digest,
    maxRssKb: process.resourceUsage().maxRSS,
  });
  process.kill(process.pid, "SIGKILL");
  return new Promise<never>(() => undefined);
}

/** Before validation: reports the window (the first report lets the source connect) and plans its kill. */
const evidence: PipelineStep = {
  name: "evidence",
  async run(state) {
    plan.state = state;
    plan.kill = killPoint(state);
    await report({
      event: "window",
      first: plan.first,
      port: env.PORT,
      attempt: state.job.job.attempt,
      window: state.ref.digest,
    });
    plan.first = false;
    return { kind: "skipped" };
  },
};

/** After the results are made, before they are embedded and committed. */
const killBeforeCommit: PipelineStep = {
  name: "kill_before_commit",
  async run(state) {
    if (plan.kill === "before_commit") await die(state, plan.kill);
    return { kind: "skipped" };
  },
};

/** The commit, with the worker dying while it is in flight or right after it answered. */
function dyingApi(api: r<ApiClient>): ApiClient {
  return {
    ...api,
    commit: async (body, signal) => {
      const point = plan.kill;
      if (point !== "mid_commit" && point !== "after_commit")
        return api.commit(body, signal);
      const sent = api.commit(body, signal);
      if (point === "mid_commit") {
        void sent.then(
          () => undefined,
          (error: unknown) => error,
        );
        await Bun.sleep(2);
        return die(plan.state!, point);
      }
      await sent;
      return die(plan.state!, point);
    },
  };
}

const logger = createLogger({ service: "ingest-worker" });

await runWorkerProcess(
  (admitted, api, llm) => [
    evidence,
    ...windowSteps(
      admitted,
      dyingApi(api),
      [
        mediaStep(llm, logger),
        extractStep(llm, api),
        replyabilityStep(llm),
        killBeforeCommit,
      ],
      llm,
    ),
  ],
  ...(env.INGEST_HISTORY_BUDGET_MS === undefined
    ? []
    : [env.INGEST_HISTORY_BUDGET_MS]),
);
