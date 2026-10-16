import type { Clock } from "@server/common/platform/clock";
import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { BillingService } from "../billing/service";

type BillingSweepOptions = {
  readonly billing: r<BillingService>;
  readonly clock: Clock;
  readonly ticks: EventTarget;
  readonly signal: AbortSignal;
  readonly logger: Readonly<ReturnType<typeof createLogger>>;
  /** How long this replica waits after a failed sweep before it tries again. */
  readonly retryMs: number;
};

/**
 * The billing sweep (C38, C49): on each tick, subscriptions whose paid period ended are asked about at the
 * store and lapse (pausing their Spaces) unless it renewed, and Spaces paused for 30 days are expired. The
 * subscription and Space rows are the authority, so after a crash or with two replicas a subscription is at
 * most asked about twice and every write is idempotent; after a failure this replica waits `retryMs`, which is
 * a cache, never a decision.
 */
class BillingSweep {
  readonly #options: BillingSweepOptions;
  #running: Promise<void> | undefined;
  #stopped = false;
  #retryAt = 0;
  readonly #tick = () => {
    void this.sweep();
  };

  constructor(options: BillingSweepOptions) {
    this.#options = options;
    options.ticks.addEventListener("tick", this.#tick);
    if (!options.signal.aborted) this.#tick();
  }

  sweep(): Promise<void> {
    if (this.#stopped || this.#options.signal.aborted) return Promise.resolve();
    if (this.#running !== undefined) return this.#running;
    this.#running = this.#run()
      .catch((error: unknown) => {
        this.#retryAt = this.#options.clock.now() + this.#options.retryMs;
        this.#options.logger.error("billing.sweep_failed", errorFields(error));
      })
      .finally(() => {
        this.#running = undefined;
      });
    return this.#running;
  }

  async #run(): Promise<void> {
    const { billing, clock, signal } = this.#options;
    if (clock.now() < this.#retryAt) return;
    await billing.sweep(signal);
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#options.ticks.removeEventListener("tick", this.#tick);
    await this.#running;
  }
}

export function startBillingSweep(options: r<BillingSweepOptions>) {
  return new BillingSweep(options);
}
