import type { CommitApiOptions } from "./commit-api-harness";
import {
  spawnCommitApi,
  type CommitReplica,
  type ReplicaLine,
} from "./commit-api-process";

/** A replica incarnation's seeded kill: its n-th commit pauses at control call `at`. */
export type ReplicaPlan = { commit: number; at: number };
type Base = Omit<CommitApiOptions, "seed" | "kill"> & {
  controlDbUrl: string;
  tenantRoot: string;
  llmApiKey?: string;
};
type OnLine = Parameters<typeof spawnCommitApi>[2];

/** Lines after which the driver re-checks progress: a commit, a completed job, or a reaped lease. */
function progressed(line: r<ReplicaLine> | undefined): boolean {
  return (
    line?.service === "api" &&
    (line.event === "commit.applied" ||
      line.event === "job.complete" ||
      (line.event === "job.reap" && (line.count ?? 0) > 0))
  );
}

/**
 * Two replica slots behind the driver's proxy. A replica whose seeded commit
 * paused is SIGKILLed and replaced by a fresh one with the next kill plan.
 */
export class CommitReplicas {
  readonly kills: (ReplicaPlan & { point: string })[] = [];
  readonly #base: r<Base>;
  /** The proxy's origin, known once it listens; every incarnation's workers call it. */
  #privateUrl = "";
  readonly #plans: readonly ReplicaPlan[];
  readonly #onLine: OnLine;
  readonly #all: CommitReplica[] = [];
  readonly #ports = new Map<CommitReplica, number>();
  readonly #killed = new Set<CommitReplica>();
  readonly #progress = new EventTarget();
  #spawned = 0;
  #stopped = false;
  #failure: Error | undefined;

  constructor(base: r<Base>, plans: readonly ReplicaPlan[], onLine?: OnLine) {
    this.#base = base;
    this.#plans = plans;
    this.#onLine = onLine;
  }

  #wake(): void {
    this.#progress.dispatchEvent(new Event("progress"));
  }

  #fail(error: unknown): void {
    this.#failure ??= error instanceof Error ? error : new Error(String(error));
    this.#wake();
  }

  #spawn(): Promise<void> {
    const plan = this.#plans[this.#spawned];
    this.#spawned += 1;
    const index = this.#all.length;
    const replica: CommitReplica = spawnCommitApi(
      {
        ...this.#base,
        privateUrl: this.#privateUrl,
        seed: this.#spawned,
        ...(plan === undefined ? {} : { kill: plan }),
      },
      () => this.#paused(index, plan),
      this.#onLine,
    );
    this.#all.push(replica);
    replica.changed.addEventListener("changed", () => {
      if (progressed(replica.lines.at(-1))) this.#wake();
    });
    void replica.exited.then((exit) => {
      if (!this.#killed.has(replica) && !this.#stopped)
        this.#fail(new Error(`Replica exited (${exit.code}): ${exit.stderr}`));
    });
    return replica.ready.then((port) => {
      this.#ports.set(replica, port);
      this.#wake();
    });
  }

  #paused(index: number, plan: r<ReplicaPlan> | undefined): void {
    const replica = this.#all[index];
    if (
      replica === undefined ||
      this.#stopped ||
      this.#killed.has(replica) ||
      plan === undefined
    )
      return;
    this.#killed.add(replica);
    this.#ports.delete(replica);
    replica.child.kill("SIGKILL");
    const pause = replica.lines
      .filter((line) => line.event === "commits.paused")
      .at(-1);
    this.kills.push({ ...plan, point: pause?.kind ?? "unknown" });
    this.#spawn().catch((error: unknown) => this.#fail(error));
  }

  async start(count: number, privateUrl: string): Promise<void> {
    this.#privateUrl = privateUrl;
    await Promise.all(Array.from({ length: count }, () => this.#spawn()));
  }

  /** The private ports of the replicas that are up and not being killed. */
  ports(): number[] {
    return [...this.#ports.values()];
  }

  /** Re-checks `done` after every commit or reaped lease, never on a timer. */
  async until(done: () => Promise<boolean>, signal: AbortSignal) {
    for (;;) {
      signal.throwIfAborted();
      if (this.#failure !== undefined) throw this.#failure;
      const next = Promise.withResolvers<void>();
      const wake = () => next.resolve();
      const abort = () => next.reject(signal.reason);
      this.#progress.addEventListener("progress", wake);
      signal.addEventListener("abort", abort, { once: true });
      try {
        if (await done()) return;
        await next.promise;
      } finally {
        this.#progress.removeEventListener("progress", wake);
        signal.removeEventListener("abort", abort);
      }
    }
  }

  /** Commit answers by state, over every incarnation. */
  commitStates(): Record<string, number> {
    const states: Record<string, number> = {};
    for (const replica of this.#all)
      for (const [state, count] of Object.entries(replica.commits))
        states[state] = (states[state] ?? 0) + count;
    return states;
  }

  diagnose(): string {
    const errors = this.#all.flatMap((replica) => replica.errors);
    return [
      "Commit scenario failed",
      `kills ${JSON.stringify(this.kills)}`,
      `commits ${JSON.stringify(this.commitStates())}`,
      `errors ${JSON.stringify(errors.slice(-20))}`,
      `raw ${JSON.stringify(this.#all.flatMap((replica) => replica.raw).slice(-20))}`,
    ].join("\n");
  }

  /**
   * Stops the live replicas with SIGTERM, so each can report what it
   * counted, and SIGKILLs any still running after `graceMs`.
   */
  async drain(graceMs: number): Promise<void> {
    this.#stopped = true;
    const live = this.#all.filter((replica) => replica.alive);
    for (const replica of live) replica.child.kill("SIGTERM");
    await Promise.race([
      Promise.allSettled(live.map((replica) => replica.exited)),
      Bun.sleep(graceMs),
    ]);
    await this.stop();
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    for (const replica of this.#all)
      if (replica.alive) replica.child.kill("SIGKILL");
    await Promise.allSettled(this.#all.map((replica) => replica.exited));
  }
}
