import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runConnectionSuites } from "./mvcc-spike/case-runner";
import { createLocalSpikeStorage } from "./mvcc-spike/resources";
import { createLogger } from "@server/common/platform/logger";
import {
  MVCC_STAGE_TIMEOUT_MS,
  MVCC_REMOTE_STAGE_TIMEOUT_MS,
} from "./mvcc-spike/limits";
import { readRemoteEnv } from "./mvcc-spike/remote-env";
import {
  runRemoteCases,
  createRemoteStorage,
  openRemoteSpikeConnection,
} from "./mvcc-spike/remote-case-runner";
import { withRemoteDatabases } from "./mvcc-spike/remote-resources";
import { createSpikeReport } from "./mvcc-spike/report";

async function main() {
  const report = createSpikeReport({
    stageTimeoutMs: (engine) =>
      engine === "libsql" || engine === "turso_mvcc"
        ? MVCC_STAGE_TIMEOUT_MS
        : MVCC_REMOTE_STAGE_TIMEOUT_MS,
    candidate:
      "@tursodatabase/database@0.8.2 + @tursodatabase/serverless@1.4.1",
    topology: {
      connectionSuites: "independent_connections_local_and_hosted_databases",
      nativeProbe: "independent_processes_hosted_database",
    },
    uncertainties: [
      "Production driver adoption requires the owner's go/no-go decision.",
    ],
  });
  const logger = createLogger({
    service: "mvcc-remote-spike",
    strict: true,
    sink: (line) => {
      process.stderr.write(line);
    },
  });
  try {
    const directory = await mkdtemp(
      join(tmpdir(), "telephone-computer-mvcc-remote-"),
    );
    try {
      const local = {
        logger,
        report,
        storage: createLocalSpikeStorage(directory, logger),
      };
      for (const engine of ["libsql", "turso_mvcc"] as const)
        await runConnectionSuites(local, engine);
    } finally {
      await report.run(
        { engine: "shared", stage: "local_cleanup" },
        async () => {
          await rm(directory, { recursive: true, force: true });
          return { exitCode: 0, metrics: { removedOwnedRoot: true } };
        },
      );
    }
    const env = readRemoteEnv();
    await withRemoteDatabases(env, report, (endpoints) => {
      const context = {
        logger,
        report,
        storage: createRemoteStorage(
          endpoints,
          logger,
          report,
          openRemoteSpikeConnection,
        ),
      };
      return runRemoteCases(context, endpoints);
    });
  } catch (error) {
    await report.run({ engine: "shared", stage: "orchestration" }, () =>
      Promise.reject(error),
    );
  }
  const result = report.finish();
  // SDK failures may contain credentials or endpoint URLs; hosted evidence exposes only error class/code metadata.
  process.stdout.write(
    JSON.stringify(
      result,
      (key, value: unknown) => (key === "message" ? undefined : value),
      2,
    ) + "\n",
  );
  process.exitCode = result.facts.stages.every(
    (stage) => stage.status === "passed",
  )
    ? 0
    : 1;
}

if (import.meta.main) await main();
