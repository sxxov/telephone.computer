import { sql, type Kysely, type Migration } from "kysely";

export const tenantProcessingOutcomesMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    const integrity = await sql`PRAGMA foreign_key_check`.execute(db);
    if (integrity.rows.length !== 0) {
      throw new Error("Tenant receipt migration requires valid foreign keys");
    }
    const state = await sql<{ ambiguous: number }>`SELECT EXISTS(
      SELECT 1 FROM processing_receipts WHERE job_key IS NULL
        OR (memory_id IS NULL AND committed_at IS NOT NULL)
        OR (memory_id IS NOT NULL AND committed_at IS NULL)
    ) AS ambiguous`.execute(db);
    if (state.rows[0]?.ambiguous !== 0) {
      throw new Error(
        "Tenant receipt migration requires unambiguous legacy state",
      );
    }
    await sql`CREATE TABLE processing_receipts_next (
      job_key TEXT PRIMARY KEY NOT NULL,
      receipt_id TEXT NOT NULL UNIQUE,
      funding_group_id TEXT NOT NULL,
      worker_fence INTEGER NOT NULL,
      memory_id TEXT REFERENCES memory_events(id),
      committed_at TEXT,
      semantic_digest TEXT NOT NULL CHECK (
        length(semantic_digest) = 64
        AND semantic_digest NOT GLOB '*[^0-9a-f]*'
      ),
      outcome TEXT NOT NULL CHECK (
        (outcome = 'pending' AND memory_id IS NULL AND committed_at IS NULL)
        OR (outcome = 'memory' AND memory_id IS NOT NULL AND committed_at IS NOT NULL)
        OR (outcome = 'no_candidate' AND memory_id IS NULL AND committed_at IS NOT NULL)
      )
    )`.execute(db);
    await sql`INSERT INTO processing_receipts_next
      (job_key, receipt_id, funding_group_id, worker_fence, memory_id,
        committed_at, semantic_digest, outcome)
      SELECT job_key, receipt_id, funding_group_id, worker_fence, memory_id,
        committed_at, semantic_digest,
        CASE WHEN memory_id IS NULL THEN 'pending' ELSE 'memory' END
      FROM processing_receipts`.execute(db);
    const preserved = await sql<{ preserved: number }>`SELECT
      (SELECT count(*) FROM processing_receipts) =
      (SELECT count(*) FROM processing_receipts_next) AS preserved`.execute(db);
    if (preserved.rows[0]?.preserved !== 1) {
      throw new Error("Tenant receipt migration requires preserved receipts");
    }
    await sql`DROP TABLE processing_receipts`.execute(db);
    await sql`ALTER TABLE processing_receipts_next RENAME TO processing_receipts`.execute(
      db,
    );
    const finalIntegrity = await sql`PRAGMA foreign_key_check`.execute(db);
    if (finalIntegrity.rows.length !== 0) {
      throw new Error("Tenant receipt migration requires valid foreign keys");
    }
  },
};
