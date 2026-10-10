import { openControlDatabase } from "../../storage/src/control.js";
import { openTenantDatabase } from "../../storage/src/tenant.js";
import { migrateControl } from "../../storage/src/migrate.js";
import { provisionTenant } from "./provisioning.js";
import { createTursoProvider, type TursoDatabase } from "./turso.js";

const [tenantId, operationId, extra] = process.argv.slice(2);
if (!tenantId || !operationId || extra !== undefined) {
  throw new Error(
    "Usage: bun legacy/packages/control/src/provision-tenant.ts TENANT_ID OPERATION_ID",
  );
}
const controlUrl = process.env.CONTROL_DATABASE_URL;
const controlToken = process.env.CONTROL_DATABASE_AUTH_TOKEN;
const organization = process.env.TURSO_ORGANIZATION;
const group = process.env.TURSO_GROUP;
const managementToken = process.env.TURSO_GROUP_API_TOKEN;
if (
  !controlUrl ||
  !controlToken ||
  !organization ||
  !group ||
  !managementToken
) {
  throw new Error("Tenant provisioner configuration is incomplete");
}
let parsed: URL;
try {
  parsed = new URL(controlUrl);
} catch {
  throw new Error("Invalid remote control database URL");
}
if (
  parsed.protocol !== "libsql:" ||
  parsed.hostname === "" ||
  parsed.username !== "" ||
  parsed.password !== "" ||
  parsed.search !== "" ||
  parsed.hash !== ""
) {
  throw new Error("Invalid remote control database URL");
}

const provider = createTursoProvider({
  organization,
  group,
  managementToken,
});
const controlDb = await openControlDatabase(controlUrl, controlToken);
try {
  await migrateControl(controlDb);
  const result = await provisionTenant(
    controlDb,
    tenantId,
    operationId,
    organization,
    group,
    provider,
    (database: r<TursoDatabase>, sqlToken: string) =>
      openTenantDatabase(`libsql://${database.hostname}`, sqlToken),
  );
  console.log(result.kind);
  if (result.kind !== "activated" && result.kind !== "already_ready") {
    process.exitCode = 1;
  }
} catch {
  throw new Error("Tenant provisioning stopped before verified activation");
} finally {
  await controlDb.destroy();
}
