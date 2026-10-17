import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { createTursoPlatform } from "@server/api/adapters/turso-platform";
import { Env } from "@server/api/env";
import { startApi } from "@server/api/runtime";
import type { startServers } from "@server/api/server";
import { openControlDb } from "@server/common/control-db/client";
import { createTenantQueries } from "@server/common/control-db/queries/tenants";
import { errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
import { createTursoTenantDbProvider } from "@server/common/tenant-db/turso-provider";
import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { FAKE_ID_TOKENS } from "./fake-provider";
import { AUTH_TEST_ENV } from "./auth-harness-env";
import { createManualClock } from "./clock";
import { FAKE_TURSO_CONFIG } from "./turso-platform-fixture";
import { fakeEmbedder } from "./embedder-fake";

const input = type({
  url: "string",
  root: "string",
  platform: "string.url",
  now: "number",
  capacity: "number.integer > 0",
  maxAttempts: "number.integer > 0",
  migrationFault: "boolean",
  // How long a new Space's request waits for its database; none unless a test is about the wait.
  "readyWaitMs?": "number >= 0",
}).assert(JSON.parse(process.argv[2] ?? "null"));
const clock = createManualClock(input.now);
const ticks = new EventTarget();
const logger = createLogger({ service: "api", strict: true });
let application: Parameters<typeof startServers>[0] | undefined;
const publicServer = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  tls: {
    cert: Bun.file(
      fileURLToPath(new URL("./auth-tls/localhost-cert.pem", import.meta.url)),
    ),
    key: Bun.file(
      fileURLToPath(new URL("./auth-tls/localhost-key.pem", import.meta.url)),
    ),
  },
  fetch: (request) =>
    application === undefined
      ? new Response(null, { status: 503 })
      : application.public.fetch(request),
});
const listen: typeof startServers = (app, settings) => {
  application = app;
  const privateServer = Bun.serve({
    hostname: settings.PRIVATE_HOST,
    port: settings.PRIVATE_PORT,
    fetch: (request) => app.private.fetch(request),
  });
  return {
    public: publicServer,
    private: privateServer,
    shutdown: async () => {
      await Promise.all([publicServer.stop(false), privateServer.stop(false)]);
    },
  };
};
const env = Env.assert({
  ...AUTH_TEST_ENV,
  TENANT_DB_PROVIDER: "turso",
  TURSO_ORGANIZATION: FAKE_TURSO_CONFIG.organization,
  TURSO_GROUP: FAKE_TURSO_CONFIG.group,
  TURSO_GROUP_API_TOKEN: FAKE_TURSO_CONFIG.managementToken,
  AUTH_BASE_URL: `https://127.0.0.1:${publicServer.port}`,
  PORT: "0",
  PRIVATE_PORT: "0",
  MIN_APP_VERSION: "1.2.3",
  SHUTDOWN_GRACE_MS: "1000",
  CONTROL_DB_URL: input.url,
});
const platform = createTursoPlatform(
  new URL(input.platform),
  FAKE_TURSO_CONFIG,
  (request) => fetch(request),
  clock,
  { requestTimeoutMs: 5000, tokenTtlMinutes: 2 },
  logger,
);
const runtime = await startApi(
  env,
  logger,
  FAKE_ID_TOKENS,
  clock,
  () => ({ events: ticks, stop: () => {} }),
  listen,
  openControlDb,
  {
    maxAttempts: input.maxAttempts,
    concurrency: 2,
    controlLeaseMs: 100,
    workerLeaseMs: 100,
    sweepMs: 1,
    maxQueuedJobs: input.capacity,
    reapBatchSize: 100,
    retryBaseMs: 2,
    retryMaxMs: 2,
    claimOffsetMax: 0,
    random: () => 0.5,
  },
  async (control) => {
    const file = await createFileTenantDbProvider(input.root);
    const provider = createTursoTenantDbProvider(
      platform,
      createTenantQueries(control).routing,
      5000,
    );
    return {
      resolve: async (tenantId, access) => ({
        ...(await provider.resolve(tenantId, access)),
        url: (await file.resolve(tenantId, access)).url,
      }),
    };
  },
  { kind: "turso", platform, group: FAKE_TURSO_CONFIG.group },
  input.migrationFault
    ? tenantMigrations(EMBEDDING_DIMS).map((migration) => ({
        ...migration,
        statements: [
          ...migration.statements,
          "CREATE INDEX seeded_failure ON no_such_tenant_table (id)",
        ],
      }))
    : tenantMigrations(EMBEDDING_DIMS),
  { oldestSchema: 1, readerVersion: 1 },
  { concurrency: 8, enqueueBatchSize: 100, canaryPercent: 1 },
  fakeEmbedder(),
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  input.readyWaitMs ?? 0,
);
process.on("message", (message: unknown) => {
  const command = type({ now: "number" }).assert(message);
  clock.set(command.now);
  ticks.dispatchEvent(new Event("tick"));
});
process.once("SIGTERM", () => {
  void runtime.shutdown().then(
    () => process.exit(0),
    (error: unknown) => {
      logger.error("api.shutdown_failed", errorFields(error));
      process.exit(1);
    },
  );
});
if (process.send === undefined)
  throw new Error("Provisioning harness requires IPC");
process.send({ event: "ready", port: publicServer.port });
