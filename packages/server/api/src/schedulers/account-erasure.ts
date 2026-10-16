import type { ControlDb } from "@server/common/control-db/client";
import {
  markErased,
  nextErasure,
  removeUserRows,
  settleJobs,
} from "@server/common/control-db/queries/account-erasure";
import type { Clock } from "@server/common/platform/clock";
import { errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import type { TenantDbEraser } from "@server/common/tenant-db/eraser";

type AccountErasureOptions = {
  readonly db: ControlDb;
  readonly eraser: TenantDbEraser;
  readonly clock: Clock;
  readonly registry: ReturnType<typeof createRegistry>;
  readonly ticks: EventTarget;
  readonly signal: AbortSignal;
  readonly logger: Readonly<ReturnType<typeof createLogger>>;
  /** Rows one table loses per sweep. */
  readonly batchSize: number;
  /** Whether a notification relay revokes devices' registrations, which erasure waits for. */
  readonly relay: boolean;
  /** How long this replica waits after a failure before it tries again. */
  readonly retryMs: number;
};

/**
 * Erases what a deleted account's id names (P3-15, C06, M09): each sweep tick
 * takes the oldest deleted user the sweep has not finished and, once no
 * worker holds one of their jobs, erases their tenant database (memories,
 * vectors and metadata with it), then removes their control rows at most
 * `batchSize` per table per tick, and stamps `erased_at` when none is left.
 * The user row is the authority: a crash or a failed platform call leaves the
 * user deleted but not erased, and the next tick, on any replica, repeats the
 * idempotent steps. After a failure this replica waits `retryMs`; that wait
 * is a cache, never a decision. Nothing here reads content.
 */
class AccountErasure {
  readonly #options: AccountErasureOptions;
  readonly #rows;
  readonly #erased;
  #running: Promise<void> | undefined;
  #stopped = false;
  #retryAt = 0;
  readonly #tick = () => {
    void this.sweep();
  };

  constructor(options: AccountErasureOptions) {
    this.#options = options;
    this.#rows = options.registry.counter("account_erasure_rows_total");
    this.#erased = options.registry.counter("accounts_erased_total");
    options.ticks.addEventListener("tick", this.#tick);
    if (!options.signal.aborted) this.#tick();
  }

  sweep(): Promise<void> {
    if (this.#stopped || this.#options.signal.aborted) return Promise.resolve();
    if (this.#running !== undefined) return this.#running;
    this.#running = this.#erase()
      .catch((error: unknown) => {
        this.#retryAt = this.#options.clock.now() + this.#options.retryMs;
        this.#options.logger.error(
          "account.erasure_failed",
          errorFields(error),
        );
      })
      .finally(() => {
        this.#running = undefined;
      });
    return this.#running;
  }

  async #erase(): Promise<void> {
    const { db, eraser, clock, signal, logger } = this.#options;
    if (clock.now() < this.#retryAt) return;
    const userId = await nextErasure(db);
    if (userId === null) return;
    const now = clock.now();
    const { leased } = await settleJobs(db, userId, now, signal);
    // A worker still holds a job; its lease ends, and a later tick erases.
    if (leased) return;
    const database = await eraser.erase(userId, signal);
    const removed = await removeUserRows(
      db,
      { userId, limit: this.#options.batchSize, relay: this.#options.relay },
      signal,
    );
    this.#rows.inc(removed);
    if (removed > 0 || database.kind === "erased")
      logger.info("account.erasure_progress", {
        tenantId: userId,
        kind: database.kind,
        count: removed,
      });
    if (removed > 0) return;
    if (await markErased(db, userId, clock.now(), signal)) {
      this.#erased.inc();
      logger.info("account.erased", { tenantId: userId });
    }
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    this.#options.ticks.removeEventListener("tick", this.#tick);
    await this.#running;
  }
}

export function startAccountErasure(options: AccountErasureOptions) {
  return new AccountErasure(options);
}
