import { migrateControlDb } from "@server/common/control-db/migrate";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { makeControlDb } from "../../../support/control-db-fixture";

// Migration 0031 created the OpenAI spend limit record (C141) and staging applied it; 0032 drops it (C143). 0031
// stays in the list, because a database that applied it must still find it in the ledger.

test("0032 drops the spend limit record a database that applied 0031 holds, and 0031 stays in the ledger", async () => {
  const fixture = await makeControlDb();
  try {
    const { db } = fixture.control;
    await migrateControlDb(db);
    // A database as 0031 left it: the table with a refusal on record, and 0032 not yet run.
    await sql`CREATE TABLE llm_spend_limit (
      id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
      refused_at INTEGER NOT NULL CHECK (refused_at >= 0)
    )`.execute(db);
    await sql`INSERT INTO llm_spend_limit (id, refused_at) VALUES (1, 1000)`.execute(
      db,
    );
    await sql`DELETE FROM control_migrations WHERE name = '0032-drop-llm-spend-limit'`.execute(
      db,
    );

    expect(await migrateControlDb(db)).toBe(1);

    const tables = await sql<{
      name: string;
    }>`SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'llm_spend_limit'`.execute(
      db,
    );
    expect(tables.rows).toEqual([]);
    const ledger = await sql<{
      name: string;
    }>`SELECT name FROM control_migrations WHERE name LIKE '003%' ORDER BY name`.execute(
      db,
    );
    expect(ledger.rows.map((row) => row.name)).toEqual([
      "0030-email-invitations",
      "0031-llm-spend-limit",
      "0032-drop-llm-spend-limit",
    ]);
    expect(await migrateControlDb(db)).toBe(0);
  } finally {
    await fixture.cleanup();
  }
});
