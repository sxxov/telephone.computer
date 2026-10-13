import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { Env } from "@server/api/env";
import { startApi } from "@server/api/runtime";
import type { startServers } from "@server/api/server";
import { openControlDb } from "@server/common/control-db/client";
import { errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { createFileTenantDbProvider } from "@server/common/tenant-db/provider";
import { fileURLToPath } from "node:url";
import { createManualClock } from "./clock";
import {
  UploadLocksCommand,
  sendUploadLocksEvent,
} from "./upload-locks-events";
import { fakeEmbedder } from "./embedder-fake";

const clock = createManualClock(1000);
const ticks = new EventTarget();
const logger = createLogger({ service: "api", strict: true });
let application: Parameters<typeof startServers>[0] | undefined;
const publicServer = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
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
const env = Env.assert({
  ...process.env,
  AUTH_BASE_URL: `https://127.0.0.1:${publicServer.port}`,
});
const port = publicServer.port;
if (port === undefined)
  throw new Error("Upload-lock TLS listener did not bind TCP");
const listen: typeof startServers = (app, settings) => {
  application = app;
  const privateServer = Bun.serve({
    port: settings.PRIVATE_PORT,
    hostname: settings.PRIVATE_HOST,
    fetch: (request) => app.private.fetch(request),
  });
  logger.info("api.listening", { kind: "public", port });
  logger.info("api.listening", { kind: "private", port: privateServer.port });
  return {
    public: publicServer,
    private: privateServer,
    shutdown: async () => {
      await Promise.all([publicServer.stop(false), privateServer.stop(false)]);
    },
  };
};
const runtime = await startApi(
  env,
  logger,
  async (_payload, signal) => {
    signal.throwIfAborted();
    throw new Error("Unexpected fixture mail");
  },
  clock,
  () => ({ events: ticks, stop: () => {} }),
  listen,
  openControlDb,
  {
    maxAttempts: 3,
    controlLeaseMs: 1000,
    workerLeaseMs: 1000,
    concurrency: 1,
    sweepMs: 1,
    maxQueuedJobs: 100,
    reapBatchSize: 10,
    retryBaseMs: 10,
    retryMaxMs: 100,
    claimOffsetMax: 0,
    random: () => 0.5,
  },
  async () => {
    if (env.TENANT_DB_PROVIDER !== "file")
      throw new Error("Upload-lock fixture requires file tenants");
    return createFileTenantDbProvider(env.TENANT_DB_FILE_ROOT);
  },
  { kind: "file" },
  tenantMigrations(EMBEDDING_DIMS),
  { oldestSchema: 1, readerVersion: 1 },
  { concurrency: 8, enqueueBatchSize: 100, canaryPercent: 1 },
  fakeEmbedder(),
  1000,
);
process.on("message", (message: unknown) => {
  const command = UploadLocksCommand.assert(message);
  if (command.kind !== "advance")
    throw new Error("Unexpected API fixture command");
  clock.advance(command.ms);
  ticks.dispatchEvent(new Event("tick"));
  sendUploadLocksEvent({ event: "advanced", id: command.id, now: clock.now() });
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
sendUploadLocksEvent({ event: "api_ready", port });
