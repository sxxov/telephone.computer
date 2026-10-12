import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import type { createLogger } from "@server/common/platform/logger";
import { createManualClock } from "../../tests/support/clock";
import { measureControlWrites } from "./write-metrics";
import {
  seedMvccFixtures,
  type MvccClock,
  type MvccFixtures,
} from "./fixtures";
import { MVCC_BUSY_TIMEOUT_MS, MVCC_CLOCK_START_MS } from "./limits";
import type { createSpikeReport, StageObservation } from "./report";
import { MVCC_SEED } from "./limits";

export type Engine =
  "libsql" | "turso_mvcc" | "libsql_remote" | "turso_mvcc_remote";
type ScopeResult = {
  ready: boolean;
  closed: boolean;
  reason: string | null;
};
export type SpikeOpen = (
  mode: "exclusive" | "concurrent",
) => Promise<ControlDb>;
export type SpikeStorage = {
  withScope: (
    engine: Engine,
    scope: string,
    writers: number,
    clock: r<MvccClock>,
    work: r<(open: r<SpikeOpen>) => Promise<ScopeResult>>,
  ) => Promise<ScopeResult>;
};
export type SchemaPreparation = {
  stage: string;
  run: (control: ControlDb) => Promise<Record<string, unknown>>;
};
export type SpikeContext = {
  storage: SpikeStorage;
  logger: ReturnType<typeof createLogger>;
  report: ReturnType<typeof createSpikeReport>;
};

async function openSpikeConnection(
  engine: Engine,
  path: string,
  clock: r<MvccClock>,
  logger: r<ReturnType<typeof createLogger>>,
  transactionMode: "exclusive" | "concurrent",
) {
  if (engine === "libsql")
    return openControlDb({
      url: pathToFileURL(path).href,
      busyTimeoutMs: MVCC_BUSY_TIMEOUT_MS,
      logger,
    });
  if (engine !== "turso_mvcc") throw new RangeError("Unsupported local engine");
  const { openTursoControlDb } = await import("./turso-client");
  return openTursoControlDb(
    { path, busyTimeoutMs: MVCC_BUSY_TIMEOUT_MS, logger, transactionMode },
    clock,
  );
}

export function createLocalSpikeStorage(
  directory: string,
  logger: r<ReturnType<typeof createLogger>>,
): SpikeStorage {
  return {
    withScope: (engine, scope, writers, clock, work) => {
      const path = join(directory, `${engine}-${scope}-${writers}.db`);
      return work((mode) =>
        openSpikeConnection(engine, path, clock, logger, mode),
      );
    },
  };
}

async function prepareSchema(
  context: r<SpikeContext>,
  engine: Engine,
  scope: string,
  writers: number,
  open: r<SpikeOpen>,
  preparation: r<SchemaPreparation> | undefined,
) {
  let control: ControlDb | undefined;
  const identity = { engine, writers };
  let prepared = false;
  let closed = false;
  const baseline = await context.report.run(
    { ...identity, stage: `${scope}.baseline` },
    async (signal) => {
      signal.throwIfAborted();
      control = await open("exclusive");
      const migrations = await migrateControlDb(control.db);
      assert(migrations > 0);
      assert.equal(await migrateControlDb(control.db), 0);
      return {
        exitCode: 0,
        metrics: { migrations, transactionMode: "exclusive" },
      };
    },
  );
  try {
    prepared = baseline;
    if (preparation !== undefined) {
      const opened = control;
      if (baseline && opened !== undefined)
        prepared = await context.report.run(
          { ...identity, stage: preparation.stage },
          async () => ({ exitCode: 0, metrics: await preparation.run(opened) }),
        );
      else
        context.report.skip(
          { ...identity, stage: preparation.stage },
          "baseline_failed",
        );
    }
  } finally {
    const opened = control;
    closed = await context.report.run(
      { ...identity, stage: `${scope}.baseline_close` },
      async () => {
        if (opened !== undefined) await opened.close();
        return {
          exitCode: 0,
          metrics: { closed: opened === undefined ? 0 : 1 },
        };
      },
    );
  }
  return {
    ready: prepared && closed,
    reason: !closed
      ? "baseline_close_failed"
      : !baseline
        ? "baseline_failed"
        : !prepared
          ? "schema_preparation_failed"
          : null,
  };
}

