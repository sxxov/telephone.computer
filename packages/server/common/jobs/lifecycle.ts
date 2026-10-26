import type { ControlDb } from "@server/common/control-db/client";
import { createJobQueries } from "@server/common/control-db/queries/jobs";
import type {
  EnqueueInput as PreparedEnqueue,
  EnqueueResult,
} from "@server/common/control-db/queries/jobs";
import type { Clock } from "@server/common/platform/clock";
import { errorFields } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import type { JobKind, JobKindSpec } from "./kinds";
import {
  ClaimByIdInput,
  ClaimInput,
  CompleteInput,
  CheckpointInput,
  DeferInput,
  EnqueueInput,
  FailInput,
  HeartbeatInput,
  LeaseInput,
  ReleaseInput,
} from "./lifecycle-inputs";

type LifecycleData = {
  limits: {
    maxQueuedJobs: number;
    reapBatchSize: number;
    retryBaseMs: number;
    retryMaxMs: number;
    claimOffsetMax: number;
    enqueueBatchSize: number;
    migrationConcurrency: number;
  };
  random: () => number;
  onEnqueued?: () => void;
};

const LifecycleLimits = type({
  maxQueuedJobs: "number.integer > 0",
  reapBatchSize: "number.integer > 0",
  retryBaseMs: "number.integer > 0",
  retryMaxMs: "number.integer > 0",
  claimOffsetMax: "number.integer >= 0",
  enqueueBatchSize: "number.integer > 0",
  migrationConcurrency: "number.integer > 0",
  "+": "reject",
}).narrow((limits) => Object.values(limits).every(Number.isSafeInteger));

class DurableJobLifecycle {
  readonly #control: ControlDb;
  readonly #registry: ReadonlyMap<JobKind, JobKindSpec>;
  readonly #clock: Clock;
  readonly #logger: r<ReturnType<typeof createLogger>>;
  readonly #options: r<LifecycleData>;
  readonly #queries: ReturnType<typeof createJobQueries>;

  constructor(
    control: ControlDb,
    registry: ReadonlyMap<JobKind, JobKindSpec>,
    options: r<LifecycleData>,
    clock: Clock,
    logger: r<ReturnType<typeof createLogger>>,
  ) {
    LifecycleLimits.assert(options.limits);
    this.#control = control;
    this.#registry = registry;
    this.#clock = clock;
    this.#logger = logger;
    this.#options = options;
    this.#queries = createJobQueries(control);
  }

  async enqueue(input: r<EnqueueInput>, signal: AbortSignal) {
    return (await this.enqueueMany([input], signal))[0]!;
  }

  prepare(input: r<EnqueueInput>): r<PreparedEnqueue> {
    return {
      job: this.#prepare(input, this.#clock.now()),
      maxQueuedJobs: this.#options.limits.maxQueuedJobs,
    };
  }

