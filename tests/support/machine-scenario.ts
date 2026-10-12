import type { ControlDb } from "@server/common/control-db/client";
import { createLogger } from "@server/common/platform/logger";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setFileClock } from "./file-clock";
import { makeJobFixture } from "./job-fixture";
import { spawnMachineApi, type ApiEvent } from "./machine-api-process";
import { startEvidence } from "./machine-evidence";
import { makeTempDir } from "./tmp";

type ScenarioInput = { jobs: number; tenants: number; maxMachines: number };
type Paths = { machines: string; tenants: string; hold: string; clock: string };
type Evidence = ReturnType<typeof startEvidence>;
type Jobs = Awaited<ReturnType<typeof makeJobFixture>>["jobs"];
export type RegistryEvent = {
  seq: number;
  machine_id: string;
  kind: string;
  boot_id: string | null;
  pid: number | null;
};

const START_MS = 1_000;
const LEASE_MS = 100;

function hex(value: number) {
  return value.toString(16).padStart(64, "0");
}

function windowJob(job: number, tenants: number) {
  const tenant = job % tenants;
  // Two chats per tenant, so a chat's fencing jobs queue behind each other.
  // Job 0 (the held one) has a chat of its own, so nothing waits on its fence.
  const chat =
    job === 0 ? tenants * 2 : tenant * 2 + (Math.floor(job / tenants) % 2);
  return {
    kind: "window" as const,
    idempotencyKey: `scenario-window-${job}`,
    priority: 1,
    payload: {
      tenantId: `tenant-${tenant}`,
      chatKey: hex(chat + 1),
      fromSeq: job,
      throughSeq: job,
      messageCount: 1,
      digest: hex(job + 1),
      uploadLockGeneration: 1,
    },
  };
}

async function enqueueJobs(
  jobs: Jobs,
  signal: AbortSignal,
  input: r<ScenarioInput>,
) {
  const ids: string[] = [];
  for (let offset = 0; offset < input.jobs; offset += 100) {
    const page = Array.from(
      { length: Math.min(100, input.jobs - offset) },
      (_, index) => windowJob(offset + index, input.tenants),
    );
    for (const result of await jobs.enqueueMany(page, signal)) {
      if (result.kind !== "enqueued")
        throw new Error("Scenario job not enqueued");
      ids.push(result.jobId);
    }
  }
  return ids;
}

/** Re-checks whenever a replica logs (every tick) or a worker reports. */
async function until(
  check: () => Promise<boolean>,
  targets: readonly EventTarget[],
  signal: AbortSignal,
) {
  for (;;) {
    signal.throwIfAborted();
    const next = Promise.withResolvers<void>();
    const wake = () => next.resolve();
    const abort = () => next.reject(signal.reason);
    for (const target of targets) target.addEventListener("changed", wake);
    signal.addEventListener("abort", abort, { once: true });
    try {
      if (await check()) return;
      await next.promise;
    } finally {
      for (const target of targets) target.removeEventListener("changed", wake);
      signal.removeEventListener("abort", abort);
    }
  }
}

async function succeeded(control: ControlDb, jobId?: string) {
  let query = control.db
    .selectFrom("jobs")
    .select(({ fn }) => fn.countAll<number>().as("count"))
    .where("state", "=", "succeeded");
  if (jobId !== undefined) query = query.where("id", "=", jobId);
  return Number((await query.executeTakeFirstOrThrow()).count);
}

function readRegistry(root: string): RegistryEvent[] {
  if (!existsSync(join(root, "registry", "registry.sqlite"))) return [];
  const registry = new Database(join(root, "registry", "registry.sqlite"), {
    readonly: true,
  });
  try {
    return registry
      .query(
        "SELECT seq, machine_id, kind, boot_id, pid FROM machine_events ORDER BY seq",
      )
      .all() as RegistryEvent[];
  } finally {
    registry.close();
  }
}

function killMachines(root: string) {
  for (const event of readRegistry(root)) {
    if (event.kind !== "booted" || event.pid === null) continue;
    try {
      process.kill(event.pid, "SIGKILL");
    } catch (error) {
      if (!(
        error instanceof Error &&
        "code" in error &&
        error.code === "ESRCH"
      ))
        throw error;
    }
  }
}

/** The API replica processes; every machine they boot is killed on the way out. */
class Replicas {
  readonly #list: ReturnType<typeof spawnMachineApi>[] = [];
  readonly #machines: string;

  constructor(machines: string) {
    this.#machines = machines;
  }

  spawn(
    options: r<Parameters<typeof spawnMachineApi>[0]>,
    signal: AbortSignal,
  ) {
    this.#list.push(spawnMachineApi(options, signal));
  }

