import { CommitJob } from "@common/contracts/http/internal/commit";
import { applyCommit, type CommitDeps } from "@server/api/commit/apply";
import { openControlDb } from "@server/common/control-db/client";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
import { type } from "arktype";
import { createManualClock } from "./clock";
import { commitDeps } from "./commit-fixture";

// One commit in its own process that is SIGKILLed right after its tenant batch,
// before the control batch: the crash target §5.4's mark and the reaper repair.

const Input = type({
  controlUrl: "string",
  tenantRoot: "string",
  now: "number",
  worker: { jobId: "string", machineId: "string" },
  body: "unknown",
});

const input = Input.assert(JSON.parse(await Bun.file(process.argv[2]!).text()));
const logger = createLogger({ service: "api", strict: true, sink: () => {} });
const clock = createManualClock(input.now);
const control = await openControlDb({ url: input.controlUrl, logger });
const pool = createTenantPool(
  await createFileTenantDbProvider(input.tenantRoot),
  clock,
  {
    capacity: 2,
    renewBeforeMs: 0,
    busyTimeoutMs: 5000,
    requestTimeoutMs: 10_000,
  },
  { oldestSchema: 1, readerVersion: 1 },
  tenantMigrations(EMBEDDING_DIMS),
  logger,
);
const killing: CommitDeps["pool"] = {
  read: pool.read.bind(pool),
  write: (async (
    tenantId: string,
    signal: AbortSignal,
    work: Parameters<typeof pool.write>[2],
  ) => {
    const result = await pool.write(tenantId, signal, work);
    // The commit's schema check writes nothing (P3-09); only its tenant batch answers an outcome.
    if (result.kind !== "ready" || result.value === undefined) return result;
    // The tenant batch is durable; the process dies before the control batch.
    process.kill(process.pid, "SIGKILL");
    return new Promise<never>(() => undefined);
  }) as typeof pool.write,
};
await applyCommit(
  commitDeps(control, killing, clock, logger),
  control,
  input.worker,
  CommitJob.assert(input.body),
  new AbortController().signal,
);
// Unreachable: the commit's tenant write kills the process.
process.exit(3);
