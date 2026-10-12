import { rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { createLogger } from "@server/common/platform/logger";
import { describe, expect, test } from "bun:test";
import { sql } from "kysely";
import { createRemoteStorage } from "../../scripts/mvcc-spike/remote-case-runner";
import { createSpikeReport } from "../../scripts/mvcc-spike/report";
import { createManualClock } from "../support/clock";
import { makeTempDir } from "../support/tmp";

async function fixture() {
  const directory = await makeTempDir("mvcc-owned-remote-storage-");
  const logger = createLogger({
    service: "mvcc-storage-test",
    strict: true,
    sink: () => {},
  });
  const report = createSpikeReport({
    stageTimeoutMs: () => 1000,
    candidate: "local-control-db-test",
    topology: { connectionSuites: "local_db", nativeProbe: "not_run" },
    uncertainties: [
      "Local schema lifecycle evidence does not establish hosted behavior.",
    ],
  });
  const endpoints = {
    libsql_remote: {
      name: "spike-local-baseline",
      url: pathToFileURL(join(directory, "baseline.db")).href,
      authToken: "synthetic",
    },
    turso_mvcc_remote: {
      name: "spike-local-candidate",
      url: pathToFileURL(join(directory, "candidate.db")).href,
      authToken: "synthetic",
    },
  };
  const active = new Set<ControlDb>();
  const modes: string[] = [];
  for (const endpoint of Object.values(endpoints)) {
    const control = await openControlDb({ url: endpoint.url, logger });
    try {
      await control.batch([
        sql`CREATE TABLE engine_preserved (id INTEGER PRIMARY KEY)`,
        sql`INSERT INTO engine_preserved VALUES (7)`,
      ]);
    } finally {
      await control.close();
    }
  }
  const storage = createRemoteStorage(
    endpoints,
    logger,
    report,
    async (engine, endpoint, mode) => {
      expect(endpoint.url).toBe(endpoints[engine].url);
      if (mode === "exclusive") expect(active.size).toBe(0);
      const control = await openControlDb({ url: endpoint.url, logger });
      active.add(control);
      modes.push(`${engine}:${mode}`);
      return {
        get db() {
          return control.db;
        },
        run: (query) => control.run(query),
        batch: (queries) => control.batch(queries),
        withWriteRetry: (work, signal, options) =>
          control.withWriteRetry(work, signal, options),
        close: async () => {
          await control.close();
          active.delete(control);
        },
      };
    },
  );
  return {
    storage,
    report,
    active,
    modes,
    clock: createManualClock(1000),
    cleanup: async () => {
      try {
        await Promise.allSettled([...active].map((control) => control.close()));
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  };
}

describe("P1-02c owned remote storage lifecycle with local database evidence", () => {
  test("resets populated foreign-key children before parents, migration metadata, and only known lazy internals", async () => {
    const db = await fixture();
    try {
      await db.storage.withScope(
        "libsql_remote",
        "seed",
        1,
        db.clock,
        async (open) => {
          const control = await open("exclusive");
          try {
            expect(await migrateControlDb(control.db)).toBeGreaterThan(0);
            await control.batch([
              sql`CREATE TABLE a_parent (id TEXT PRIMARY KEY)`,
              sql`CREATE TABLE z_child (id TEXT PRIMARY KEY, parent_id TEXT REFERENCES a_parent(id))`,
              sql`INSERT INTO a_parent VALUES ('parent')`,
              sql`INSERT INTO z_child VALUES ('child', 'parent')`,
              sql`CREATE TABLE __turso_internal_mvcc_meta (id INTEGER PRIMARY KEY)`,
              sql`INSERT INTO __turso_internal_mvcc_meta VALUES (9)`,
              sql`CREATE TABLE __unrecognized_app_table (id INTEGER PRIMARY KEY)`,
            ]);
          } finally {
            await control.close();
          }
          return { ready: true, closed: true, reason: null };
        },
      );
      await db.storage.withScope(
        "libsql_remote",
        "verify_reset",
        1,
        db.clock,
        async (open) => {
          const control = await open("exclusive");
          try {
            const tables = (await control.db.introspection.getTables())
              .map((table) => table.name)
              .sort();
            expect(tables).toEqual([
              "__turso_internal_mvcc_meta",
              "engine_preserved",
            ]);
            expect(
              (
                await sql<{
                  id: number;
                }>`SELECT id FROM engine_preserved`.execute(control.db)
              ).rows,
            ).toEqual([{ id: 7 }]);
            expect(
              (
                await sql<{
                  id: number;
                }>`SELECT id FROM __turso_internal_mvcc_meta`.execute(
                  control.db,
                )
              ).rows,
            ).toEqual([{ id: 9 }]);
            expect(await migrateControlDb(control.db)).toBeGreaterThan(0);
          } finally {
            await control.close();
          }
          return { ready: true, closed: true, reason: null };
        },
      );
      expect(db.active.size).toBe(0);
      const reset = db.report
        .finish()
        .metrics.find((metric) => metric.stage === "verify_reset.reset");
      expect(reset?.observations.droppedTables).toBeGreaterThan(2);
      expect(
        db.report
          .finish()
          .facts.stages.every((stage) => stage.status === "passed"),
      ).toBe(true);
    } finally {
      await db.cleanup();
    }
  });

  test("an explicit unclosed outcome refuses any later reset before opening a client", async () => {
    const db = await fixture();
    try {
      await db.storage.withScope(
        "libsql_remote",
        "unclosed",
        1,
        db.clock,
        async () => ({
          ready: false,
          closed: false,
          reason: "close_failed",
        }),
      );
      const opened = db.modes.length;
      await expect(
        db.storage.withScope(
          "turso_mvcc_remote",
          "must_not_reset",
          1,
          db.clock,
          async () => ({ ready: true, closed: true, reason: null }),
        ),
      ).rejects.toThrow("remote_previous_clients_not_closed");
      expect(db.modes.length).toBe(opened);
    } finally {
      await db.cleanup();
    }
  });

  test("a thrown scope with a live local handle blocks every later reset", async () => {
    const db = await fixture();
    try {
      await expect(
        db.storage.withScope(
          "libsql_remote",
          "throws",
          1,
          db.clock,
          async (open) => {
            await open("concurrent");
            throw new Error("Synthetic work callback failure");
          },
        ),
      ).rejects.toThrow("Synthetic work callback failure");
      expect(db.active.size).toBe(1);
      const opened = db.modes.length;
      await expect(
        db.storage.withScope(
          "libsql_remote",
          "later",
          1,
          db.clock,
          async () => ({ ready: true, closed: true, reason: null }),
        ),
      ).rejects.toThrow("remote_previous_clients_not_closed");
      expect(db.modes.length).toBe(opened);
    } finally {
      await db.cleanup();
    }
  });

  test("concurrent scope admission is rejected while the prior scope owns a client", async () => {
    const db = await fixture();
    let enter = () => {};
    let release = () => {};
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let first: Promise<unknown> | undefined;
    try {
      first = db.storage.withScope(
        "libsql_remote",
        "held",
        1,
        db.clock,
        async (open) => {
          const control = await open("concurrent");
          enter();
          try {
            await released;
          } finally {
            await control.close();
          }
          return { ready: true, closed: true, reason: null };
        },
      );
      await entered;
      const opened = db.modes.length;
      await expect(
        db.storage.withScope(
          "turso_mvcc_remote",
          "overlap",
          1,
          db.clock,
          async () => ({ ready: true, closed: true, reason: null }),
        ),
      ).rejects.toThrow("remote_previous_clients_not_closed");
      expect(db.modes.length).toBe(opened);
      release();
      await first;
      expect(db.active.size).toBe(0);
    } finally {
      release();
      try {
        await first;
      } finally {
        await db.cleanup();
      }
    }
  });
});
