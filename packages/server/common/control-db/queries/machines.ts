import { sql } from "kysely";
import type { ControlDb } from "../client";
import type { ControlSchema } from "../schema";
import type { AssignmentOrder } from "./assignment-sql";
import {
  assignableJobs,
  assignStatement,
  liveCount,
  releaseStatement,
  reserveStatement,
  retireStatement,
  stillAssignable,
} from "./machines-sql";

type MachineState = ControlSchema["worker_machines"]["state"];
type AssignableJob = {
  id: string;
  kind: string;
  tenant_id: string | null;
  chat_key: string | null;
  fencing: number;
  created_at: number;
  run_after: number;
};
type AssignResult =
  | { kind: "assigned"; machineId: string }
  | { kind: "not_assignable" | "no_machine" };
type ReserveInput = {
  name: string;
  imageDigest: string;
  now: number;
  maxMachines: number;
  waiting: number;
};
type SweepInput = {
  now: number;
  startTimeoutMs: number;
  idleTtlMs: number;
  limit: number;
};
type LiveMachine = {
  machine_id: string;
  state: MachineState;
  updated_at: number;
};

function isMachineJobConflict(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  if (
    "message" in error &&
    typeof error.message === "string" &&
    /UNIQUE constraint failed: worker_machines\.job_id\b/.test(error.message)
  )
    return true;
  return (
    "cause" in error &&
    error.cause !== error &&
    isMachineJobConflict(error.cause)
  );
}

function ids(rows: readonly Record<string, unknown>[]): string[] {
  return rows.map((row) => {
    if (typeof row.machine_id !== "string")
      throw new TypeError("Machine id must be TEXT");
    return row.machine_id;
  });
}

class MachineQueries {
  readonly #control: ControlDb;
  readonly #order: r<AssignmentOrder>;

  constructor(control: ControlDb, order: r<AssignmentOrder>) {
    this.#control = control;
    this.#order = order;
  }

