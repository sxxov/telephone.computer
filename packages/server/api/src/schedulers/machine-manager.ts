import type { createMachineQueries } from "@server/common/control-db/queries/machines";
import type { Clock } from "@server/common/platform/clock";
import { AppError, errorFields } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import { WORKER_ASSIGNMENT_BUCKETS_MS } from "../limits";
import type { LlmBudget } from "../llm-budget";
import { createMachineActions, type MachinePool } from "./machine-actions";

type ManagerOptions = {
  readonly queries: ReturnType<typeof createMachineQueries>;
  readonly pool: r<MachinePool>;
  /** OpenAI's spend limit: no job is given a machine while it holds, and one at a time while it is probed. */
  readonly budget: Pick<LlmBudget, "phase">;
  readonly clock: Clock;
  readonly registry: ReturnType<typeof createRegistry>;
  readonly ticks: EventTarget;
  readonly enqueued: EventTarget;
  readonly signal: AbortSignal;
  readonly logger: r<ReturnType<typeof createLogger>>;
};

const STATES = [
  "creating",
  "idle",
  "assigned",
  "running",
  "dirty",
  "destroyed",
] as const;

/**
 * Gives each queued worker job a clean machine (C103): a pooled machine is
 * recreated through a Machines API update, or a new one is created below the
 * pool cap. Rows in `worker_machines` decide everything; this process only
 * caches when it last reconciled.
 */
