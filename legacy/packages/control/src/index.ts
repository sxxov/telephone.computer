import { createLogger } from "@server/common/platform/logger";
import { AppError, errorFields } from "@server/common/platform/errors";
import { openControlDatabase } from "../../storage/src/control.js";
import { migrateControl } from "../../storage/src/migrate.js";
import { createControlAuth } from "./auth.js";
import { readControlConfig } from "./config.js";
import { createSMTPEmailSender } from "./email.js";
import { GroupService } from "./groups.js";
import { createControlHandler } from "./http.js";
import { IngestReservationService } from "./ingest-reservations.js";
import { createTursoProvider, type TursoDatabase } from "./turso.js";
import { openTenantDatabase } from "../../storage/src/tenant.js";

const logger = createLogger({ service: "control" });

const config = readControlConfig(process.env);
const db = await openControlDatabase(
  config.databaseUrl,
  config.databaseAuthToken,
);

try {
  await migrateControl(db);
  const deliver = createSMTPEmailSender(config.smtp);
  const auth = createControlAuth(db, config.baseURL, config.secret, deliver);
  const ingest = new IngestReservationService(
    db,
    createTursoProvider(config.turso),
    config.turso,
    config.ingestRpcSecret,
    (database: r<TursoDatabase>, token: string) =>
      openTenantDatabase(`libsql://${database.hostname}`, token),
    fetch,
    config.baseURL,
  );
  await ingest.reconcilePersistedReservations();
  const handle = createControlHandler(auth, db, new GroupService(db), ingest);
  const server = Bun.serve({
    hostname: "0.0.0.0",
    port: config.port,
    fetch(request: re<Request>): Promise<Response> | Response {
      if (
        request.method === "GET" &&
        new URL(request.url).pathname === "/health"
      ) {
        return new Response("ok");
      }
      return handle(request);
    },
  });
  let closing = false;
  const close = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    await server.stop();
    await ingest.close();
    await db.destroy();
  };
  process.once("SIGINT", () => void close());
  process.once("SIGTERM", () => void close());
  console.log(`LISTENING ${server.url}`);
} catch (error) {
  logger.error("startup.failed", { ...errorFields(error), route: "startup" });
  await db.destroy();
  throw new AppError("startup_failed", { cause: error });
}
