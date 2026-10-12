import type { createTenantFleetQueries } from "@server/common/control-db/queries/tenant-fleet";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";

export type FleetMigrationPolicy = {
  concurrency: number;
  enqueueBatchSize: number;
  canaryPercent: number;
};
type FleetQueries = ReturnType<typeof createTenantFleetQueries>;
type FleetJobs = Pick<ReturnType<typeof createJobLifecycle>, "enqueueMany">;

class FleetMigrator {
  readonly #queries: r<FleetQueries>;
  readonly #jobs: r<FleetJobs>;
  readonly #targetVersion: number;
  readonly #policy: r<FleetMigrationPolicy>;
  readonly #ticks: EventTarget;
  readonly #parent: AbortSignal;
  readonly #logger: r<ReturnType<typeof createLogger>>;
  readonly #controller = new AbortController();
  readonly #signal: AbortSignal;
  #running: Promise<void> | undefined;
  #again = false;
  #lastState: string | undefined;
  #stopped = false;
  readonly #tick = () => {
    void this.sweep();
  };
  readonly #abort = () => {
    void this.stop();
  };

  constructor(
    queries: r<FleetQueries>,
    jobs: r<FleetJobs>,
    targetVersion: number,
    policy: r<FleetMigrationPolicy>,
    ticks: EventTarget,
    parent: AbortSignal,
    logger: r<ReturnType<typeof createLogger>>,
  ) {
    this.#queries = queries;
    this.#jobs = jobs;
    this.#targetVersion = targetVersion;
    this.#policy = policy;
    this.#ticks = ticks;
    this.#parent = parent;
    this.#logger = logger;
    this.#signal = AbortSignal.any([parent, this.#controller.signal]);
    ticks.addEventListener("tick", this.#tick);
    parent.addEventListener("abort", this.#abort, { once: true });
    if (parent.aborted) this.#abort();
    else this.#tick();
  }

  sweep(): Promise<void> {
    if (this.#stopped) return Promise.resolve();
    if (this.#running !== undefined) {
      // A tick during a sweep can follow a change the running sweep has already read past.
      this.#again = true;
      return this.#running;
    }
    this.#running = this.#refresh()
      .catch((error: unknown) => {
        if (this.#signal.aborted) return;
        this.#logger.error("fleet.migration_failed", errorFields(error));
      })
      .finally(() => {
        this.#running = undefined;
        if (this.#again) {
          this.#again = false;
          void this.sweep();
        }
      });
    return this.#running;
  }

  async #refresh(): Promise<void> {
    await this.#queries.initialize(this.#targetVersion, this.#signal);
    const state = await this.#queries.advance(
      this.#targetVersion,
      this.#signal,
    );
    if (state === null) return;
    const boundary = `${state.phase}:${state.failedCount}`;
    if (boundary !== this.#lastState) {
      this.#lastState = boundary;
      this.#logger.info("fleet.migration", {
        schemaVersion: this.#targetVersion,
        state: state.failedCount > 0 ? "failed" : state.phase,
        count: state.canaryCount,
      });
    }
    if (state.phase === "complete" || state.failedCount > 0) return;
    const page = await this.#queries.page(
      this.#targetVersion,
      this.#policy.enqueueBatchSize,
    );
    await this.#jobs.enqueueMany(
      page.map(({ tenantId }) => ({
        kind: "migrate_tenant",
        idempotencyKey: `migrate_tenant:${tenantId}:${this.#targetVersion}`,
        priority: 0,
        payload: { tenantId, targetVersion: this.#targetVersion },
      })),
      this.#signal,
    );
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#ticks.removeEventListener("tick", this.#tick);
    this.#parent.removeEventListener("abort", this.#abort);
    this.#controller.abort(new AppError("shutdown", {}));
    await this.#running;
  }
}

export function startFleetMigrator(
  queries: r<FleetQueries>,
  jobs: r<FleetJobs>,
  targetVersion: number,
  policy: r<FleetMigrationPolicy>,
  ticks: EventTarget,
  signal: AbortSignal,
  logger: r<ReturnType<typeof createLogger>>,
) {
  return new FleetMigrator(
    queries,
    jobs,
    targetVersion,
    policy,
    ticks,
    signal,
    logger,
  );
}
