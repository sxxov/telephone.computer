import type { ControlDb } from "@server/common/control-db/client";
import { digest } from "@server/common/platform/digest";
import { type } from "arktype";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { extractionKeyOf } from "./commit-results";
import { CommitReplicas } from "./commit-replicas";
import {
  killPlans,
  killWorkers,
  openTenantPool,
  pendingJobs,
  startProxy,
} from "./commit-scenario";
import {
  fundHistoryChat,
  historyWindows,
  startHistoryRun,
} from "./history-fixture";
import { makeJobFixture } from "./job-fixture";
import { makeTempDir } from "./tmp";
import { LATEST_TENANT_SCHEMA } from "./tenant-db-fixture";

export type HistoryScenarioInput = {
  tenants: number;
  chatsPerTenant: number;
  messagesPerChat: number;
  messagesPerWindow: number;
  maxMachines: number;
  apiKills: number;
  seed: number;
  leaseMs: number;
  /** A history job's time budget; jobs yield and resume from their checkpoint past it. */
  historyBudgetMs?: number;
};
type Fixture = Awaited<ReturnType<typeof makeJobFixture>>;
type Pool = Awaited<ReturnType<typeof openTenantPool>>;
type Chat = {
  tenantId: string;
  chatKey: string;
  windows: ReturnType<typeof historyWindows>;
};

const Report = type({
  event: "'worker_kill' | 'extract'",
  "point?": "string",
  jobId: "string",
  attempt: "number",
  "window?": "string",
});
export type Report = typeof Report.infer;

/** Each tenant's chats and their content-free history windows. */
export function scenarioChats(input: r<HistoryScenarioInput>): Chat[] {
  return Array.from(
    { length: input.tenants * input.chatsPerTenant },
    (_, index) => {
      const tenant = Math.floor(index / input.chatsPerTenant);
      const chatKey = digest("history_scenario_chat", [tenant, index]);
      return {
        tenantId: `tenant-${tenant}`,
        chatKey,
        windows: historyWindows(
          chatKey,
          Math.ceil(input.messagesPerChat / input.messagesPerWindow),
          input.messagesPerWindow,
        ),
      };
    },
  );
}

/** Worker reports (kills and extractions) over HTTP, so the driver reads no pipes. */
function startReports() {
  const reports: Report[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      reports.push(Report.assert(await request.json()));
      return new Response(null, { status: 204 });
    },
  });
  return { url: `http://127.0.0.1:${server.port}/`, reports, server };
}

/** Tenant DBs, registered chats, funding and upload locks, then one run per chat started as the route does. */
async function seed(
  fixture: Readonly<Pick<Fixture, "control" | "jobs">>,
  pool: Pool,
  chats: readonly r<Chat>[],
) {
  const signal = AbortSignal.timeout(120_000);
  for (const tenantId of new Set(chats.map((chat) => chat.tenantId)))
    await pool.migrate(tenantId, LATEST_TENANT_SCHEMA, signal);
  await fixture.control.run(
    fixture.control.db.insertInto("chats").values(
      chats.map((chat, index) => ({
        id: `chat-${index}`,
        owner_tenant_id: chat.tenantId,
        chat_key: chat.chatKey,
        network: "whatsapp" as const,
        account_id: "account",
        realm_id: null,
        conversation_id: `conversation-${index}`,
      })),
    ),
  );
  for (const chat of chats) {
    await fundHistoryChat(fixture.control, {
      tenantId: chat.tenantId,
      chatKey: chat.chatKey,
      deviceId: `device-${chat.tenantId}`,
      groupId: `group-${chat.tenantId}`,
      lockGeneration: 1,
    });
    const started = await startHistoryRun(fixture.control, fixture.jobs, {
      tenantId: chat.tenantId,
      chatKey: chat.chatKey,
      deviceId: `device-${chat.tenantId}`,
      windows: chat.windows,
      now: Date.now(),
    });
    if (started.kind !== "created")
      throw new Error(`Run not started: ${started.kind}`);
  }
}

async function runsDone(control: ControlDb): Promise<boolean> {
  const row = await control.db
    .selectFrom("history_runs")
    .select(({ fn }) => fn.countAll<number>().as("open"))
    .where("state", "<>", "done")
    .executeTakeFirstOrThrow();
  return Number(row.open) === 0;
}

/** What the tenant DBs and the control DB hold once every run is done. */
async function collect(
  control: ControlDb,
  pool: Pool,
  chats: readonly r<Chat>[],
) {
  const signal = AbortSignal.timeout(120_000);
  const receipts: string[] = [];
  const batches: number[] = [];
  for (const tenantId of new Set(chats.map((chat) => chat.tenantId))) {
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
    batches.push(...rows.value.batches.map((row) => Number(row.batches)));
  }
  return {
    receipts: receipts.sort(),
    expectedReceipts: chats
      .flatMap((chat) =>
        chat.windows.map((window) =>
          extractionKeyOf({ chatKey: chat.chatKey, ...window }),
        ),
      )
      .sort(),
    memoryBatches: batches,
    runs: await control.db
      .selectFrom("history_runs")
      .select([
        "state",
        "windows_total",
        "windows_committed",
        "processed_messages",
      ])
      .execute(),
    jobs: await control.db
      .selectFrom("jobs")
      .select(["id", "kind", "state", "attempt"])
      .where("kind", "=", "history")
      .execute(),
  };
}

/**
 * History runs for many chats through two API replicas and local machines,
 * with seeded `kill -9` of workers mid-run (and of replicas), and a fake
 * model that answers differently on every call. Returns what was committed
 * and every extraction each attempt made, so a check can see where it resumed.
 */
export async function runHistoryScenario(
  input: r<HistoryScenarioInput>,
  timeoutMs: number,
) {
  const started = performance.now();
  const signal = AbortSignal.timeout(timeoutMs);
  const fixture = await makeJobFixture({ maxAttempts: 40 });
  const root = await makeTempDir("telephone-computer-history-scenario-");
  const tenantRoot = join(root, "tenants");
  const machinesRoot = join(root, "machines");
  const pool = await openTenantPool(tenantRoot);
  const reports = startReports();
  const chats = scenarioChats(input);
  const windows = chats.reduce((sum, chat) => sum + chat.windows.length, 0);
  const replicas = new CommitReplicas(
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
        ...(input.historyBudgetMs === undefined
          ? {}
          : { COMMIT_HISTORY_BUDGET_MS: String(input.historyBudgetMs) }),
      },
      controlDbUrl: fixture.url,
      tenantRoot,
    },
    killPlans({ windows, apiKills: input.apiKills, seed: input.seed }),
  );
  const proxy = startProxy(() => replicas.ports());
  try {
    await seed(fixture, pool, chats);
    await replicas.start(2, `http://127.0.0.1:${proxy.port}`);
    await replicas.until(() => runsDone(fixture.control), signal);
    await replicas.until(
      async () =>
        (await collect(fixture.control, pool, chats)).jobs.every(
          (job) => job.state === "succeeded",
        ),
      signal,
    );
    const durationMs = Math.round(performance.now() - started);
    await replicas.stop();
    killWorkers(machinesRoot);
    return {
      durationMs,
      windows,
      chats,
      ...(await collect(fixture.control, pool, chats)),
      reports: reports.reports,
      apiKills: replicas.kills,
      commits: replicas.commitStates(),
    };
  } catch (error) {
    throw new Error(
      `${replicas.diagnose()}\npending ${await pendingJobs(fixture.control)}`,
      {
        cause: error,
      },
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
