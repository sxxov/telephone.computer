import { createApp } from "@server/api/app";
import type { Env } from "@server/api/env";
import { TENANT_MIGRATION_WAIT_MS } from "@server/api/limits";
import {
  createWorkerRoutes,
  type WorkerPool,
} from "@server/api/routes/worker-routes";
import type { ControlDb } from "@server/common/control-db/client";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import type { TenantDbProvider } from "@server/common/tenant-db/provider";
import { fakeEmbedder } from "./embedder-fake";

export type PreviousReleaseOptions = {
  /** The tenant schemas the previous release reads and writes. */
  schemaRange: { oldestSchema: number; readerVersion: number };
  /** The worker calls (a route's last path segment, such as `claim`) that reach it. */
  routes: readonly string[];
};
/**
 * One worker call through the private listener: its route, the release that
 * answered, the status, Retry-After, and when the answer left (ms, monotonic).
 */
export type PrivateCall = {
  route: string;
  release: "previous" | "current";
  status: number;
  retryAfter: string | null;
  at: number;
};
type Fetch = (request: Request) => Response | Promise<Response>;
/** The harness options the previous release follows. */
type ReleaseOptions = {
  previousRelease?: PreviousReleaseOptions;
  workerLeaseMs: number;
  tenantMigrationWaitMs?: number;
};
/** What the previous release shares with the API under test. */
type Shared = {
  env: Env;
  clock: Clock;
  logger: ReturnType<typeof createLogger>;
  jobs: ReturnType<typeof createJobLifecycle>;
  pool: WorkerPool;
  provider: TenantDbProvider;
};

/**
 * The private listener's front, as the Fly proxy is during a rolling deploy:
 * a worker call reaches the current release, or the previous release for the
 * routes it serves, and each answer is recorded in order.
 */
export function privateFront() {
  const calls: PrivateCall[] = [];
  let previous: { routes: readonly string[]; fetch: Fetch } | undefined;
  return {
    calls,
    divert(routes: readonly string[], fetch: Fetch): void {
      previous = { routes, fetch };
    },
    async fetch(request: Request, current: Fetch): Promise<Response> {
      const route = new URL(request.url).pathname.split("/").at(-1) ?? "";
      const diverted = previous?.routes.includes(route) === true;
      const response = await (diverted ? previous!.fetch : current)(request);
      calls.push({
        route,
        release: diverted ? "previous" : "current",
        status: response.status,
        retryAfter: response.headers.get("retry-after"),
        at: performance.now(),
      });
      return response;
    },
  };
}
export type PrivateFront = ReturnType<typeof privateFront>;

/**
 * A replica of the previous release beside the API under test, when the
 * options ask for one: the same control DB, tenant files and machine pool,
 * its own tenant pool at the previous release's schema range, and no
 * schedulers. The front sends it the worker calls it serves; `close`
 * releases its tenant clients.
 */
export function startPreviousRelease(
  front: r<Pick<PrivateFront, "divert">>,
  control: ControlDb,
  options: r<ReleaseOptions>,
  shared: r<Shared>,
) {
  const release = options.previousRelease;
  if (release === undefined) return undefined;
  const tenants = createTenantPool(
    shared.provider,
    shared.clock,
    {
      capacity: 4,
      renewBeforeMs: 60_000,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 10_000,
    },
    release.schemaRange,
    tenantMigrations(EMBEDDING_DIMS),
    shared.logger,
  );
  const registry = createRegistry();
  const app = createApp({
    env: shared.env,
    logger: shared.logger,
    registry,
    readinessChecks: [],
  });
  const routes = createWorkerRoutes(
    control,
    shared.clock,
    shared.logger,
    shared.jobs,
    {
      pool: shared.pool,
      leaseMs: options.workerLeaseMs,
      capacityRetryAfterSeconds: 1,
      tenants,
      // The API under test commits with the same fake embedder's model and width.
      embedding: fakeEmbedder().embedding,
      requiredSchemaVersion: release.schemaRange.readerVersion,
      registry,
      tenantMigrationWaitMs:
        options.tenantMigrationWaitMs ?? TENANT_MIGRATION_WAIT_MS,
      // Only the worker (private) routes are served here, and nothing in them starts paid work.
      budget: {
        admit: () => Promise.resolve({ kind: "open" as const }),
        phase: () => Promise.resolve({ kind: "open" as const }),
        refused: () => Promise.resolve(),
      },
    },
  );
  app.private.route("/internal/v2/jobs", routes.private);
  front.divert(release.routes, (request) => app.private.fetch(request));
  return { close: () => tenants.close() };
}
