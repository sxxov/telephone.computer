import assert from "node:assert/strict";
import type { ControlDb } from "@server/common/control-db/client";
import { sql, type RawBuilder } from "kysely";
import { describeError } from "./report";
import { baselineCases } from "./baseline";
import {
  withSpikeDatabases,
  type Engine,
  type SpikeContext,
} from "./resources";

export async function connectionLifecycle(
  open: r<(suffix: string) => Promise<ControlDb>>,
) {
  const immediate = await open("immediate");
  await immediate.close();
  const direct = await open("direct");
  try {
    const ran = await direct.run(sql`SELECT 1 AS value`);
    assert.equal(Number(ran.rows[0]?.value), 1);
    const batched = await direct.batch([sql`SELECT 1 AS value`]);
    assert.equal(Number(batched[0]?.rows[0]?.value), 1);
  } finally {
    await direct.close();
  }
  return { immediatelyClosed: 1, directRunBatchClosed: 1 };
}

async function expectConstraint(
  control: ControlDb,
  query: RawBuilder<unknown>,
  expected: string,
) {
  try {
    await control.run(query);
  } catch (error) {
    const observation = describeError(error);
    if (
      !observation.chain.some((cause) =>
        cause.code === "GenericFailure"
          ? cause.message === `step failed: ${expected}`
          : (cause.code === "Constraint" ||
              (typeof cause.code === "string" &&
                cause.code.startsWith("SQLITE_CONSTRAINT"))) &&
            cause.message.includes(expected),
      )
    )
      throw error;
    return observation;
  }
  throw new Error("Expected native constraint failure");
}

async function returning(control: ControlDb) {
  const result = await control.run(
    sql`INSERT INTO spike_returning VALUES ('returning', 1) RETURNING id, value`,
  );
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0]?.id, "returning");
  assert.equal(Number(result.rows[0]?.value), 1);
  return { returned: result.rows.length, rowsAffected: result.rowsAffected };
}

async function partialUniqueIndexes(control: ControlDb) {
  await control.batch([
    sql`INSERT INTO spike_indexes VALUES ('active', 'shared', 1)`,
    sql`INSERT INTO spike_indexes VALUES ('inactive', 'shared', 0)`,
  ]);
  const error = await expectConstraint(
    control,
    sql`INSERT INTO spike_indexes VALUES ('duplicate', 'shared', 1)`,
    "UNIQUE constraint failed: spike_indexes.category",
  );
  const rows = await control.run(sql`SELECT id FROM spike_indexes ORDER BY id`);
  assert.equal(rows.rows.length, 2);
  return { rows: rows.rows.length, error };
}

async function checkConstraint(control: ControlDb) {
  await control.run(sql`INSERT INTO spike_checks VALUES ('valid', 1)`);
  const error = await expectConstraint(
    control,
    sql`INSERT INTO spike_checks VALUES ('invalid', -1)`,
    "CHECK constraint failed: value >= 0",
  );
  const rows = await control.run(sql`SELECT id FROM spike_checks`);
  assert.equal(rows.rows.length, 1);
  return { rows: rows.rows.length, error };
}

async function updateSelectedId(control: ControlDb) {
  await control.batch([
    sql`INSERT INTO spike_claims VALUES ('first', 'queued')`,
    sql`INSERT INTO spike_claims VALUES ('second', 'queued')`,
  ]);
  const result = await control.run(sql`UPDATE spike_claims SET state = 'leased'
    WHERE id = (SELECT id FROM spike_claims WHERE state = 'queued' ORDER BY id LIMIT 1)
      AND state = 'queued' RETURNING id`);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0]?.id, "first");
  return { claimed: result.rows.length, rowsAffected: result.rowsAffected };
}

async function transactionalDdl(control: ControlDb) {
  const rollback = new Error("Synthetic transactional DDL rollback");
  await assert.rejects(
    control.db.transaction().execute(async (transaction) => {
      await sql`CREATE TABLE spike_ddl_rollback (id TEXT PRIMARY KEY)`.execute(
        transaction,
      );
      await sql`INSERT INTO spike_ddl_rollback VALUES ('uncommitted')`.execute(
        transaction,
      );
      throw rollback;
    }),
    (error: unknown) => error === rollback,
  );
  const after = await control.run(
    sql`SELECT name FROM sqlite_master WHERE name = 'spike_ddl_rollback'`,
  );
  assert.equal(after.rows.length, 0);
  await control.db.transaction().execute(async (transaction) => {
    await sql`CREATE TABLE spike_ddl_commit (id TEXT PRIMARY KEY)`.execute(
      transaction,
    );
    await sql`INSERT INTO spike_ddl_commit VALUES ('committed')`.execute(
      transaction,
    );
  });
  const committed = await control.run(sql`SELECT id FROM spike_ddl_commit`);
  assert.equal(committed.rows.length, 1);
  return {
    rolledBackTables: after.rows.length,
    committedRows: committed.rows.length,
  };
}

type FeatureCase = {
  name: string;
  prepare?: (control: ControlDb) => Promise<Record<string, unknown>>;
  run: (control: ControlDb) => Promise<Record<string, unknown>>;
};

