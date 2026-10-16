import type { ControlDb } from "@server/common/control-db/client";
import type { Embedder } from "@server/common/llm/gateway";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { Hono } from "hono";
import type { ApiEnvironment } from "../app";
import type { TenantPool } from "../commit/tenant";
import {
  APPLY_OUTBOX_PRIORITY,
  CLEAR_MEMORIES_PRIORITY,
  MEMORY_SOURCES_POLICY,
  REMEMBER_REQUEST_TTL_MS,
} from "../limits";
import { createGroupMemoryRoutes } from "./group-memories";
import { createMemoriesRoutes } from "./memories";
import { createMemoryByIdRoutes } from "./memory-by-id";
import { createMemoryActionRoutes } from "./memory-actions";
import { createRememberRoutes } from "./memory-remember";
import { createMemorySearchRoutes } from "./memory-search";

/** What the memory routes need of the API's policy: the tenant schema it writes, and how long to ask a client to wait. */
type MemoryRoutePolicy = {
  requiredSchemaVersion: number;
  capacityRetryAfterSeconds: number;
  /** How long a write waits for its tenant's migration. */
  tenantMigrationWaitMs: number;
};
type ActionJobs = Parameters<typeof createMemoryActionRoutes>[2];

/** The memory actions' limits and the wait for a tenant's migration (P3-17). */
function actionPolicy(policy: r<MemoryRoutePolicy>, jobs: ActionJobs) {
  return {
    requiredSchemaVersion: policy.requiredSchemaVersion,
    retryAfterSeconds: policy.capacityRetryAfterSeconds,
    applyOutboxPriority: APPLY_OUTBOX_PRIORITY,
    clearPriority: CLEAR_MEMORIES_PRIORITY,
    sources: MEMORY_SOURCES_POLICY,
    schemaWait: {
      jobs,
      targetVersion: policy.requiredSchemaVersion,
      retryAfterMs: policy.tenantMigrationWaitMs,
    },
  };
}

/**
 * Memory browsing and search under `/v2`, read from owners' tenant DBs: an
 * owner's chats (`/memories`, `/memories/search`) and a group's shared
 * assignments (`/groups/…`); and the memory actions of the final UI
 * (`/memories/by-sources`, `/memories/{id}` to delete, `/memories/clear`),
 * Remember this (`/memories/remember`, P3-18), and search and read by id
 * across the caller's chats and Spaces (`/memories/search`, `GET
 * /memories/{id}`, P3-20).
 */
export function createMemoryRoutes(
  db: ControlDb,
  tenants: TenantPool,
  jobs: ActionJobs,
  embedder: Embedder,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<MemoryRoutePolicy>,
) {
  return (
    new Hono<ApiEnvironment>()
      .route("/memories", createMemoriesRoutes(db, tenants, logger, policy))
      .route(
        "/memories",
        createMemorySearchRoutes(db, tenants, embedder, clock, logger, policy),
      )
      .route(
        "/memories",
        createMemoryActionRoutes(
          db,
          tenants,
          jobs,
          clock,
          logger,
          actionPolicy(policy, jobs),
        ),
      )
      .route(
        "/memories",
        createRememberRoutes(db, tenants, clock, logger, {
          ttlMs: REMEMBER_REQUEST_TTL_MS,
          retryAfterSeconds: policy.capacityRetryAfterSeconds,
          requiredSchemaVersion: policy.requiredSchemaVersion,
        }),
      )
      // Last of the single-segment GET routes: `/{memoryId}` must not catch `/remember` or `/search`.
      .route("/memories", createMemoryByIdRoutes(db, tenants, logger, policy))
      .route("/groups", createGroupMemoryRoutes(db, tenants, logger, policy))
  );
}
