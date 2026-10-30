import type { createMachineQueries } from "@server/common/control-db/queries/machines";
import { createCapability } from "@server/common/jobs/capability";
import type { Clock } from "@server/common/platform/clock";
import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import type { FlyMachines } from "../adapters/fly-machines";
import { workerMachineConfig } from "../adapters/worker-machine-config";

type Registry = ReturnType<typeof createRegistry>;
type MachinePolicy = {
  maxMachines: number;
  startTimeoutMs: number;
  idleTtlMs: number;
  reconcileMs: number;
  assignBatchSize: number;
  capabilityTtlMs: number;
  jobPort: number;
  guest: {
    cpu_kind: "shared" | "performance";
    cpus: number;
    memory_mb: number;
  };
  /** How long a claimed worker waits for its device before failing the job as device_absent. */
  deviceConnectTimeoutMs: number;
  streamTicketTtlMs: number;
  streamTicketPurgeBatch: number;
  /** The most machines one tenant's history jobs hold at once (assignment order). */
  maxRunningHistoryJobsPerTenant: number;
};
export type MachinePool = {
  machines: FlyMachines;
  /** The pinned worker image (a digest reference); recorded on each row. */
  image: string;
  /** The API's private origin, given to each worker in its environment. */
  apiPrivateUrl: string;
  /** Signs job capabilities; only the API holds it. */
  capabilitySecret: string;
  /**
   * Where workers call the model and the restricted project key they present:
   * the one credential a worker holds beside its capability, because only
   * workers hold the content the model reads (owner decision A, target §1).
   */
  llm: { baseUrl: string; apiKey: string };
  policy: MachinePolicy;
};
type ActionOptions = {
  readonly queries: ReturnType<typeof createMachineQueries>;
  readonly pool: r<MachinePool>;
  readonly clock: Clock;
  readonly signal: AbortSignal;
  readonly logger: r<ReturnType<typeof createLogger>>;
  readonly latency: Readonly<ReturnType<Registry["histogram"]>>;
  readonly recreateFailures: Readonly<ReturnType<Registry["counter"]>>;
  readonly track: (task: Promise<void>) => void;
  readonly wake: () => void;
};
type AssignedJob = {
  id: string;
  kind: string;
  created_at: number;
  run_after: number;
};

/** The Machines API side of the pool: each call follows the row change that authorizes it. */
class MachineActions {
  readonly #options: ActionOptions;
  readonly #capability;

