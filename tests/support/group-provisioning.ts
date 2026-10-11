import type { ControlDb } from "@server/common/control-db/client";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { makeJobRegistry, createSeededJobRandom } from "./job-fixture";

export function makeGroupProvisioning(
  control: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  maxQueuedJobs = 100,
) {
  const jobs = createJobLifecycle(
    control,
    makeJobRegistry(),
    {
      limits: {
        maxQueuedJobs,
        reapBatchSize: 100,
        retryBaseMs: 5,
        retryMaxMs: 100,
        claimOffsetMax: 0,
        enqueueBatchSize: 100,
        migrationConcurrency: 8,
      },
      random: createSeededJobRandom(),
    },
    clock,
    logger,
  );
  return {
    jobs,
    provisioning: {
      prepare: (tenantId: string) =>
        jobs.prepare({
          kind: "provision_tenant",
          tenantId,
          idempotencyKey: `provision:${tenantId}`,
          priority: 0,
          payload: { tenantId },
        }),
      notify: jobs.notifyEnqueued.bind(jobs),
    },
  };
}
