import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import type { ControlDb } from "@server/common/control-db/client";
import { systemClock } from "@server/common/platform/clock";
import { digest } from "@server/common/platform/digest";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
import { type } from "arktype";
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { extractionKeyOf } from "./commit-results";
import { CommitReplicas, type ReplicaPlan } from "./commit-replicas";
import { createSeededJobRandom, makeJobFixture } from "./job-fixture";
import { makeTempDir } from "./tmp";
import { LATEST_TENANT_SCHEMA } from "./tenant-db-fixture";

export type CommitScenarioInput = {
  windows: number;
  tenants: number;
  chatsPerTenant: number;
  messagesPerWindow: number;
  maxMachines: number;
  apiKills: number;
  seed: number;
  leaseMs: number;
};
type Jobs = Awaited<ReturnType<typeof makeJobFixture>>["jobs"];
type Pool = ReturnType<typeof createTenantPool>;

const Report = type({
  event: "'worker_kill'",
  point: "string",
  jobId: "string",
  attempt: "number",
});

/** The scenario's windows: round-robin over tenants and their chats, each chat's in sequence order. */
export function scenarioWindows(input: r<CommitScenarioInput>) {
  const chats = input.tenants * input.chatsPerTenant;
  return Array.from({ length: input.windows }, (_, index) => {
    const tenant = index % input.tenants;
    const chat = Math.floor(index / input.tenants) % input.chatsPerTenant;
    const fromSeq = Math.floor(index / chats) * input.messagesPerWindow + 1;
    const chatKey = digest("scenario_chat", [tenant, chat]);
    return {
      tenantId: `tenant-${tenant}`,
      window: {
        chatKey,
        fromSeq,
        throughSeq: fromSeq + input.messagesPerWindow - 1,
        messageCount: input.messagesPerWindow,
        digest: digest("scenario_window", [chatKey, fromSeq]),
      },
    };
  });
}
type ScenarioWindow = ReturnType<typeof scenarioWindows>[number];

async function seedTenants(
  control: ControlDb,
  pool: Pool,
  input: r<CommitScenarioInput>,
) {
  const signal = AbortSignal.timeout(120_000);
  const rows = [];
  for (let tenant = 0; tenant < input.tenants; tenant++) {
    await pool.migrate(`tenant-${tenant}`, LATEST_TENANT_SCHEMA, signal);
    for (let chat = 0; chat < input.chatsPerTenant; chat++)
      rows.push({
        id: `chat-${tenant}-${chat}`,
        owner_tenant_id: `tenant-${tenant}`,
        chat_key: digest("scenario_chat", [tenant, chat]),
        network: "whatsapp" as const,
        account_id: "account",
        realm_id: null,
        conversation_id: `conversation-${tenant}-${chat}`,
      });
  }
  await control.run(control.db.insertInto("chats").values(rows));
}

async function enqueueWindows(
  jobs: Jobs,
  windows: readonly r<ScenarioWindow>[],
) {
  const signal = new AbortController().signal;
  for (let offset = 0; offset < windows.length; offset += 100) {
    const page = windows.slice(offset, offset + 100).map((item) => ({
      kind: "window" as const,
      idempotencyKey: `window-${item.window.digest}`,
      priority: 0,
      payload: {
        tenantId: item.tenantId,
        ...item.window,
        uploadLockGeneration: 1,
      },
    }));
    for (const result of await jobs.enqueueMany(page, signal))
      if (result.kind !== "enqueued") throw new Error("Window not enqueued");
  }
}

/**
 * The private origin every worker calls, routed to a live replica as the Fly
 * proxy would; `onRequest` sees each request's path.
 */
