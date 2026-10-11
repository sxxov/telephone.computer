import { createLogger } from "@server/common/platform/logger";
import { AppError, errorFields } from "@server/common/platform/errors";
import { readIngestConfig } from "./config.js";
import { createIngestServer } from "./server.js";

const logger = createLogger({ service: "ingest" });

try {
  const worker = createIngestServer(readIngestConfig(process.env), fetch);
  process.once("SIGINT", () => {
    void worker.close().catch((error: unknown) => {
      logger.error("shutdown.failed", {
        ...errorFields(error),
        route: "shutdown",
      });
      process.exitCode = 1;
    });
  });
  process.once("SIGTERM", () => {
    void worker.close().catch((error: unknown) => {
      logger.error("shutdown.failed", {
        ...errorFields(error),
        route: "shutdown",
      });
      process.exitCode = 1;
    });
  });
  console.log(`LISTENING ${worker.server.url}`);
} catch (error) {
  logger.error("startup.failed", { ...errorFields(error), route: "startup" });
  throw new AppError("startup_failed", { cause: error });
}
