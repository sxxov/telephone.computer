import type { ControlDb } from "@server/common/control-db/client";
import { AppError } from "@server/common/platform/errors";

/** The running API: closing it stops the listeners and the jobs, then closes the control DB. */
export class ApiRuntime {
  readonly #db: ControlDb;
  readonly #stopJobs: r<() => Promise<void>>;
  readonly #stopServers: r<() => Promise<void>>;

  constructor(
    db: ControlDb,
    stopJobs: r<() => Promise<void>>,
    stopServers: r<() => Promise<void>>,
  ) {
    this.#db = db;
    this.#stopJobs = stopJobs;
    this.#stopServers = stopServers;
  }

  async shutdown(): Promise<void> {
    const results = await Promise.allSettled([
      this.#stopServers(),
      this.#stopJobs(),
    ]);
    try {
      for (const result of results) {
        if (result.status === "rejected")
          throw new AppError("shutdown_failed", { cause: result.reason });
      }
    } finally {
      await this.#db.close();
    }
  }
}
