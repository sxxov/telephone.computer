import type { ControlDb } from "@server/common/control-db/client";
import { createManualClock } from "../../tests/support/clock";
import { runBetterAuthCompatibility, prepareAuthSchema } from "./auth";
import { runMvccBatchRace } from "./batch-cases";
import { benchmarkClaims } from "./benchmarks";
import { measureControlWrites } from "./write-metrics";
import { runMvccDeviceRace } from "./device-cases";
import { runSchemaFeatures, connectionLifecycle } from "./features";
import {
  seedMvccFixtures,
  type MvccClock,
  type MvccFixtures,
} from "./fixtures";
import {
  runMvccJobCommit,
  runMvccJobRecovery,
  runMvccJobRace,
} from "./job-cases";
import { runMvccJobLoad, runMvccJobAbandon } from "./job-load";
import {
  MVCC_CLOCK_START_MS,
  MVCC_SEED,
  MVCC_WRITERS,
  MVCC_UPLOAD_RACE_CHATS,
} from "./limits";
import { migrationRollback } from "./migration-rollback";
import {
  withSpikeDatabases,
  withSpikeFixture,
  type Engine,
  type SpikeContext,
} from "./resources";
import { runMvccUploadLocks } from "./upload-lock-cases";
import { runUploadRace } from "./upload-race";

const compatibilityStages = [
  "fixtures",
  "batch_race",
  "job_commit",
  "job_recovery",
  "job_race",
  "device_race",
  "upload_locks",
] as const;

async function runCompatibilityCases(
  context: r<SpikeContext>,
  engine: Engine,
  raw: readonly ControlDb[],
  clock: r<MvccClock>,
) {
  const counters = { attempts: 0, conflicts: 0, backoffMs: 0 };
  const controls = raw.map((control, index) =>
    measureControlWrites(control, counters, MVCC_SEED + index),
  );
  const control = controls[0]!;
  const identity = { engine, writers: controls.length };
  let fixture: MvccFixtures | undefined;
  const seeded = await context.report.run(
    { ...identity, stage: "fixtures" },
    async () => {
      fixture = await seedMvccFixtures(control, clock, controls.length);
      return {
        exitCode: 0,
        metrics: { sessions: fixture.sessions[0]!.length },
      };
    },
  );
  if (!seeded || fixture === undefined) {
    for (const stage of compatibilityStages.slice(1))
      context.report.skip({ ...identity, stage }, "fixtures_failed");
    return;
  }
  const data = fixture;
  const cases = [
    {
      name: "batch_race",
      run: (signal: AbortSignal) =>
        runMvccBatchRace(control, controls, data, signal),
    },
    {
      name: "job_commit",
      run: (signal: AbortSignal) =>
        runMvccJobCommit(control, clock, data, context.logger, signal),
    },
    {
      name: "job_recovery",
      run: (signal: AbortSignal) =>
        runMvccJobRecovery(control, clock, data, context.logger, signal),
    },
    {
      name: "job_race",
      run: (signal: AbortSignal) =>
        runMvccJobRace(control, controls, clock, data, context.logger, signal),
    },
    {
      name: "device_race",
      run: (signal: AbortSignal) =>
        runMvccDeviceRace(control, controls, clock, data, signal),
    },
    {
      name: "upload_locks",
      run: (signal: AbortSignal) =>
        runMvccUploadLocks(control, controls, clock, data, signal),
    },
  ];
  for (const scenario of cases)
    await context.report.run(
      { ...identity, stage: scenario.name },
      async (signal) => ({ exitCode: 0, metrics: await scenario.run(signal) }),
    );
}

async function benchmark(
  context: r<SpikeContext>,
  engine: Engine,
  writers: number,
) {
  await withSpikeFixture(
    context,
    engine,
    "benchmark",
    writers,
    2,
    async (controls, clock, fixture, signal) => {
      const metrics = await benchmarkClaims(
        controls,
        fixture.users[0]!.userId,
        clock,
        context.logger,
        signal,
      );
      return {
        exitCode:
          metrics.failedClaims === 0 && metrics.claims === metrics.jobs ? 0 : 1,
        metrics,
      };
    },
  );
}

