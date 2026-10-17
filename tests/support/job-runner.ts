import { JobSettlements } from "@server/api/schedulers/job-settlements";
import { startControlJobs } from "@server/api/schedulers/control-jobs";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";

export function makeJobLogEvents() {
  const events = new EventTarget();
  return {
    events,
    onLog(line: string) {
      const record = type({ event: "string" }).assert(JSON.parse(line));
      events.dispatchEvent(new Event(record.event));
    },
  };
}

export function nextJobEvent(events: EventTarget, event: string) {
  const next = Promise.withResolvers<void>();
  events.addEventListener(event, () => next.resolve(), { once: true });
  return next.promise;
}

export async function cleanupJobRunner(
  runner: ReturnType<typeof startControlJobs>,
  cleanup: r<() => Promise<void>>,
) {
  try {
    await runner.stop();
  } finally {
    await cleanup();
  }
}

export function makeJobRunner(
  jobs: ReturnType<typeof createJobLifecycle>,
  clock: Clock,
  logger: Readonly<ReturnType<typeof createLogger>>,
  handlers: Parameters<typeof startControlJobs>[0]["handlers"],
  options: r<{ concurrency?: number }> = {},
  enqueued = new EventTarget(),
) {
  const ticks = new EventTarget();
  const controller = new AbortController();
  const runner = startControlJobs({
    jobs,
    handlers,
    owner: "api-test-1",
    concurrency: options.concurrency ?? 1,
    leaseMs: 100,
    clock,
    ticks,
    enqueued,
    settlements: new JobSettlements(),
    signal: controller.signal,
    logger,
  });
  return { runner, ticks, enqueued, controller };
}
