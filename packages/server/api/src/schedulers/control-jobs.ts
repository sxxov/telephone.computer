import type {
  Job,
  JobEffects,
  JobKind,
} from "@server/common/control-db/queries/jobs";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { JOB_CLASSES, type ControlKind } from "@server/common/jobs/kinds";
import type { Clock } from "@server/common/platform/clock";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { JobSettlements } from "./job-settlements";

type HandlerResult =
  | { kind: "complete"; resultSummary: unknown; effects?: JobEffects }
  /** The job ends; `effects` (the usage of model calls already paid for) are written with the fail. */
  | { kind: "failed"; errorCode: string; effects?: JobEffects }
  /** One bounded unit is done: record `progress` (and `effects`) and requeue the job behind other work. */
  | { kind: "yield"; progress: unknown; effects?: JobEffects }
  /** The job cannot run yet (its tenant's migration is queued): requeue it after `retryAfterMs`, its attempt returned. */
  | { kind: "requeue"; retryAfterMs: number };
export type ControlHandler = (
  job: r<Job>,
  signal: AbortSignal,
) => Promise<HandlerResult>;

/**
 * A thrown handler failure, retried with backoff like any other, after work
 * that must still be recorded: its `effects` (the usage of model calls already
 * paid for) are written in the lease-guarded fail batch.
 */
export class RetryableFailure extends AppError {
  readonly effects: r<JobEffects>;

  constructor(
    code: string,
    effects: r<JobEffects>,
    options: r<ErrorOptions> = {},
  ) {
    super(code, options);
    this.effects = effects;
  }
}

type RunnerOptions = {
  readonly jobs: ReturnType<typeof createJobLifecycle>;
  readonly handlers: ReadonlyMap<ControlKind, ControlHandler>;
  readonly owner: string;
  readonly concurrency: number;
  readonly leaseMs: number;
  readonly clock: Clock;
  readonly ticks: EventTarget;
  readonly enqueued: EventTarget;
  /** Told when a job's complete batch committed, for requests waiting on this replica's work. */
  readonly settlements: JobSettlements;
  readonly signal: AbortSignal;
  readonly logger: Readonly<ReturnType<typeof createLogger>>;
};
type ActiveHandler = {
  job: r<Job>;
  controller: AbortController;
  heartbeatAt: number;
  lost: boolean;
  task: Promise<void>;
};

