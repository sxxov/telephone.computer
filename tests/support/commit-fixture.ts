import { EMBED_TASK, EMBEDDING_DIMS } from "@server/common/llm/tasks";
import type { CommitJob } from "@common/contracts/http/internal/commit";
import { applyCommit, type CommitDeps } from "@server/api/commit/apply";
import { createHistoryStatusQueries } from "@server/common/control-db/queries/history-status";
import type { ControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { digest } from "@server/common/platform/digest";
import type { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import { bumpFence } from "@server/common/tenant-db/queries/fences";
import type { Client } from "@libsql/client";
import type { TenantSchema } from "@server/common/tenant-db/schema";
import { sql, type Kysely } from "kysely";
import { createManualClock } from "./clock";
import { makeControlDb, seedControlDb } from "./control-db-fixture";
import { createSeededJobRandom, makeJobRegistry } from "./job-fixture";
import { TEST_ORDER } from "./machine-manager-fixture";
import { LATEST_TENANT_SCHEMA, makeTenantDb } from "./tenant-db-fixture";

export const TENANT = "tenant-1";
export const CHAT = digest("chat", "commit-fixture");
// Leases never lapse unless a test moves the clock this far.
const LEASE_MS = 600_000;

export type Lease = {
  jobId: string;
  machineId: string;
  leaseGeneration: number;
  fenceGeneration: number;
};

/** A window of `count` messages from `fromSeq`, as a device would describe it. */
export function windowOf(fromSeq: number, count = 4) {
  return {
    chatKey: CHAT,
    fromSeq,
    throughSeq: fromSeq + count - 1,
    messageCount: count,
    digest: digest("window", [CHAT, fromSeq, count]),
  };
}

const TENANT_TABLES = [
  "source_messages",
  "memories",
  "memory_citations",
  "memory_supersessions",
  "memory_invalidations",
  "memory_active",
  "memory_vectors",
  // The vector index's rows: they commit and roll back with the memories.
  "memory_vectors_ann_shadow",
  "calendar_entries",
  "processing_receipts",
  "outbox",
  "commit_guard",
] as const;

/** A history run of `windows` for the fixture's chat, stored as the start route stores it. */
async function seedHistoryRun(
  control: ControlDb,
  runId: string,
  windows: readonly r<ReturnType<typeof windowOf>>[],
) {
  await control.batch([
    control.db.insertInto("history_runs").values({
      id: runId,
      tenant_id: TENANT,
      chat_key: CHAT,
      state: "active",
      windows_total: windows.length,
      windows_committed: 0,
      created_at: 0,
      updated_at: 0,
      plan_digest: digest("plan", runId),
      discovered_messages: 0,
      fetched_messages: 0,
      processed_messages: 0,
      unavailable_messages: 0,
    }),
    control.db.insertInto("history_run_windows").values(
      windows.map((window, index) => ({
        history_run_id: runId,
        window_index: index,
        from_seq: window.fromSeq,
        through_seq: window.throughSeq,
        message_count: window.messageCount,
        digest: window.digest,
      })),
    ),
  ]);
}

async function seedChat(control: ControlDb) {
  await control.withWriteRetry(
    () =>
      control.batch([
        control.db.insertInto("chats").values({
          id: "chat-1",
          owner_tenant_id: TENANT,
          chat_key: CHAT,
          network: "whatsapp",
          account_id: "account-1",
          realm_id: null,
          conversation_id: "conversation-1",
        }),
      ]),
    new AbortController().signal,
  );
}

export function lifecycle(
  control: ControlDb,
  clock: Readonly<ReturnType<typeof createManualClock>>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  return createJobLifecycle(
    control,
    makeJobRegistry(5, LEASE_MS),
    {
      limits: {
        maxQueuedJobs: 1000,
        reapBatchSize: 100,
        retryBaseMs: 1,
        retryMaxMs: 1,
        claimOffsetMax: 0,
        enqueueBatchSize: 100,
        migrationConcurrency: 1,
      },
      random: createSeededJobRandom(11),
    },
    clock,
    logger,
  );
}
/**
 * What `applyCommit` needs beside the control DB: the fixture's lifecycle,
 * pool and clock. A write to a tenant behind the newest schema queues its
 * migration through the same lifecycle.
 */
export function commitDeps(
  control: ControlDb,
  pool: CommitDeps["pool"],
  clock: Readonly<ReturnType<typeof createManualClock>>,
  logger: r<ReturnType<typeof createLogger>>,
  jobs: Jobs = lifecycle(control, clock, logger),
): r<CommitDeps> {
  return {
    pool,
    jobs,
    clock,
    logger,
    applyOutboxPriority: 0,
    embedding: { model: EMBED_TASK.model, dims: EMBEDDING_DIMS },
    history: createHistoryStatusQueries(control, TEST_ORDER),
    schemaWait: {
      jobs,
      targetVersion: LATEST_TENANT_SCHEMA,
      retryAfterMs: 5_000,
    },
  };
}

type Tenant = Readonly<
  Pick<Awaited<ReturnType<typeof makeTenantDb>>, "read" | "write">
>;
type Jobs = ReturnType<typeof lifecycle>;

/** Claims a job on a fresh machine, as the claim route does: lease, then fence. */
function claimer(
  control: ControlDb,
  tenant: Pick<Tenant, "write">,
  jobs: Jobs,
  clock: Readonly<ReturnType<typeof createManualClock>>,
) {
  let machines = 0;
  return async (jobId: string): Promise<Lease> => {
    const machineId = `machine-${++machines}`;
    await control.run(
      control.db.insertInto("worker_machines").values({
        machine_id: machineId,
        state: "assigned",
        job_id: jobId,
        image_digest: "local",
        recreated_at: null,
        created_at: clock.now(),
        destroyed_at: null,
      }),
    );
    const claimed = await jobs.claimById(
      { jobId, machineId, leaseMs: LEASE_MS },
      new AbortController().signal,
    );
    if (claimed.kind !== "claimed") throw new Error("Job not claimed");
    const fenceGeneration = await tenant.write((_db, client) =>
      bumpFence(client, CHAT),
    );
    return {
      jobId,
      machineId,
      leaseGeneration: claimed.job.lease_generation,
      fenceGeneration,
    };
  };
}

/** Every tenant row, table by table, for before/after comparisons. */
function tenantRows(tenant: Tenant) {
  return tenant.read(async (db) => {
    const rows: Record<string, unknown[]> = {};
    for (const table of TENANT_TABLES)
      rows[table] = (
        await sql`SELECT * FROM ${sql.table(table)} ORDER BY rowid`.execute(db)
      ).rows;
    return rows;
  });
}

/**
 * A pool of the previous release, which writes tenants from `version` on: it
 * claimed the job and bumped its fence before the tenant's next migration.
 */
function previousRelease(
  tenant: r<
    Pick<
      Awaited<ReturnType<typeof makeTenantDb>>,
      "provider" | "clock" | "logger" | "signal"
    >
  >,
  version: number,
) {
  const pool = createTenantPool(
    tenant.provider,
    tenant.clock,
    {
      capacity: 4,
      renewBeforeMs: 60_000,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 10_000,
    },
    { oldestSchema: 1, readerVersion: version },
    tenantMigrations(EMBEDDING_DIMS),
    tenant.logger,
  );
  return {
    pool,
    async write<T>(
      work: r<(db: Kysely<TenantSchema>, client: Client) => Promise<T>>,
    ): Promise<T> {
      const result = await pool.write("tenant-1", tenant.signal, work);
      if (result.kind !== "ready") throw new Error("Previous release write");
      return result.value;
    },
  };
}

/** The owner's tenant DB, at the newest schema or at `tenantSchema` with the previous release's pool. */
async function fixtureTenant(tenantSchema: number | undefined) {
  if (tenantSchema === undefined) {
    const tenant = await makeTenantDb();
    return { tenant, previous: undefined, close: tenant.cleanup };
  }
  const tenant = await makeTenantDb(
    tenantMigrations(EMBEDDING_DIMS),
    { oldestSchema: 1, readerVersion: LATEST_TENANT_SCHEMA },
    tenantSchema,
  );
  const previous = previousRelease(tenant, tenantSchema);
  const close = async () => {
    try {
      await previous.pool.close();
    } finally {
      await tenant.cleanup();
    }
  };
  return { tenant, previous, close };
}

/**
 * A control DB, the owner's migrated tenant DB and the job lifecycle on a
 * manual clock: everything `applyCommit` reads and writes, in one process.
 * With `tenantSchema`, the tenant is at that older schema and this API writes
 * only the newest: a replica of the previous release claims the jobs.
 */
export async function makeCommitFixture(
  options: r<{ tenantSchema?: number }> = {},
) {
  const control = await makeControlDb();
  const { tenant, previous, close } = await fixtureTenant(options.tenantSchema);
  try {
    await migrateControlDb(control.control.db);
    await seedControlDb(control.control);
    await seedChat(control.control);
    const clock = createManualClock(10_000);
    const jobs = lifecycle(control.control, clock, control.logger);
    const deps = commitDeps(
      control.control,
      tenant.pool,
      clock,
      control.logger,
      jobs,
    );
    const signal = new AbortController().signal;
    const claim = claimer(control.control, previous ?? tenant, jobs, clock);
    return {
      control: control.control,
      /** The files a second process opens: the control DB and the owner's tenant directory. */
      files: { controlUrl: control.url, tenantRoot: tenant.directory },
      tenant: tenant as Tenant,
      clock: clock as Readonly<typeof clock>,
      jobs,
      deps,
      claim,
      /** Enqueues the window's job and claims it. */
      async leasedWindow(window: r<ReturnType<typeof windowOf>>) {
        const enqueued = await jobs.enqueue(
          {
            kind: "window",
            idempotencyKey: `window-${window.digest}`,
            priority: 0,
            payload: { tenantId: TENANT, ...window, uploadLockGeneration: 1 },
          },
          signal,
        );
        if (enqueued.kind !== "enqueued") throw new Error("Job not enqueued");
        return claim(enqueued.jobId);
      },
      commit: (lease: r<Lease>, body: r<CommitJob>) =>
        applyCommit(
          deps,
          control.control,
          { jobId: lease.jobId, machineId: lease.machineId },
          body,
          signal,
        ),
      historyRun: (
        runId: string,
        windows: readonly r<ReturnType<typeof windowOf>>[],
      ) => seedHistoryRun(control.control, runId, windows),
      tenantRows: () => tenantRows(tenant),
      provider: tenant.provider,
      job: (jobId: string) =>
        control.control.db
          .selectFrom("jobs")
          .select(["state", "attempt", "result_summary", "progress"])
          .where("id", "=", jobId)
          .executeTakeFirstOrThrow(),
      cleanup: async () => {
        try {
          await close();
        } finally {
          await control.cleanup();
        }
      },
    } as const;
  } catch (error) {
    await close();
    await control.cleanup();
    throw error;
  }
}
/** The fixture as helpers take it: readonly members only. */
export type CommitFixture = Readonly<
  Awaited<ReturnType<typeof makeCommitFixture>>
>;
