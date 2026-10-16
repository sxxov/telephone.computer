import type { ControlDb } from "@server/common/control-db/client";
import { claimDoorbells } from "@server/common/control-db/queries/doorbells";
import type { Clock } from "@server/common/platform/clock";
import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import type { NotificationRelay } from "../adapters/notification-relay";

type FeedDoorbellOptions = {
  readonly db: ControlDb;
  readonly relay: NotificationRelay;
  readonly clock: Clock;
  readonly registry: ReturnType<typeof createRegistry>;
  readonly ticks: EventTarget;
  readonly signal: AbortSignal;
  readonly logger: Readonly<ReturnType<typeof createLogger>>;
  /** Users one sweep rings. */
  readonly batchSize: number;
  /** The least time between two rings of one user. */
  readonly minIntervalMs: number;
};

/**
 * Rings a user's devices when their change feed moved (M4d, C120). Each sweep
 * tick claims the users whose feed head is past the position last rung, in one
 * write, and asks the relay to send each user's devices a payload-free
 * doorbell. The feed row is the authority, so a burst of changes is one ring,
 * two replicas never ring a change twice, and a restart forgets nothing. A
 * ring is best effort: one the relay fails is logged and not retried, because
 * the device reads the feed itself at its next start or return to the
 * foreground. Nothing here is on a change's write path.
 */
class FeedDoorbells {
  readonly #options: FeedDoorbellOptions;
  readonly #rings;
  #running: Promise<void> | undefined;
  #stopped = false;
  readonly #tick = () => {
    void this.sweep();
  };

  constructor(options: FeedDoorbellOptions) {
    this.#options = options;
    this.#rings = options.registry.counter("push_feed_doorbells_total", [
      "state",
    ]);
    for (const state of ["rung", "failed"]) this.#rings.inc(0, { state });
    options.ticks.addEventListener("tick", this.#tick);
  }

  sweep(): Promise<void> {
    if (this.#stopped || this.#options.signal.aborted) return Promise.resolve();
    if (this.#running !== undefined) return this.#running;
    this.#running = this.#ring()
      .catch((error: unknown) => {
        this.#options.logger.error(
          "push.doorbell_sweep_failed",
          errorFields(error),
        );
      })
      .finally(() => {
        this.#running = undefined;
      });
    return this.#running;
  }

  async #ring(): Promise<void> {
    const { db, relay, clock, signal, logger } = this.#options;
    const users = await claimDoorbells(
      db,
      {
        now: clock.now(),
        minIntervalMs: this.#options.minIntervalMs,
        limit: this.#options.batchSize,
      },
      signal,
    );
    if (users.length === 0) return;
    const results = await Promise.allSettled(
      users.map((userId) => relay.ringUser(userId, signal)),
    );
    const failures = results.filter(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    this.#rings.inc(users.length - failures.length, { state: "rung" });
    this.#rings.inc(failures.length, { state: "failed" });
    // One line per sweep, so a relay outage does not log once per user.
    if (failures.length > 0)
      logger.error("push.doorbells_failed", {
        ...errorFields(failures[0]!.reason),
        count: failures.length,
      });
    if (failures.length < users.length)
      logger.info("push.doorbells_rung", {
        count: users.length - failures.length,
      });
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#options.ticks.removeEventListener("tick", this.#tick);
    await this.#running;
  }
}

export function startFeedDoorbells(options: FeedDoorbellOptions) {
  return new FeedDoorbells(options);
}
