import type { ControlDb } from "@server/common/control-db/client";
import { createJobStreamQueries } from "@server/common/control-db/queries/job-streams";
import { createStreamTicketQueries } from "@server/common/control-db/queries/stream-tickets";
import { createWindowQueries } from "@server/common/control-db/queries/windows";
import { createCapability } from "@server/common/jobs/capability";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import type { JobRouter } from "../adapters/fly-replay";
import type { TenantPool } from "../commit/tenant";
import { APPLY_OUTBOX_PRIORITY, LIVE_WINDOW_PRIORITY } from "../limits";
import type { MachinePool } from "../schedulers/machine-actions";
import { createInternalJobRoutes, type InternalJobDeps } from "./internal/jobs";
import { createJobStreamRoutes, type StreamRetryPolicy } from "./job-stream";
import { createStreamTicketRoutes } from "./stream-ticket";
import { createWindowRoutes } from "./windows";

/** The machine pool plus how device streams reach its machines. */
export type WorkerPool = MachinePool & {
  router: JobRouter;
  streamRetry: Omit<StreamRetryPolicy, "maxMachines">;
};
type WorkerJobs = InternalJobDeps["jobs"] &
  Parameters<typeof createWindowRoutes>[1];

/**
 * The device and worker sides of worker jobs. `stream` (mounted at
 * `/v2/jobs`) reads no session and goes before the session middleware;
 * `windows` (`/v2/chats`) and `tickets` (`/v2/jobs`) are session routes;
 * `private` holds the capability-authenticated worker calls
 * (`/internal/v2/jobs`). They exist only with a machine pool.
 */
export function createWorkerRoutes(
  db: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  jobs: r<WorkerJobs>,
  worker: r<{
    pool: WorkerPool;
    leaseMs: number;
    capacityRetryAfterSeconds: number;
    /** Owner tenant DBs: claims bump fences there, commits write results there. */
    tenants: TenantPool;
    /** The embedding model and width commits must carry vectors for. */
    embedding: { model: string; dims: number };
  }>,
) {
  const tickets = createStreamTicketQueries(db);
  const { policy } = worker.pool;
  const retry = { ...worker.pool.streamRetry, maxMachines: policy.maxMachines };
  return {
    stream: createJobStreamRoutes(
      createJobStreamQueries(db),
      worker.pool.router,
      clock,
      logger,
      retry,
    ),
    windows: createWindowRoutes(createWindowQueries(db), jobs, clock, logger, {
      priority: LIVE_WINDOW_PRIORITY,
      capacityRetryAfterSeconds: worker.capacityRetryAfterSeconds,
    }),
    tickets: createStreamTicketRoutes(tickets, clock, logger, {
      ttlMs: policy.streamTicketTtlMs,
      purgeLimit: policy.streamTicketPurgeBatch,
      retry,
    }),
    private: createInternalJobRoutes(
      {
        jobs,
        pool: worker.tenants,
        applyOutboxPriority: APPLY_OUTBOX_PRIORITY,
        embedding: worker.embedding,
        tickets,
        capability: createCapability(worker.pool.capabilitySecret, clock),
        clock,
        logger,
        leaseMs: worker.leaseMs,
        deviceConnectTimeoutMs: policy.deviceConnectTimeoutMs,
      },
      db,
    ),
  };
}