  notifyEnqueued(input: r<PreparedEnqueue>, result: r<EnqueueResult>): void {
    this.#logger.info("job.enqueue", {
      kind: input.job.kind,
      state: result.kind,
      ...(result.kind === "capacity_exhausted" ? {} : { jobId: result.jobId }),
    });
    if (result.kind === "enqueued") this.#options.onEnqueued?.();
  }

  async enqueueMany(inputs: r<readonly EnqueueInput[]>, signal: AbortSignal) {
    if (inputs.length > this.#options.limits.enqueueBatchSize)
      throw new RangeError("Enqueue batch must be split into bounded pages");
    const now = this.#clock.now();
    const jobs = inputs.map((input) => this.#prepare(input, now));
    const results = await this.#write("enqueue", signal, () =>
      this.#queries.enqueueMany({
        maxQueuedJobs: this.#options.limits.maxQueuedJobs,
        jobs,
      }),
    );
    for (const [index, result] of results.entries()) {
      this.#logger.info("job.enqueue", {
        kind: jobs[index]!.kind,
        state: result.kind,
        ...(result.kind === "capacity_exhausted"
          ? {}
          : { jobId: result.jobId }),
      });
    }
    if (results.some((result) => result.kind === "enqueued"))
      this.#options.onEnqueued?.();
    return results;
  }

  #prepare(input: r<EnqueueInput>, now: number) {
    const parsed = EnqueueInput.assert(input);
    const definition = this.#kind(parsed.kind);
    const payload: JobKindSpec["payload"]["infer"] &
      Pick<EnqueueInput, "tenantId" | "chatKey" | "groupId"> =
      definition.payload.assert(parsed.payload);
    const tenantId = "tenantId" in payload ? payload.tenantId : parsed.tenantId;
    const chatKey = "chatKey" in payload ? payload.chatKey : parsed.chatKey;
    const groupId = "groupId" in payload ? payload.groupId : parsed.groupId;
    if (
      (parsed.tenantId !== undefined && parsed.tenantId !== tenantId) ||
      (parsed.chatKey !== undefined && parsed.chatKey !== chatKey) ||
      (parsed.groupId !== undefined && parsed.groupId !== groupId)
    )
      throw new TypeError("Job scope conflicts with its payload");
    return {
      id: uuidv7(),
      kind: parsed.kind,
      tenant_id: tenantId ?? null,
      chat_key: chatKey ?? null,
      group_id: groupId ?? null,
      idempotency_key: parsed.idempotencyKey,
      priority: parsed.priority,
      max_attempts: definition.maxAttempts,
      run_after: parsed.runAfter ?? now,
      payload: JSON.stringify(payload),
      created_at: now,
      updated_at: now,
    };
  }

  async claim(input: r<ClaimInput>, signal: AbortSignal) {
    const parsed = ClaimInput.assert(input);
    if (parsed.kinds.some((kind) => this.#kind(kind).class !== "control"))
      throw new TypeError(
        "Only control job kinds can be claimed by the runner",
      );
    const job = await this.#write("claim", signal, () =>
      this.#queries.claim({
        ...parsed,
        migrationConcurrency: this.#options.limits.migrationConcurrency,
        now: this.#clock.now(),
        offset: Math.floor(
          this.#options.random() * (this.#options.limits.claimOffsetMax + 1),
        ),
      }),
    );
    this.#logger.info("job.claim", {
      state: job === null ? "empty" : "leased",
      ...(job === null
        ? {}
        : { jobId: job.id, kind: job.kind, attempt: job.attempt }),
    });
    return job;
  }

  async claimById(input: r<ClaimByIdInput>, signal: AbortSignal) {
    const parsed = ClaimByIdInput.assert(input);
    const result = await this.#write("claim_by_id", signal, () =>
      this.#queries.claimById({ ...parsed, now: this.#clock.now() }),
    );
    this.#logger.info("job.claim_by_id", {
      jobId: parsed.jobId,
      machineId: parsed.machineId,
      state: result.kind,
    });
    return result;
  }

  async heartbeat(input: r<HeartbeatInput>, signal: AbortSignal) {
    const parsed = HeartbeatInput.assert(input);
    const result = await this.#write("heartbeat", signal, () =>
      this.#queries.heartbeat({
        ...parsed,
        now: this.#clock.now(),
        effects: [],
      }),
    );
    this.#logLease("heartbeat", parsed.jobId, result.kind);
    return result;
  }

  async checkpoint(input: r<CheckpointInput>, signal: AbortSignal) {
    const parsed = CheckpointInput.assert(input);
    let progress: string | undefined;
    const result = await this.#write("checkpoint", signal, async () => {
      const lease = { ...parsed, now: this.#clock.now() };
      const job = await this.#queries.readLease(lease);
      if (job === null) return { kind: "lost" as const };
      // Cache validation across write retries; the guarded job kind is immutable.
      progress ??= JSON.stringify(
        this.#kind(job.kind).progress.assert(parsed.progress),
      );
      return this.#queries.checkpoint({
        ...lease,
        now: this.#clock.now(),
        progress,
        effects: input.effects ?? [],
      });
    });
    this.#logLease("checkpoint", parsed.jobId, result.kind);
    return result;
  }

  async complete(input: r<CompleteInput>, signal: AbortSignal) {
    const parsed = CompleteInput.assert(input);
    let resultSummary: string | undefined;
    const result = await this.#write("complete", signal, async () => {
      const lease = { ...parsed, now: this.#clock.now() };
      const job = await this.#queries.readLease(lease);
      if (job === null) return { kind: "lost" as const };
      resultSummary ??= JSON.stringify(
        this.#kind(job.kind).resultSummary.assert(parsed.resultSummary),
      );
      return this.#queries.complete({
        ...lease,
        now: this.#clock.now(),
        resultSummary,
        effects: input.effects ?? [],
      });
    });
    this.#logLease("complete", parsed.jobId, result.kind);
    return result;
  }

  async fail(input: r<FailInput>, signal: AbortSignal) {
    const parsed = FailInput.assert(input);
    const result = await this.#write("fail", signal, async () => {
      const lease = { ...parsed, now: this.#clock.now() };
      const job = await this.#queries.readLease(lease);
      if (job === null) return { kind: "lost" as const };
      const cap = Math.min(
        this.#options.limits.retryMaxMs,
        this.#options.limits.retryBaseMs * 2 ** (job.attempt - 1),
      );
      const now = this.#clock.now();
      return this.#queries.fail({
        ...lease,
        now,
        runAfter: now + Math.floor(this.#options.random() * cap),
        effects: input.effects ?? [],
      });
    });
    this.#logLease("fail", parsed.jobId, result.kind);
    return result;
  }

  async release(input: r<ReleaseInput>, signal: AbortSignal) {
    const parsed = ReleaseInput.assert(input);
    const result = await this.#write("release", signal, () =>
      this.#queries.release({ ...parsed, now: this.#clock.now() }),
    );
    this.#logLease("release", parsed.jobId, result.kind);
    return result;
  }

  /**
   * Puts a leased job back to run after `retryAfterMs` without a failure: OpenAI refused it for the project's
   * spend limit (C141, C143). Its attempt stays counted and its failure budget grows by one; see `deferJob`.
   */
  async defer(input: r<DeferInput>, signal: AbortSignal) {
    const parsed = DeferInput.assert(input);
    const result = await this.#write("defer", signal, () =>
      this.#queries.defer({
        ...parsed,
        now: this.#clock.now(),
        effects: input.effects ?? [],
      }),
    );
    this.#logLease("defer", parsed.jobId, result.kind);
    return result;
  }

  /** Requeues a history job from its checkpoint (or cancels it with its run); see `yieldJob`. */
  async yield(input: r<LeaseInput>, signal: AbortSignal) {
    const parsed = LeaseInput.assert(input);
    const result = await this.#write("yield", signal, () =>
      this.#queries.yield({ ...parsed, now: this.#clock.now() }),
    );
    this.#logLease("yield", parsed.jobId, result.kind);
    return result;
  }

  /** The job while this lease still holds it, or null: one read, no write. */
  async lease(input: r<LeaseInput>, signal: AbortSignal) {
    const parsed = LeaseInput.assert(input);
    signal.throwIfAborted();
    return this.#queries.readLease({ ...parsed, now: this.#clock.now() });
  }

  async reap(now: number, signal: AbortSignal) {
    if (!Number.isSafeInteger(now) || now < 0)
      throw new RangeError("Reaper time must be a nonnegative safe integer");
    const result = await this.#write("reap", signal, () =>
      this.#queries.reap({ now, limit: this.#options.limits.reapBatchSize }),
    );
    this.#logger.info("job.reap", { count: result.total });
    return result;
  }

  async #write<T>(
    operation: string,
    signal: AbortSignal,
    work: r<() => Promise<T>>,
  ): Promise<T> {
    signal.throwIfAborted();
    try {
      return await this.#control.withWriteRetry(work, signal, {
        random: this.#options.random,
      });
    } catch (error) {
      this.#logger.error("job.operation_failed", {
        kind: operation,
        ...errorFields(error),
      });
      throw error;
    }
  }

  #logLease(operation: string, jobId: string, state: string): void {
    this.#logger.info(`job.${operation}`, { jobId, state });
  }

  #kind(kind: JobKind): JobKindSpec {
    const definition = this.#registry.get(kind);
    if (definition === undefined)
      throw new TypeError("Job kind is not registered");
    return definition;
  }
}

export function createJobLifecycle(
  control: ControlDb,
  registry: ReadonlyMap<JobKind, JobKindSpec>,
  options: r<LifecycleData>,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
) {
  return new DurableJobLifecycle(control, registry, options, clock, logger);
}