  #write<T>(signal: AbortSignal, work: r<() => Promise<T>>): Promise<T> {
    return this.#control.withWriteRetry(work, signal);
  }

  /** The job a machine is assigned to or running now, if any. */
  async assignedJob(machineId: string): Promise<string | null> {
    const row = await this.#control.db
      .selectFrom("worker_machines")
      .select("job_id")
      .where("machine_id", "=", machineId)
      .where("state", "in", ["assigned", "running"])
      .executeTakeFirst();
    return row?.job_id ?? null;
  }

  async assignable(now: number, limit: number): Promise<AssignableJob[]> {
    return (
      await assignableJobs(now, limit, this.#order).execute(this.#control.db)
    ).rows;
  }

  /** CAS one free machine to the job; the batch also says why nothing moved. */
  assign(jobId: string, now: number, signal: AbortSignal) {
    return this.#write(signal, async (): Promise<AssignResult> => {
      try {
        const [moved, check] = await this.#control.batch([
          assignStatement(jobId, now, this.#order).compile(this.#control.db),
          stillAssignable(jobId, now, this.#order).compile(this.#control.db),
        ]);
        const machineId = moved?.rows[0]?.machine_id;
        if (typeof machineId === "string")
          return { kind: "assigned", machineId };
        return check?.rows[0]?.assignable === 1
          ? { kind: "no_machine" }
          : { kind: "not_assignable" };
      } catch (error) {
        if (isMachineJobConflict(error)) return { kind: "not_assignable" };
        throw error;
      }
    });
  }

  reserve(input: r<ReserveInput>, signal: AbortSignal) {
    return this.#write(signal, async () => {
      const [inserted, count] = await this.#control.batch([
        reserveStatement(input).compile(this.#control.db),
        liveCount.compile(this.#control.db),
      ]);
      if ((inserted?.rows.length ?? 0) > 0) return "reserved" as const;
      const live = Number(count?.rows[0]?.live ?? 0);
      return live >= input.maxMachines
        ? ("pool_full" as const)
        : ("pending" as const);
    });
  }

  /** Records the provider id of a created machine; false when its row was retired meanwhile. */
  recordCreated(
    name: string,
    machineId: string,
    now: number,
    signal: AbortSignal,
  ) {
    return this.#write(signal, async () => {
      const result = await this.#control.run(
        this.#control.db
          .updateTable("worker_machines")
          .set({ machine_id: machineId, state: "idle", updated_at: now })
          .where("machine_id", "=", name)
          .where("state", "=", "creating"),
      );
      return result.rowsAffected === 1;
    });
  }

  markRecreated(
    machineId: string,
    jobId: string,
    now: number,
    signal: AbortSignal,
  ) {
    return this.#write(signal, () =>
      this.#control.run(
        this.#control.db
          .updateTable("worker_machines")
          .set({ recreated_at: now })
          .where("machine_id", "=", machineId)
          .where("job_id", "=", jobId)
          .where("state", "in", ["assigned", "running"]),
      ),
    );
  }

  /**
   * One batch: free machines whose job finished, then retire timed-out starts,
   * machines idle past their TTL and stale creating rows.
   */
  async sweep(input: r<SweepInput>, signal: AbortSignal) {
    const start = input.now - input.startTimeoutMs;
    const idle = input.now - input.idleTtlMs;
    const db = this.#control.db;
    const [released, started, idled, creating] = await this.#write(signal, () =>
      this.#control.batch([
        releaseStatement(input.now).compile(db),
        retireStatement(["assigned"], start, input.now, input.limit).compile(
          db,
        ),
        retireStatement(
          ["idle", "dirty"],
          idle,
          input.now,
          input.limit,
        ).compile(db),
        retireStatement(["creating"], start, input.now, input.limit).compile(
          db,
        ),
      ]),
    );
    return {
      released: ids(released?.rows ?? []),
      startTimedOut: ids(started?.rows ?? []),
      idleExpired: ids(idled?.rows ?? []),
      staleCreating: ids(creating?.rows ?? []),
    };
  }

  /** Retires one machine if it is still in the expected state (and holds the expected job). */
  async retireOne(
    machineId: string,
    expected: r<{ state: MachineState; jobId: string | null }>,
    now: number,
    signal: AbortSignal,
  ): Promise<boolean> {
    const result = await this.#write(signal, () =>
      this.#control.run(
        this.#control.db
          .updateTable("worker_machines")
          .set({ state: "destroyed", job_id: null, updated_at: now })
          .where("machine_id", "=", machineId)
          .where("state", "=", expected.state)
          .where(
            "job_id",
            expected.jobId === null ? "is" : "=",
            expected.jobId,
          ),
      ),
    );
    return result.rowsAffected === 1;
  }

  async confirmDestroyed(
    machineIds: readonly string[],
    now: number,
    signal: AbortSignal,
  ): Promise<void> {
    if (machineIds.length === 0) return;
    await this.#write(signal, () =>
      this.#control.run(
        this.#control.db
          .updateTable("worker_machines")
          .set({ destroyed_at: now, updated_at: now })
          .where("machine_id", "in", machineIds)
          .where("state", "=", "destroyed")
          .where("destroyed_at", "is", null),
      ),
    );
  }

  /** Rows whose provider machine is gone; rows changed since the listing began are kept. */
  async markGone(
    machineIds: readonly string[],
    listedAt: number,
    now: number,
    signal: AbortSignal,
  ): Promise<string[]> {
    if (machineIds.length === 0) return [];
    const result = await this.#write(signal, () =>
      this.#control.run(
        sql`UPDATE worker_machines SET state = 'destroyed', job_id = NULL,
          destroyed_at = ${now}, updated_at = ${now}
          WHERE machine_id IN (${sql.join(machineIds)}) AND destroyed_at IS NULL
            AND state <> 'creating' AND updated_at < ${listedAt}
          RETURNING machine_id`,
      ),
    );
    return ids(result.rows);
  }

  live(): Promise<LiveMachine[]> {
    return this.#control.db
      .selectFrom("worker_machines")
      .select(["machine_id", "state", "updated_at"])
      .where("destroyed_at", "is", null)
      .execute();
  }

  async counts(): Promise<ReadonlyMap<string, number>> {
    const rows = await this.#control.db
      .selectFrom("worker_machines")
      .select(["state", ({ fn }) => fn.countAll<number>().as("count")])
      .where("destroyed_at", "is", null)
      .groupBy("state")
      .execute();
    return new Map(rows.map((row) => [row.state, Number(row.count)]));
  }
}

/** Machine rows and assignment; `order` is the machine manager's assignment order. */
export function createMachineQueries(
  control: ControlDb,
  order: r<AssignmentOrder>,
) {
  return new MachineQueries(control, order);
}
export type { AssignmentOrder } from "./assignment-sql";
