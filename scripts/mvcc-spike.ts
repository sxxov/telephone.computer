import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ControlDb } from "@server/common/control-db/client";
import { createLogger } from "@server/common/platform/logger";
import { createManualClock } from "../tests/support/clock";
import {
  runBetterAuthCompatibility,
  prepareAuthSchema,
} from "./mvcc-spike/auth";
import { runMvccBatchRace } from "./mvcc-spike/batch-cases";
import { benchmarkClaims, measureControlWrites } from "./mvcc-spike/benchmarks";
import { runMvccDeviceRace } from "./mvcc-spike/device-cases";
import { runSchemaFeatures, connectionLifecycle } from "./mvcc-spike/features";
import {
  seedMvccFixtures,
  type MvccClock,
  type MvccFixtures,
} from "./mvcc-spike/fixtures";
import {
  runMvccJobCommit,
  runMvccJobRecovery,
  runMvccJobRace,
} from "./mvcc-spike/job-cases";
import { runMvccJobLoad, runMvccJobAbandon } from "./mvcc-spike/job-load";
import {
  MVCC_CLOCK_START_MS,
  MVCC_SEED,
  MVCC_WRITERS,
  MVCC_UPLOAD_RACE_CHATS,
} from "./mvcc-spike/limits";
import { migrationRollback } from "./mvcc-spike/migration-rollback";
import { probeMvccProcesses } from "./mvcc-spike/process-probe";
import { createSpikeReport } from "./mvcc-spike/report";
import {
  openSpikeConnection,
  withSpikeDatabases,
  withSpikeFixture,
  type Engine,
  type SpikeContext,
} from "./mvcc-spike/resources";
import { runMvccUploadLocks } from "./mvcc-spike/upload-lock-cases";
import { runUploadRace } from "./mvcc-spike/upload-race";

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
  let control: ControlDb | undefined;
  const clock = createManualClock(MVCC_CLOCK_START_MS);
  try {
    await context.report.run(
      { engine, stage: "migration_rollback" },
      async () => {
        control = await openSpikeConnection(
          engine,
          join(context.directory, `${engine}-migration-rollback.db`),
          clock,
          context.logger,
          "exclusive",
        );
        return { exitCode: 0, metrics: await migrationRollback(control) };
      },
    );
  } finally {
    const opened = control;
    await context.report.run(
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
}

async function engineCompatibility(context: r<SpikeContext>, engine: Engine) {
  await migrationRollbackStage(context, engine);
  const clock = createManualClock(MVCC_CLOCK_START_MS);
  await context.report.run(
    { engine, stage: "connection_lifecycle" },
    async () => ({
      exitCode: 0,
      metrics: await connectionLifecycle((suffix) =>
        openSpikeConnection(
          engine,
          join(context.directory, engine + "-lifecycle-" + suffix + ".db"),
          clock,
          context.logger,
          "concurrent",
        ),
      ),
    }),
  );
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

async function nativeProcesses(context: r<SpikeContext>) {
  let input: { url: string; tenantId: string; groupId: string } | undefined;
  const preparation = await withSpikeDatabases(
    context,
    "turso_mvcc",
    "native-process-preparation",
    1,
    ["native_process_fixtures"],
    async (controls, clock) => {
      await context.report.run(
        { engine: "turso_mvcc", stage: "native_process_fixtures" },
        async () => {
          const fixture = await seedMvccFixtures(controls[0]!, clock, 1);
          input = {
            url: pathToFileURL(
              join(
                context.directory,
                "turso_mvcc-native-process-preparation-1.db",
              ),
            ).href,
            tenantId: fixture.users[0]!.userId,
            groupId: fixture.groupId,
          };
          return { exitCode: 0, metrics: { prepared: 1 } };
        },
      );
    },
  );
  const prepared = input;
  if (!preparation.ready || !preparation.closed || prepared === undefined) {
    context.report.skip(
      { engine: "turso_mvcc", stage: "native_processes" },
      preparation.reason ?? "native_process_fixtures_failed",
    );
    return;
  }
  await context.report.run(
    { engine: "turso_mvcc", stage: "native_processes" },
    async (signal) => {
      const metrics = await probeMvccProcesses(prepared, signal);
      return { exitCode: metrics.status === "completed" ? 0 : 1, metrics };
    },
  );
}

async function main() {
  const report = createSpikeReport();
  const logger = createLogger({
    service: "mvcc-spike",
    strict: true,
    sink: (line) => {
      process.stderr.write(line);
    },
  });
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), "telephone-computer-mvcc-"));
    const context = { directory, logger, report };
    for (const engine of ["libsql", "turso_mvcc"] as const)
      await engineCompatibility(context, engine);
    await nativeProcesses(context);
  } catch (error) {
    await report.run({ engine: "shared", stage: "orchestration" }, () =>
      Promise.reject(error),
    );
  } finally {
    const owned = directory;
    if (owned !== undefined)
      await report.run({ engine: "shared", stage: "cleanup" }, async () => {
        await rm(owned, { recursive: true, force: true });
        return { exitCode: 0, metrics: { removedOwnedRoot: true } };
      });
  }
  const result = report.finish();
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  process.exitCode = result.facts.stages.every(
    (stage) => stage.status === "passed",
  )
    ? 0
    : 1;
}

if (import.meta.main) await main();
