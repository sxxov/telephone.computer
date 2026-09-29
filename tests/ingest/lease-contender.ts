import { Database } from "bun:sqlite";

import { acquireChatLease } from "../../packages/ingest/src/chat-leases.js";

const [path, deviceId, startAt] = process.argv.slice(2);
if (path === undefined || deviceId === undefined || startAt === undefined) {
  throw new Error("Missing contender argument");
}

const db = new Database(path, { strict: true });
try {
  db.exec("PRAGMA busy_timeout = 1000");
  while (Date.now() < Number(startAt)) {
    // Both processes begin their write attempt after the same barrier.
  }
  const result = acquireChatLease(
    db,
    {
      tenantId: "owner-a",
      deviceId,
      sessionId: `session-${deviceId}`,
      workerFence: 7,
    },
    { network: "whatsapp", accountId: "account-a", conversationId: "chat-a" },
    1_000,
    100,
  );
  process.stdout.write(result.kind);
} finally {
  db.close();
}
