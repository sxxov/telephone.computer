import { tenantMigrations } from "@server/common/tenant-db/migrate";
import { insertMemories } from "@server/common/tenant-db/queries/memories";
import { runTenantBatch } from "@server/common/tenant-db/queries/statements";
import { expect, test } from "bun:test";
import { syntheticMemories } from "../../../support/memory-seed";
import { readSearchTokenization } from "../../../support/search-tokenization";
import { makeTenantDb } from "../../../support/tenant-db-fixture";

const CHAT = "c".repeat(64);

test("a committed memory's full-text tokens match the shared C105 vectors", async () => {
  const fixture = await readSearchTokenization();
  const tenant = await makeTenantDb(tenantMigrations(8));
  try {
    const rows = syntheticMemories("vector", fixture.index.length, CHAT).map(
      (row, index) => ({ ...row, content: fixture.index[index]!.text }),
    );
    const tokens = await tenant.write(async (_db, client) => {
      await runTenantBatch(client, insertMemories(rows));
      // fts5vocab lists each token the index holds, by document and position.
      await client.execute(
        "CREATE VIRTUAL TABLE temp.memory_tokens USING fts5vocab(main, memory_fts, 'instance')",
      );
      const found = await client.execute(
        `SELECT text.memory_id, token.term FROM memory_tokens AS token
          JOIN memory_fts_rows AS text ON text.id = token.doc
          WHERE token.col = 'body' ORDER BY text.memory_id, token.offset`,
      );
      return found.rows.map((row) => [String(row[0]), String(row[1])]);
    });
    fixture.index.forEach((vector, index) =>
      expect({
        name: vector.name,
        tokens: tokens
          .filter(([memoryId]) => memoryId === rows[index]!.id)
          .map(([, term]) => term),
      }).toEqual({ name: vector.name, tokens: vector.tokens }),
    );
  } finally {
    await tenant.cleanup();
  }
});

test("the text index migration is expand-only: a version 3 reader still opens a version 4 tenant", async () => {
  // Version 5 came after it: the list ends at version 4, the migration under test.
  const tenant = await makeTenantDb(tenantMigrations(8).slice(0, 4), {
    oldestSchema: 1,
    readerVersion: 3,
  });
  try {
    // `read` throws unless the pool admits the schema for this reader.
    expect(
      await tenant.read((db) =>
        db
          .selectFrom("schema_migrations")
          .select(["version", "min_supported"])
          .orderBy("version", "desc")
          .executeTakeFirstOrThrow(),
      ),
    ).toEqual({ version: 4, min_supported: 1 });
  } finally {
    await tenant.cleanup();
  }
});
