import { type } from "arktype";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readLines } from "./api-process";
import { AUTH_TEST_ENV } from "./auth-harness-env";
import type { EmbedApiOptions } from "./embed-api-harness";

/** One incarnation's seeded kill: right after its n-th page write, or on its n-th embed request. */
export type EmbedKill = { afterPage: number } | { beforeCall: number };
type Base = Pick<EmbedApiOptions, "dims" | "leaseMs"> & {
  controlDbUrl: string;
  tenantRoot: string;
  countsDirectory: string;
};
type Child = ReturnType<typeof spawnReplica>;
const Line = type({ event: "string" });

/** A line's event; a line cut short by the replica's SIGKILL has none. */
function eventOf(line: string): string | undefined {
  try {
    return Line.assert(JSON.parse(line)).event;
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

/** One API replica process running the embed harness with `options`. */
function spawnReplica(base: r<Base>, options: r<EmbedApiOptions>) {
  return Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(new URL("./api-harness.ts", import.meta.url)),
      "embed",
      JSON.stringify(options),
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: {
        ...AUTH_TEST_ENV,
        PORT: "0",
        PRIVATE_PORT: "0",
        MIN_APP_VERSION: "1.2.3",
        SHUTDOWN_GRACE_MS: "2000",
        CONTROL_DB_URL: base.controlDbUrl,
        TENANT_DB_FILE_ROOT: base.tenantRoot,
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
}

/**
 * API replica slots for the backfill e2e. An incarnation that SIGKILLs itself
 * at its seeded point is replaced by a fresh one with the next plan; the
 * driver re-checks progress after every job completion and every replacement.
 */
export class EmbedReplicas {
  readonly kills: EmbedKill[] = [];
  readonly #base: r<Base>;
  readonly #plans: readonly EmbedKill[];
  readonly #children = new Set<Child>();
  readonly #progress = new EventTarget();
  #spawned = 0;
  #stopped = false;
  #failure: Error | undefined;

  constructor(base: r<Base>, plans: readonly EmbedKill[]) {
    this.#base = base;
    this.#plans = plans;
  }

  /** Every incarnation's file of answered embed requests. */
  get countsFiles(): string[] {
    return Array.from({ length: this.#spawned }, (_, index) =>
      join(this.#base.countsDirectory, `counts-${index}.jsonl`),
    );
  }

  #wake(): void {
    this.#progress.dispatchEvent(new Event("progress"));
  }

  #spawn(): void {
    const index = this.#spawned;
    this.#spawned += 1;
    const plan = this.#plans[index];
    const child = spawnReplica(this.#base, {
      dims: this.#base.dims,
      leaseMs: this.#base.leaseMs,
      seed: index + 1,
      countsFile: join(this.#base.countsDirectory, `counts-${index}.jsonl`),
      ...(plan === undefined
        ? {}
        : "afterPage" in plan
          ? { killAfterPage: plan.afterPage }
          : { killBeforeCall: plan.beforeCall }),
    });
    const stderr = new Response(child.stderr).text();
    this.#children.add(child);
    void readLines(child.stdout, (line) => {
      if (eventOf(line) === "job.complete") this.#wake();
    }).catch((error: unknown) => this.#fail(error));
    void child.exited.then(async () => {
      this.#children.delete(child);
      if (this.#stopped) return;
      // Only an incarnation with a seeded kill may die, and only by SIGKILL.
      if (child.signalCode !== "SIGKILL" || plan === undefined) {
        this.#fail(
          new Error(`Replica exited (${child.exitCode}): ${await stderr}`),
        );
        return;
      }
      this.kills.push(plan);
      this.#spawn();
      this.#wake();
    });
  }

  #fail(error: unknown): void {
    this.#failure ??= error instanceof Error ? error : new Error(String(error));
    this.#wake();
  }

  start(count: number): void {
    for (let index = 0; index < count; index++) this.#spawn();
  }

  /** Re-checks `done` after every job completion and replica replacement, never on a timer. */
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

  async stop(): Promise<void> {
    this.#stopped = true;
    const children = [...this.#children];
    for (const child of children) child.kill("SIGKILL");
    await Promise.allSettled(children.map((child) => child.exited));
  }
}