  async ready() {
    await Promise.all(this.#list.map((replica) => replica.ready));
  }

  events(): ApiEvent[] {
    return this.#list.flatMap((replica) => replica.events);
  }

  changes(): EventTarget[] {
    return this.#list.map((replica) => replica.changed);
  }

  async stop(signal: "SIGTERM" | "SIGKILL") {
    if (signal === "SIGKILL") killMachines(this.#machines);
    for (const replica of this.#list)
      if (replica.child.exitCode === null) replica.child.kill(signal);
    return Promise.allSettled(this.#list.map((replica) => replica.exited));
  }
}

async function runReplicas(
  setup: r<{ url: string; paths: Paths; input: ScenarioInput; held: string }>,
  evidence: r<Evidence>,
  replicas: Replicas,
  control: ControlDb,
  signal: AbortSignal,
) {
  for (const seed of [1, 2])
    replicas.spawn(
      {
        url: setup.url,
        tenantRoot: setup.paths.tenants,
        root: setup.paths.machines,
        clockFile: setup.paths.clock,
        holdDir: setup.paths.hold,
        evidenceUrl: evidence.url,
        maxMachines: setup.input.maxMachines,
        leaseMs: LEASE_MS,
        sweepMs: 20,
        seed,
      },
      signal,
    );
  await replicas.ready();
  const targets = [evidence.changed, ...replicas.changes()];
  await until(
    async () =>
      evidence.reports.some((report) => report.event === "holding") &&
      (await succeeded(control)) === setup.input.jobs - 1,
    targets,
    signal,
  );
  const holding = evidence.reports.find((report) => report.event === "holding");
  // Kill the machine mid-job, then let its lease expire on the shared clock.
  process.kill(holding!.pid, "SIGKILL");
  setFileClock(setup.paths.clock, START_MS + LEASE_MS * 10);
  await until(
    async () => (await succeeded(control, setup.held)) === 1,
    targets,
    signal,
  );
  return holding!;
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ESRCH")
      return false;
    throw error;
  }
}

/** Claimed jobs that never completed, with their process state and machine history. */
function stuck(evidence: r<Evidence>, machines: string) {
  const done = new Set(
    evidence.reports
      .filter((report) => report.event === "completed")
      .map((report) => report.bootId),
  );
  const registry = readRegistry(machines);
  return evidence.reports
    .filter(
      (report) =>
        report.event === "claimed" &&
        !done.has(report.bootId) &&
        !evidence.reports.some(
          (other) =>
            other.event === "holding" && other.bootId === report.bootId,
        ),
    )
    .map((report) => ({
      ...report,
      alive: alive(report.pid),
      machine: registry.filter(
        (event) => event.machine_id === report.machineId,
      ),
    }));
}

async function diagnose(
  evidence: r<Evidence>,
  replicas: Replicas,
  machines: string,
) {
  const unfinished = stuck(evidence, machines);
  const exits = await replicas.stop("SIGKILL");
  const count = (names: readonly string[]) => {
    const counts: Record<string, number> = {};
    for (const name of names) counts[name] = (counts[name] ?? 0) + 1;
    return JSON.stringify(counts);
  };
  const events = replicas.events();
  return [
    "Machine scenario failed",
    `reports ${count(evidence.reports.map((report) => report.event))}`,
    `api ${count(events.map((event) => event.event))}`,
    `errors ${JSON.stringify(events.filter((event) => event.level === "error"))}`,
    `unfinished ${JSON.stringify(unfinished)}`,
    ...exits.map((exit) =>
      exit.status === "fulfilled" ? exit.value.stderr.slice(-2000) : "",
    ),
  ].join("\n");
}

async function makePaths() {
  const root = await makeTempDir("telephone-computer-machine-scenario-");
  const paths = {
    machines: join(root, "machines"),
    tenants: join(root, "tenants"),
    hold: join(root, "hold"),
    clock: join(root, "clock"),
  };
  mkdirSync(paths.hold);
  mkdirSync(paths.tenants);
  setFileClock(paths.clock, START_MS);
  return { root, paths };
}

export async function runMachineScenario(
  input: r<ScenarioInput>,
  timeoutMs: number,
) {
  const started = performance.now();
  const signal = AbortSignal.timeout(timeoutMs);
  const fixture = await makeJobFixture();
  const { root, paths } = await makePaths();
  const evidence = startEvidence();
  const replicas = new Replicas(paths.machines);
  try {
    const jobIds = await enqueueJobs(fixture.jobs, fixture.signal, input);
    const held = jobIds[0]!;
    writeFileSync(join(paths.hold, held), "");
    const setup = { url: fixture.url, paths, input, held };
    const holding = await runReplicas(
      setup,
      evidence,
      replicas,
      fixture.control,
      signal,
    );
    const durationMs = performance.now() - started;
    const exits = await replicas.stop("SIGTERM");
    const jobs = await fixture.control.db
      .selectFrom("jobs")
      .select(["id", "state", "attempt", "error_code"])
      .execute();
    const live = await fixture.control.db
      .selectFrom("worker_machines")
      .select("machine_id")
      .where("destroyed_at", "is", null)
      .execute();
    createLogger({ service: "test", strict: true }).info(
      "machine.scenario_completed",
      { count: input.jobs, durationMs },
    );
    return {
      input,
      held,
      holding,
      jobIds,
      jobs,
      liveRows: live.length,
      exits,
      reports: [...evidence.reports],
      registry: readRegistry(paths.machines),
      apiEvents: replicas.events(),
      durationMs,
    };
  } catch (error) {
    throw new Error(await diagnose(evidence, replicas, paths.machines), {
      cause: error,
    });
  } finally {
    await replicas.stop("SIGKILL");
    await evidence.cleanup();
    rmSync(root, { recursive: true, force: true });
    await fixture.cleanup();
  }
}
