import { readIngestConfig } from "./config.js";
import { createIngestServer } from "./server.js";

try {
  const worker = createIngestServer(readIngestConfig(process.env), fetch);
  process.once("SIGINT", () => {
    void worker.close().catch(() => {
      console.error("Ingest local shutdown failed");
      process.exitCode = 1;
    });
  });
  process.once("SIGTERM", () => {
    void worker.close().catch(() => {
      console.error("Ingest local shutdown failed");
      process.exitCode = 1;
    });
  });
  console.log(`LISTENING ${worker.server.url}`);
} catch {
  throw new Error("Ingest startup failed during initialization");
}
