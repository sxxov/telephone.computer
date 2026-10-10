import { sql, type Kysely, type Migration, type Transaction } from "kysely";

export const tenantIngestFenceClaimsMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await sql`CREATE TABLE ingest_fence_claims (
      reservation_id TEXT NOT NULL PRIMARY KEY CHECK (length(reservation_id) BETWEEN 1 AND 256),
      tenant_id TEXT NOT NULL CHECK (length(tenant_id) BETWEEN 1 AND 256),
      database_name TEXT NOT NULL CHECK (length(database_name) BETWEEN 1 AND 64),
      resource_payload TEXT NOT NULL CHECK (length(resource_payload) BETWEEN 1 AND 4096),
      generation INTEGER NOT NULL UNIQUE CHECK (generation BETWEEN 1 AND 9007199254740991),
      recorded_at TEXT NOT NULL
    )`.execute(db);
  },
  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const captured = await sql<{
          captured: number;
        }>`SELECT EXISTS(SELECT 1 FROM ingest_fence_claims) AS captured`.execute(
          trx,
        );
        if (captured.rows[0]?.captured !== 0)
          throw new Error("Cannot remove captured ingest fences");
        await trx.schema.dropTable("ingest_fence_claims").execute();
      });
  },
};
