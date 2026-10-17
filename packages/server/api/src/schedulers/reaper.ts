import type { DisposalBatch } from "@server/common/control-db/queries/group-deletion";
import type { createJobQueries } from "@server/common/control-db/queries/jobs";
import { JOB_CLASSES } from "@server/common/jobs/kinds";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import type { Clock } from "@server/common/platform/clock";
import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";

type ReaperOptions = {
  readonly jobs: ReturnType<typeof createJobLifecycle>;
  readonly statistics: ReturnType<typeof createJobQueries>["statistics"];
  readonly clock: Clock;
  readonly registry: ReturnType<typeof createRegistry>;
  readonly ticks: EventTarget;
  readonly signal: AbortSignal;
  readonly logger: Readonly<ReturnType<typeof createLogger>>;
  /** Outbox upkeep each sweep: re-enqueues `apply_outbox` for marked tenants, sweeps old markers. */
  readonly repair?: (
    now: number,
    signal: AbortSignal,
  ) => Promise<{ requeued: number; swept: number }>;
  /** Change feed retention each sweep (C120): deletes a batch of expired entries, returns how many. */
  readonly sweepChanges?: (now: number, signal: AbortSignal) => Promise<number>;
  /**
   * Message usage upkeep each sweep (BP-03, C134): gives back the messages that failed or cancelled jobs reserved
   * and prunes old window records; returns how many it released and pruned.
   */
  readonly sweepUsage?: (
    now: number,
    signal: AbortSignal,
  ) => Promise<{ released: number; pruned: number }>;
  /** Deleted-group disposal each sweep (P3-14): removes one bounded batch of the oldest deleted group's rows. */
  readonly disposeGroups?: (
    now: number,
    signal: AbortSignal,
  ) => Promise<DisposalBatch | null>;
};

class JobReaper {
  readonly #options: ReaperOptions;
  readonly #queued;
  readonly #leased;
  readonly #age;
  readonly #expired;
  readonly #repaired;
  readonly #changesSwept;
  readonly #groupRowsDisposed;
  #running: Promise<void> | undefined;
  #stopped = false;
  readonly #tick = () => {
    void this.sweep();
  };
  readonly #abort = () => {
    void this.stop().catch((error: unknown) => {
      this.#options.logger.error(
        "job.reaper_shutdown_failed",
        errorFields(error),
      );
    });
  };

  constructor(options: ReaperOptions) {
    this.#options = options;
    this.#queued = options.registry.gauge("jobs_queued", ["kind"]);
    this.#leased = options.registry.gauge("jobs_leased", ["kind"]);
    this.#age = options.registry.gauge("job_queue_age_ms", ["kind"]);
    this.#expired = options.registry.counter("job_lease_expired_total", [
      "kind",
    ]);
    this.#repaired = options.registry.counter("outbox_repaired_total", [
      "kind",
    ]);
    for (const kind of ["requeued", "swept"]) this.#repaired.inc(0, { kind });
    this.#changesSwept = options.registry.counter("change_entries_swept_total");
    this.#groupRowsDisposed = options.registry.counter(
      "group_rows_disposed_total",
    );
    for (const kind of Object.keys(JOB_CLASSES)) {
      this.#queued.set(0, { kind });
      this.#leased.set(0, { kind });
      this.#age.set(0, { kind });
      this.#expired.inc(0, { kind });
    }
    options.ticks.addEventListener("tick", this.#tick);
    options.signal.addEventListener("abort", this.#abort, { once: true });
    if (options.signal.aborted) this.#abort();
    else this.#tick();
  }

  sweep(): Promise<void> {
    if (this.#stopped) return Promise.resolve();
    if (this.#running !== undefined) return this.#running;
    this.#running = this.#refresh()
      .catch((error: unknown) => {
        this.#options.logger.error("job.reaper_failed", errorFields(error));
      })
      .finally(() => {
        this.#running = undefined;
      });
    return this.#running;
  }

  async #refresh(): Promise<void> {
    const now = this.#options.clock.now();
    const result = await this.#options.jobs.reap(now, this.#options.signal);
    for (const entry of result.expired)
      this.#expired.inc(entry.count, { kind: entry.kind });
    await this.#repair(now);
    await this.#sweepChanges(now);
    await this.#sweepUsage(now);
    await this.#disposeGroups(now);
    const rows = await this.#options.statistics(now);
    for (const kind of Object.keys(JOB_CLASSES)) {
      const row = rows.find((entry) => entry.kind === kind);
      this.#queued.set(row?.queued ?? 0, { kind });
      this.#leased.set(row?.leased ?? 0, { kind });
      this.#age.set(row?.queueAgeMs ?? 0, { kind });
    }
  }

  async #repair(now: number): Promise<void> {
    const repaired = await this.#options.repair?.(now, this.#options.signal);
    for (const kind of ["requeued", "swept"] as const) {
      const count = repaired?.[kind] ?? 0;
      if (count === 0) continue;
      this.#repaired.inc(count, { kind });
      this.#options.logger.info("outbox.repaired", { kind, count });
    }
  }

  async #sweepChanges(now: number): Promise<void> {
    const swept =
      (await this.#options.sweepChanges?.(now, this.#options.signal)) ?? 0;
    if (swept === 0) return;
    this.#changesSwept.inc(swept);
    this.#options.logger.info("changes.swept", { count: swept });
  }

  async #sweepUsage(now: number): Promise<void> {
    const swept = await this.#options.sweepUsage?.(now, this.#options.signal);
    if (swept === undefined) return;
    if (swept.released > 0)
      this.#options.logger.info("usage.released", { count: swept.released });
    if (swept.pruned > 0)
      this.#options.logger.info("usage.pruned", { count: swept.pruned });
  }

  async #disposeGroups(now: number): Promise<void> {
    const batch = await this.#options.disposeGroups?.(
      now,
      this.#options.signal,
    );
    if (batch === undefined || batch === null) return;
    this.#groupRowsDisposed.inc(batch.removed);
    this.#options.logger.info("group.disposal", {
      groupId: batch.groupId,
      count: batch.removed,
    });
    if (batch.disposed)
      this.#options.logger.info("group.disposed", { groupId: batch.groupId });
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#options.ticks.removeEventListener("tick", this.#tick);
    this.#options.signal.removeEventListener("abort", this.#abort);
    await this.#running;
  }
}

export function startReaper(options: ReaperOptions) {
  return new JobReaper(options);
}
