import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";

type HeartbeatOptions = {
  /** A third of the lease, so two renewals can fail before the lease lapses. */
  intervalMs: number;
  beat: (signal: AbortSignal) => Promise<"ok" | "yield" | "lost">;
  onLost: () => void;
  onYield: () => void;
  signal: AbortSignal;
  logger: r<ReturnType<typeof createLogger>>;
};

/**
 * Renews the job lease on a timer. A lost lease ends the job; a failed renewal
 * is logged and the next tick tries again, so the lease guard decides.
 */
export function startHeartbeat(options: r<HeartbeatOptions>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;
  let stopped = false;

  async function tick(): Promise<void> {
    try {
      const state = await options.beat(options.signal);
      if (state === "lost") {
        stopped = true;
        options.onLost();
        return;
      }
      if (state === "yield") options.onYield();
    } catch (error) {
      if (options.signal.aborted) return;
      options.logger.error("worker.heartbeat_failed", errorFields(error));
    }
    schedule();
  }

  function schedule(): void {
    if (stopped || options.signal.aborted) return;
    timer = setTimeout(() => {
      running = tick();
    }, options.intervalMs);
  }

  schedule();
  return {
    async stop(): Promise<void> {
      stopped = true;
      clearTimeout(timer);
      await running;
    },
  };
}