class MachineManager {
  readonly #options: ManagerOptions;
  readonly #controller = new AbortController();
  readonly #signal: AbortSignal;
  readonly #actions;
  readonly #machines;
  readonly #tasks = new Set<Promise<void>>();
  #running: Promise<void> | undefined;
  #again = false;
  #stopped = false;
  #reconciledAt: number | undefined;
  #heldLogged = false;
  readonly #wake = () => {
    void this.sweep();
  };
  readonly #abort = () => {
    void this.stop().catch((error: unknown) => {
      this.#options.logger.error("machine.shutdown_failed", errorFields(error));
    });
  };

  constructor(options: ManagerOptions) {
    this.#options = options;
    this.#signal = AbortSignal.any([options.signal, this.#controller.signal]);
    this.#machines = options.registry.gauge("worker_machines", ["state"]);
    for (const state of STATES) this.#machines.set(0, { state });
    this.#actions = createMachineActions({
      queries: options.queries,
      pool: options.pool,
      clock: options.clock,
      signal: this.#signal,
      logger: options.logger,
      latency: options.registry.histogram(
        "worker_assignment_latency_ms",
        WORKER_ASSIGNMENT_BUCKETS_MS,
      ),
      recreateFailures: options.registry.counter(
        "worker_recreate_failures_total",
      ),
      track: (task) => this.#track(task),
      wake: this.#wake,
    });
    options.ticks.addEventListener("tick", this.#wake);
    options.enqueued.addEventListener("enqueued", this.#wake);
    options.signal.addEventListener("abort", this.#abort, { once: true });
    if (options.signal.aborted) this.#abort();
    else this.#wake();
  }

  sweep(): Promise<void> {
    if (this.#stopped) return Promise.resolve();
    if (this.#running !== undefined) {
      this.#again = true;
      return this.#running;
    }
    this.#running = this.#pass()
      .catch((error: unknown) => {
        if (this.#signal.aborted) return;
        this.#options.logger.error(
          "machine.manager_failed",
          errorFields(error),
        );
      })
      .finally(() => {
        this.#running = undefined;
        if (this.#again && !this.#stopped) {
          this.#again = false;
          this.#wake();
        }
      });
    return this.#running;
  }

  #track(task: Promise<void>): void {
    const tracked = task
      .catch((error: unknown) => {
        if (this.#signal.aborted) return;
        this.#options.logger.error("machine.task_failed", errorFields(error));
      })
      .finally(() => {
        this.#tasks.delete(tracked);
      });
    this.#tasks.add(tracked);
  }

  async #pass(): Promise<void> {
    const { pool, queries, clock } = this.#options;
    const now = clock.now();
    const swept = await queries.sweep(
      {
        now,
        startTimeoutMs: pool.policy.startTimeoutMs,
        idleTtlMs: pool.policy.idleTtlMs,
        limit: pool.policy.assignBatchSize,
      },
      this.#signal,
    );
    this.#logSweep(swept);
    const retired = [...swept.startTimedOut, ...swept.idleExpired];
    if (retired.length > 0) this.#track(this.#actions.remove(retired));
    if (swept.staleCreating.length > 0) this.#reconciledAt = undefined;
    await this.#assign(now);
    if (
      this.#reconciledAt === undefined ||
      now - this.#reconciledAt >= pool.policy.reconcileMs
    ) {
      this.#reconciledAt = now;
      this.#track(this.#actions.reconcile());
    }
    const counts = await queries.counts();
    for (const state of STATES)
      this.#machines.set(counts.get(state) ?? 0, { state });
  }

  #logSweep(swept: r<Awaited<ReturnType<ManagerOptions["queries"]["sweep"]>>>) {
    const { logger } = this.#options;
    if (swept.released.length > 0)
      logger.info("machine.released", { count: swept.released.length });
    for (const machineId of swept.startTimedOut)
      logger.warn("machine.retired", { machineId, code: "start_timeout" });
    for (const machineId of swept.idleExpired)
      logger.info("machine.retired", { machineId, code: "idle_ttl" });
    for (const machineId of swept.staleCreating)
      logger.warn("machine.retired", { machineId, code: "create_timeout" });
  }

  /**
   * Candidates come in assignment order (`@server/common/jobs/assignment-order`):
   * by kind, then history round-robin across tenants. A chat's fencing jobs run
   * one at a time, and a job that must wait for a machine keeps every later
   * job from taking one in this pass.
   */
  async #assign(now: number): Promise<void> {
    const { pool, queries } = this.#options;
    const room = await this.#room();
    if (room === 0) return;
    const candidates = (
      await queries.assignable(now, pool.policy.assignBatchSize)
    ).slice(0, room);
    const chats = new Set<string>();
    let waiting = 0;
    for (const job of candidates) {
      if (this.#stopped) return;
      if (job.fencing === 1) {
        const chat = JSON.stringify([job.tenant_id, job.chat_key]);
        if (chats.has(chat)) continue;
        chats.add(chat);
      }
      if (waiting === 0) {
        const result = await queries.assign(job.id, now, this.#signal);
        if (result.kind === "assigned") {
          this.#track(this.#actions.recreate(result.machineId, job));
          continue;
        }
        if (result.kind === "not_assignable") continue;
      }
      waiting += 1;
      if ((await this.#reserve(now, waiting)) === "pool_full") return;
    }
  }

  /**
   * How many more jobs may be given a machine (C141). While OpenAI's spend limit holds, none: every job would
   * only rediscover it. After the hold, one at a time, so a limit that stands costs one machine per probe, not one
   * per waiting job. Otherwise as many as there are candidates.
   */
  async #room(): Promise<number> {
    const phase = await this.#options.budget.phase();
    const held = phase.kind === "held";
    if (held !== this.#heldLogged) {
      this.#heldLogged = held;
      this.#options.logger.info(
        held ? "machine.assignment_held" : "machine.assignment_released",
        { state: held ? "held" : "released" },
      );
    }
    if (phase.kind === "open") return Number.POSITIVE_INFINITY;
    if (held) return 0;
    const counts = await this.#options.queries.counts();
    return Math.max(
      0,
      1 - (counts.get("assigned") ?? 0) - (counts.get("running") ?? 0),
    );
  }

  async #reserve(now: number, waiting: number) {
    const { pool, queries } = this.#options;
    const name = uuidv7();
    const result = await queries.reserve(
      {
        name,
        imageDigest: pool.image,
        now,
        maxMachines: pool.policy.maxMachines,
        waiting,
      },
      this.#signal,
    );
    if (result === "reserved") this.#track(this.#actions.create(name));
    return result;
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#options.ticks.removeEventListener("tick", this.#wake);
    this.#options.enqueued.removeEventListener("enqueued", this.#wake);
    this.#options.signal.removeEventListener("abort", this.#abort);
    this.#controller.abort(new AppError("shutdown", {}));
    await this.#running;
    await Promise.all([...this.#tasks]);
  }
}

export function startMachineManager(options: ManagerOptions) {
  return new MachineManager(options);
}