async function uploadIntervals(
  context: r<SpikeContext>,
  engine: Engine,
  writers: number,
) {
  await withSpikeFixture(
    context,
    engine,
    "upload_intervals",
    writers,
    MVCC_UPLOAD_RACE_CHATS,
    async (controls, clock, fixture, signal) => ({
      exitCode: 0,
      metrics: await runUploadRace(controls, fixture, clock, signal),
    }),
  );
}

async function jobLoad(
  context: r<SpikeContext>,
  engine: Engine,
  writers: number,
) {
  await withSpikeDatabases(
    context,
    engine,
    "job_load",
    writers,
    ["job_load"],
    async (raw, clock) => {
      const counters = { attempts: 0, conflicts: 0, backoffMs: 0 };
      const controls = raw.map((control, index) =>
        measureControlWrites(control, counters, MVCC_SEED + index),
      );
      await context.report.run(
        { engine, writers, stage: "job_load" },
        async (signal) => ({
          exitCode: 0,
          metrics: await runMvccJobLoad(
            controls[0]!,
            controls,
            clock,
            context.logger,
            signal,
          ),
        }),
      );
    },
  );
}

async function jobAbandon(
  context: r<SpikeContext>,
  engine: Engine,
  writers: number,
) {
  await withSpikeFixture(
    context,
    engine,
    "job_abandon",
    writers,
    2,
    async (raw, clock, fixture, signal) => {
      const counters = { attempts: 0, conflicts: 0, backoffMs: 0 };
      const controls = raw.map((control, index) =>
        measureControlWrites(control, counters, MVCC_SEED + index),
      );
      return {
        exitCode: 0,
        metrics: await runMvccJobAbandon(
          controls[0]!,
          controls[1]!,
          clock,
          fixture,
          context.logger,
          signal,
        ),
      };
    },
  );
}

async function migrationRollbackStage(
  context: r<SpikeContext>,
  engine: Engine,
) {
  const clock = createManualClock(MVCC_CLOCK_START_MS);
  await context.storage.withScope(
    engine,
    "migration-rollback",
    1,
    clock,
    async (open) => {
      let control: ControlDb | undefined;
      let ready = false;
      let closed = false;
      try {
        ready = await context.report.run(
          { engine, stage: "migration_rollback" },
          async () => {
            control = await open("exclusive");
            return { exitCode: 0, metrics: await migrationRollback(control) };
          },
        );
      } finally {
        const opened = control;
        closed = await context.report.run(
          { engine, stage: "migration_rollback.close" },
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
        ready,
        closed,
        reason: closed ? null : "migration_rollback_close_failed",
      };
    },
  );
}

async function lifecycleStage(context: r<SpikeContext>, engine: Engine) {
  const clock = createManualClock(MVCC_CLOCK_START_MS);
  await context.storage.withScope(
    engine,
    "connection-lifecycle",
    1,
    clock,
    async (open) => {
      const passed = await context.report.run(
        { engine, stage: "connection_lifecycle" },
        async () => ({
          exitCode: 0,
          metrics: await connectionLifecycle(() => open("concurrent")),
        }),
      );
      return {
        ready: passed,
        closed: passed,
        reason: passed ? null : "connection_lifecycle_failed",
      };
    },
  );
}

export async function runConnectionSuites(
  context: r<SpikeContext>,
  engine: Engine,
) {
  await migrationRollbackStage(context, engine);
  await lifecycleStage(context, engine);
  await runSchemaFeatures(context, engine);
  await withSpikeDatabases(
    context,
    engine,
    "auth",
    1,
    ["better_auth"],
    async (controls) => {
      await context.report.run(
        { engine, stage: "better_auth" },
        async (signal) => ({
          exitCode: 0,
          metrics: await runBetterAuthCompatibility(
            controls[0]!,
            context.logger,
            signal,
          ),
        }),
      );
    },
    { stage: "better_auth_schema", run: prepareAuthSchema },
  );
  for (const writers of MVCC_WRITERS) {
    await withSpikeDatabases(
      context,
      engine,
      "compatibility",
      writers,
      compatibilityStages,
      (controls, clock) =>
        runCompatibilityCases(context, engine, controls, clock),
    );
    await jobLoad(context, engine, writers);
    await jobAbandon(context, engine, writers);
    await uploadIntervals(context, engine, writers);
    await benchmark(context, engine, writers);
  }
}
