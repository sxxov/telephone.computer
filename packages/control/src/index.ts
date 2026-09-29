import { openControlDatabase } from "../../storage/src/control.js";
import { migrateControl } from "../../storage/src/migrate.js";
import { createControlAuth } from "./auth.js";
import { readControlConfig } from "./config.js";
import { createSMTPEmailSender } from "./email.js";
import { GroupService } from "./groups.js";
import { createControlHandler } from "./http.js";

const config = readControlConfig(process.env);
const db = await openControlDatabase(
  config.databaseUrl,
  config.databaseAuthToken,
);

try {
  await migrateControl(db);
  const deliver = createSMTPEmailSender(config.smtp);
  const auth = createControlAuth(db, config.baseURL, config.secret, deliver);
  const handle = createControlHandler(auth, db, new GroupService(db));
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
    await db.destroy();
  };
  process.once("SIGINT", () => void close());
  process.once("SIGTERM", () => void close());
  console.log(`LISTENING ${server.url}`);
} catch {
  await db.destroy();
  throw new Error("Control startup failed during initialization");
}
