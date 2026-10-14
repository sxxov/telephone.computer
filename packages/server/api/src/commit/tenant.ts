import type {
  SchemaMigrating,
  TenantUnavailable,
} from "@common/contracts/http/internal/jobs";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import { isBusy } from "@server/common/platform/sqlite";
import type { createTenantPool } from "@server/common/tenant-db/pool";
import { tenantMigrationJob } from "../jobs/migrate-tenant";

export type TenantPool = Pick<
  ReturnType<typeof createTenantPool>,
  "read" | "write"
>;
type PoolResult<T> =
  { kind: "ready"; value: T } | { kind: "schema_unsupported" };
type WriteResult<T> = PoolResult<T> | { kind: "schema_migrating" };
type Logger = r<ReturnType<typeof createLogger>>;
type Fields = r<{ jobId?: string; requestId?: string; tenantId: string }>;

/**
 * What a tenant write needs when the tenant is behind the schema this API
 * writes: the job lifecycle, to queue the fleet migrator's job for the
 * tenant, the version the fleet migrates to, and how long a requeued job
 * waits before it tries again.
 */
export type SchemaWait = {
  jobs: Pick<ReturnType<typeof createJobLifecycle>, "enqueue">;
  targetVersion: number;
  retryAfterMs: number;
};

// Failures that say the tenant DB did not answer, not that the request was wrong.
const UNAVAILABLE: ReadonlySet<string> = new Set([
  "tenant_db_timeout",
  "tenant_db_open_failed",
  "tenant_token_expired",
  "tenant_database_unavailable",
  "turso_platform_failed",
  "turso_mint_http_error",
]);

function unavailable(error: unknown): boolean {
  return (
    (error instanceof AppError && UNAVAILABLE.has(error.code)) || isBusy(error)
  );
}

/** Answers an unreachable tenant DB as `tenant_unavailable`; anything else propagates. */
async function reached<R>(
  run: () => Promise<R>,
  logger: Logger,
  fields: Fields,
): Promise<R | TenantUnavailable> {
  try {
    return await run();
  } catch (error) {
    if (!unavailable(error)) throw error;
    logger.warn("tenant.unavailable", { ...fields, ...errorFields(error) });
    return { kind: "tenant_unavailable" };
  }
}

/**
 * Runs one tenant pool call for a route. An unreachable tenant DB, or one at
 * an unsupported schema, is `tenant_unavailable` (503): a worker retries, or
 * its job's lease lapses and the job is retried; an app asks again. Anything
 * else is unexpected and propagates.
 */
export async function onTenant<T>(
  run: () => Promise<PoolResult<T>>,
  logger: Logger,
  fields: Fields,
): Promise<{ kind: "ready"; value: T } | TenantUnavailable> {
  const result = await reached(run, logger, fields);
  if (result.kind !== "schema_unsupported") return result;
  logger.warn("tenant.unavailable", { ...fields, code: result.kind });
  return { kind: "tenant_unavailable" };
}

/**
 * Queues the fleet migrator's job for a tenant behind the write schema. Its
 * key is the fleet's, so a tenant has one such job however many writes wait;
 * the fleet migrator's job stays the only thing that migrates (P3-09).
 */
async function requestMigration(
  wait: r<SchemaWait>,
  logger: Logger,
  fields: Fields,
  signal: AbortSignal,
): Promise<void> {
  const queued = await wait.jobs.enqueue(
    tenantMigrationJob(fields.tenantId, wait.targetVersion),
    signal,
  );
  logger.info("tenant.migration_requested", {
    ...fields,
    schemaVersion: wait.targetVersion,
    state: queued.kind,
  });
}

/**
 * A control job's write found its tenant behind the write schema: the
 * tenant's migration is queued and the job requeued, its attempt returned.
 */
export async function requeueForMigration(
  wait: r<SchemaWait>,
  logger: Logger,
  fields: Fields,
  signal: AbortSignal,
): Promise<{ kind: "requeue"; retryAfterMs: number }> {
  await requestMigration(wait, logger, fields, signal);
  return { kind: "requeue", retryAfterMs: wait.retryAfterMs };
}

/**
 * Runs one tenant write like `onTenant`. A tenant behind the write schema
 * answers `schema_migrating` without a batch, after its migration is queued:
 * claim and commit answer 503, a control job requeues.
 */
export async function onTenantWrite<T>(
  run: () => Promise<WriteResult<T>>,
  wait: r<SchemaWait>,
  logger: Logger,
  fields: Fields,
  signal: AbortSignal,
): Promise<{ kind: "ready"; value: T } | TenantUnavailable | SchemaMigrating> {
  const result = await reached(run, logger, fields);
  if (result.kind === "schema_migrating") {
    await requestMigration(wait, logger, fields, signal);
    return result;
  }
  if (result.kind !== "schema_unsupported") return result;
  logger.warn("tenant.unavailable", { ...fields, code: result.kind });
  return { kind: "tenant_unavailable" };
}

/**
 * A write flow's first tenant call: whether the tenant takes this API's
 * writes yet. The flow's reads may name tables or columns of the write
 * schema, so they wait for the tenant's migration too.
 */
export function awaitWriteSchema(
  pool: Pick<TenantPool, "write">,
  wait: r<SchemaWait>,
  logger: Logger,
  fields: Fields,
  signal: AbortSignal,
) {
  return onTenantWrite(
    () => pool.write(fields.tenantId, signal, () => Promise.resolve(undefined)),
    wait,
    logger,
    fields,
    signal,
  );
}
