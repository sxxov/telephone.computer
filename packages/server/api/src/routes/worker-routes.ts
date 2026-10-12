import type { ControlDb } from "@server/common/control-db/client";
import { createStreamTicketQueries } from "@server/common/control-db/queries/stream-tickets";
import { createCapability } from "@server/common/jobs/capability";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import type { MachinePool } from "../schedulers/machine-actions";
import { createInternalJobRoutes, type InternalJobDeps } from "./internal/jobs";
import { createStreamTicketRoutes } from "./stream-ticket";

/**
 * The device and worker sides of a worker job: the public stream-ticket route
 * (mounted at `/v2/jobs`) and the capability-authenticated internal routes
 * (mounted at `/internal/v2/jobs`). They exist only with a machine pool.
 */
export function createWorkerRoutes(
  db: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  jobs: r<InternalJobDeps["jobs"]>,
  worker: r<{ pool: MachinePool; leaseMs: number; retryAfterSeconds: number }>,
) {
  const tickets = createStreamTicketQueries(db);
  const { policy } = worker.pool;
  return {
    public: createStreamTicketRoutes(tickets, clock, logger, {
      ttlMs: policy.streamTicketTtlMs,
      purgeLimit: policy.streamTicketPurgeBatch,
      retryAfterSeconds: worker.retryAfterSeconds,
    }),
    private: createInternalJobRoutes({
      jobs,
      tickets,
      capability: createCapability(worker.pool.capabilitySecret, clock),
      clock,
      logger,
      leaseMs: worker.leaseMs,
      deviceConnectTimeoutMs: policy.deviceConnectTimeoutMs,
    }),
  };
}
