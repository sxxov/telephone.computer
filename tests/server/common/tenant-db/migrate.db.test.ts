import { createClient } from "@libsql/client";
import { migrateTenantDb } from "@server/common/tenant-db/migrate";
import { createTenantPool } from "@server/common/tenant-db/pool";
import { expect, test } from "bun:test";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { makeTenantDb } from "../../../support/tenant-db-fixture";
import { memoryRow } from "../../../support/tenant-db-rows";
import {
  nextTenantMigrations,
  previousTenantMigrations,
  tenantReaderRange,
} from "../../../support/tenant-migration-lists";
import { makeTempDir } from "../../../support/tmp";

test("committed tenant migration receipts make repeated attempts no-ops", async () => {
  const fixture = await makeTenantDb(
    previousTenantMigrations,
    tenantReaderRange,
  );
  try {
    const target = await fixture.provider.resolve("tenant-1", "write");
    const client = createClient({ url: target.url });
    try {
      expect(
        await migrateTenantDb(client, nextTenantMigrations, 2, 101_000),
      ).toEqual({ kind: "migrated", schemaVersion: 2 });
      // Replaying the committed tenant migration must preserve its original receipt.
      expect(
        await migrateTenantDb(client, nextTenantMigrations, 2, 102_000),
      ).toEqual({ kind: "already_migrated", schemaVersion: 2 });
      const receipts = await client.execute(
        "SELECT version, min_supported, applied_at FROM schema_migrations ORDER BY version",
      );
      expect(
        receipts.rows.map((row) => ({
          version: row["version"],
          min_supported: row["min_supported"],
          applied_at: row["applied_at"],
        })),
      ).toEqual([
        { version: 1, min_supported: 1, applied_at: fixture.clock.now() },
        { version: 2, min_supported: 1, applied_at: 101_000 },
      ]);
      const index = await client.execute(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'memories_subject_order'",
      );
      expect(index.rows.map((row) => row["name"])).toEqual([
        "memories_subject_order",
      ]);
    } finally {
      client.close();
    }
  } finally {
    await fixture.cleanup();
  }
});

test("a failed migration rolls back its DDL and receipt together", async () => {
  const fixture = await makeTenantDb(previousTenantMigrations);
  try {
    const target = await fixture.provider.resolve("tenant-1", "write");
    const client = createClient({ url: target.url });
    try {
      await expect(
        migrateTenantDb(
          client,
          [
            ...previousTenantMigrations,
            {
              version: 2,
              minSupported: 1,
              statements: [
                "CREATE INDEX memories_failed_upgrade ON memories(subject_ref, id)",
                "INSERT INTO table_that_does_not_exist VALUES (1)",
              ],
            },
          ],
          2,
          101_000,
        ),
      ).rejects.toThrow();
      expect(
        (
          await client.execute(
            "SELECT version FROM schema_migrations ORDER BY version",
          )
        ).rows.map((row) => ({ version: row["version"] })),
      ).toEqual([{ version: 1 }]);
      expect(
        (
          await client.execute(
            "SELECT name FROM sqlite_master WHERE name = 'memories_failed_upgrade'",
          )
        ).rows,
      ).toEqual([]);
      expect(
        await migrateTenantDb(client, nextTenantMigrations, 2, 102_000),
      ).toEqual({ kind: "migrated", schemaVersion: 2 });
    } finally {
      client.close();
    }
  } finally {
    await fixture.cleanup();
  }
});