export function startProxy(
  ports: () => readonly number[],
  onRequest: (path: string) => void = () => undefined,
) {
  let turn = 0;
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      onRequest(new URL(request.url).pathname);
      const live = ports();
      if (live.length === 0) return new Response(null, { status: 503 });
      const target = new URL(request.url);
      target.host = `127.0.0.1:${live[turn++ % live.length]}`;
      try {
        const response = await fetch(target, {
          method: request.method,
          headers: request.headers,
          body: await request.arrayBuffer(),
        });
        const headers = new Headers(response.headers);
        headers.delete("content-length");
        headers.delete("content-encoding");
        return new Response(await response.arrayBuffer(), {
          status: response.status,
          headers,
        });
      } catch (error) {
        // The replica died under the request: the worker sees a gateway error and retries.
        return Response.json({ kind: String(error) }, { status: 502 });
      }
    },
  });
}

/** Worker kill reports over HTTP, so the driver counts them without reading pipes. */
function startReports() {
  const kills: (typeof Report.infer)[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      kills.push(Report.assert(await request.json()));
      return new Response(null, { status: 204 });
    },
  });
  return { url: `http://127.0.0.1:${server.port}/`, kills, server };
}

export function killPlans(
  input: r<Pick<CommitScenarioInput, "windows" | "apiKills" | "seed">>,
): ReplicaPlan[] {
  const random = createSeededJobRandom(input.seed);
  // Each incarnation dies after a seeded number of its own commits, spread over the run.
  const spacing = Math.max(
    4,
    Math.floor(input.windows / (2 * (input.apiKills + 1))),
  );
  const points = [0, 3, 99];
  return Array.from({ length: input.apiKills }, () => ({
    commit: 1 + Math.floor(spacing / 2) + Math.floor(random() * spacing),
    at: points[Math.floor(random() * points.length)]!,
  }));
}

