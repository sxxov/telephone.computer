import type { TenantUnavailable } from "@common/contracts/http/internal/jobs";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import { isBusy } from "@server/common/platform/sqlite";
import type { createTenantPool } from "@server/common/tenant-db/pool";

export type TenantPool = Pick<
  ReturnType<typeof createTenantPool>,
  "read" | "write"
>;
type PoolResult<T> =
  { kind: "ready"; value: T } | { kind: "schema_unsupported" };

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

/**
 * Runs one tenant pool call for a route. An unreachable tenant DB, or one at
 * an unsupported schema, is `tenant_unavailable` (503): a worker retries, or
 * its job's lease lapses and the job is retried; an app asks again. Anything
 * else is unexpected and propagates.
 */
export async function onTenant<T>(
  run: () => Promise<PoolResult<T>>,
  logger: r<ReturnType<typeof createLogger>>,
  fields: r<{ jobId?: string; requestId?: string; tenantId: string }>,
): Promise<{ kind: "ready"; value: T } | TenantUnavailable> {
  try {
    const result = await run();
    if (result.kind === "ready") return result;
    logger.warn("tenant.unavailable", { ...fields, code: result.kind });
    return { kind: "tenant_unavailable" };
  } catch (error) {
    if (!unavailable(error)) throw error;
    logger.warn("tenant.unavailable", { ...fields, ...errorFields(error) });
    return { kind: "tenant_unavailable" };
  }
}