async function prepareDatabases(
  context: r<SpikeContext>,
  engine: Engine,
  scope: string,
  writers: number,
  open: r<SpikeOpen>,
  preparation: r<SchemaPreparation> | undefined,
) {
  const controls: ControlDb[] = [];
  const schema = await prepareSchema(
    context,
    engine,
    scope,
    writers,
    open,
    preparation,
  );
  if (!schema.ready) {
    context.report.skip(
      { engine, writers, stage: `${scope}.connections` },
      schema.reason ?? "schema_preparation_failed",
    );
    return { controls, ...schema };
  }
  const connected = await context.report.run(
    { engine, writers, stage: `${scope}.connections` },
    async () => {
      const results = await Promise.allSettled(
        Array.from({ length: writers }, () => open("concurrent")),
      );
      for (const result of results)
        if (result.status === "fulfilled") controls.push(result.value);
      const failed = results.filter((result) => result.status === "rejected");
      if (failed.length !== 0)
        throw new AggregateError(
          failed.map((result) => result.reason),
          "Independent connection open failed",
          { cause: failed[0]!.reason },
        );
      return {
        exitCode: 0,
        metrics: {
          connections: controls.length,
          transactionMode: "concurrent",
        },
      };
    },
  );
  return {
    controls,
    ready: connected,
    reason: connected ? null : "connections_failed",
  };
}

export async function withSpikeDatabases(
  context: r<SpikeContext>,
  engine: Engine,
  scope: string,
  writers: number,
  stages: readonly string[],
  work: r<
    (controls: readonly ControlDb[], clock: r<MvccClock>) => Promise<void>
  >,
  preparation?: r<SchemaPreparation>,
) {
  const clock = createManualClock(MVCC_CLOCK_START_MS);
  return context.storage.withScope(
    engine,
    scope,
    writers,
    clock,
    async (open) => {
      const group = await prepareDatabases(
        context,
        engine,
        scope,
        writers,
        open,
        preparation,
      );
      const identity = { engine, writers };
      let closed = false;
      try {
        if (group.ready) await work(group.controls, clock);
        else
          for (const stage of stages)
            context.report.skip(
              { ...identity, stage },
              group.reason ?? "preparation_failed",
            );
      } finally {
        closed = await context.report.run(
          { ...identity, stage: `${scope}.close` },
          async () => {
            const results = await Promise.allSettled(
              group.controls.map((control) => control.close()),
            );
            const failed = results.filter(
              (result) => result.status === "rejected",
            );
            if (failed.length !== 0)
              throw new AggregateError(
                failed.map((result) => result.reason),
                "Spike connection close failed",
                { cause: failed[0]!.reason },
              );
            return { exitCode: 0, metrics: { closed: group.controls.length } };
          },
        );
      }
      return {
        ready: group.ready,
        closed,
        reason: closed ? group.reason : "close_failed",
      };
    },
  );
}

export async function withSpikeFixture(
  context: r<SpikeContext>,
  engine: Engine,
  scope: string,
  writers: number,
  chatCount: number,
  work: r<
    (
      controls: readonly ControlDb[],
      clock: r<MvccClock>,
      fixture: r<MvccFixtures>,
      signal: AbortSignal,
    ) => Promise<StageObservation>
  >,
) {
  const fixtureStage = `${scope}_fixtures`;
  return withSpikeDatabases(
    context,
    engine,
    scope,
    writers,
    [fixtureStage, scope],
    async (controls, clock) => {
      let fixture: MvccFixtures | undefined;
      const identity = { engine, writers };
      const seeded = await context.report.run(
        { ...identity, stage: fixtureStage },
        async () => {
          const counters = { attempts: 0, conflicts: 0, backoffMs: 0 };
          const control = measureControlWrites(
            controls[0]!,
            counters,
            MVCC_SEED,
          );
          fixture = await seedMvccFixtures(control, clock, writers, chatCount);
          return {
            exitCode: 0,
            metrics: {
              sessions: fixture.sessions[0]!.length,
              chats: fixture.chatKeys.length,
            },
          };
        },
      );
      const data = fixture;
      if (!seeded || data === undefined) {
        context.report.skip(
          { ...identity, stage: scope },
          `${fixtureStage}_failed`,
        );
        return;
      }
      await context.report.run({ ...identity, stage: scope }, (signal) =>
        work(controls, clock, data, signal),
      );
    },
  );
}