async function succeeded(control: ControlDb): Promise<number> {
  const row = await control.db
    .selectFrom("jobs")
    .select(({ fn }) => fn.countAll<number>().as("count"))
    .where("kind", "=", "window")
    .where("state", "=", "succeeded")
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

export function killWorkers(machinesRoot: string): void {
  const path = join(machinesRoot, "registry", "registry.sqlite");
  if (!existsSync(path)) return;
  const registry = new Database(path, { readonly: true });
  try {
    const rows = registry
      .query(
        "SELECT pid FROM machine_events WHERE kind = 'booted' AND pid IS NOT NULL",
      )
      .all() as { pid: number }[];
    for (const { pid } of rows) {
      try {
        process.kill(pid, "SIGKILL");
      } catch (error) {
        if (!(
          error instanceof Error &&
          "code" in error &&
          error.code === "ESRCH"
        ))
          throw error;
      }
    }
  } finally {
    registry.close();
  }
}

/** What the tenant DBs and the control DB hold once every window is done. */
async function collect(
  control: ControlDb,
  pool: Pool,
  windows: readonly r<ScenarioWindow>[],
) {
  const signal = AbortSignal.timeout(120_000);
  const receipts: string[] = [];
  const batches: { batches: number }[] = [];
  for (const tenantId of new Set(windows.map((item) => item.tenantId))) {
    const rows = await pool.read(tenantId, signal, async (db) => ({
      receipts: await db
        .selectFrom("processing_receipts")
        .select("extraction_key")
        .execute(),
      batches: await db
        .selectFrom("memories")
        .select(({ fn }) =>
          fn.count<number>("created_at").distinct().as("batches"),
        )
        .groupBy("extraction_key")
        .execute(),
    }));
    if (rows.kind !== "ready") throw new Error("Tenant schema unsupported");
    receipts.push(...rows.value.receipts.map((row) => row.extraction_key));
    batches.push(
      ...rows.value.batches.map((row) => ({ batches: Number(row.batches) })),
    );
  }
  const jobs = await control.db
    .selectFrom("jobs")
    .select(["kind", "state", "attempt"])
    .execute();
  const targets = await control.db
    .selectFrom("replyable_targets")
    .select(({ fn }) => fn.countAll<number>().as("count"))
    .executeTakeFirstOrThrow();
  return {
    receipts: receipts.sort(),
    expectedReceipts: windows
      .map((item) => extractionKeyOf(item.window))
      .sort(),
    memoryBatches: batches,
    jobs,
    replyableTargets: Number(targets.count),
  };
}

/**
 * Windows from many tenants through two API replicas and local machines, with
 * seeded `kill -9` of replicas (before, between and after the commit's two
 * batches) and of workers (before, during and after their commit), and a fake
 * model that answers differently on every call. Returns what was committed.
 */
export async function openTenantPool(tenantRoot: string) {
  mkdirSync(tenantRoot);
  return createTenantPool(
    await createFileTenantDbProvider(tenantRoot),
    systemClock,
    {
      capacity: 64,
      renewBeforeMs: 0,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 10_000,
    },
    { oldestSchema: 1, readerVersion: 1 },
    tenantMigrations(EMBEDDING_DIMS),
    createLogger({ service: "test", strict: true, sink: () => {} }),
  );
}

/** The jobs not done yet, with their machines: what a stalled run is waiting on. */
export async function pendingJobs(control: ControlDb) {
  return JSON.stringify(
    await control.db
      .selectFrom("jobs")
      .leftJoin("worker_machines", "worker_machines.job_id", "jobs.id")
      .select([
        "jobs.state",
        "jobs.attempt",
        "jobs.error_code",
        "worker_machines.state as machine_state",
      ])
      .where("jobs.state", "!=", "succeeded")
      .limit(20)
      .execute(),
  );
}

/**
 * Windows from many tenants through two API replicas and local machines, with
 * seeded `kill -9` of replicas (before, between and after the commit's two
 * batches) and of workers (before, during and after their commit), and a fake
 * model that answers differently on every call. Returns what was committed.
 */
export async function runCommitScenario(
  input: r<CommitScenarioInput>,
  timeoutMs: number,
) {
  const started = performance.now();
  const signal = AbortSignal.timeout(timeoutMs);
  const fixture = await makeJobFixture({ maxAttempts: 40 });
  const root = await makeTempDir("telephone-computer-commit-scenario-");
  const tenantRoot = join(root, "tenants");
  const machinesRoot = join(root, "machines");
  const pool = await openTenantPool(tenantRoot);
  const reports = startReports();
  const windows = scenarioWindows(input);
  const replicas: CommitReplicas = new CommitReplicas(
    {
      machinesRoot,
      privateUrl: "",
      maxMachines: input.maxMachines,
      leaseMs: input.leaseMs,
      sweepMs: 50,
      maxAttempts: 40,
      workerEnv: {
        COMMIT_WINDOW: "none",
        COMMIT_KILL_SEED: String(input.seed),
        COMMIT_EVIDENCE_URL: reports.url,
      },
      controlDbUrl: fixture.url,
      tenantRoot,
    },
    killPlans(input),
  );
  const proxy = startProxy(() => replicas.ports());
  try {
    await seedTenants(fixture.control, pool, input);
    await enqueueWindows(fixture.jobs, windows);
    await replicas.start(2, `http://127.0.0.1:${proxy.port}`);
    await replicas.until(
      async () => (await succeeded(fixture.control)) === windows.length,
      signal,
    );
    const durationMs = Math.round(performance.now() - started);
    await replicas.stop();
    killWorkers(machinesRoot);
    return {
      durationMs,
      ...(await collect(fixture.control, pool, windows)),
      apiKills: replicas.kills,
      workerKills: reports.kills,
      commits: replicas.commitStates(),
    };
  } catch (error) {
    throw new Error(
      `${replicas.diagnose()}\npending ${await pendingJobs(fixture.control)}`,
      { cause: error },
    );
  } finally {
    await replicas.stop();
    killWorkers(machinesRoot);
    await proxy.stop(true);
    await reports.server.stop(true);
    await pool.close();
    rmSync(root, { recursive: true, force: true });
    await fixture.cleanup();
  }
}
