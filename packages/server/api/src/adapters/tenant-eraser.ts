import type { ControlDb } from "@server/common/control-db/client";
import { createTenantQueries } from "@server/common/control-db/queries/tenants";
import { AppError } from "@server/common/platform/errors";
import {
  createFileTenantDbEraser,
  createTursoTenantDbEraser,
  type TenantDbEraser,
} from "@server/common/tenant-db/eraser";
import type { Env } from "../env";
import type { TenantProvisioning } from "../jobs/provision-tenant";

/**
 * The eraser for the tenant databases the API's provider serves: Turso
 * databases are deleted by the recorded name through the platform, file
 * databases by their path under the file root.
 */
export function createTenantEraser(
  env: r<Env>,
  provisioning: r<TenantProvisioning>,
  control: ControlDb,
): r<TenantDbEraser> {
  if (provisioning.kind === "turso")
    return createTursoTenantDbEraser(
      provisioning.platform,
      async (tenantId) =>
        (await createTenantQueries(control).read(tenantId))?.db_name ?? null,
    );
  // The environment requires a root whenever the provider is a file.
  if (env.TENANT_DB_FILE_ROOT === undefined)
    throw new AppError("tenant_file_root_missing", {});
  return createFileTenantDbEraser(env.TENANT_DB_FILE_ROOT);
}