async function prepareScratchSchema(
  control: ControlDb,
  statements: readonly RawBuilder<unknown>[],
) {
  await control.batch(statements);
  return { schemaStatements: statements.length };
}

async function expectConcurrentDdlFailure(work: r<() => Promise<unknown>>) {
  try {
    await work();
  } catch (error) {
    const observed = describeError(error);
    if (
      !observed.chain.some(
        (cause) =>
          cause.code === "GenericFailure" &&
          cause.message.includes(
            "DDL statements require an exclusive transaction (use BEGIN instead of BEGIN CONCURRENT)",
          ),
      )
    )
      throw error;
    return observed;
  }
  throw new Error("Expected the native concurrent DDL rejection");
}

async function concurrentDdlRejection(control: ControlDb) {
  const transaction = await expectConcurrentDdlFailure(() =>
    control.db.transaction().execute(async (db) => {
      await sql`INSERT INTO spike_concurrent_ddl_marker VALUES ('transaction')`.execute(
        db,
      );
      await sql`CREATE TABLE spike_rejected_transaction (id TEXT PRIMARY KEY)`.execute(
        db,
      );
    }),
  );
  const batch = await expectConcurrentDdlFailure(() =>
    control.batch([
      sql`INSERT INTO spike_concurrent_ddl_marker VALUES ('batch')`,
      sql`CREATE TABLE spike_rejected_batch (id TEXT PRIMARY KEY)`,
    ]),
  );
  const rows = await control.run(
    sql`SELECT id FROM spike_concurrent_ddl_marker`,
  );
  assert.equal(rows.rows.length, 0);
  const tables = await control.run(sql`SELECT name FROM sqlite_schema
    WHERE name IN ('spike_rejected_transaction', 'spike_rejected_batch')`);
  assert.equal(tables.rows.length, 0);
  return {
    transaction,
    batch,
    partialTables: tables.rows.length,
    partialRows: rows.rows.length,
  };
}

const featureCases: readonly FeatureCase[] = [
  ...baselineCases,
  {
    name: "returning",
    prepare: (control) =>
      prepareScratchSchema(control, [
        sql`CREATE TABLE spike_returning (id TEXT PRIMARY KEY, value INTEGER NOT NULL)`,
      ]),
    run: returning,
  },
  {
    name: "partial_unique_indexes",
    prepare: (control) =>
      prepareScratchSchema(control, [
        sql`CREATE TABLE spike_indexes (id TEXT PRIMARY KEY, category TEXT NOT NULL, active INTEGER NOT NULL)`,
        sql`CREATE UNIQUE INDEX spike_active_category ON spike_indexes(category) WHERE active = 1`,
      ]),
    run: partialUniqueIndexes,
  },
  {
    name: "check_constraints",
    prepare: (control) =>
      prepareScratchSchema(control, [
        sql`CREATE TABLE spike_checks (id TEXT PRIMARY KEY, value INTEGER CHECK (value >= 0))`,
      ]),
    run: checkConstraint,
  },
  {
    name: "update_where_id_select",
    prepare: (control) =>
      prepareScratchSchema(control, [
        sql`CREATE TABLE spike_claims (id TEXT PRIMARY KEY, state TEXT NOT NULL)`,
      ]),
    run: updateSelectedId,
  },
  {
    name: "transactional_ddl",
    prepare: transactionalDdl,
    run: async (control) => {
      const absent = await control.run(
        sql`SELECT name FROM sqlite_schema WHERE name = 'spike_ddl_rollback'`,
      );
      assert.equal(absent.rows.length, 0);
      const committed = await control.run(sql`SELECT id FROM spike_ddl_commit`);
      assert.equal(committed.rows.length, 1);
      assert.equal(committed.rows[0]?.id, "committed");
      return {
        rolledBackTables: absent.rows.length,
        committedRows: committed.rows.length,
        readerMode: "concurrent",
      };
    },
  },
];

async function prepareConcurrentDdlSchema(control: ControlDb) {
  return prepareScratchSchema(control, [
    sql`CREATE TABLE spike_concurrent_ddl_marker (id TEXT PRIMARY KEY)`,
  ]);
}

export async function runSchemaFeatures(
  context: r<SpikeContext>,
  engine: Engine,
) {
  for (const feature of featureCases) {
    const preparation =
      feature.prepare === undefined
        ? undefined
        : {
            stage: `${feature.name}_schema`,
            run: feature.prepare,
          };
    await withSpikeDatabases(
      context,
      engine,
      "feature-" + feature.name,
      1,
      [feature.name],
      async (controls) => {
        await context.report.run({ engine, stage: feature.name }, async () => ({
          exitCode: 0,
          metrics: await feature.run(controls[0]!),
        }));
      },
      preparation,
    );
  }
  if (engine === "turso_mvcc" || engine === "turso_mvcc_remote")
    await withSpikeDatabases(
      context,
      engine,
      "concurrent-ddl",
      1,
      ["concurrent_ddl_rejection"],
      async (controls) => {
        await context.report.run(
          { engine, stage: "concurrent_ddl_rejection" },
          async () => ({
            exitCode: 0,
            metrics: await concurrentDdlRejection(controls[0]!),
          }),
        );
      },
      { stage: "concurrent_ddl_schema", run: prepareConcurrentDdlSchema },
    );
}