class ControlJobRunner {
  readonly #options: RunnerOptions;
  readonly #handlers: ReadonlyMap<JobKind, ControlHandler>;
  readonly #active = new Map<string, ActiveHandler>();
  readonly #settlementSignal = new AbortController().signal;
  #pump: Promise<void> | undefined;
  #heartbeats: Promise<void> | undefined;
  #again = false;
  #stopped = false;
  readonly #wake = () => {
    void this.kick();
  };
  readonly #tick = () => {
    void this.kick();
    if (this.#heartbeats !== undefined) return;
    this.#heartbeats = this.#renew()
      .catch((error: unknown) => {
        this.#options.logger.error(
          "job.control_heartbeat_failed",
          errorFields(error),
        );
      })
      .finally(() => {
        this.#heartbeats = undefined;
      });
  };
  readonly #abort = () => {
    void this.stop().catch((error: unknown) => {
      this.#options.logger.error(
        "job.control_shutdown_failed",
        errorFields(error),
      );
    });
  };

  constructor(options: RunnerOptions) {
    this.#options = options;
    this.#handlers = options.handlers;
    for (const kind of options.handlers.keys()) {
      if (JOB_CLASSES[kind] !== "control")
        throw new TypeError("Invalid control handler kind");
    }
    options.ticks.addEventListener("tick", this.#tick);
    options.enqueued.addEventListener("enqueued", this.#wake);
    options.signal.addEventListener("abort", this.#abort, { once: true });
    if (options.signal.aborted) this.#abort();
    else this.#wake();
  }

  kick(): Promise<void> {
    if (this.#stopped || this.#handlers.size === 0) return Promise.resolve();
    if (this.#pump !== undefined) {
      this.#again = true;
      return this.#pump;
    }
    this.#pump = this.#claim()
      .catch((error: unknown) => {
        this.#options.logger.error(
          "job.control_claim_failed",
          errorFields(error),
        );
      })
      .finally(() => {
        this.#pump = undefined;
        if (this.#again) {
          this.#again = false;
          this.#wake();
        }
      });
    return this.#pump;
  }

  async #claim(): Promise<void> {
    while (!this.#stopped && this.#active.size < this.#options.concurrency) {
      const job = await this.#options.jobs.claim(
        {
          kinds: [...this.#handlers.keys()],
          owner: this.#options.owner,
          leaseMs: this.#options.leaseMs,
        },
        this.#options.signal,
      );
      if (job === null) return;
      const handler = this.#handlers.get(job.kind);
      if (this.#stopped || handler === undefined) {
        await this.#options.jobs.release(
          { ...this.#lease(job), retryAfterMs: 0 },
          this.#settlementSignal,
        );
        return;
      }
      const entry: ActiveHandler = {
        job,
        controller: new AbortController(),
        heartbeatAt: this.#options.clock.now() + this.#options.leaseMs / 2,
        lost: false,
        task: Promise.resolve(),
      };
      this.#active.set(job.id, entry);
      entry.task = this.#execute(entry, handler)
        .catch((error: unknown) => {
          this.#options.logger.error("job.control_settlement_failed", {
            jobId: job.id,
            ...errorFields(error),
          });
        })
        .finally(() => {
          this.#active.delete(job.id);
          this.#wake();
        });
    }
  }

  #lease(job: r<Job>) {
    return {
      jobId: job.id,
      owner: this.#options.owner,
      leaseGeneration: job.lease_generation,
    };
  }

  async #settle(job: r<Job>, result: r<HandlerResult>): Promise<void> {
    const lease = this.#lease(job);
    const signal = this.#settlementSignal;
    if (result.kind === "failed") {
      await this.#options.jobs.fail(
        {
          ...lease,
          retryable: false,
          errorCode: result.errorCode,
          ...(result.effects === undefined ? {} : { effects: result.effects }),
        },
        signal,
      );
    } else if (result.kind === "requeue") {
      await this.#options.jobs.release(
        { ...lease, retryAfterMs: result.retryAfterMs },
        signal,
      );
    } else if (result.kind === "yield") {
      // A release returns the claim's attempt, so yields never use up retries.
      const recorded = await this.#options.jobs.checkpoint(
        {
          ...lease,
          progress: result.progress,
          ...(result.effects === undefined ? {} : { effects: result.effects }),
        },
        signal,
      );
      if (recorded.kind === "ok")
        await this.#options.jobs.release({ ...lease, retryAfterMs: 0 }, signal);
    } else {
      const completed = await this.#options.jobs.complete(
        {
          ...lease,
          resultSummary: result.resultSummary,
          ...(result.effects === undefined ? {} : { effects: result.effects }),
        },
        signal,
      );
      if (completed.kind === "ok")
        this.#options.settlements.completed(job.kind, job.tenant_id);
    }
  }

  async #execute(
    entry: Readonly<ActiveHandler>,
    handler: r<ControlHandler>,
  ): Promise<void> {
    try {
      const result = await handler(entry.job, entry.controller.signal);
      if (entry.lost) return;
      await this.#settle(entry.job, result);
    } catch (error) {
      this.#options.logger.error("job.control_handler_failed", {
        jobId: entry.job.id,
        kind: entry.job.kind,
        code: "handler_failed",
        errorClass: error instanceof Error ? "Error" : "UnknownError",
      });
      if (entry.lost) return;
      await this.#options.jobs.fail(
        {
          ...this.#lease(entry.job),
          retryable: true,
          errorCode: "handler_failed",
          ...(error instanceof RetryableFailure
            ? { effects: error.effects }
            : {}),
        },
        this.#settlementSignal,
      );
    }
  }

  async #renew(): Promise<void> {
    for (const entry of this.#active.values()) {
      if (entry.lost || this.#options.clock.now() < entry.heartbeatAt) continue;
      const result = await this.#options.jobs.heartbeat(
        {
          ...this.#lease(entry.job),
          leaseMs: this.#options.leaseMs,
        },
        this.#settlementSignal,
      );
      if (result.kind === "ok") {
        entry.heartbeatAt =
          this.#options.clock.now() + this.#options.leaseMs / 2;
      } else {
        entry.lost = true;
        entry.controller.abort(new AppError("lease_lost", {}));
      }
    }
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#options.ticks.removeEventListener("tick", this.#tick);
    this.#options.enqueued.removeEventListener("enqueued", this.#wake);
    this.#options.signal.removeEventListener("abort", this.#abort);
    for (const entry of this.#active.values())
      entry.controller.abort(new AppError("shutdown", {}));
    await this.#pump;
    await this.#heartbeats;
    await Promise.all([...this.#active.values()].map((entry) => entry.task));
  }
}

export function startControlJobs(options: RunnerOptions) {
  return new ControlJobRunner(options);
}
