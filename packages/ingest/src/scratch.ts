import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";

export function openScratchDatabase(
  path: string,
  tenantId: string,
  workerFence: number,
): Database {
  const db = new Database(path, { create: true, strict: true });
  try {
    db.exec("PRAGMA busy_timeout = 1000");
    db.exec(
      readFileSync(
        new URL("../migrations/001-chat-leases.sql", import.meta.url),
        "utf8",
      ),
    );
    db.exec(
      readFileSync(
        new URL("../migrations/002-staged-batches.sql", import.meta.url),
        "utf8",
      ),
    );
    const existing = db
      .query<{ tenant_id: string; worker_fence: number; state: string }, []>(
        "SELECT tenant_id, worker_fence, state FROM scratch_reservation WHERE id = 1",
      )
      .get();
    if (existing === null) {
      db.query<unknown, [string, number]>(
        "INSERT INTO scratch_reservation (id, tenant_id, worker_fence, state) VALUES (1, ?, ?, 'active')",
      ).run(tenantId, workerFence);
    } else if (
      existing.tenant_id !== tenantId ||
      existing.worker_fence !== workerFence ||
      existing.state !== "active"
    ) {
      throw new Error("Scratch reservation does not match the active worker");
    }
    return db;
  } catch (error: unknown) {
    db.close();
    throw error;
  }
}
