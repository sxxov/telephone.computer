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
    db.exec("PRAGMA foreign_keys = ON");
    db.exec("PRAGMA temp_store = MEMORY");
    db.transaction((): void => {
      const version = db
        .query<{ user_version: number }, []>("PRAGMA user_version")
        .get()?.user_version;
      if (version !== 0 && version !== 3 && version !== 4) {
        throw new Error("Unsupported scratch schema version");
      }
      if (version === 0) {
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
      }
      const existing = db
        .query<{ tenant_id: string; worker_fence: number; state: string }, []>(
          "SELECT tenant_id, worker_fence, state FROM scratch_reservation WHERE id = 1",
        )
        .get();
      if (
        existing !== null &&
        (existing.tenant_id !== tenantId ||
          existing.worker_fence !== workerFence ||
          existing.state !== "active")
      ) {
        throw new Error("Scratch reservation does not match the active worker");
      }
      if (version === 0) {
        const occupied = db
          .query<{ count: number }, []>(
            `SELECT (SELECT count(*) FROM admitted_batches) +
                    (SELECT count(*) FROM staged_batch_payloads) +
                    (SELECT count(*) FROM staged_batch_manifests) AS count`,
          )
          .get();
        if (occupied === null || occupied.count !== 0) {
          throw new Error("Legacy scratch staging requires worker replacement");
        }
        db.exec(
          readFileSync(
            new URL(
              "../migrations/003-source-observations.sql",
              import.meta.url,
            ),
            "utf8",
          ),
        );
      }
      if (version !== 4) {
        db.exec(
          readFileSync(
            new URL(
              "../migrations/004-authenticated-staging.sql",
              import.meta.url,
            ),
            "utf8",
          ),
        );
        db.exec("PRAGMA user_version = 4");
      }
      if (existing === null) {
        db.query<unknown, [string, number]>(
          "INSERT INTO scratch_reservation (id, tenant_id, worker_fence, state) VALUES (1, ?, ?, 'active')",
        ).run(tenantId, workerFence);
      }
    }).immediate();
    return db;
  } catch (error: unknown) {
    db.close();
    throw error;
  }
}
