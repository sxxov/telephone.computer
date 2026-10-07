import { sql, type Kysely, type Migration, type Transaction } from "kysely";

export const INGEST_FENCE_TERMINALS_SQL = `CREATE TABLE ingest_fence_terminals (
  reservation_id TEXT NOT NULL PRIMARY KEY CHECK (length(reservation_id) BETWEEN 1 AND 256),
  tenant_id TEXT NOT NULL CHECK (length(tenant_id) BETWEEN 1 AND 256),
  database_name TEXT NOT NULL CHECK (length(database_name) BETWEEN 1 AND 64),
  resource_payload TEXT NOT NULL CHECK (length(resource_payload) BETWEEN 1 AND 4096),
  generation INTEGER UNIQUE CHECK (generation IS NULL OR (typeof(generation)='integer' AND generation BETWEEN 1 AND 9007199254740991)),
  terminalized_at TEXT NOT NULL
)`;
export const INGEST_FENCE_TERMINALS_IMMUTABLE_SQL = `CREATE TRIGGER ingest_fence_terminals_immutable BEFORE UPDATE ON ingest_fence_terminals BEGIN SELECT RAISE(ABORT,'Ingest terminals are immutable'); END`;
export const INGEST_FENCE_TERMINALS_DELETE_SQL = `CREATE TRIGGER ingest_fence_terminals_no_delete BEFORE DELETE ON ingest_fence_terminals BEGIN SELECT RAISE(ABORT,'Ingest terminals are immutable'); END`;

export const tenantIngestFenceTerminalsMigration: Migration = {
  async up(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const existing = await sql<{
          name: string;
          sql: string;
        }>`SELECT name,sql FROM sqlite_schema WHERE tbl_name='ingest_fence_terminals' AND sql IS NOT NULL ORDER BY name`.execute(
          trx,
        );
        if (existing.rows.length !== 0) {
          if (
            existing.rows.length !== 3 ||
            existing.rows[0]?.sql !== INGEST_FENCE_TERMINALS_SQL ||
            existing.rows[1]?.sql !== INGEST_FENCE_TERMINALS_IMMUTABLE_SQL ||
            existing.rows[2]?.sql !== INGEST_FENCE_TERMINALS_DELETE_SQL
          )
            throw new Error("Unexpected ingest terminal schema");
          const captured = await sql<{
            count: number;
          }>`SELECT count(*) AS count FROM ingest_fence_terminals`.execute(trx);
          if (captured.rows[0]?.count !== 0)
            throw new Error("Unrecorded ingest terminal history");
          return;
        }
        await sql.raw(INGEST_FENCE_TERMINALS_SQL).execute(trx);
        await sql.raw(INGEST_FENCE_TERMINALS_IMMUTABLE_SQL).execute(trx);
        await sql.raw(INGEST_FENCE_TERMINALS_DELETE_SQL).execute(trx);
      });
  },
  async down(db: wr<Kysely<Record<string, unknown>>>): Promise<void> {
    await db
      .transaction()
      .execute(async (trx: wr<Transaction<Record<string, unknown>>>) => {
        const table = await sql<{
          sql: string;
        }>`SELECT sql FROM sqlite_schema WHERE name='ingest_fence_terminals' AND type='table'`.execute(
          trx,
        );
        if (table.rows.length === 0) return;
        if (table.rows[0]?.sql !== INGEST_FENCE_TERMINALS_SQL)
          throw new Error("Unexpected ingest terminal schema");
        const captured = await sql<{
          count: number;
        }>`SELECT count(*) AS count FROM ingest_fence_terminals`.execute(trx);
        if (captured.rows[0]?.count !== 0)
          throw new Error("Cannot remove captured ingest terminals");
        await sql`DROP TRIGGER ingest_fence_terminals_immutable`.execute(trx);
        await sql`DROP TRIGGER ingest_fence_terminals_no_delete`.execute(trx);
        await sql`DROP TABLE ingest_fence_terminals`.execute(trx);
      });
  },
};