test("a failed empty-database bootstrap leaves no partial baseline", async () => {
  const directory = await makeTempDir("telephone-computer-tenant-bootstrap-");
  const client = createClient({
    url: pathToFileURL(join(directory, "tenant.db")).href,
  });
  try {
    await expect(
      migrateTenantDb(
        client,
        [
          {
            version: 1,
            minSupported: 1,
            statements: [
              "CREATE TABLE memories (id TEXT PRIMARY KEY)",
              "INSERT INTO table_that_does_not_exist VALUES (1)",
            ],
          },
        ],
        1,
        1000,
      ),
    ).rejects.toThrow();
    expect(
      (
        await client.execute(
          "SELECT name FROM sqlite_master WHERE name = 'memories'",
        )
      ).rows,
    ).toEqual([]);
    const receiptTable = await client.execute(
      "SELECT name FROM sqlite_master WHERE name = 'schema_migrations'",
    );
    if (receiptTable.rows.length > 0)
      expect(
        (await client.execute("SELECT * FROM schema_migrations")).rows,
      ).toEqual([]);
    expect(
      await migrateTenantDb(client, previousTenantMigrations, 1, 2000),
    ).toEqual({ kind: "migrated", schemaVersion: 1 });
  } finally {
    client.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("reader one runs its unchanged query on expanded schema two", async () => {
  const fixture = await makeTenantDb(nextTenantMigrations);
  try {
    await fixture.write((db) =>
      db.insertInto("memories").values(memoryRow()).execute(),
    );
    // The old binary declares reader version one and uses only its original columns.
    const older = createTenantPool(
      fixture.provider,
      fixture.clock,
      {
        capacity: 1,
        renewBeforeMs: 60_000,
        busyTimeoutMs: 5000,
        requestTimeoutMs: 10_000,
      },
      { oldestSchema: 1, readerVersion: 1 },
      previousTenantMigrations,
      fixture.logger,
    );
    try {
      expect(
        await older.read("tenant-1", fixture.signal, (db) =>
          db
            .selectFrom("memories")
            .select(["id", "content", "source_start_at", "source_end_at"])
            .execute(),
        ),
      ).toEqual({
        kind: "ready",
        value: [
          {
            id: "memory-1",
            content: "Meeting arrangements",
            source_start_at: "2026-10-11T00:00:00Z",
            source_end_at: "2026-10-12T00:00:00Z",
          },
        ],
      });
    } finally {
      await older.close();
    }
  } finally {
    await fixture.cleanup();
  }
});

for (const incompatible of [
  {
    name: "reader one rejects schema two after a contract raises its minimum reader",
    migrations: nextTenantMigrations.map((migration) =>
      migration.version === 2 ? { ...migration, minSupported: 2 } : migration,
    ),
    range: { oldestSchema: 1, readerVersion: 1 },
  },
  {
    name: "a reader requiring schema two rejects schema one",
    migrations: previousTenantMigrations,
    range: { oldestSchema: 2, readerVersion: 2 },
  },
]) {
  test(incompatible.name, async () => {
    const fixture = await makeTenantDb(
      incompatible.migrations,
      incompatible.range,
    );
    let callbacks = 0;
    try {
      expect(
        await fixture.pool.read("tenant-1", fixture.signal, async () => {
          callbacks += 1;
        }),
      ).toEqual({ kind: "schema_unsupported" });
      expect(callbacks).toBe(0);
    } finally {
      await fixture.cleanup();
    }
  });
}

test("concurrent migration clients commit one authoritative version receipt", async () => {
  const fixture = await makeTenantDb(
    previousTenantMigrations,
    tenantReaderRange,
  );
  const target = await fixture.provider.resolve("tenant-1", "write");
  const clients = [
    createClient({ url: target.url }),
    createClient({ url: target.url }),
  ];
  try {
    await Promise.all(
      clients.map((client) => client.execute("PRAGMA busy_timeout = 5000")),
    );
    const results = await Promise.all(
      clients.map((client) =>
        migrateTenantDb(client, nextTenantMigrations, 2, 101_000),
      ),
    );
    expect(results.map((result) => result.kind).sort()).toEqual([
      "already_migrated",
      "migrated",
    ]);
    expect(results.every((result) => result.schemaVersion === 2)).toBe(true);
    expect(
      await fixture.read((db) =>
        db
          .selectFrom("schema_migrations")
          .select(["version", "applied_at"])
          .where("version", "=", 2)
          .execute(),
      ),
    ).toEqual([{ version: 2, applied_at: 101_000 }]);
  } finally {
    for (const client of clients) client.close();
    await fixture.cleanup();
  }
});
