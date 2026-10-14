import type { ControlDb } from "@server/common/control-db/client";
import type { Embedder } from "@server/common/llm/gateway";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { Hono } from "hono";
import type { ApiEnvironment } from "../app";
import type { TenantPool } from "../commit/tenant";
import { createGroupMemoryRoutes } from "./group-memories";
import { createMemoriesRoutes } from "./memories";
import { createMemorySearchRoutes } from "./memory-search";

/**
 * Memory browsing and search under `/v2`, read from owners' tenant DBs: an
 * owner's chats (`/memories`, `/memories/search`) and a group's shared
 * assignments (`/groups/…`).
 */
export function createMemoryRoutes(
  db: ControlDb,
  tenants: Pick<TenantPool, "read">,
  embedder: Embedder,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  policy: r<{ requiredSchemaVersion: number }>,
) {
  return new Hono<ApiEnvironment>()
    .route("/memories", createMemoriesRoutes(db, tenants, logger, policy))
    .route(
      "/memories",
      createMemorySearchRoutes(db, tenants, embedder, clock, logger, policy),
    )
    .route("/groups", createGroupMemoryRoutes(db, tenants, logger, policy));
}
