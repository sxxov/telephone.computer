import {
  CONTROL_RUNTIME_POLICY,
  MACHINE_POOL_POLICY,
} from "@server/api/limits";
import type { ControlDb } from "@server/common/control-db/client";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { CommitReplicas } from "./commit-replicas";
import {
  killPlans,
  killWorkers,
  openTenantPool,
  pendingJobs,
  startProxy,
} from "./commit-scenario";
import { startHistorySource } from "./history-source";
import { collectIngest } from "./ingest-scenario-collect";
import {
  createApiCalls,
  createLineStats,
  exitRecords,
  type LineStats,
  startWorkerEvidence,
} from "./ingest-scenario-evidence";
import { planHistories, seedHistories } from "./ingest-scenario-seed";
import {
  SCENARIO_LLM_POLICY,
  startIngestLlm,
  type IngestLlmPolicy,
} from "./ingest-llm";
import { makeJobFixture } from "./job-fixture";
import type { Plan, Sample } from "./ingest-scenario-seed";
import type { SyntheticHistoryInput } from "./synthetic-history";
import { makeTempDir } from "./tmp";
import { machineEvents } from "./worker-device";

// The ingest load test (P2-09): synthetic WhatsApp-shaped histories imported
// end to end. A fake source (one device per tenant) streams history windows
// over the job sockets to production workers on local machines (the fake
// Fly), which call a fake or real model and commit through two API replicas
// behind a private proxy. Workers and replicas can be SIGKILLed at seeded
// points. It returns what was committed and what the run cost.

export type IngestScenarioInput = SyntheticHistoryInput & {
  maxMachines: number;
  /** Replica incarnations killed at seeded commits. */
  apiKills: number;
  /** Seeded worker kills before, during and after commits. */
  workerKills: boolean;
  leaseMs: number;
  /** A history job's time budget; jobs past it yield and resume. */
  historyBudgetMs?: number;
  /** Only some chats' oldest windows (the live sample). */
  sample?: Sample;
  /** Stop the run once its model calls cost this much (paid runs). */
  budgetMicros?: number;
  /** The fake model with this policy, or a real endpoint and key. */
  llm:
    | { kind: "fake"; policy?: IngestLlmPolicy }
    | { kind: "live"; baseUrl: string; apiKey: string };
  /** Count each replica's control and tenant DB calls. */
  countRoundTrips: boolean;
  /** Look for sample message texts in every output line. */
  checkLeaks: boolean;
  /** The production queue limit by default (target §4.5). */
  maxQueuedJobs?: number;
  /** The replicas' job sweep; fast by default, so kills are reaped quickly. */
  sweepMs?: number;
};

/** Every run done and every history job succeeded. */
async function importDone(control: ControlDb): Promise<boolean> {
  const row = await control.db
    .selectFrom("history_runs")
    .select(({ fn }) => fn.countAll<number>().as("open"))
    .where("state", "<>", "done")
    .executeTakeFirstOrThrow();
  if (Number(row.open) !== 0) return false;
  const jobs = await control.db
    .selectFrom("jobs")
    .select(({ fn }) => fn.countAll<number>().as("open"))
    .where("kind", "=", "history")
    .where("state", "<>", "succeeded")
    .executeTakeFirstOrThrow();
  return Number(jobs.open) === 0;
}

function workerEnv(
  input: r<IngestScenarioInput>,
  evidenceUrl: string,
  evidenceFile: string,
): Record<string, string> {
  return {
    INGEST_EVIDENCE_URL: evidenceUrl,
    INGEST_EVIDENCE_FILE: evidenceFile,
    ...(input.workerKills ? { INGEST_KILL_SEED: String(input.seed) } : {}),
    ...(input.historyBudgetMs === undefined
      ? {}
      : { INGEST_HISTORY_BUDGET_MS: String(input.historyBudgetMs) }),
  };
}

type Paths = { root: string; tenants: string; machines: string; exits: string };
type Fixture = Awaited<ReturnType<typeof makeJobFixture>>;

/** Two replica slots running the ingest worker on local machines; `onLine` sees every output line. */
function replicasFor(
  input: r<IngestScenarioInput>,
  paths: r<Paths>,
  links: r<{
    controlDbUrl: string;
    evidenceUrl: string;
    llmBaseUrl: string;
    windows: number;
  }>,
  onLine: (text: string) => void,
) {
  return new CommitReplicas(
    {
      machinesRoot: paths.machines,
      privateUrl: "",
      maxMachines: input.maxMachines,
      leaseMs: input.leaseMs,
      sweepMs: input.sweepMs ?? 50,
      maxAttempts: 40,
      workerEnv: workerEnv(input, links.evidenceUrl, paths.exits),
      controlDbUrl: links.controlDbUrl,
      tenantRoot: paths.tenants,
      worker: "ingest",
      llmBaseUrl: links.llmBaseUrl,
      deviceConnectTimeoutMs: 30_000,
      countRoundTrips: input.countRoundTrips,
      ...(input.llm.kind === "live" ? { llmApiKey: input.llm.apiKey } : {}),
    },
    killPlans({
      windows: links.windows,
      apiKills: input.apiKills,
      seed: input.seed,
    }),
    (_line, text) => onLine(text),
  );
}

