import type { Client } from "@libsql/client";
import type { Clock } from "@server/common/platform/clock";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { FetchRequest } from "@server/common/platform/fetch-deadline";
import type { createLogger } from "@server/common/platform/logger";
import { writeWithRecovery } from "@server/common/platform/sqlite";
import type { Kysely } from "kysely";
import { openTenantClient } from "./client";
import { migrateTenantDb, type TenantMigration } from "./migrate";
import type { TenantAccess, TenantDbProvider } from "./provider";
import {
  checkSchemaRange,
  schemaGate,
  type PoolResult,
  type SchemaRange,
  type WriteResult,
} from "./schema-gate";
import type { TenantSchema } from "./schema";

type PoolLimits = {
  capacity: number;
  renewBeforeMs: number;
  busyTimeoutMs: number;
  requestTimeoutMs: number;
};
type TenantWork<T> = (db: Kysely<TenantSchema>, client: Client) => Promise<T>;
type WriteRetryOptions = Omit<
  Parameters<typeof writeWithRecovery>[1],
  "recover" | "signal"
>;

/** Waits for `promise` until `signal` aborts; the work behind it carries on. */
async function untilAborted<T>(
  promise: Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  signal.throwIfAborted();
  const aborted = Promise.withResolvers<never>();
  const abort = () => aborted.reject(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  try {
    return await Promise.race([promise, aborted.promise]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

// How deep a wrapped error is searched for the caller's abort reason.
const CAUSE_DEPTH = 4;

/** Whether `error` is, or wraps, the reason `signal` aborted with: the caller ended the call. */
function endedBy(signal: AbortSignal, error: unknown): boolean {
  if (!signal.aborted) return false;
  let cause = error;
  for (let depth = 0; depth < CAUSE_DEPTH; depth++) {
    if (cause === signal.reason) return true;
    if (!(cause instanceof Error)) return false;
    cause = cause.cause;
  }
  return false;
}

class TenantPool {
  readonly #provider: r<TenantDbProvider>;
  readonly #clock: r<Clock>;
  readonly #limits: r<PoolLimits>;
  readonly #range: r<SchemaRange>;
  readonly #migrations: r<readonly TenantMigration[]>;
  readonly #logger: r<ReturnType<typeof createLogger>>;
  readonly #request: r<FetchRequest>;
  readonly #cache = new Map<string, number>();
  readonly #clients = new Map<
    number,
    Awaited<ReturnType<typeof openTenantClient>>
  >();
  readonly #pending = new Map<string, Promise<number>>();
  readonly #opening = new Set<Promise<number>>();
  readonly #closing = new Map<number, Promise<void>>();
  #nextId = 0;
  #closed = false;
  #shutdown: Promise<void> | undefined;
  #closeError: AppError | undefined;

  constructor(
    provider: r<TenantDbProvider>,
    clock: r<Clock>,
    limits: r<PoolLimits>,
    range: r<SchemaRange>,
    migrations: r<readonly TenantMigration[]>,
    logger: r<ReturnType<typeof createLogger>>,
    request: r<FetchRequest>,
  ) {
    this.#provider = provider;
    this.#clock = clock;
    this.#limits = limits;
    this.#range = range;
    this.#migrations = migrations;
    this.#logger = logger;
    this.#request = request;
  }

  async #open(tenantId: string, access: TenantAccess): Promise<number> {
    const connection = await this.#provider.resolve(tenantId, access);
    if (this.#closed) throw new AppError("tenant_pool_closed", {});
    if (connection.expiresAt <= this.#clock.now())
      throw new AppError("tenant_token_expired", {});
    const tenant = await openTenantClient(
      connection,
      {
        tenantId,
        access,
        busyTimeoutMs: this.#limits.busyTimeoutMs,
        requestTimeoutMs: this.#limits.requestTimeoutMs,
        logger: this.#logger,
      },
      this.#request,
    );
    if (this.#closed) {
      try {
        await tenant.close();
      } catch (error) {
        this.#closeError ??= new AppError("tenant_db_close_failed", {
          cause: error,
        });
        this.#logger.error("tenant.close_failed", errorFields(error));
        throw error;
      }
      throw new AppError("tenant_pool_closed", {});
    }
    const id = this.#nextId++;
    this.#clients.set(id, tenant);
    try {
      this.#logger.info("tenant.client_opened", { tenantId, kind: access });
    } catch (error) {
      this.#retire(id);
      throw error;
    }
    return id;
  }

  #startOpen(tenantId: string, access: TenantAccess): Promise<number> {
    if (this.#closed) throw new AppError("tenant_pool_closed", {});
    const opening = this.#open(tenantId, access);
    this.#opening.add(opening);
    // Observe both outcomes immediately; shutdown also waits for every pending open.
    void opening.then(
      () => this.#opening.delete(opening),
      () => this.#opening.delete(opening),
    );
    return opening;
  }

  #retire(id: number): void {
    if (this.#closing.has(id)) return;
    for (const [key, cachedId] of this.#cache) {
      if (cachedId === id) this.#cache.delete(key);
    }
    const tenant = this.#clients.get(id);
    if (tenant === undefined) return;
    const closing = tenant
      .close()
      .catch((error: unknown) => {
        this.#closeError ??= new AppError("tenant_db_close_failed", {
          cause: error,
        });
        this.#logger.error("tenant.close_failed", errorFields(error));
      })
      .finally(() => {
        this.#clients.delete(id);
        this.#closing.delete(id);
      });
    this.#closing.set(id, closing);
  }

  #invalidate(tenantId: string): void {
    for (const access of ["read", "write"] as const) {
      const id = this.#cache.get(`${access}:${tenantId}`);
      if (id !== undefined) this.#retire(id);
    }
  }

  #trim(): void {
    while (this.#cache.size > this.#limits.capacity) {
      const oldest = this.#cache.values().next().value;
      if (oldest !== undefined) this.#retire(oldest);
    }
  }

  /**
   * The open in flight for `key`, started when there is none. It caches its
   * client when it succeeds, whether or not a caller still waits for it, so a
   * caller that stops waiting never costs the next call another token.
   */
  #opened(tenantId: string, access: TenantAccess, key: string) {
    const current = this.#pending.get(key);
    if (current !== undefined) return current;
    const pending = this.#startOpen(tenantId, access).then((id) => {
      this.#cache.delete(key);
      this.#cache.set(key, id);
      this.#trim();
      return id;
    });
    this.#pending.set(key, pending);
    const settled = () => {
      if (this.#pending.get(key) === pending) this.#pending.delete(key);
    };
    void pending.then(settled, settled);
    return pending;
  }

  async #acquire(
    tenantId: string,
    access: TenantAccess,
    signal: AbortSignal,
  ): Promise<number> {
    signal.throwIfAborted();
    if (this.#closed) throw new AppError("tenant_pool_closed", {});
    const key = `${access}:${tenantId}`;
    const cached = this.#cache.get(key);
    if (cached !== undefined) {
      const tenant = this.#clients.get(cached);
      if (
        tenant !== undefined &&
        this.#clock.now() < tenant.expiresAt - this.#limits.renewBeforeMs
      ) {
        this.#cache.delete(key);
        this.#cache.set(key, cached);
        if (tenant.pin()) return cached;
      }
      this.#retire(cached);
    }
    const id = await untilAborted(this.#opened(tenantId, access, key), signal);
    if (this.#closed) throw new AppError("tenant_pool_closed", {});
    signal.throwIfAborted();
    const tenant = this.#clients.get(id);
    if (tenant === undefined || !tenant.pin())
      return this.#acquire(tenantId, access, signal);
    return id;
  }

  async #use<T>(
    id: number,
    access: TenantAccess,
    signal: AbortSignal,
    work: r<TenantWork<T>>,
  ): Promise<WriteResult<T>> {
    const tenant = this.#clients.get(id);
    if (tenant === undefined) throw new AppError("tenant_client_missing", {});
    try {
      const { gate, version } = await schemaGate(tenant, access, this.#range);
      signal.throwIfAborted();
      if (gate === "schema_unsupported") {
        this.#retire(id);
        this.#logger.warn("tenant.schema_unsupported", {});
        return { kind: gate };
      }
      // Its work never runs, so no batch opens on a schema without the tables it names.
      if (gate === "schema_migrating") {
        this.#logger.warn("tenant.schema_migrating", {
          schemaVersion: version,
        });
        return { kind: gate };
      }
      // The call's signal also ends its remote requests, inside the pool's request deadline.
      const scoped = tenant.scope(signal);
      try {
        return { kind: "ready", value: await work(scoped.db, scoped.client) };
      } finally {
        scoped.close();
      }
    } catch (error) {
      // A call its caller ended says nothing about the client: its connection and token stay usable.
      if (!endedBy(signal, error)) this.#retire(id);
      throw error;
    } finally {
      tenant.release();
    }
  }

  async read<T>(
    tenantId: string,
    signal: AbortSignal,
    work: r<TenantWork<T>>,
  ): Promise<PoolResult<T>> {
    const result = await this.#use(
      await this.#acquire(tenantId, "read", signal),
      "read",
      signal,
      work,
    );
    if (result.kind === "schema_migrating")
      throw new TypeError("A read never waits for a migration");
    return result;
  }

  /**
   * Runs `work` on the tenant's write client. While the tenant's schema is
   * behind `writerVersion` it answers `schema_migrating` without running it;
   * the caller asks the fleet migrator for the tenant and retries later.
   */
  write<T>(
    tenantId: string,
    signal: AbortSignal,
    work: r<TenantWork<T>>,
    options: r<WriteRetryOptions> = {},
  ): Promise<WriteResult<T>> {
    let attemptId: number | undefined;
    return writeWithRecovery(
      async () => {
        attemptId = await this.#acquire(tenantId, "write", signal);
        return this.#use(attemptId, "write", signal, work);
      },
      {
        ...options,
        signal,
        logger: options.logger ?? this.#logger,
        recover: async () => {
          if (attemptId !== undefined && this.#clients.get(attemptId)?.file)
            this.#retire(attemptId);
        },
      },
    );
  }

  async migrate(tenantId: string, targetVersion: number, signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.#closed) throw new AppError("tenant_pool_closed", {});
    return writeWithRecovery(
      async () => {
        // Bootstrap clients never enter the admitted read/write cache.
        const id = await this.#startOpen(tenantId, "write");
        const tenant = this.#clients.get(id);
        if (tenant === undefined || !tenant.pin())
          throw new AppError("tenant_client_missing", {});
        try {
          signal.throwIfAborted();
          const result = await migrateTenantDb(
            tenant.client,
            this.#migrations,
            targetVersion,
            this.#clock.now(),
          );
          this.#invalidate(tenantId);
          return result;
        } finally {
          tenant.release();
          this.#retire(id);
        }
      },
      { signal, logger: this.#logger, recover: async () => undefined },
    );
  }

  close(): Promise<void> {
    this.#closed = true;
    this.#shutdown ??= this.#drain();
    return this.#shutdown;
  }

  async #drain(): Promise<void> {
    await Promise.allSettled(this.#opening);
    for (const id of this.#clients.keys()) this.#retire(id);
    await Promise.all(this.#closing.values());
    if (this.#closeError !== undefined) throw this.#closeError;
  }
}

export function createTenantPool(
  provider: r<TenantDbProvider>,
  clock: r<Clock>,
  limits: r<PoolLimits>,
  range: r<SchemaRange>,
  migrations: r<readonly TenantMigration[]>,
  logger: r<ReturnType<typeof createLogger>>,
  request: r<FetchRequest> = fetch,
) {
  if (!Number.isSafeInteger(limits.capacity) || limits.capacity < 1)
    throw new RangeError("Pool capacity must be positive");
  if (
    !Number.isSafeInteger(limits.requestTimeoutMs) ||
    limits.requestTimeoutMs < 1
  )
    throw new RangeError("Pool request timeout must be positive");
  for (const ms of [limits.renewBeforeMs, limits.busyTimeoutMs]) {
    if (!Number.isSafeInteger(ms) || ms < 0)
      throw new RangeError("Pool durations must be nonnegative safe integers");
  }
  checkSchemaRange(range);
  return new TenantPool(
    provider,
    clock,
    limits,
    range,
    migrations,
    logger,
    request,
  );
}
