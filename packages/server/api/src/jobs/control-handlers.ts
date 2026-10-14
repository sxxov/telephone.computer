import type { ControlDb } from "@server/common/control-db/client";
import type { createTenantFleetQueries } from "@server/common/control-db/queries/tenant-fleet";
import { createTenantQueries } from "@server/common/control-db/queries/tenants";
import type { ControlKind } from "@server/common/jobs/kinds";
import type { Clock } from "@server/common/platform/clock";
import type { createTenantPool } from "@server/common/tenant-db/pool";
import type { SchemaWait } from "../commit/tenant";
import {
  APPLY_OUTBOX_BATCH_SIZE,
  APPLY_OUTBOX_PRIORITY,
  EMBED_BACKFILL_PAGE_SIZE,
} from "../limits";
import type { ApiJobOptions } from "../runtime";
import type { ControlHandler } from "../schedulers/control-jobs";
import type { createControlRuntime } from "../schedulers/control-runtime";
import { createApplyOutboxHandler } from "./apply-outbox";
import { createEmbedBackfillHandler } from "./embed-backfill";
import { createMigrateTenantHandler } from "./migrate-tenant";
import { createProvisionTenantHandler } from "./provision-tenant";
import { createSendEmailHandler } from "./send-email";
import { createSourceDeleteHandler } from "./source-delete";

/** What the handlers use of the API's job options. */
type HandlerOptions = Pick<
  ApiJobOptions,
  | "logger"
  | "sendMail"
  | "provisioning"
  | "range"
  | "embedder"
  | "tenantMigrationWaitMs"
>;

/** The control-job handlers the API replicas run, by kind. */
export function controlHandlers(
  db: ControlDb,
  clock: Clock,
  pool: ReturnType<typeof createTenantPool>,
  jobs: ReturnType<typeof createControlRuntime>["jobs"],
  fleet: r<ReturnType<typeof createTenantFleetQueries>>,
  options: r<HandlerOptions>,
) {
  const migrate = pool.migrate.bind(pool);
  // Tenant writes behind the write schema queue the fleet migrator's job for the tenant and requeue (P3-09).
  const schemaWait: SchemaWait = {
    jobs,
    targetVersion: options.range.readerVersion,
    retryAfterMs: options.tenantMigrationWaitMs,
  };
  const migrateTenant = createMigrateTenantHandler(
    migrate,
    fleet,
    clock,
    options.logger,
  );
  const provisionTenant = createProvisionTenantHandler(
    createTenantQueries(db),
    migrate,
    jobs.checkpoint.bind(jobs),
    options.provisioning,
    options.range.readerVersion,
    options.logger,
    clock,
  );
  const applyOutbox = createApplyOutboxHandler(
    {
      pool,
      jobs,
      clock,
      logger: options.logger,
      batchSize: APPLY_OUTBOX_BATCH_SIZE,
      priority: APPLY_OUTBOX_PRIORITY,
      schemaWait,
    },
    db,
  );
  const embedBackfill = createEmbedBackfillHandler(
    {
      pool,
      embedder: options.embedder,
      clock,
      logger: options.logger,
      pageSize: EMBED_BACKFILL_PAGE_SIZE,
      schemaWait,
    },
    db,
  );
  const sourceDelete = createSourceDeleteHandler(
    {
      pool,
      jobs,
      clock,
      logger: options.logger,
      applyOutboxPriority: APPLY_OUTBOX_PRIORITY,
      schemaWait,
    },
    db,
  );
  return new Map<ControlKind, ControlHandler>([
    ["send_email", createSendEmailHandler(options.sendMail)],
    ["migrate_tenant", migrateTenant],
    ["provision_tenant", provisionTenant],
    ["apply_outbox", applyOutbox],
    ["source_delete", sourceDelete],
    ["embed_backfill", embedBackfill],
  ]);
}
