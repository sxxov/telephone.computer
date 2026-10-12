import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createLogger } from "@server/common/platform/logger";
import { seedMvccFixtures } from "./mvcc-spike/fixtures";
import { MVCC_STAGE_TIMEOUT_MS } from "./mvcc-spike/limits";
import { createSpikeReport } from "./mvcc-spike/report";
import { runConnectionSuites } from "./mvcc-spike/case-runner";
import { probeMvccProcesses } from "./mvcc-spike/process-probe";
import {
  createLocalSpikeStorage,
  withSpikeDatabases,
  type SpikeContext,
} from "./mvcc-spike/resources";

async function nativeProcesses(context: r<SpikeContext>, directory: string) {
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
              join(directory, "turso_mvcc-native-process-preparation-1.db"),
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
  const report = createSpikeReport({
    stageTimeoutMs: () => MVCC_STAGE_TIMEOUT_MS,
    candidate: "@tursodatabase/database@0.8.2",
    topology: {
      connectionSuites: "independent_connections_one_process",
      nativeProbe: "independent_processes_one_local_file",
    },
    uncertainties: [
      "Local connection-level evidence does not establish hosted process-level behavior.",
      "Production driver adoption requires P1-02c and the owner's decision.",
    ],
  });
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
    const context = {
      storage: createLocalSpikeStorage(directory, logger),
      logger,
      report,
    };
    for (const engine of ["libsql", "turso_mvcc"] as const)
      await runConnectionSuites(context, engine);
    await nativeProcesses(context, directory);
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