async function setUp(input: r<IngestScenarioInput>, plan: r<Plan>) {
  const fixture: Fixture = await makeJobFixture({
    maxAttempts: 40,
    maxQueuedJobs: input.maxQueuedJobs ?? CONTROL_RUNTIME_POLICY.maxQueuedJobs,
  });
  const root = await makeTempDir("telephone-computer-ingest-scenario-");
  const paths: Paths = {
    root,
    tenants: join(root, "tenants"),
    machines: join(root, "machines"),
    exits: join(root, "worker-exits.jsonl"),
  };
  const source = startHistorySource(
    fixture.control,
    plan.chats,
    MACHINE_POOL_POLICY.maxRunningHistoryJobsPerTenant,
  );
  return {
    fixture,
    paths,
    pool: await openTenantPool(paths.tenants),
    source,
    evidence: startWorkerEvidence((jobId, port) => source.connect(jobId, port)),
    llm:
      input.llm.kind === "fake"
        ? startIngestLlm(input.llm.policy ?? SCENARIO_LLM_POLICY)
        : undefined,
    stats: createLineStats(input.checkLeaks ? plan.samples : []),
    api: createApiCalls(),
  };
}

type SetUp = Awaited<ReturnType<typeof setUp>>;

/** Aggregates one output line; a paid run stops once its model calls cost its budget. */
function onLine(
  stats: r<LineStats>,
  budgetMicros: number | undefined,
  budget: AbortController,
  text: string,
) {
  stats.onLine(text);
  if (budgetMicros !== undefined && stats.costMicros() > budgetMicros)
    budget.abort(new Error(`Model budget spent: ${stats.costMicros()} micros`));
}

/** What the run's processes reported while it ran. */
function observed(
  run: r<Pick<SetUp, "evidence" | "paths" | "api" | "llm" | "stats">>,
  processes: r<{
    source: SetUp["source"]["counts"];
    kills: CommitReplicas["kills"];
    commits: Record<string, number>;
  }>,
) {
  return {
    reports: run.evidence.reports,
    sourceFailures: run.evidence.failures,
    source: processes.source,
    exits: exitRecords(run.paths.exits),
    registry: machineEvents(run.paths.machines),
    apiKills: processes.kills,
    commits: processes.commits,
    apiCalls: run.api.calls,
    llm: run.stats.llm,
    fakeLlm: run.llm?.counts,
    roundTrips: run.stats.roundTrips(),
    leaks: run.stats.leaks,
    driverMaxRssKb: process.resourceUsage().maxRSS,
  };
}

/** Runs one import and returns its plan, what was committed and what it took. */
export async function runIngestScenario(
  input: r<IngestScenarioInput>,
  timeoutMs: number,
) {
  const started = performance.now();
  const budget = new AbortController();
  const signal = AbortSignal.any([
    AbortSignal.timeout(timeoutMs),
    budget.signal,
  ]);
  const plan = planHistories(input, input.sample);
  const planMs = Math.round(performance.now() - started);
  const run = await setUp(input, plan);
  const { fixture, paths, pool, source, evidence, llm, stats, api } = run;
  const replicas = replicasFor(
    input,
    paths,
    {
      controlDbUrl: fixture.url,
      evidenceUrl: evidence.url,
      llmBaseUrl: input.llm.kind === "live" ? input.llm.baseUrl : llm!.baseUrl,
      windows: plan.windows,
    },
    (text) => onLine(stats, input.budgetMicros, budget, text),
  );
  const proxy = startProxy(() => replicas.ports(), api.onRequest);
  try {
    const starts = await seedHistories(fixture, pool, plan);
    const importStarted = performance.now();
    await replicas.start(2, `http://127.0.0.1:${proxy.port}`);
    await replicas.until(() => importDone(fixture.control), signal);
    const importMs = Math.round(performance.now() - importStarted);
    await replicas.drain(10_000);
    killWorkers(paths.machines);
    await evidence.settled();
    return {
      plan,
      starts,
      timing: {
        planMs,
        importMs,
        totalMs: Math.round(performance.now() - started),
      },
      // A real model's memories may quote messages, so only fake runs scan the databases.
      collected: await collectIngest(
        fixture.control,
        fixture.url,
        pool,
        paths.tenants,
        plan,
        input.checkLeaks && input.llm.kind === "fake" ? plan.samples : [],
      ),
      ...observed(run, {
        source: source.counts,
        kills: replicas.kills,
        commits: replicas.commitStates(),
      }),
    };
  } catch (error) {
    throw new Error(
      `${replicas.diagnose()}\npending ${await pendingJobs(fixture.control)}\nsource ${JSON.stringify(source.counts)} ${String(evidence.failures[0] ?? "")}`,
      { cause: error },
    );
  } finally {
    await replicas.stop();
    killWorkers(paths.machines);
    await proxy.stop(true);
    await evidence.stop();
    await llm?.stop();
    await pool.close();
    rmSync(paths.root, { recursive: true, force: true });
    await fixture.cleanup();
  }
}
export type IngestScenarioResult = Awaited<
  ReturnType<typeof runIngestScenario>
>;