  constructor(options: ActionOptions) {
    this.#options = options;
    this.#capability = createCapability(
      options.pool.capabilitySecret,
      options.clock,
    );
  }

  #config(env: Readonly<Record<string, string>>) {
    const { pool } = this.#options;
    return workerMachineConfig({
      image: pool.image,
      guest: pool.policy.guest,
      port: pool.policy.jobPort,
      env,
    });
  }

  /** Creates an idle machine for a reserved creating row, then wakes the assigner. */
  async create(name: string): Promise<void> {
    const { pool, queries, clock, signal, logger } = this.#options;
    let created;
    try {
      created = await pool.machines.create(name, this.#config({}), signal);
    } catch (error) {
      if (signal.aborted) throw error;
      logger.error("machine.create_failed", errorFields(error));
      // The reconcile pass destroys a machine created under this name, if any.
      await queries.retireOne(
        name,
        { state: "creating", jobId: null },
        clock.now(),
        signal,
      );
      return;
    }
    if (!(await queries.recordCreated(name, created.id, clock.now(), signal))) {
      // Its row was retired as a stale create; this machine has no row to join.
      await pool.machines.destroy(created.id, signal);
      await queries.confirmDestroyed([name], clock.now(), signal);
      logger.warn("machine.retired", {
        machineId: created.id,
        code: "create_timeout",
      });
      return;
    }
    logger.info("machine.created", { machineId: created.id });
    this.#options.wake();
  }

  /** Recreates an assigned machine with the job's environment (C103). */
  async recreate(machineId: string, job: r<AssignedJob>): Promise<void> {
    const { pool, queries, clock, signal, logger } = this.#options;
    const now = clock.now();
    const config = this.#config({
      JOB_ID: job.id,
      JOB_CAPABILITY: this.#capability.mint({
        jobId: job.id,
        machineId,
        expiresAt: now + pool.policy.capabilityTtlMs,
      }),
      API_PRIVATE_URL: pool.apiPrivateUrl,
      PORT: String(pool.policy.jobPort),
      LLM_BASE_URL: pool.llm.baseUrl,
      LLM_API_KEY: pool.llm.apiKey,
    });
    logger.info("machine.assigned", {
      machineId,
      jobId: job.id,
      kind: job.kind,
    });
    try {
      const updated = await pool.machines.update(machineId, config, signal);
      await pool.machines.waitFor(
        machineId,
        "started",
        AbortSignal.any([
          signal,
          AbortSignal.timeout(pool.policy.startTimeoutMs),
        ]),
        updated.instanceId ?? undefined,
      );
    } catch (error) {
      if (signal.aborted) throw error;
      this.#options.recreateFailures.inc();
      logger.error("machine.recreate_failed", {
        machineId,
        jobId: job.id,
        ...errorFields(error),
      });
      // Only a machine still waiting for this job is destroyed; the job returns to assignment.
      if (
        await queries.retireOne(
          machineId,
          { state: "assigned", jobId: job.id },
          clock.now(),
          signal,
        )
      )
        await this.remove([machineId]);
      this.#options.wake();
      return;
    }
    await queries.markRecreated(machineId, job.id, clock.now(), signal);
    const latency = Math.max(
      0,
      clock.now() - Math.max(job.created_at, job.run_after),
    );
    this.#options.latency.observe(latency);
    logger.info("machine.recreated", {
      machineId,
      jobId: job.id,
      durationMs: latency,
    });
  }

  /** Destroys machines whose rows are already `destroyed`, then confirms the rows. */
  async remove(machineIds: readonly string[]): Promise<void> {
    const { pool, queries, clock, signal, logger } = this.#options;
    const removed: string[] = [];
    for (const machineId of machineIds) {
      try {
        await pool.machines.destroy(machineId, signal);
        removed.push(machineId);
        logger.info("machine.destroyed", { machineId });
      } catch (error) {
        if (signal.aborted) throw error;
        // The row stays pending; the reconcile pass retries the destroy.
        logger.error("machine.destroy_failed", {
          machineId,
          ...errorFields(error),
        });
      }
    }
    await queries.confirmDestroyed(removed, clock.now(), signal);
    // Confirmed destroys free pool capacity for waiting jobs.
    if (removed.length > 0) this.#options.wake();
  }

  /**
   * Lists provider machines against rows: destroys orphans and pending destroys,
   * and closes rows whose machine is gone. A creating row claims its machine by
   * name, so a machine being created is never an orphan.
   */
  async reconcile(): Promise<void> {
    const { pool, queries, clock, signal, logger } = this.#options;
    const listedAt = clock.now();
    const listed = await pool.machines.list(signal);
    const rows = await queries.live();
    const byId = new Map(rows.map((row) => [row.machine_id, row]));
    const seen = new Set<string>();
    const doomed: { id: string; row: string | undefined }[] = [];
    for (const machine of listed) {
      const row = byId.get(machine.id) ?? byId.get(machine.name);
      if (row !== undefined) seen.add(row.machine_id);
      if (row === undefined || row.state === "destroyed")
        doomed.push({ id: machine.id, row: row?.machine_id });
    }
    const gone = await queries.markGone(
      rows
        .filter((row) => !seen.has(row.machine_id))
        .map((row) => row.machine_id),
      listedAt,
      clock.now(),
      signal,
    );
    const confirmed: string[] = [];
    for (const { id, row } of doomed) {
      await pool.machines.destroy(id, signal);
      logger.info("machine.destroyed", { machineId: id });
      if (row !== undefined) confirmed.push(row);
    }
    await queries.confirmDestroyed(confirmed, clock.now(), signal);
    if (confirmed.length + gone.length > 0) this.#options.wake();
    logger.info("machine.reconciled", {
      count: listed.length,
      state: doomed.length + gone.length > 0 ? "changed" : "clean",
    });
  }
}

export function createMachineActions(options: ActionOptions) {
  return new MachineActions(options);
}
